import {
  BehaviourElement,
  BehaviourLanguage,
  BehaviourNet,
  NetArc,
  NetPlace,
  NetTransition,
  WordList,
} from './behaviour-net';

/**
 * Names for generated code that runs behaviour nets, such as the Java of the
 * Visual Components configuration. Each name is a Java identifier that is not
 * a keyword: a type name for each net, a constant for each place and
 * transition, and a method name for each guard word and action word. Type
 * names are unique among the nets, and constants are unique in their net.
 */

/**
 * The generated code declares its own types with these names, and uses these
 * java.lang and java.util names. A net with one of these names gets the
 * suffix Behaviour.
 */
const RESERVED_TYPE_NAMES = [
  'Actions', 'Arc', 'BehaviourActions', 'Guards', 'Link', 'Net', 'Place', 'Robot', 'RobotBehaviourAgent', 'RobotBehaviours',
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
}

export interface CodeTransition extends Omit<NetTransition, 'params'> {
  constant: string;
  /** The model element that each parameter link of the transition names, by link name. */
  params: Record<string, CodeLink>;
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
  guards: CodeWord[];
  /** The action words that the nets use, in the order of the language's action words. */
  actions: CodeWord[];
  /** The parameter links of the language, by link name. */
  parameters: Record<string, CodeParameter>;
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

/**
 * Names for the code of the nets. `elements` gives the names of the elements
 * that parameter links point to, and `language` the words and the classes of
 * the links.
 */
export function behaviourCode(nets: BehaviourNet[], elements: BehaviourElement[], language: BehaviourLanguage): BehaviourCode {
  const nameById: Record<string, string> = {};
  elements.forEach(element => { nameById[element.id] = element.name; });
  const links = (params: Record<string, string> | undefined): Record<string, CodeLink> => {
    const result: Record<string, CodeLink> = {};
    Object.keys(params || {}).forEach(name => {
      const target = (params as Record<string, string>)[name];
      result[name] = { id: target, name: nameById[target] || target };
    });
    return result;
  };
  const types = new Set<string>();
  const typeNames: Record<string, string> = {};

  const codeNets = nets.map((net): CodeNet => {
    const constants = new Set<string>();
    const placeKind = net.source === 'StateMachine' ? 'STATE' : 'PLACE';
    const constantById: Record<string, string> = {};
    const places = net.places.map((place): CodePlace => {
      constantById[place.id] = constant(place.name, placeKind, constants);
      return { ...place, constant: constantById[place.id], params: links(place.params) };
    });
    const transitions = net.transitions.map((transition): CodeTransition => {
      constantById[transition.id] = constant(transition.name, 'TRANSITION', constants);
      return { ...transition, constant: constantById[transition.id], params: links(transition.params) };
    });
    const arcs = net.arcs.map((arc): CodeArc => ({
      ...arc, fromConstant: constantById[arc.from], toConstant: constantById[arc.to],
    }));
    typeNames[net.id] = typeName(net.name, types);
    return { ...net, typeName: typeNames[net.id], places, transitions, arcs };
  });

  const allTransitions = nets.flatMap(net => net.transitions);
  const guards = usedWords(language.guards, allTransitions.map(transition => transition.guard))
    .map(guard => ({ word: guard, method: method(guard, 'is') }));
  const actions = usedWords(language.actions, allTransitions.flatMap(transition => transition.actions))
    .map(action => ({ word: action, method: method(action, 'do') }));
  return { nets: codeNets, typeNames, guards, actions, parameters: codeParameters(language) };
}
