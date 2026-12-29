import Handlebars from 'handlebars';
import { takeRawBlocks } from '../../../../shared/raw-blocks';

/** Finds the names of a language that a template uses. The text that it copies into the file does not count. */

/** What the names in a block belong to: the whole context, the behaviours or the model as data, or an element. */
type Scope = 'root' | 'data' | 'element';

const DATA_VALUES = ['behaviourCode', 'behaviourNets', 'systemNet', 'modelElements'];
/** The fields of that data whose keys are names of the language, such as params.pickup. */
const FIELDS_BY_NAME = ['params', 'attributes', 'links', 'values', 'linkValues', 'parameters', 'start'];
/** The lists of the context, whose own names are fixed. */
const LISTS = ['elements', 'elementsByClassId', 'elementsByClassName', 'placedElementsByClassName', 'countByClassId', 'countByClassName'];
/** Values that hold no names of the language. */
const OTHER_VALUES = ['settings', 'assetManifest'];
/** Values with a fixed first field, such as model.name. */
const FIXED_VALUES = ['model', 'currentModel', 'metamodel'];

const word = (character: string | undefined): boolean => character !== undefined && /[\p{L}\p{N}_]/u.test(character);

/** True when the text has the name as a whole word. */
export const hasWord = (text: string, name: string): boolean => {
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    if (!word(text[at - 1]) && !word(text[at + name.length])) return true;
  }
  return false;
};

/** The names in the paths and the texts in quotes of a template. Throws when Handlebars cannot read the template. */
function templateNames(template: string): { names: Set<string>; texts: string[] } {
  const names = new Set<string>();
  const texts: string[] = [];

  const visitPath = (path: hbs.AST.PathExpression, scopes: Scope[]): Scope => {
    if (path.data && path.parts[0] !== 'root') return 'element';
    const parts = path.data ? path.parts.slice(1) : path.parts;
    const from = path.data ? 'root' : scopes[Math.max(0, scopes.length - 1 - path.depth)];
    if (parts.length === 0) return from;
    if (from === 'data' || (from === 'root' && DATA_VALUES.includes(parts[0]))) {
      parts.forEach((part, index) => { if (FIELDS_BY_NAME.includes(parts[index - 1])) names.add(part); });
      return 'data';
    }
    if (from === 'root' && OTHER_VALUES.includes(parts[0])) return 'element';
    const fixed = from !== 'root' ? 0 : LISTS.includes(parts[0]) ? 1 : parts.length > 1 && FIXED_VALUES.includes(parts[0]) ? 2 : 0;
    parts.slice(fixed).forEach(part => names.add(part));
    return 'element';
  };
  const visit = (node: hbs.AST.Node, scopes: Scope[]): Scope => {
    if (node.type === 'PathExpression') return visitPath(node as hbs.AST.PathExpression, scopes);
    if (node.type === 'StringLiteral') texts.push((node as hbs.AST.StringLiteral).value);
    if (node.type === 'SubExpression') visitCall(node as hbs.AST.SubExpression, scopes);
    return 'element';
  };
  const visitCall = (call: Pick<hbs.AST.MustacheStatement, 'path' | 'params' | 'hash'>, scopes: Scope[]): Scope => {
    const hash = call.hash?.pairs || [];
    // With arguments, the first name is the helper.
    if (call.params.length + hash.length === 0) return visit(call.path, scopes);
    const [first] = call.params.map(param => visit(param, scopes));
    hash.forEach(pair => visit(pair.value, scopes));
    return first || 'element';
  };
  const walk = (program: hbs.AST.Program | undefined, scopes: Scope[]): void => program?.body.forEach(statement => {
    if (statement.type === 'MustacheStatement') visitCall(statement as hbs.AST.MustacheStatement, scopes);
    if (statement.type !== 'BlockStatement') return;
    const block = statement as hbs.AST.BlockStatement;
    const scope = visitCall(block, scopes);
    const name = (block.path as hbs.AST.PathExpression).original;
    walk(block.program, name === 'if' || name === 'unless' ? scopes : [...scopes, scope]);
    walk(block.inverse, scopes);
  });
  walk(Handlebars.parse(takeRawBlocks(template).source), ['root']);
  return { names, texts };
}

/** The function that says whether a template uses a name. A template that Handlebars cannot read uses each name in its text. */
export function nameFinder(template: string): (name: string) => boolean {
  try {
    const { names, texts } = templateNames(template);
    return name => names.has(name) || texts.some(text => hasWord(text, name));
  } catch {
    return name => hasWord(template, name);
  }
}
