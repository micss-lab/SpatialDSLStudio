// This folder is mirrored in shared/behaviour/ (server pipelines) and
// frontend/src/services/behaviour/ (the browser cannot import shared/). A
// backend parity test keeps the two copies identical.
import { getLibrary, importsOf } from '../libraries';

/**
 * Behaviour as a Petri net.
 *
 * A language gives its elements a behaviour when its metamodel imports the
 * built-in Behaviour library. Studio finds the behaviour elements of a model
 * by the library class that their class is or extends, never by class name.
 * An element of a class that extends BehaviourOwner follows a state machine
 * or a Petri net. Both become one `BehaviourNet`: runtimes run only nets, and
 * the checks before a run read only nets.
 *
 * Each owner that uses a net is one token. The owner tokens start in the
 * place with `robotStart`. A place that is `shared` or has `initialTokens`
 * above 0 holds shared tokens, such as free chargers or waiting messages. Owners that use the same net share these
 * tokens.
 */

/** The name of the Behaviour library in metamodel imports. */
export const BEHAVIOUR_LIBRARY = 'spatialdsl.behaviour';

/** A class of the Behaviour library. */
export type BehaviourRole =
  | 'BehaviourOwner'
  | 'Behaviour'
  | 'StateMachine'
  | 'State'
  | 'Transition'
  | 'PetriNet'
  | 'Place'
  | 'NetTransition'
  | 'Arc';

export interface NetPlace {
  /** The model element ID of the place, or of the state it comes from. */
  id: string;
  name: string;
  /**
   * Each owner that uses the net starts with its token here. The name is the
   * field name of the layout that the robot brain reads.
   */
  robotStart: boolean;
  initialTokens: number;
  /** The most tokens the place can hold; null when there is no limit. */
  capacity: number | null;
  /** Set for a place marked as shared: it holds shared tokens, also when it starts empty, such as a message queue. */
  shared?: true;
  /** The element that each parameter link of the place names, by link name. Only set when there is one. */
  params?: Record<string, string>;
}

export interface NetTransition {
  /** The model element ID of the net transition or the state transition. */
  id: string;
  name: string;
  /** A guard word of the language; other words are kept so that a check can name them. */
  guard: string;
  /** Action words of the language in the order the owner runs them; other words are kept. */
  actions: string[];
  /** The element that each parameter link of the transition names, by link name. Only set when there is one. */
  params?: Record<string, string>;
}

export interface NetArc {
  /** The model element ID of the arc. Arcs made from a state transition have none. */
  id?: string;
  /** A place ID and a transition ID, in the direction the tokens move. */
  from: string;
  to: string;
  weight: number;
}

export interface BehaviourNet {
  /** The model element ID of the state machine or the Petri net. */
  id: string;
  name: string;
  source: 'StateMachine' | 'PetriNet';
  places: NetPlace[];
  transitions: NetTransition[];
  arcs: NetArc[];
}

/** What the behaviour code reads from a reference of a metaclass. */
export interface MetaReferenceLike {
  id: string;
  name: string;
  target: string;
}

/** What the behaviour code reads from a metaclass. */
export interface MetaClassLike {
  id: string;
  name: string;
  superTypes?: string[];
  references?: MetaReferenceLike[];
}

/** What the behaviour code reads from an enumeration. */
export interface MetaEnumLike {
  id: string;
  name: string;
  literals?: Array<{ name: string }>;
}

/** What the behaviour code reads from a metamodel, with or without the library classes merged in. */
export interface BehaviourMetamodel {
  classes: MetaClassLike[];
  enums?: MetaEnumLike[];
  imports?: unknown;
}

/** An import setting of the Behaviour library that names the enumeration of the language's words. */
export type WordSetting = 'guardWords' | 'actionWords';

export interface WordList {
  setting: WordSetting;
  /** What the library says the setting names, such as "The enumeration that lists the guard words of this language". */
  description?: string;
  /** The words, in the order of the enumeration. Not set when any word is accepted. */
  words?: string[];
  /** The name of the enumeration that the setting names. */
  enumName?: string;
  /** The value of a setting that names no enumeration of the metamodel. */
  unknownEnum?: string;
}

