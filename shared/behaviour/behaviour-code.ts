import { netFindings, structureFindings, wordFindings } from './behaviour-analysis';
import {
  BehaviourElement,
  BehaviourLanguage,
  BehaviourNet,
  NetArc,
  NetPlace,
  NetTransition,
  WordList,
  isSharedPlace,
  resourceOf,
  ownerBehaviours,
} from './behaviour-net';
import { Expr, Value, ValueType, canBeTrue, fieldsOf, isCertain, javascriptExpression, pythonExpression, typeOfValue } from './expression';
import { BehaviourRules, RuleVariable, RulesMetamodel, attributeValue, emptyRules, readExpression, ruleFindings, rulesOf } from './rules';
import { dependentFields } from '../system-net/timed-net';

/**
 * What generated code needs to run behaviour nets: names, the rules of the
 * words as Python and JavaScript, and the start values of each owner.
 *
 * `typeName`, `constant` and `method` are Java identifiers that are not
 * keywords: a type name for each net, a constant for each place and
 * transition, and a method name for each guard word and action word. Type
 * names are unique among the nets, and constants are unique in their net.
 *
 * The rule texts read one flat dictionary `owner`. It holds the variables of
 * the owner, and one item `link.attribute` for each value of a linked element
 * that a rule reads, from `CodeTransition.values` or `CodeOwner.linkValues`.
 */

/**
 * The generated code declares its own types with these names, and uses these
 * java.lang and java.util names. A net with one of these names gets the
 * suffix Behaviour.
 */
const RESERVED_TYPE_NAMES = [
  'Actions', 'Arc', 'BehaviourActions', 'Guards', 'Link', 'Net', 'Place', 'Robot', 'RobotBehaviourAgent', 'RobotBehaviours', 'SharedTokens',
  'Transition', 'ArrayList', 'Arrays', 'Collection', 'Collections', 'HashMap', 'IllegalStateException', 'Integer',
  'LinkedHashMap', 'List', 'Map', 'Object', 'Override', 'String', 'System',
];

/** Constants that each generated net class declares or inherits. */
const RESERVED_CONSTANTS = ['ID', 'NO_LIMIT'];

const JAVA_KEYWORDS = [
  'abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const', 'continue', 'default',
  'do', 'double', 'else', 'enum', 'extends', 'false', 'final', 'finally', 'float', 'for', 'goto', 'if', 'implements',
  'import', 'instanceof', 'int', 'interface', 'long', 'native', 'new', 'null', 'package', 'private', 'protected',
  'public', 'return', 'short', 'static', 'strictfp', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws',
  'transient', 'true', 'try', 'void', 'volatile', 'while', '_',
];

/** An interface method with one of these names cannot be implemented, because Object declares it. */
const OBJECT_METHODS = ['clone', 'equals', 'finalize', 'getClass', 'hashCode', 'notify', 'notifyAll', 'toString', 'wait'];

export interface CodeLink {
  id: string;
  name: string;
}

export interface CodePlace extends Omit<NetPlace, 'params'> {
  constant: string;
  /** The model element that each parameter link of the place names, by link name. */
  params: Record<string, CodeLink>;
  /** For a shared place: the ID of its resource in `BehaviourCode.resources`. */
  resource?: string;
}

export interface CodeTransition extends Omit<NetTransition, 'params'> {
  constant: string;
  /** The model element that each parameter link of the transition names, by link name. */
  params: Record<string, CodeLink>;
  /** The values that the rules of its words read from the elements in `params`, by `link.attribute`. */
  values: Record<string, Value>;
}

export interface CodeArc extends NetArc {
  fromConstant: string;
  toConstant: string;
}

export interface CodeNet extends Omit<BehaviourNet, 'places' | 'transitions' | 'arcs'> {
  typeName: string;
  places: CodePlace[];
  transitions: CodeTransition[];
  arcs: CodeArc[];
}

export interface CodeWord {
  /** The word in the model, such as GoToPickup. */
  word: string;
  method: string;
  /**
   * A name for the function that a user writes for the word: check_ or do_, and the word in snake case with the letters of
   * its own alphabet. Words that have no letters, or that give the same name, also get a code, so no name depends on the order of the words.
   */
  hook: string;
}

