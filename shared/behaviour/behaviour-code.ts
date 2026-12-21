import {
  BEHAVIOUR_ACTIONS,
  BEHAVIOUR_GUARDS,
  BehaviourElement,
  BehaviourNet,
  NetArc,
  NetPlace,
  NetTransition,
} from './behaviour-net';

/**
 * Names for generated code that runs behaviour nets, such as the Java of the
 * Visual Components configuration. Each name is a Java identifier that is not
 * a keyword: a type name for each net, a constant for each place and
 * transition, and a method name for each guard word and action word. Type
 * names are unique among the nets, and constants are unique in their net.
 */

/** The link of a transition that names where each GoTo action goes. */
const GO_TO_LINKS = { GoToPickup: 'pickup', GoToDropoff: 'dropoff', GoToCharger: 'charger' } as const;

export type GoToLink = typeof GO_TO_LINKS[keyof typeof GO_TO_LINKS];

const LINKS = Object.keys(GO_TO_LINKS).map(action => (GO_TO_LINKS as Record<string, GoToLink>)[action]);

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

export interface CodePlace extends NetPlace {
  constant: string;
}

export interface CodeTransition extends NetTransition {
  constant: string;
  /** The model element that each GoTo link of the transition names. */
  links: Partial<Record<GoToLink, CodeLink>>;
}

export interface CodeArc extends NetArc {
  fromConstant: string;
  toConstant: string;
}

export interface CodeNet extends BehaviourNet {
  typeName: string;
  places: CodePlace[];
  transitions: CodeTransition[];
  arcs: CodeArc[];
}

export interface CodeWord {
  /** The word in the model, such as GoToPickup. */
  word: string;
  method: string;
  /** For a GoTo action: the transition link that names where the robot goes. */
  link?: GoToLink;
  /** For a GoTo action: the class that the link points to, in lower camel case, such as conveyor. */
  parameter?: string;
}

export interface BehaviourCode {
  nets: CodeNet[];
  /** The type name of each net, by net ID. */
  typeNames: Record<string, string>;
  /** The guard words that the nets use, in the order of BEHAVIOUR_GUARDS. */
  guards: CodeWord[];
  /** The action words that the nets use, in the order of BEHAVIOUR_ACTIONS. */
  actions: CodeWord[];
}

/** What the names read from a metaclass. */
export interface MetaClassLike {
  name: string;
  id: string;
  references?: Array<{ name: string; target: string }>;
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

/** The class that each GoTo link of a state transition or a net transition points to, by link name. */
function goToLinkClasses(classes: MetaClassLike[]): Partial<Record<GoToLink, string>> {
  const nameById: Record<string, string> = {};
  classes.forEach(metaClass => { nameById[metaClass.id] = metaClass.name; });
  const result: Partial<Record<GoToLink, string>> = {};
  classes.filter(metaClass => metaClass.name === 'StateTransition' || metaClass.name === 'NetTransition')
    .forEach(metaClass => (metaClass.references || []).forEach(reference => {
      const link = LINKS.find(name => name === reference.name);
      if (link && !result[link] && nameById[reference.target]) result[link] = nameById[reference.target];
    }));
  return result;
}

/**
 * Names for the code of the nets. `elements` gives the names of the elements
 * that GoTo links point to, and `classes` the classes of these links.
 */
export function behaviourCode(nets: BehaviourNet[], elements: BehaviourElement[], classes: MetaClassLike[]): BehaviourCode {
  const nameById: Record<string, string> = {};
  elements.forEach(element => { nameById[element.id] = element.name; });
  const linkClasses = goToLinkClasses(classes);
  const types = new Set<string>();
  const typeNames: Record<string, string> = {};

  const codeNets = nets.map((net): CodeNet => {
    const constants = new Set<string>();
    const placeKind = net.source === 'StateMachine' ? 'STATE' : 'PLACE';
    const constantById: Record<string, string> = {};
    const places = net.places.map((place): CodePlace => {
      constantById[place.id] = constant(place.name, placeKind, constants);
      return { ...place, constant: constantById[place.id] };
    });
    const transitions = net.transitions.map((transition): CodeTransition => {
      constantById[transition.id] = constant(transition.name, 'TRANSITION', constants);
      const links: Partial<Record<GoToLink, CodeLink>> = {};
      LINKS.forEach(link => {
        const target = transition[link];
        if (target) links[link] = { id: target, name: nameById[target] || target };
      });
      return { ...transition, constant: constantById[transition.id], links };
    });
    const arcs = net.arcs.map((arc): CodeArc => ({
      ...arc, fromConstant: constantById[arc.from], toConstant: constantById[arc.to],
    }));
    typeNames[net.id] = typeName(net.name, types);
    return { ...net, typeName: typeNames[net.id], places, transitions, arcs };
  });

  const guardsUsed = new Set(nets.flatMap(net => net.transitions.map(transition => transition.guard)));
  const actionsUsed = new Set(nets.flatMap(net => net.transitions.flatMap(transition => transition.actions)));
  const guards = BEHAVIOUR_GUARDS.filter(guard => guard && guardsUsed.has(guard))
    .map(guard => ({ word: guard, method: method(guard, 'is') }));
  const actions = BEHAVIOUR_ACTIONS.filter(action => actionsUsed.has(action)).map((action): CodeWord => {
    const word: CodeWord = { word: action, method: method(action, 'do') };
    const link = (GO_TO_LINKS as Record<string, GoToLink>)[action];
    if (link) {
      word.link = link;
      word.parameter = lowerCamel(linkClasses[link] || link);
    }
    return word;
  });
  return { nets: codeNets, typeNames, guards, actions };
}
