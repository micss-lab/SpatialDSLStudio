// This folder is mirrored in shared/behaviour/ (server pipelines) and
// frontend/src/services/behaviour/ (the browser cannot import shared/). A
// backend parity test keeps the two copies identical.

/**
 * Robot behaviour as a Petri net.
 *
 * A model gives robot behaviour as a state machine or as a Petri net. Both
 * become one `BehaviourNet`: the robot brain runs only nets, and the checks
 * before a run read only nets.
 *
 * Each robot that uses a net is one token. The robot tokens start in the
 * place with `robotStart`. A place with `initialTokens` above 0 holds shared
 * tokens, such as a free charger. Robots that use the same net share these
 * tokens.
 */

export const BEHAVIOUR_GUARDS = ['', 'Arrived', 'BatteryLow', 'BatteryFull', 'HasProduct', 'NoProduct'] as const;
export const BEHAVIOUR_ACTIONS = ['GoToPickup', 'GoToDropoff', 'GoToCharger', 'Pick', 'Drop', 'Charge', 'Wait', 'GiveWay'] as const;

export type BehaviourGuard = typeof BEHAVIOUR_GUARDS[number];
export type BehaviourAction = typeof BEHAVIOUR_ACTIONS[number];

export interface NetPlace {
  /** The model element ID of the place, or of the state it comes from. */
  id: string;
  name: string;
  /** Each robot that uses the net starts with its token here. */
  robotStart: boolean;
  initialTokens: number;
  /** The most tokens the place can hold; null when there is no limit. */
  capacity: number | null;
  /** The model element ID of the charger or the walkway that the place stands for. */
  charger?: string;
  walkway?: string;
}

export interface NetTransition {
  /** The model element ID of the net transition or the state transition. */
  id: string;
  name: string;
  /** A word of BEHAVIOUR_GUARDS; other words are kept so that a check can name them. */
  guard: string;
  /** Words of BEHAVIOUR_ACTIONS in the order the robot runs them; other words are kept. */
  actions: string[];
  /** The model element ID of the pickup, drop-off or charger that a GoTo action goes to. */
  pickup?: string;
  dropoff?: string;
  charger?: string;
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

/** What the translation reads from a model element. */
export interface BehaviourElement {
  id: string;
  name: string;
  className: string;
  attributes: Record<string, unknown>;
  references: Record<string, unknown>;
}

export interface ModelElementLike {
  id: string;
  name?: string;
  modelElementId: string;
  style?: Record<string, unknown>;
  references?: Record<string, unknown>;
}

export interface RobotBehaviours {
  /** The nets that robots use, ordered by ID. */
  nets: BehaviourNet[];
  /** The net ID of each robot that has a behaviour, by robot element ID. */
  netIdByRobot: Record<string, string>;
}

export interface ModelBehaviour {
  net: BehaviourNet;
  /** The number of mobile robots that use the behaviour, at least 1. */
  robots: number;
}

const BEHAVIOUR_CLASSES = ['StateMachine', 'PetriNet'];

/** The words of an Action value, such as `Pick, GoToDropoff`. */
export function parseActions(value: unknown): string[] {
  return String(value ?? '').split(',').map(word => word.trim()).filter(Boolean);
}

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

const single = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);

const withDestinations = (element: BehaviourElement, transition: NetTransition): NetTransition => {
  (['pickup', 'dropoff', 'charger'] as const).forEach(name => {
    const target = single(element.references[name]);
    if (target) transition[name] = target;
  });
  return transition;
};

const transitionOf = (element: BehaviourElement): NetTransition => withDestinations(element, {
  id: element.id,
  name: element.name,
  guard: text(element.attributes.Guard).trim(),
  actions: parseActions(element.attributes.Action),
});

const lookup = (elements: BehaviourElement[]) => {
  const byId: Record<string, BehaviourElement> = {};
  elements.forEach(element => { byId[element.id] = element; });
  return (refs: unknown, className: string) => ids(refs)
    .map(id => byId[id])
    .filter((element): element is BehaviourElement => Boolean(element) && element.className === className);
};