export interface CodeGuard extends CodeWord {
  /** The condition as the user wrote it. */
  condition?: string;
  python?: string;
  javascript?: string;
  /** The seconds that the owner must be in the state before. */
  after?: string;
  afterPython?: string;
  afterJavascript?: string;
  /** The seconds after which a run with a simulated clock expects the event. */
  expected?: string;
  expectedPython?: string;
  expectedJavascript?: string;
  /** The word comes from outside: it has no condition and no time. */
  event?: true;
  /** The condition reads a sensor variable, or a variable that gets its value from one. */
  sensor?: true;
  /** The sensor variables that the condition or the time needs, also through other variables. */
  sensors?: string[];
  /** For a sensor condition, in a run without devices: true when some sensor values can make the condition true. */
  possiblePython?: string;
  possibleJavascript?: string;
  /** For a sensor condition: true when each sensor value makes the condition true, so a run does not wait the expected time. */
  certainPython?: string;
  certainJavascript?: string;
  /** Code cannot calculate the rule, for example because it needs routes. The user must write the function. */
  manual?: true;
}

export interface CodeAssignment {
  variable: string;
  text: string;
  /** Not set when code cannot calculate the value. */
  python?: string;
  javascript?: string;
}

export interface CodeAction extends CodeWord {
  /** The new values. All of them read the values before the action. */
  set: CodeAssignment[];
  seconds?: string;
  secondsPython?: string;
  secondsJavascript?: string;
  /** The owner goes to the element that the link names, else to the nearest element of the classes. The user writes the movement. */
  goTo?: { link: string; classes: string[] };
  leave?: true;
}

export interface CodeVariable extends RuleVariable {
  type: ValueType;
  /** For a variable with a source: a snake case name for the function that reads it from the real world. */
  hook?: string;
  /** The start value of each owner, by owner ID. */
  start: Record<string, Value>;
}

export interface CodeOwner {
  id: string;
  name: string;
  className: string;
  netId: string;
  /** The element that each link of the owner names, by link name. */
  links: Record<string, CodeLink>;
  /** The start value of each variable, by variable name. */
  values: Record<string, Value>;
  /** The values that rules read from the elements in `links`, by `link.attribute`. */
  linkValues: Record<string, Value>;
}

/**
 * Tokens that owners share. A place that several nets use is one resource, and
 * so are shared places of different nets that link to the same element.
 */
export interface CodeResource {
  id: string;
  name: string;
  tokens: number;
  capacity: number | null;
}

/** A parameter link of the transitions, states or places of the language. */
export interface CodeParameter {
  /** The name of the link, such as pickup. */
  name: string;
  /** The class that the link points to, such as Conveyor. */
  className: string;
  /** The class name in lower camel case, such as conveyor. */
  variable: string;
}

export interface BehaviourCode {
  nets: CodeNet[];
  /** The type name of each net, by net ID. */
  typeNames: Record<string, string>;
  /** The guard words that the nets use, in the order of the language's guard words. */
  guards: CodeGuard[];
  /** The action words that the nets use, in the order of the language's action words. */
  actions: CodeAction[];
  /** The parameter links of the language, by link name. */
  parameters: Record<string, CodeParameter>;
  /** The variables of the rules. */
  variables: CodeVariable[];
  /** The owners that follow a net, ordered by ID. */
  owners: CodeOwner[];
  resources: CodeResource[];
  /** What the code cannot do as the model or the rules say, in words for the user. */
  problems: string[];
}

const words = (text: string): string[] => text
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  .split(/[^A-Za-z0-9]+/)
  .filter(Boolean);

const capitalized = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

const lowerCamel = (text: string): string => words(text)
  .map((word, index) => (index === 0 ? word.toLowerCase() : capitalized(word)))
  .join('');

const unique = (base: string, taken: Set<string>, separator: string): string => {
  let name = base;
  for (let count = 2; taken.has(name); count++) name = `${base}${separator}${count}`;
  taken.add(name);
  return name;
};

const typeName = (name: string, taken: Set<string>): string => {
  let base = words(name).map(capitalized).join('') || 'Behaviour';
  if (/^\d/.test(base)) base = `Behaviour${base}`;
  if (RESERVED_TYPE_NAMES.indexOf(base) >= 0) base = `${base}Behaviour`;
  return unique(base, taken, '');
};

