/**
 * The expressions of behaviour rules, such as `battery <= lowBattery and not arrived`.
 *
 * A rule is text that a user writes. It becomes plain JSON, so the checks, the
 * timed run and the generated code all read the same rule.
 */

export type Value = string | number | boolean;

export type Operator =
  | 'add' | 'sub' | 'mul' | 'div' | 'min' | 'max' | 'lt' | 'gt' | 'le' | 'ge' | 'eq' | 'ne' | 'and' | 'or' | 'not';

export type Expr =
  | Value
  /** A field of the owner token. In a rule: a variable, or `link.attribute`. */
  | { field: string }
  /** A row of a table of the net, by the joined keys. */
  | { table: string; key: Expr[] }
  | { op: Operator; args: Expr[] };

export type ValueType = 'number' | 'text' | 'yes/no';

export const isCompound = (expr: Expr): expr is Exclude<Expr, Value> => typeof expr === 'object';

/** The parts that an expression reads. */
const partsOf = (expr: Expr): Expr[] => {
  if (!isCompound(expr) || 'field' in expr) return [];
  return 'table' in expr ? expr.key : expr.args;
};

/** The names of the fields that an expression reads, each one time. */
export function fieldsOf(expr: Expr): string[] {
  const own = isCompound(expr) && 'field' in expr ? [expr.field] : [];
  return [...own, ...partsOf(expr).flatMap(fieldsOf)].filter((name, index, all) => all.indexOf(name) === index);
}

/** The expression with each field replaced by what `replace` gives for its name. */
export function replaceFields(expr: Expr, replace: (field: string) => Expr): Expr {
  if (!isCompound(expr)) return expr;
  if ('field' in expr) return replace(expr.field);
  if ('table' in expr) return { ...expr, key: expr.key.map(part => replaceFields(part, replace)) };
  return { ...expr, args: expr.args.map(part => replaceFields(part, replace)) };
}

interface Lexeme {
  kind: 'number' | 'text' | 'name' | 'sign' | 'end';
  text: string;
  at: number;
}

const LEXEME = /\s*(?:(\d+(?:\.\d+)?)|'([^']*)'|"([^"]*)"|([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)|(<=|>=|==|!=|[-+*/()<>=,]))/y;

const lexemesOf = (source: string): Lexeme[] => {
  const lexemes: Lexeme[] = [];
  LEXEME.lastIndex = 0;
  while (source.slice(LEXEME.lastIndex).trim() !== '') {
    const at = LEXEME.lastIndex;
    const match = LEXEME.exec(source);
    if (!match) {
      const rest = source.slice(at).trim();
      throw new Error(`"${rest.slice(0, 12)}" is not part of an expression. Use names, numbers, 'text' and operators such as <=, and, +.`);
    }
    const [, number, single, double, name, sign] = match;
    if (number !== undefined) lexemes.push({ kind: 'number', text: number, at });
    else if (name !== undefined) lexemes.push({ kind: 'name', text: name, at });
    else if (sign !== undefined) lexemes.push({ kind: 'sign', text: sign, at });
    else lexemes.push({ kind: 'text', text: single ?? double, at });
  }
  lexemes.push({ kind: 'end', text: '', at: source.length });
  return lexemes;
};

const COMPARISONS: Record<string, Operator> = { '<': 'lt', '>': 'gt', '<=': 'le', '>=': 'ge', '=': 'eq', '==': 'eq', '!=': 'ne' };
/** Words with a meaning in an expression. A variable cannot have one of these names. */
export const RESERVED_NAMES = ['and', 'or', 'not', 'true', 'false', 'min', 'max'];

/** Reads the text of a rule. Throws an error that a user can act on. */
export function parseExpression(source: string): Expr {
  const lexemes = lexemesOf(source);
  let next = 0;
  const peek = () => lexemes[next];
  const takes = (...texts: string[]): string | undefined => {
    const lexeme = peek();
    if ((lexeme.kind !== 'sign' && lexeme.kind !== 'name') || texts.indexOf(lexeme.text) < 0) return undefined;
    next += 1;
    return lexeme.text;
  };
  const expect = (text: string) => {
    if (!takes(text)) throw new Error(peek().kind === 'end' ? `"${text}" is missing at the end.` : `"${text}" is missing before "${peek().text}".`);
  };
  const chain = (part: () => Expr, signs: Record<string, Operator>): Expr => {
    let left = part();
    for (let sign = takes(...Object.keys(signs)); sign; sign = takes(...Object.keys(signs))) {
      left = { op: signs[sign], args: [left, part()] };
    }
    return left;
  };
  const either = (): Expr => chain(both, { or: 'or' });
  const both = (): Expr => chain(negation, { and: 'and' });
  const negation = (): Expr => (takes('not') ? { op: 'not', args: [negation()] } : comparison());
  const comparison = (): Expr => {
    const left = sum();
    const sign = takes(...Object.keys(COMPARISONS));
    return sign ? { op: COMPARISONS[sign], args: [left, sum()] } : left;
  };
  const sum = (): Expr => chain(product, { '+': 'add', '-': 'sub' });
  const product = (): Expr => chain(signed, { '*': 'mul', '/': 'div' });
  const signed = (): Expr => {
    if (!takes('-')) return primary();
    const value = signed();
    return typeof value === 'number' ? -value : { op: 'sub', args: [0, value] };
  };
  const primary = (): Expr => {
    const lexeme = peek();
    if (takes('(')) {
      const inner = either();
      expect(')');
      return inner;
    }
    const call = takes('min', 'max');
    if (call) {
      expect('(');
      const args = [either()];
      while (takes(',')) args.push(either());
      expect(')');
      if (args.length < 2) throw new Error(`${call} needs two or more values, for example ${call}(a, b).`);
      return { op: call as Operator, args };
    }
    if (lexeme.kind === 'end') throw new Error('The expression ends too early.');
    if (lexeme.kind === 'sign' || (lexeme.kind === 'name' && ['and', 'or'].indexOf(lexeme.text) >= 0)) {
      throw new Error(`A name or a value is missing before "${lexeme.text}".`);
    }
    next += 1;
    if (lexeme.kind === 'number') return Number(lexeme.text);
    if (lexeme.kind === 'text') return lexeme.text;
    if (lexeme.text === 'true' || lexeme.text === 'false') return lexeme.text === 'true';
    return { field: lexeme.text };
  };
  const result = either();
  if (peek().kind !== 'end') throw new Error(`"${peek().text}" does not fit here. Join two conditions with "and" or "or".`);
  return result;
}