/** How a metamodel uses the Behaviour library. */
export interface BehaviourLanguage {
  /** True when the metamodel imports a version of the Behaviour library that Studio has. */
  importsLibrary: boolean;
  /** The library classes that each class is or extends, by class ID. */
  roles: Record<string, BehaviourRole[]>;
  classNames: Record<string, string>;
  /** The references of each class and its supertypes that the library does not declare, by class ID. */
  parameters: Record<string, MetaReferenceLike[]>;
  guards: WordList;
  actions: WordList;
}

/** What the translation reads from a model element. */
export interface BehaviourElement {
  id: string;
  name: string;
  classId: string;
  className: string;
  /** The library classes that the class of the element is or extends. */
  roles: BehaviourRole[];
  attributes: Record<string, unknown>;
  references: Record<string, unknown>;
  /** The element that each parameter link names, by link name. */
  params: Record<string, string>;
}

export interface ModelElementLike {
  id: string;
  name?: string;
  modelElementId: string;
  style?: Record<string, unknown>;
  references?: Record<string, unknown>;
}

export interface OwnerBehaviours {
  /** The nets that owners use, ordered by ID. */
  nets: BehaviourNet[];
  /** The net ID of each owner that has a behaviour, by owner element ID. */
  netIdByOwner: Record<string, string>;
}

export interface ModelBehaviour {
  net: BehaviourNet;
  /** The number of owners that use the behaviour, at least 1. */
  owners: number;
}

/** The words of an Action value, such as `Pick, GoToDropoff`. */
export function parseActions(value: unknown): string[] {
  return String(value ?? '').split(',').map(word => word.trim()).filter(Boolean);
}

/** True when a place holds shared tokens and not owners. */
export const isSharedPlace = (place: NetPlace): boolean => place.shared === true || place.initialTokens > 0;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const count = (value: unknown, fallback: number): number => {
  if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const capacityOf = (value: unknown): number | null => {
  const capacity = count(value, NaN);
  return Number.isFinite(capacity) ? capacity : null;
};

const ids = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

/** The element ID of a single reference value. */
export const single = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);

/** True when the class of the element is or extends the library class. */
export const hasRole = (element: BehaviourElement, role: BehaviourRole): boolean => element.roles.indexOf(role) >= 0;

export const isBehaviour = (element: BehaviourElement): boolean => (
  hasRole(element, 'StateMachine') || hasRole(element, 'PetriNet')
);

export const isTransition = (element: BehaviourElement): boolean => (
  hasRole(element, 'Transition') || hasRole(element, 'NetTransition')
);

const wordList = (
  setting: WordSetting,
  library: ReturnType<typeof getLibrary>,
  settings: Record<string, string> | undefined,
  enums: MetaEnumLike[]
): WordList => {
  const declared = ((library && library.settings) || []).find(candidate => candidate.key === setting);
  const list: WordList = declared ? { setting, description: declared.description } : { setting };
  const enumId = settings ? settings[setting] : undefined;
  if (!enumId) return list;
  const found = enums.find(candidate => candidate.id === enumId);
  if (!found) return { ...list, unknownEnum: enumId };
  return { ...list, enumName: found.name, words: (found.literals || []).map(literal => literal.name) };
};

/** How the metamodel uses the Behaviour library: the library classes of each class, its parameters and its words. */
export function behaviourLanguage(metamodel: BehaviourMetamodel): BehaviourLanguage {
  const entry = importsOf(metamodel).find(candidate => candidate.library === BEHAVIOUR_LIBRARY);
  const library = entry ? getLibrary(entry.library, entry.version) : undefined;
  const libraryClasses: MetaClassLike[] = library ? library.classes : [];
  const classes: Record<string, MetaClassLike> = {};
  [...libraryClasses, ...metamodel.classes].forEach(metaClass => { classes[metaClass.id] = metaClass; });
  const libraryRoles: Record<string, BehaviourRole> = {};
  const libraryReferences: Record<string, boolean> = {};
  libraryClasses.forEach(metaClass => {
    libraryRoles[metaClass.id] = metaClass.name as BehaviourRole;
    (metaClass.references || []).forEach(reference => { libraryReferences[reference.id] = true; });
  });

  const lineOf = (classId: string): string[] => {
    const line: string[] = [];
    const visit = (id: string) => {
      if (line.indexOf(id) >= 0 || !classes[id]) return;
      line.push(id);
      (classes[id].superTypes || []).forEach(visit);
    };
    visit(classId);
    return line;
  };

  const roles: Record<string, BehaviourRole[]> = {};
  const classNames: Record<string, string> = {};
  const parameters: Record<string, MetaReferenceLike[]> = {};
  Object.keys(classes).forEach(classId => {
    const line = lineOf(classId);
    classNames[classId] = classes[classId].name;
    roles[classId] = line.filter(id => libraryRoles[id] !== undefined).map(id => libraryRoles[id]);
    const names: Record<string, boolean> = {};
    parameters[classId] = line
      .flatMap(id => classes[id].references || [])
      .filter(reference => {
        if (libraryReferences[reference.id] || names[reference.name]) return false;
        names[reference.name] = true;
        return true;
      });
  });
  const settings = entry ? entry.settings : undefined;
  const enums = metamodel.enums || [];
  return {
    importsLibrary: library !== undefined,
    roles,
    classNames,
    parameters,
    guards: wordList('guardWords', library, settings, enums),
    actions: wordList('actionWords', library, settings, enums),
  };
}