const constant = (name: string, kind: string, taken: Set<string>): string => {
  let base = words(name).map(word => word.toUpperCase()).join('_') || kind;
  if (/^\d/.test(base)) base = `${kind}_${base}`;
  if (RESERVED_CONSTANTS.indexOf(base) >= 0) base = `${base}_${kind}`;
  return unique(base, taken, '_');
};

const method = (word: string, prefix: string): string => {
  const name = lowerCamel(word);
  return !name || /^\d/.test(name) || JAVA_KEYWORDS.indexOf(name) >= 0 || OBJECT_METHODS.indexOf(name) >= 0
    ? lowerCamel(`${prefix} ${word}`)
    : name;
};

const NOT_IN_NAME = new RegExp('[^\\p{L}\\p{M}\\p{Nd}]+', 'u');

/** The letters and digits of a text in snake case, without the accents of Latin letters. Empty when it has none. */
const snake = (text: string): string => text.normalize('NFKD')
  .replace(/([A-Za-z])[\u0300-\u036f]+/g, '$1')
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  .split(NOT_IN_NAME)
  .filter(Boolean)
  .map(word => word.toLowerCase())
  .join('_')
  // Python reads each name in this form.
  .normalize('NFKC');

const shortHash = (text: string): string => {
  let value = 5381;
  for (let i = 0; i < text.length; i++) value = ((value * 33) ^ text.charCodeAt(i)) >>> 0;
  return value.toString(36);
};

/** The hook name of each word. */
const hookNames = (prefix: string, all: string[]): Record<string, string> => {
  const different = all.filter((word, index) => word !== '' && all.indexOf(word) === index);
  const result: Record<string, string> = {};
  different.forEach(word => {
    const name = snake(word);
    const alone = name !== '' && different.filter(other => snake(other) === name).length === 1;
    result[word] = [prefix, name || 'word', ...(alone ? [] : [shortHash(word)])].join('_');
  });
  return result;
};

/** The parameter links of the classes that are or extend a library transition, state or place, by link name. */
function codeParameters(language: BehaviourLanguage): Record<string, CodeParameter> {
  const result: Record<string, CodeParameter> = {};
  const linked = (classId: string) => (language.roles[classId] || [])
    .some(role => ['Transition', 'NetTransition', 'State', 'Place'].indexOf(role) >= 0);
  Object.keys(language.parameters).filter(linked).forEach(classId => {
    language.parameters[classId].forEach(reference => {
      const className = language.classNames[reference.target];
      if (result[reference.name] || !className) return;
      result[reference.name] = { name: reference.name, className, variable: lowerCamel(className) };
    });
  });
  return result;
}

/** The words that the nets use: in the order of the language's words, otherwise in the order of first use. */
const usedWords = (list: WordList, used: string[]): string[] => {
  const unique = used.filter((word, index) => word !== '' && used.indexOf(word) === index);
  return list.words ? list.words.filter(word => unique.indexOf(word) >= 0) : unique;
};

const own = <T>(record: Record<string, T>, key: string): T | undefined => (
  Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined
);
const filled = (text: string | undefined): text is string => text !== undefined && text.trim() !== '';
const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === '';

/** The resources that the shared places stand for, and the resource ID of each shared place, as the system net joins them. */
function sharedResources(nets: BehaviourNet[], problems: string[]) {
  const resources: CodeResource[] = [];
  const byPlace: Record<string, string> = {};
  nets.forEach(net => {
    net.places.filter(isSharedPlace).forEach(place => {
      const id = resourceOf(place, net);
      byPlace[place.id] = id;
      const same = resources.find(resource => resource.id === id);
      if (!same) resources.push({ id, name: place.name, tokens: place.initialTokens, capacity: place.capacity });
      else if (same.tokens !== place.initialTokens || same.capacity !== place.capacity) {
        problems.push(`Place "${place.name}" of behaviour "${net.name}" and a place of another behaviour stand for the same element,`
          + ' but their InitialTokens or Capacity differ. The code uses the numbers of the first one.');
      }
    });
  });
  return { resources, byPlace };
}

