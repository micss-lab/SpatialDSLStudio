import Handlebars from 'handlebars';
import { takeRawBlocks } from './raw-blocks';

export type TemplateValueUse = 'loop' | 'condition' | 'value';

/** A model value a template reads, and what it reads in one model. */
export interface TemplateValue {
  /** The path as the template writes it, such as elementsByClassName.MobileRobot or settings.scale. */
  path: string;
  /** The blocks around it, outermost first, as the template opens them, such as #each elementsByClassName.MobileRobot. */
  blocks: string[];
  uses: TemplateValueUse[];
  /**
   * What the path reads, once for each pass through the blocks around it.
   * Undefined inside a custom block helper, whose context only running the template shows.
   */
  values?: unknown[];
}

interface Frame {
  value: unknown;
  parent?: Frame;
}

type Node = hbs.AST.Node;
type PathExpression = hbs.AST.PathExpression;
type Call = { path: Node; params: hbs.AST.Expression[]; hash?: hbs.AST.Hash };

const asPath = (node: Node): PathExpression | undefined =>
  node.type === 'PathExpression' ? (node as PathExpression) : undefined;

const simpleName = (node: Node): string | undefined => {
  const path = asPath(node);
  return path && !path.data && path.depth === 0 && path.parts.length === 1 ? path.parts[0] : undefined;
};

const isHelper = (name: string | undefined): boolean =>
  !!name && Object.prototype.hasOwnProperty.call(Handlebars.helpers, name);

const rootOf = (frame: Frame): Frame => (frame.parent ? rootOf(frame.parent) : frame);

const resolve = (frame: Frame, path: PathExpression): unknown => {
  let base: Frame | undefined = frame;
  let parts = path.parts;
  if (path.data) {
    base = rootOf(frame);
    parts = parts.slice(1);
  }
  for (let level = 0; level < path.depth; level += 1) {
    base = base?.parent;
  }
  return parts.reduce<unknown>(
    (value, part) => (value === null || value === undefined ? undefined : (value as Record<string, unknown>)[part]),
    base?.value
  );
};

const items = (value: unknown): unknown[] => {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return Object.values(value);
  return [];
};

const literalText = (node: Node): string => {
  const path = asPath(node);
  if (path) return path.original;
  if (node.type === 'StringLiteral') return JSON.stringify((node as hbs.AST.StringLiteral).value);
  if (node.type === 'SubExpression') return `(${callText(node as hbs.AST.SubExpression)})`;
  const literal = node as hbs.AST.Literal & { original?: unknown };
  return String(literal.original ?? '');
};

const callText = (call: Call): string => [call.path, ...call.params].map(literalText).join(' ');

/**
 * Lists the model values a Handlebars template reads: the collections it loops
 * over, the values it tests, and the values it writes into the file, each with
 * what it reads in the given context. Helper names and loop variables such as
 * @index are left out, and so is the text of raw blocks.
 */
export const inspectTemplate = (templateContent: string, context: object): TemplateValue[] => {
  const found = new Map<string, TemplateValue>();

  const record = (path: PathExpression, frames: Frame[] | undefined, blocks: string[], use: TemplateValueUse) => {
    if (path.data && path.parts[0] !== 'root') return;
    const key = JSON.stringify([blocks, path.original]);
    let entry = found.get(key);
    if (!entry) {
      entry = { path: path.original, blocks, uses: [], values: frames?.map(frame => resolve(frame, path)) };
      found.set(key, entry);
    }
    if (!entry.uses.includes(use)) entry.uses.push(use);
  };

  const visitExpression = (node: Node, frames: Frame[] | undefined, blocks: string[], use: TemplateValueUse) => {
    const path = asPath(node);
    if (path) record(path, frames, blocks, use);
    else if (node.type === 'SubExpression') visitCall(node as hbs.AST.SubExpression, frames, blocks);
  };

  const visitArguments = (call: Call, frames: Frame[] | undefined, blocks: string[]) => {
    call.params.forEach(param => visitExpression(param, frames, blocks, 'value'));
    call.hash?.pairs.forEach(pair => visitExpression(pair.value, frames, blocks, 'value'));
  };

  const visitCall = (call: Call, frames: Frame[] | undefined, blocks: string[]) => {
    if (call.params.length > 0 || (call.hash && call.hash.pairs.length > 0) || isHelper(simpleName(call.path))) {
      visitArguments(call, frames, blocks);
    } else {
      visitExpression(call.path, frames, blocks, 'value');
    }
  };

  const visitBlock = (block: hbs.AST.BlockStatement, frames: Frame[] | undefined, blocks: string[]) => {
    const name = simpleName(block.path);
    const target = block.params[0] ? asPath(block.params[0]) : undefined;
    const opened = [...blocks, `#${callText(block)}`];

    if ((name === 'each' || name === 'with') && target && block.params.length === 1) {
      record(target, frames, blocks, name === 'each' ? 'loop' : 'value');
      const inner = frames?.flatMap(frame => {
        const value = resolve(frame, target);
        if (name === 'each') return items(value).map(item => ({ value: item, parent: frame }));
        return value === null || value === undefined ? [] : [{ value, parent: frame }];
      });
      walk(block.program, inner, opened);
      walk(block.inverse, frames, blocks);
      return;
    }
    if (name === 'if' || name === 'unless') {
      block.params.forEach(param => visitExpression(param, frames, blocks, 'condition'));
      walk(block.program, frames, blocks);
      walk(block.inverse, frames, blocks);
      return;
    }
    visitArguments(block, frames, blocks);
    walk(block.program, undefined, opened);
    walk(block.inverse, undefined, opened);
  };

  const walk = (program: hbs.AST.Program | undefined, frames: Frame[] | undefined, blocks: string[]) => {
    program?.body.forEach(statement => {
      if (statement.type === 'MustacheStatement') {
        visitCall(statement as hbs.AST.MustacheStatement, frames, blocks);
      } else if (statement.type === 'BlockStatement') {
        visitBlock(statement as hbs.AST.BlockStatement, frames, blocks);
      }
    });
  };

  walk(Handlebars.parse(takeRawBlocks(templateContent).source), [{ value: context }], []);
  return Array.from(found.values());
};