/** The elements of a model as the translation reads them; `classNames` maps metaclass IDs to names. */
export function behaviourElements(elements: ModelElementLike[], classNames: Record<string, string>): BehaviourElement[] {
  return elements.map(element => {
    const attributes = element.style || {};
    return {
      id: element.id,
      name: text(attributes.name) || element.name || element.id,
      className: classNames[element.modelElementId] || element.modelElementId,
      attributes,
      references: element.references || {},
    };
  });
}

/** One place per state, one net transition per state transition, and one robot token. */
export function stateMachineToNet(machine: BehaviourElement, elements: BehaviourElement[]): BehaviourNet {
  const find = lookup(elements);
  const states = find(machine.references.states, 'State');
  const stateIds = states.map(state => state.id);
  const transitions = find(machine.references.transitions, 'StateTransition');
  return {
    id: machine.id,
    name: machine.name,
    source: 'StateMachine',
    places: states.map(state => ({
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

export function petriNetToNet(net: BehaviourElement, elements: BehaviourElement[]): BehaviourNet {
  const find = lookup(elements);
  const places = find(net.references.places, 'Place');
  const transitions = find(net.references.transitions, 'NetTransition');
  const placeIds = places.map(place => place.id);
  const transitionIds = transitions.map(transition => transition.id);
  const arcs: NetArc[] = [];
  find(net.references.arcs, 'Arc').forEach(arc => {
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
    places: places.map(place => {
      const result: NetPlace = {
        id: place.id,
        name: place.name,
        robotStart: place.attributes.Initial === true,
        initialTokens: count(place.attributes.InitialTokens, 0),
        capacity: capacityOf(place.attributes.Capacity),
      };
      const charger = single(place.references.charger);
      const walkway = single(place.references.walkway);
      if (charger) result.charger = charger;
      if (walkway) result.walkway = walkway;
      return result;
    }),
    transitions: transitions.map(transitionOf),
    arcs,
  };
}

/** The net of a StateMachine or PetriNet element. */
export function behaviourNet(behaviour: BehaviourElement, elements: BehaviourElement[]): BehaviourNet {
  return behaviour.className === 'StateMachine'
    ? stateMachineToNet(behaviour, elements)
    : petriNetToNet(behaviour, elements);
}

/**
 * The behaviour of each mobile robot: its own `stateMachine` or `petriNet`,
 * otherwise the behaviour with `DefaultForMobileRobots`. The result does not
 * depend on the order of the elements.
 */
export function robotBehaviours(elements: BehaviourElement[]): RobotBehaviours {
  const behaviours: Record<string, BehaviourElement> = {};
  elements.filter(element => BEHAVIOUR_CLASSES.indexOf(element.className) >= 0)
    .forEach(element => { behaviours[element.id] = element; });
  const defaults = Object.keys(behaviours).sort().filter(id => behaviours[id].attributes.DefaultForMobileRobots === true);
  const netIdByRobot: Record<string, string> = {};
  elements.filter(element => element.className === 'MobileRobot').forEach(robot => {
    const own = [robot.references.stateMachine, robot.references.petriNet]
      .map(single)
      .find(id => id !== undefined && behaviours[id] !== undefined);
    const netId = own || defaults[0];
    if (netId) netIdByRobot[robot.id] = netId;
  });
  const used = Object.keys(netIdByRobot).map(robotId => netIdByRobot[robotId])
    .filter((id, index, all) => all.indexOf(id) === index)
    .sort();
  return { nets: used.map(id => behaviourNet(behaviours[id], elements)), netIdByRobot };
}

/** Each StateMachine and PetriNet of a model, in model order. */
export function modelBehaviours(elements: BehaviourElement[]): ModelBehaviour[] {
  const robots: Record<string, number> = {};
  const { netIdByRobot } = robotBehaviours(elements);
  Object.keys(netIdByRobot).forEach(robot => { robots[netIdByRobot[robot]] = (robots[netIdByRobot[robot]] || 0) + 1; });
  return elements.filter(element => BEHAVIOUR_CLASSES.indexOf(element.className) >= 0)
    .map(behaviour => ({ net: behaviourNet(behaviour, elements), robots: Math.max(1, robots[behaviour.id] || 0) }));
}