/** The start value of a variable, as the check reads it. */
function startValue(variable: RuleVariable, owner: BehaviourElement, problems: string[]): Value {
  const value = filled(variable.attribute) ? owner.attributes[variable.attribute] : undefined;
  if (isEmpty(value)) return variable.default;
  if (typeof variable.default === 'string') return String(value);
  if (typeof variable.default === 'boolean') return value === true || value === 'true';
  if (Number.isFinite(Number(value))) return Number(value);
  problems.push(`${variable.attribute} of "${owner.name}" is not a number, so the code uses ${variable.default}.`);
  return variable.default;
}

/** The rules of the language. Never throws: a rule that code cannot use becomes a problem. */
function readRules(metamodel: RulesMetamodel, problems: string[]): { rules: BehaviourRules; wrong: string[] } {
  try {
    const rules = rulesOf(metamodel);
    const findings = ruleFindings(metamodel, rules);
    findings.forEach(finding => problems.push(`Rule ${finding.path}: ${finding.message}`));
    return { rules, wrong: findings.map(finding => finding.path) };
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
    return { rules: emptyRules(), wrong: [] };
  }
}

/**
 * The code of the nets. `elements` gives the elements that links point to and
 * the owners, `language` the words and the classes of the links, and
 * `metamodel` the behaviour rules. Broken rules never throw: they are in
 * `problems`, and their words have no Python or JavaScript.
 */
