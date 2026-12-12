export interface UsdAssetValue { kind: 'asset'; asset: string; primPath?: string }
export interface UsdPathValue { kind: 'path'; path: string }
export interface UsdDictValue { kind: 'dict'; entries: Record<string, UsdValue> }
export type UsdValue =
  | number
  | string
  | boolean
  | null
  | UsdValue[]
  | UsdAssetValue
  | UsdPathValue
  | UsdDictValue;

export interface UsdTimeSample { time: number; value: UsdValue }

export interface UsdPropertySpec {
  name: string;
  typeName: string;
  relationship: boolean;
  interpolation?: string;
  value?: UsdValue;
  timeSamples?: UsdTimeSample[];
  /** Targets of a relationship or of an attribute connection. */
  targets?: string[];
}

export interface UsdPrimSpec {
  specifier: 'def' | 'over' | 'class';
  typeName?: string;
  name: string;
  metadata: Record<string, UsdValue>;
  references: UsdAssetValue[];
  properties: Record<string, UsdPropertySpec>;
  children: UsdPrimSpec[];
}

export interface UsdLayerSpec {
  path: string;
  metadata: Record<string, UsdValue>;
  subLayers: string[];
  prims: UsdPrimSpec[];
}

type TokenKind = 'punct' | 'string' | 'number' | 'ident' | 'asset' | 'path';
interface Token { kind: TokenKind; text: string; at: number }

const PUNCTUATION = '()[]{}=,:;';
const LIST_OPS = ['prepend', 'append', 'add', 'delete', 'reorder'];
const UNSUPPORTED_ARCS = ['payload', 'inherits', 'specializes', 'variantSets', 'variants'];

const isIdentStart = (char: string): boolean => /[A-Za-z_]/.test(char);
const isIdentPart = (char: string): boolean => /[A-Za-z0-9_:.]/.test(char);