/** The elements of a model as the translation reads them. */
export function behaviourElements(elements: ModelElementLike[], language: BehaviourLanguage): BehaviourElement[] {
  return elements.map(element => {
    const attributes = element.style || {};
    const references = element.references || {};
    const params: Record<string, string> = {};
    (language.parameters[element.modelElementId] || []).forEach(reference => {
      const target = single(references[reference.name]);
      if (target) params[reference.name] = target;
    });
    return {
      id: element.id,
      name: text(attributes.name) || element.name || element.id,
      classId: element.modelElementId,
      className: language.classNames[element.modelElementId] || element.modelElementId,
      roles: language.roles[element.modelElementId] || [],
      attributes,
      references,
      params,
    };
  });
}

const withParams = <T extends NetPlace | NetTransition>(element: BehaviourElement, item: T): T => (
  Object.keys(element.params).length > 0 ? { ...item, params: { ...element.params } } : item
);

const transitionOf = (element: BehaviourElement): NetTransition => withParams(element, {
  id: element.id,
  name: element.name,
  guard: text(element.attributes.Guard).trim(),
  actions: parseActions(element.attributes.Action),
});

/** Finds the elements that a reference value names and whose class is or extends the library class. */
export const lookup = (elements: BehaviourElement[]) => {
  const byId: Record<string, BehaviourElement> = {};
  elements.forEach(element => { byId[element.id] = element; });
  return (refs: unknown, role: BehaviourRole) => ids(refs)
    .map(id => byId[id])
    .filter((element): element is BehaviourElement => Boolean(element) && hasRole(element, role));
};

/** One place per state, one net transition per state transition, and one owner token. */
export function stateMachineToNet(machine: BehaviourElement, elements: BehaviourElement[]): BehaviourNet {
  const find = lookup(elements);
  const states = find(machine.references.states, 'State');
  const stateIds = states.map(state => state.id);
  const transitions = find(machine.references.transitions, 'Transition');
  return {
    id: machine.id,
    name: machine.name,
    source: 'StateMachine',
    places: states.map(state => withParams(state, {
      id: state.id,
      name: state.name,
      robotStart: state.attributes.Initial === true,
      initialTokens: 0,
      capacity: null,
    })),
    transitions: transitions.map(transitionOf),
    arcs: transitions.flatMap(transition => {
      const source = single(transition.references.source);
      const target = single(transition.references.target);
      return [
        ...(source && stateIds.indexOf(source) >= 0 ? [{ from: source, to: transition.id, weight: 1 }] : []),
        ...(target && stateIds.indexOf(target) >= 0 ? [{ from: transition.id, to: target, weight: 1 }] : []),
      ];
    }),
  };
}

/**
 * The places of a Petri net are the places that it contains, and each shared
 * place of another net that one of its arcs names, such as a queue between two nets.
 */