export function behaviourCode(
  nets: BehaviourNet[], elements: BehaviourElement[], language: BehaviourLanguage, metamodel: RulesMetamodel = { classes: [] }
): BehaviourCode {
  const problems: string[] = [];
  const elementById: Record<string, BehaviourElement> = {};
  elements.forEach(element => { elementById[element.id] = element; });
  const links = (params: Record<string, string> | undefined): Record<string, CodeLink> => {
    const result: Record<string, CodeLink> = {};
    Object.keys(params || {}).forEach(name => {
      const target = (params as Record<string, string>)[name];
      result[name] = { id: target, name: elementById[target] ? elementById[target].name : target };
    });
    return result;
  };
  const { rules, wrong } = readRules(metamodel, problems);
  const variables = rules.variables.filter((variable, index, all) => all.findIndex(other => other.name === variable.name) === index);
  const { resources, byPlace } = sharedResources(nets, problems);

  const netIds = nets.map(net => net.id);
  const { netIdByOwner } = ownerBehaviours(elements);
  const owners = Object.keys(netIdByOwner).filter(id => netIds.indexOf(netIdByOwner[id]) >= 0).sort().map((id): CodeOwner => {
    const element = elementById[id];
    const values: Record<string, Value> = {};
    variables.forEach(variable => { values[variable.name] = startValue(variable, element, problems); });
    return { id, name: element.name, className: element.className, netId: netIdByOwner[id], links: links(element.params), values, linkValues: {} };
  });
  if (owners.length > 0) {
    [
      ...[...structureFindings(elements), ...wordFindings(elements, language)].filter(finding => finding.severity === 'error'),
      ...nets.flatMap(net => netFindings(net, 1, 1)).filter(finding => finding.location === 'behaviourAnalysis.cannotRun'),
    ].forEach(finding => problems.push(finding.message));
  }

  /** The rules that read a value that the model does not give. */
  const missing: string[] = [];
  /** The value of `link.attribute`, or undefined when the model does not give it. The first miss of a rule becomes a problem. */
  const linkedValue = (rule: string, field: string, target: string | undefined, from: string): Value | undefined => {
    const dot = field.indexOf('.');
    const attribute = field.slice(dot + 1);
    const element = target === undefined ? undefined : elementById[target];
    const value = element ? attributeValue(metamodel, element.classId, attribute, element.attributes[attribute]) : undefined;
    if (value !== undefined && !Number.isNaN(value)) return value;
    if (missing.indexOf(rule) < 0) {
      missing.push(rule);
      problems.push(`Rule ${rule}: ` + (!element
        ? `"${from}" has no element in the link "${field.slice(0, dot)}", but the rule reads "${field}".`
        : `"${element.name}" has no ${value === undefined ? 'value' : 'number'} for "${attribute}", but the rule reads "${field}".`));
    }
    return undefined;
  };

  /** Each rule that code can calculate, by path. */
  const expressions: Record<string, Expr> = {};
  const read = (path: string, text: string | undefined) => {
    if (!filled(text) || wrong.indexOf(path) >= 0) return;
    const expr = readExpression(text);
    // Generated code has no routes, so it does not know where an owner is.
    if (fieldsOf(expr).every(field => field !== 'at' && field !== 'goal')) expressions[path] = expr;
  };
  const parsed = (path: string, set: Record<string, string> = {}): Record<string, Expr> => {
    const result: Record<string, Expr> = {};
    Object.keys(set).filter(name => filled(set[name]) && wrong.indexOf(`${path}.${name}`) < 0)
      .forEach(name => { result[name] = readExpression(set[name]); });
    return result;
  };
  const changes = [
    ...Object.keys(rules.actions).map(word => parsed(`actions.${word}.set`, rules.actions[word].set)),
    parsed('movement.onMove', rules.movement && rules.movement.onMove),
  ];
  const sensors = variables.filter(variable => variable.source === 'sensor').map(variable => variable.name);
  /** The variables that a sensor gives, and those that get a value from them. */
  const sensed = dependentFields(changes, sensors);
  const allTransitions = nets.flatMap(net => net.transitions);
  const guardWords = usedWords(language.guards, allTransitions.map(transition => transition.guard));
  const actionWords = usedWords(language.actions, allTransitions.flatMap(transition => transition.actions));
  /** The paths of the rules that code reads for each word. */
  const guardPaths = (word: string) => ['condition', 'after', 'expected'].map(part => `guards.${word}.${part}`);
  const actionPaths: Record<string, string[]> = {};
  guardWords.forEach(word => {
    const { condition, after, expected } = own(rules.guards, word) || {};
    const [conditionPath, afterPath, expectedPath] = guardPaths(word);
    read(conditionPath, condition);
    read(afterPath, after);
    read(expectedPath, expected);
  });
  actionWords.forEach(word => {
    const { set = {}, seconds } = own(rules.actions, word) || {};
    read(`actions.${word}.seconds`, seconds);
    Object.keys(set).forEach(name => read(`actions.${word}.set.${name}`, set[name]));
    actionPaths[word] = [`actions.${word}.seconds`, ...Object.keys(set).map(name => `actions.${word}.set.${name}`)];
  });

  /** The values that the rules of a transition read from linked elements: its own link first, else the link of each owner. */
  const transitionValues = (net: BehaviourNet, transition: NetTransition): Record<string, Value> => {
    const users = owners.filter(owner => owner.netId === net.id);
    const values: Record<string, Value> = {};
    [...guardPaths(transition.guard), ...transition.actions.flatMap(word => own(actionPaths, word) || [])].forEach(path => {
      const expr = own(expressions, path);
      if (expr === undefined) return;
      fieldsOf(expr).filter(field => field.indexOf('.') >= 0).forEach(field => {
        const link = field.slice(0, field.indexOf('.'));
        const target = transition.params ? own(transition.params, link) : undefined;
        if (target !== undefined || !users.some(owner => own(owner.links, link) !== undefined)) {
          const value = linkedValue(path, field, target, transition.name);
          if (value !== undefined) values[field] = value;
          return;
        }
        users.forEach(owner => {
          const ownerLink = own(owner.links, link);
          const value = linkedValue(path, field, ownerLink && ownerLink.id, owner.name);
          if (value !== undefined) owner.linkValues[field] = value;
        });
      });
    });
    return values;
  };

  const types = new Set<string>();
  const typeNames: Record<string, string> = {};
  const codeNets = nets.map((net): CodeNet => {
    const constants = new Set<string>();
    const placeKind = net.source === 'StateMachine' ? 'STATE' : 'PLACE';
    const constantById: Record<string, string> = {};
    const places = net.places.map((place): CodePlace => {
      constantById[place.id] = constant(place.name, placeKind, constants);
      return {
        ...place, constant: constantById[place.id], params: links(place.params),
        ...(isSharedPlace(place) && { resource: byPlace[place.id] }),
      };
    });
    const transitions = net.transitions.map((transition): CodeTransition => {
      constantById[transition.id] = constant(transition.name, 'TRANSITION', constants);
      return {
        ...transition, constant: constantById[transition.id], params: links(transition.params), values: transitionValues(net, transition),
      };
    });
    const arcs = net.arcs.map((arc): CodeArc => ({
      ...arc, fromConstant: constantById[arc.from], toConstant: constantById[arc.to],
    }));
    typeNames[net.id] = typeName(net.name, types);
    return { ...net, typeName: typeNames[net.id], places, transitions, arcs };
  });

  const codeOf = (path: string): { python: string; javascript: string } | undefined => {
    const expr = own(expressions, path);
    return expr === undefined || missing.indexOf(path) >= 0
      ? undefined
      : { python: pythonExpression(expr), javascript: javascriptExpression(expr) };
  };
  const guardHooks = hookNames('check', [...(language.guards.words || []), ...guardWords]);
  const guards = guardWords.map((word): CodeGuard => {
    const { condition, after, expected } = own(rules.guards, word) || {};
    const [conditionPath, afterPath, expectedPath] = guardPaths(word);
    const conditionCode = codeOf(conditionPath), afterCode = codeOf(afterPath), expectedCode = codeOf(expectedPath);
    const conditionExpr = own(expressions, conditionPath);
    const sensor = conditionExpr !== undefined && fieldsOf(conditionExpr).some(field => sensed.has(field));
    const readFields = [conditionPath, afterPath].flatMap(path => {
      const expr = own(expressions, path);
      return expr === undefined ? [] : fieldsOf(expr);
    });
    const needed = sensors.filter(name => {
      const given = dependentFields(changes, [name]);
      return readFields.some(field => given.has(field));
    });
    return {
      word,
      method: method(word, 'is'),
      hook: guardHooks[word],
      ...(filled(condition) && { condition, ...conditionCode }),
      ...(filled(after) && { after, ...(afterCode && { afterPython: afterCode.python, afterJavascript: afterCode.javascript }) }),
      ...(filled(expected) && {
        expected, ...(expectedCode && { expectedPython: expectedCode.python, expectedJavascript: expectedCode.javascript }),
      }),
      ...(!filled(condition) && !filled(after) && { event: true as const }),
      ...(sensor && { sensor: true as const }),
      ...(needed.length > 0 && { sensors: needed }),
      ...(sensor && conditionCode && {
        possiblePython: pythonExpression(canBeTrue(conditionExpr!, sensed)), possibleJavascript: javascriptExpression(canBeTrue(conditionExpr!, sensed)),
        certainPython: pythonExpression(isCertain(conditionExpr!, sensed)), certainJavascript: javascriptExpression(isCertain(conditionExpr!, sensed)),
      }),
      ...(((filled(condition) && !conditionCode) || (filled(after) && !afterCode)) && { manual: true as const }),
    };
  });
  const actionHooks = hookNames('do', [...(language.actions.words || []), ...actionWords]);
  const actions = actionWords.map((word): CodeAction => {
    const { set = {}, seconds, goTo, leave } = own(rules.actions, word) || {};
    const secondsCode = codeOf(`actions.${word}.seconds`);
    return {
      word,
      method: method(word, 'do'),
      hook: actionHooks[word],
      set: Object.keys(set).map(variable => ({ variable, text: set[variable], ...codeOf(`actions.${word}.set.${variable}`) })),
      ...(filled(seconds) && {
        seconds, ...(secondsCode && { secondsPython: secondsCode.python, secondsJavascript: secondsCode.javascript }),
      }),
      ...(goTo && { goTo }),
      ...(leave && { leave: true as const }),
    };
  });
  const variableHooks = hookNames('read', variables.map(variable => variable.name));
  const codeVariables = variables.map((variable): CodeVariable => {
    const start: Record<string, Value> = {};
    owners.forEach(owner => { start[owner.id] = owner.values[variable.name]; });
    return { ...variable, type: typeOfValue(variable.default), ...(variable.source && { hook: variableHooks[variable.name] }), start };
  });
  return {
    nets: codeNets, typeNames, guards, actions, parameters: codeParameters(language), variables: codeVariables, owners, resources, problems,
  };
}