const tokenize = (text: string, path: string): Token[] => {
  const tokens: Token[] = [];
  let index = 0;
  const fail = (message: string): never => {
    const line = text.slice(0, index).split('\n').length;
    throw new Error(`${path}, line ${line}: ${message}`);
  };
  while (index < text.length) {
    const char = text[index];
    if (/\s/.test(char)) {
      index += 1;
    } else if (char === '#') {
      while (index < text.length && text[index] !== '\n') index += 1;
    } else if (char === '"' || char === "'") {
      const triple = text.startsWith(char.repeat(3), index);
      const quote = triple ? char.repeat(3) : char;
      const start = index;
      index += quote.length;
      let value = '';
      while (!text.startsWith(quote, index)) {
        if (index >= text.length) fail('unterminated string');
        if (text[index] === '\\' && index + 1 < text.length) {
          const escaped = text[index + 1];
          value += escaped === 'n' ? '\n' : escaped === 't' ? '\t' : escaped;
          index += 2;
        } else {
          value += text[index];
          index += 1;
        }
      }
      index += quote.length;
      tokens.push({ kind: 'string', text: value, at: start });
    } else if (char === '@') {
      const triple = text.startsWith('@@@', index);
      const quote = triple ? '@@@' : '@';
      const start = index;
      const close = text.indexOf(quote, index + quote.length);
      if (close < 0) fail('unterminated asset path');
      tokens.push({ kind: 'asset', text: text.slice(index + quote.length, close), at: start });
      index = close + quote.length;
    } else if (char === '<') {
      const close = text.indexOf('>', index);
      if (close < 0) fail('unterminated path');
      tokens.push({ kind: 'path', text: text.slice(index + 1, close), at: index });
      index = close + 1;
    } else if (PUNCTUATION.includes(char)) {
      tokens.push({ kind: 'punct', text: char, at: index });
      index += 1;
    } else if (/[-+0-9.]/.test(char)) {
      const match = /^[-+]?(inf|nan|(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?)/.exec(text.slice(index, index + 64));
      if (!match) fail(`unexpected character ${char}`);
      tokens.push({ kind: 'number', text: match![0], at: index });
      index += match![0].length;
    } else if (isIdentStart(char)) {
      const start = index;
      while (index < text.length && isIdentPart(text[index])) index += 1;
      tokens.push({ kind: 'ident', text: text.slice(start, index), at: start });
    } else {
      fail(`unexpected character ${char}`);
    }
  }
  return tokens;
};

/** The asset paths a text layer names: its sublayers, references and asset-valued attributes. */
export const usdAssetPaths = (text: string, path = 'layer'): string[] => (
  tokenize(text, path).filter(token => token.kind === 'asset' && token.text).map(token => token.text)
);

export const isTextUsdLayer = (bytes: Uint8Array): boolean => (
  bytes.length >= 5 && String.fromCharCode(...Array.from(bytes.subarray(0, 5))) === '#usda'
);

class UsdaParser {
  private index = 0;

  constructor(private readonly tokens: Token[], private readonly path: string, private readonly text: string) {}

  private fail(message: string, token = this.tokens[this.index]): never {
    const at = token ? token.at : this.text.length;
    const line = this.text.slice(0, at).split('\n').length;
    throw new Error(`${this.path}, line ${line}: ${message}`);
  }

  private peek(offset = 0): Token | undefined {
    return this.tokens[this.index + offset];
  }

  private next(): Token {
    const token = this.tokens[this.index];
    if (!token) this.fail('unexpected end of file');
    this.index += 1;
    return token;
  }

  private isPunct(text: string, offset = 0): boolean {
    const token = this.peek(offset);
    return !!token && token.kind === 'punct' && token.text === text;
  }

  private expectPunct(text: string): void {
    const token = this.next();
    if (token.kind !== 'punct' || token.text !== text) this.fail(`expected "${text}"`, token);
  }

  private skipSeparators(): void {
    while (this.isPunct(',') || this.isPunct(';')) this.index += 1;
  }

  parseLayer(): UsdLayerSpec {
    const metadata = this.isPunct('(') ? this.parseMetadata() : {};
    const prims: UsdPrimSpec[] = [];
    while (this.peek()) prims.push(this.parsePrim());
    const subLayers = Array.isArray(metadata.subLayers)
      ? metadata.subLayers.map(item => this.assetOf(item, 'subLayers'))
      : [];
    return { path: this.path, metadata, subLayers, prims };
  }

  private assetOf(value: UsdValue, context: string): string {
    if (value && typeof value === 'object' && !Array.isArray(value) && value.kind === 'asset') return value.asset;
    return this.fail(`${context} must list asset paths`);
  }

  private parseMetadata(): Record<string, UsdValue> {
    this.expectPunct('(');
    const metadata: Record<string, UsdValue> = {};
    while (!this.isPunct(')')) {
      const token = this.next();
      if (token.kind === 'string') {
        metadata.documentation = token.text;
      } else if (token.kind === 'ident') {
        const listOp = LIST_OPS.includes(token.text) && this.peek()?.kind === 'ident' ? token.text : undefined;
        const key = listOp ? this.next().text : token.text;
        this.expectPunct('=');
        const value = this.parseValue();
        if (listOp !== 'delete' && listOp !== 'reorder') metadata[key] = value;
      } else {
        this.fail(`unexpected "${token.text}" in metadata`, token);
      }
      this.skipSeparators();
    }
    this.expectPunct(')');
    return metadata;
  }

  private parsePrim(): UsdPrimSpec {
    const specifier = this.next();
    if (specifier.kind !== 'ident' || !['def', 'over', 'class'].includes(specifier.text)) {
      this.fail(`expected def, over or class, found "${specifier.text}"`, specifier);
    }
    const typeName = this.peek()?.kind === 'ident' ? this.next().text : undefined;
    const name = this.next();
    if (name.kind !== 'string') this.fail('expected a quoted prim name', name);
    const metadata = this.isPunct('(') ? this.parseMetadata() : {};
    const unsupported = UNSUPPORTED_ARCS.find(arc => arc in metadata);
    if (unsupported) this.fail(`prim "${name.text}" uses ${unsupported}, which Studio cannot read yet`, name);
    const referenceValue = metadata.references;
    const references = (Array.isArray(referenceValue) ? referenceValue : referenceValue == null ? [] : [referenceValue])
      .map(item => {
        if (item && typeof item === 'object' && !Array.isArray(item) && item.kind === 'asset') return item;
        return this.fail(`prim "${name.text}" has a reference that is not an asset path`, name);
      });
    const prim: UsdPrimSpec = {
      specifier: specifier.text as UsdPrimSpec['specifier'],
      ...(typeName ? { typeName } : {}),
      name: name.text,
      metadata,
      references,
      properties: {},
      children: [],
    };
    this.expectPunct('{');
    while (!this.isPunct('}')) {
      const token = this.peek()!;
      if (token.kind === 'ident' && ['def', 'over', 'class'].includes(token.text)) {
        prim.children.push(this.parsePrim());
      } else if (token.kind === 'ident' && token.text === 'variantSet') {
        this.fail(`prim "${prim.name}" uses variantSet, which Studio cannot read yet`, token);
      } else if (token.kind === 'ident' && token.text === 'reorder') {
        this.index += 2;
        this.expectPunct('=');
        this.parseValue();
      } else {
        this.parseProperty(prim);
      }
      this.skipSeparators();
    }
    this.expectPunct('}');
    return prim;
  }

  private parseProperty(prim: UsdPrimSpec): void {
    let token = this.next();
    const listOp = LIST_OPS.includes(token.text) ? token.text : undefined;
    if (listOp) token = this.next();
    while (token.kind === 'ident' && ['custom', 'uniform', 'varying', 'config'].includes(token.text)) token = this.next();
    if (token.kind !== 'ident') this.fail(`unexpected "${token.text}" in prim "${prim.name}"`, token);
    const relationship = token.text === 'rel';
    let typeName = relationship ? 'rel' : token.text;
    if (!relationship && this.isPunct('[')) {
      this.expectPunct('[');
      this.expectPunct(']');
      typeName += '[]';
    }
    const nameToken = this.next();
    if (nameToken.kind !== 'ident') this.fail(`expected a property name in prim "${prim.name}"`, nameToken);
    let name = nameToken.text;
    let suffix: 'connect' | 'timeSamples' | undefined;
    if (name.endsWith('.connect')) {
      suffix = 'connect';
      name = name.slice(0, -'.connect'.length);
    } else if (name.endsWith('.timeSamples')) {
      suffix = 'timeSamples';
      name = name.slice(0, -'.timeSamples'.length);
    }
    const property: UsdPropertySpec = prim.properties[name] || { name, typeName, relationship };
    prim.properties[name] = property;
    if (this.isPunct('=')) {
      this.expectPunct('=');
      if (suffix === 'timeSamples') {
        property.timeSamples = this.parseTimeSamples(name);
      } else {
        const value = this.parseValue();
        if (relationship || suffix === 'connect') {
          if (listOp !== 'delete') property.targets = this.pathsOf(value, name);
        } else {
          property.value = value;
        }
      }
    }
    if (this.isPunct('(')) {
      const { interpolation } = this.parseMetadata();
      if (typeof interpolation === 'string') property.interpolation = interpolation;
    }
  }

  private pathsOf(value: UsdValue, name: string): string[] {
    const items = Array.isArray(value) ? value : value == null ? [] : [value];
    return items.map(item => {
      if (item && typeof item === 'object' && !Array.isArray(item) && item.kind === 'path') return item.path;
      return this.fail(`${name} must target paths`);
    });
  }

  private parseTimeSamples(name: string): UsdTimeSample[] {
    this.expectPunct('{');
    const samples: UsdTimeSample[] = [];
    while (!this.isPunct('}')) {
      const time = this.next();
      if (time.kind !== 'number') this.fail(`${name}.timeSamples needs a number for each time`, time);
      this.expectPunct(':');
      samples.push({ time: Number(time.text), value: this.parseValue() });
      this.skipSeparators();
    }
    this.expectPunct('}');
    return samples.sort((left, right) => left.time - right.time);
  }

  private parseValue(): UsdValue {
    const token = this.next();
    if (token.kind === 'number') {
      const text = token.text.toLowerCase();
      if (text.endsWith('inf')) return text.startsWith('-') ? -Infinity : Infinity;
      if (text.endsWith('nan')) return NaN;
      return Number(token.text);
    }
    if (token.kind === 'string') return token.text;
    if (token.kind === 'path') return { kind: 'path', path: token.text };
    if (token.kind === 'asset') {
      const asset: UsdAssetValue = { kind: 'asset', asset: token.text };
      if (this.peek()?.kind === 'path') asset.primPath = this.next().text;
      return asset;
    }
    if (token.kind === 'ident') {
      if (token.text === 'true') return true;
      if (token.text === 'false') return false;
      if (token.text === 'None') return null;
      return token.text;
    }
    if (token.text === '(' || token.text === '[') {
      const close = token.text === '(' ? ')' : ']';
      const items: UsdValue[] = [];
      this.skipSeparators();
      while (!this.isPunct(close)) {
        items.push(this.parseValue());
        this.skipSeparators();
      }
      this.expectPunct(close);
      return items;
    }
    if (token.text === '{') {
      const entries: Record<string, UsdValue> = {};
      while (!this.isPunct('}')) {
        const typeToken = this.next();
        if (typeToken.kind !== 'ident') this.fail('expected a typed dictionary entry', typeToken);
        if (this.isPunct('[')) {
          this.expectPunct('[');
          this.expectPunct(']');
        }
        const key = this.next();
        if (key.kind !== 'ident' && key.kind !== 'string') this.fail('expected a dictionary key', key);
        this.expectPunct('=');
        entries[key.text] = this.parseValue();
        this.skipSeparators();
      }
      this.expectPunct('}');
      return { kind: 'dict', entries };
    }
    return this.fail(`unexpected "${token.text}"`, token);
  }
}

export const parseUsda = (text: string, path: string): UsdLayerSpec => {
  if (!text.startsWith('#usda')) throw new Error(`${path} is not a text USD layer`);
  return new UsdaParser(tokenize(text, path), path, text).parseLayer();
};