export function petriNetToNet(net: BehaviourElement, elements: BehaviourElement[]): BehaviourNet {
  const find = lookup(elements);
  const arcElements = find(net.references.arcs, 'Arc');
  const own = find(net.references.places, 'Place');
  const outer = find(arcElements.flatMap(arc => [arc.references.fromPlace, arc.references.toPlace]), 'Place')
    .filter((place, index, all) => all.indexOf(place) === index && own.indexOf(place) < 0
      && (place.attributes.Shared === true || count(place.attributes.InitialTokens, 0) > 0));
  const places = [...own, ...outer];
  const transitions = find(net.references.transitions, 'NetTransition');
  const placeIds = places.map(place => place.id);
  const transitionIds = transitions.map(transition => transition.id);
  const arcs: NetArc[] = [];
  arcElements.forEach(arc => {
    const weight = count(arc.attributes.Weight, 1);
    const fromPlace = single(arc.references.fromPlace);
    const toTransition = single(arc.references.toTransition);
    const fromTransition = single(arc.references.fromTransition);
    const toPlace = single(arc.references.toPlace);
    if (fromPlace && toTransition && placeIds.indexOf(fromPlace) >= 0 && transitionIds.indexOf(toTransition) >= 0) {
      arcs.push({ id: arc.id, from: fromPlace, to: toTransition, weight });
    } else if (fromTransition && toPlace && transitionIds.indexOf(fromTransition) >= 0 && placeIds.indexOf(toPlace) >= 0) {
      arcs.push({ id: arc.id, from: fromTransition, to: toPlace, weight });
    }
  });
  return {
    id: net.id,
    name: net.name,
    source: 'PetriNet',
    places: places.map(place => withParams(place, {
      id: place.id,
      name: place.name,
      robotStart: place.attributes.Initial === true,
      initialTokens: count(place.attributes.InitialTokens, 0),
      capacity: capacityOf(place.attributes.Capacity),
      ...(place.attributes.Shared === true && { shared: true as const }),
    })),
    transitions: transitions.map(transitionOf),
    arcs,
  };
}

/** The net of a state machine or a Petri net. */
export function behaviourNet(behaviour: BehaviourElement, elements: BehaviourElement[]): BehaviourNet {
  return hasRole(behaviour, 'StateMachine')
    ? stateMachineToNet(behaviour, elements)
    : petriNetToNet(behaviour, elements);
}

/**
 * The behaviour of each owner: its own `behaviour`, otherwise the behaviour
 * with `Default`. The result does not depend on the order of the elements.
 */
export function ownerBehaviours(elements: BehaviourElement[]): OwnerBehaviours {
  const behaviours: Record<string, BehaviourElement> = {};
  elements.filter(isBehaviour).forEach(element => { behaviours[element.id] = element; });
  const defaults = Object.keys(behaviours).sort().filter(id => behaviours[id].attributes.Default === true);
  const netIdByOwner: Record<string, string> = {};
  elements.filter(element => hasRole(element, 'BehaviourOwner')).forEach(owner => {
    const own = single(owner.references.behaviour);
    const netId = own !== undefined && behaviours[own] !== undefined ? own : defaults[0];
    if (netId) netIdByOwner[owner.id] = netId;
  });
  const used = Object.keys(netIdByOwner).map(ownerId => netIdByOwner[ownerId])
    .filter((id, index, all) => all.indexOf(id) === index)
    .sort();
  return { nets: used.map(id => behaviourNet(behaviours[id], elements)), netIdByOwner };
}

/** Each state machine and Petri net of a model, in model order. */
export function modelBehaviours(elements: BehaviourElement[]): ModelBehaviour[] {
  const owners: Record<string, number> = {};
  const { netIdByOwner } = ownerBehaviours(elements);
  Object.keys(netIdByOwner).forEach(owner => { owners[netIdByOwner[owner]] = (owners[netIdByOwner[owner]] || 0) + 1; });
  return elements.filter(isBehaviour)
    .map(behaviour => ({ net: behaviourNet(behaviour, elements), owners: Math.max(1, owners[behaviour.id] || 0) }));
}

/**
 * The resource that a shared place of a net stands for. Places of different
 * nets that link to the same element are one resource, so the element gives the
 * ID. A place without a link, or one of several places of a net with the same link, stands for itself.
 */
export function resourceOf(place: NetPlace, net: BehaviourNet): string {
  const linkOf = (candidate: NetPlace): string => {
    const params = candidate.params || {};
    return Object.keys(params).map(name => params[name]).sort().join('+');
  };
  const link = linkOf(place);
  const alone = net.places.filter(other => isSharedPlace(other) && linkOf(other) === link).length === 1;
  return link !== '' && alone ? link : place.id;
}