export const typeOfValue = (value: Value): ValueType => (
  typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'yes/no' : 'text'
);

/**
 * The type of an expression. `typeOfField` gives the type of a field, or
 * undefined when it is not known. Throws when the parts do not fit.
 */
export function typeOfExpression(expr: Expr, typeOfField: (field: string) => ValueType | undefined): ValueType | undefined {
  if (!isCompound(expr)) return typeOfValue(expr);
  if ('field' in expr) return typeOfField(expr.field);
  if ('table' in expr) return undefined;
  const types = expr.args.map(arg => typeOfExpression(arg, typeOfField));
  const need = (type: ValueType, result: ValueType): ValueType => {
    types.forEach((found, index) => {
      if (found !== undefined && found !== type) {
        throw new Error(`"${expressionText(expr.args[index])}" is a ${found} value, but "${SIGNS[expr.op] || expr.op}" needs a ${type} value.`);
      }
    });
    return result;
  };
  switch (expr.op) {
    case 'and': case 'or': case 'not': return need('yes/no', 'yes/no');
    case 'eq': case 'ne':
      if (types[0] !== undefined && types[1] !== undefined && types[0] !== types[1]) {
        throw new Error(`"${expressionText(expr)}" compares a ${types[0]} value with a ${types[1]} value.`);
      }
      return 'yes/no';
    case 'lt': case 'gt': case 'le': case 'ge': return need('number', 'yes/no');
    default: return need('number', 'number');
  }
}

const SIGNS: Partial<Record<Operator, string>> = {
  add: '+', sub: '-', mul: '*', div: '/', lt: '<', gt: '>', le: '<=', ge: '>=', eq: '=', ne: '!=', and: 'and', or: 'or', not: 'not',
};

interface Dialect {
  signs: Partial<Record<Operator, string>>;
  literal: (value: Value) => string;
  field: (name: string) => string;
  call: (op: 'min' | 'max') => string;
}

const write = (expr: Expr, dialect: Dialect): string => {
  if (!isCompound(expr)) return dialect.literal(expr);
  if ('field' in expr) return dialect.field(expr.field);
  if ('table' in expr) throw new Error('A table has no text.');
  const args = expr.args.map(arg => {
    const text = write(arg, dialect);
    const atom = !isCompound(arg) || 'field' in arg || ('op' in arg && (arg.op === 'min' || arg.op === 'max'));
    return atom || expr.op === 'min' || expr.op === 'max' ? text : `(${text})`;
  });
  if (expr.op === 'min' || expr.op === 'max') return `${dialect.call(expr.op)}(${args.join(', ')})`;
  const sign = dialect.signs[expr.op]!;
  if (expr.op === 'not') return sign === '!' ? `!${args[0]}` : `${sign} ${args[0]}`;
  return `${args[0]} ${sign} ${args[1]}`;
};

/** The expression as a user writes it. */
export const expressionText = (expr: Expr): string => write(expr, {
  signs: SIGNS,
  literal: value => (typeof value === 'string' ? (value.indexOf("'") >= 0 ? `"${value}"` : `'${value}'`) : String(value)),
  field: name => name,
  call: op => op,
});

/** The expression as Python. A field is an item of the dictionary `owner`. */
export const pythonExpression = (expr: Expr): string => write(expr, {
  signs: { ...SIGNS, eq: '==' },
  literal: value => (typeof value === 'boolean' ? (value ? 'True' : 'False') : JSON.stringify(value)),
  field: name => `owner[${JSON.stringify(name)}]`,
  call: op => op,
});

/** The expression as JavaScript. A field is a property of the object `owner`. */
export const javascriptExpression = (expr: Expr): string => write(expr, {
  signs: { ...SIGNS, eq: '===', ne: '!==', and: '&&', or: '||', not: '!' },
  literal: value => JSON.stringify(value),
  field: name => `owner[${JSON.stringify(name)}]`,
  call: op => `Math.${op}`,
});

/**
 * The condition with each part that reads an unknown field replaced by
 * `value`. Below a `not`, the replacement turns around.
 */
const withUnknown = (expr: Expr, unknown: ReadonlySet<string>, value: boolean): Expr => {
  if (!isCompound(expr) || !fieldsOf(expr).some(field => unknown.has(field))) return expr;
  if ('op' in expr && (expr.op === 'and' || expr.op === 'or')) {
    return { ...expr, args: expr.args.map(arg => withUnknown(arg, unknown, value)) };
  }
  if ('op' in expr && expr.op === 'not') return { ...expr, args: [withUnknown(expr.args[0], unknown, !value)] };
  return value;
};

/** A condition that is true when `expr` can be true for some values of the unknown fields. */
export const canBeTrue = (expr: Expr, unknown: ReadonlySet<string>): Expr => withUnknown(expr, unknown, true);

/** A condition that is true when `expr` is true for all values of the unknown fields. */
export const isCertain = (expr: Expr, unknown: ReadonlySet<string>): Expr => withUnknown(expr, unknown, false);
