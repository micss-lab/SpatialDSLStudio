import { Expr, Value, canBeTrue, fieldsOf, isCompound, isCertain } from '../behaviour/expression';

/**
 * A coloured, timed Petri net for a whole system, and its two analyses.
 *
 * Colour: a token carries named fields. Time: a token has a time from which it
 * can be used. The net is plain JSON, so another tool can read it.
 *
 * Each transition moves one owner token, as the Behaviour library requires,
 * and takes and gives resource tokens whose fields follow from that owner.
 */

export type Token = Record<string, Value>;

export interface SystemPlace {
  id: string;
  name: string;
  /** The names of the token fields. */
  tokenType: string[];
  /** The most tokens of the place, for owners; null when there is no limit. */
  capacity: number | null;
  /** The most tokens with each value of one field, for resources. */
  capacityBy?: { field: string; limits: Record<string, number> };
  /** For resources: how many there are of each, free and taken, by the value of the field in `capacityBy`. */
  units?: Record<string, number>;
  /** For resources: how many of each are free at the start. A number, because a place can have very many equal tokens. */
  free?: Record<string, number>;
  /** The owner tokens at the start. */
  tokens: Token[];
}

export interface ResourceArc {
  place: string;
  token: Record<string, Expr>;
  count: number;
  /** There is no token when the owner has an empty text for it. */
  optional?: boolean;
  /** Seconds after the firing before a given token can be used. */
  delay?: Expr;
}

/**
 * The owner takes one free unit of a resource place, and all parts of the
 * transition can read which one. A check follows each choice. A run takes the
 * least `rank`, then the unit that is free for the longest time, then the least `tie`.
 */
export interface Choice {
  /** The name under which the parts of the transition read the unit. */
  as: string;
  place: string;
  rank: Expr[];
  tie: Expr[];
}

export interface SystemTransition {
  id: string;
  name: string;
  from: string;
  to: string;
  /** All parts must be true. */
  guard: Expr[];
  /** Seconds that the owner must be in the place before. */
  after?: Expr;
  /** An event from outside starts the transition, so nothing in the net says when it happens. */
  outside?: boolean;
  /** More seconds after which a run expects the event, or the sensor value that the guard needs. */
  expected?: Expr;
  /** The owner only moves on in the space. It stays in the same state of its behaviour. */
  move?: boolean;
  choose?: Choice;
  takes: ResourceArc[];
  gives: ResourceArc[];
  /** The new values of owner fields. All of them read the token before the firing. */
  set: Record<string, Expr>;
  /** Seconds before the owner token can be used again. */
  delay: Expr;
}

/** Which model elements a part of the net comes from, and by which rule. */
export interface TraceLink {
  target: string;
  sources: string[];
  rule: string;
}

export interface SystemNet {
  id: string;
  name: string;
  places: SystemPlace[];
  transitions: SystemTransition[];
  tables: Record<string, Record<string, Value>>;
  /** Owner fields that a check expects to have any value, such as a battery level. */
  measured?: string[];
  /** The measured fields that only the real world changes. In a run, a guard that reads one is met after its time. */
  sensors?: string[];
  trace: TraceLink[];
}

/** The field that names the owner on each owner token. */
export const OWNER = 'owner';

export const tableKey = (...parts: Value[]): string => parts.join('|');

export function evaluate(expr: Expr, token: Token, net: SystemNet): Value {
  if (!isCompound(expr)) return expr;
  if ('field' in expr) {
    if (!(expr.field in token)) throw new Error(`Token of ${token[OWNER]} has no field "${expr.field}".`);
    return token[expr.field];
  }
  if ('table' in expr) {
    const key = tableKey(...expr.key.map(part => evaluate(part, token, net)));
    const row = net.tables[expr.table]?.[key];
    if (row === undefined) throw new Error(`Table "${expr.table}" has no row "${key}".`);
    return row;
  }
  if (expr.op === 'and') return expr.args.every(arg => evaluate(arg, token, net) === true);
  if (expr.op === 'or') return expr.args.some(arg => evaluate(arg, token, net) === true);
  const args = expr.args.map(arg => evaluate(arg, token, net));
  const [a, b] = args as number[];
  switch (expr.op) {
    case 'add': return a + b;
    case 'sub': return a - b;
    case 'mul': return a * b;
    case 'div':
      if (b === 0) throw new Error(`A rule divides by zero for ${token[OWNER]}.`);
      return a / b;
    case 'min': return Math.min(...args as number[]);
    case 'max': return Math.max(...args as number[]);
    case 'lt': return a < b;
    case 'gt': return a > b;
    case 'le': return a <= b;
    case 'ge': return a >= b;
    case 'eq': return args[0] === args[1];
    case 'ne': return args[0] !== args[1];
    default: return args[0] !== true;
  }
}

const reads = (expr: Expr, fields: ReadonlySet<string>): boolean => fieldsOf(expr).some(field => fields.has(field));

/** The fields, and each field that gets a value from one of them in `sets`. */
export function dependentFields(sets: Array<Record<string, Expr>>, fields: string[]): Set<string> {
  const dependent = new Set(fields);
  for (let size = -1; size !== dependent.size;) {
    size = dependent.size;
    sets.forEach(set => Object.keys(set).forEach(field => {
      if (reads(set[field], dependent)) dependent.add(field);
    }));
  }
  return dependent;
}

const colourOf = (token: Token): string => JSON.stringify(Object.keys(token).sort().map(key => [key, token[key]]));

export interface OwnerMarking {
  place: string;
  token: Token;
}

/** The owners at the start, in the order of their IDs. */
export function initialOwners(net: SystemNet): OwnerMarking[] {
  return net.places.flatMap(place => place.tokens.map(token => ({ place: place.id, token })))
    .sort((a, b) => (String(a.token[OWNER]) < String(b.token[OWNER]) ? -1 : 1));
}

/** The resource tokens that a transition needs and does not find. */
interface Missing {
  place: string;
  token: Token;
}

const secondsOf = (expr: Expr | undefined, owner: Token, net: SystemNet): number => {
  if (expr === undefined) return 0;
  const seconds = Number(evaluate(expr, owner, net));
  if (Number.isNaN(seconds)) throw new Error(`A time of ${owner[OWNER]} is not a number.`);
  return Math.max(0, seconds);
};

/** One kind of resource token: a place and a value of its field. */
interface Slot {
  place: string;
  token: Token;
  limit: number;
}

interface Need {
  /** The index of the slot, or -1 for a token that the net does not have. */
  slot: number;
  place: string;
  token: Token;
  count: number;
  delay?: Expr;
}

/** A transition whose guard an owner meets. */
interface Option {
  transition: SystemTransition;
  /** The owner token, with the chosen unit if the transition has a choice. */
  token: Token;
  /** It needs an outside event, or a value that the net does not know. */
  outside: boolean;
  takes: Need[];
  gives: Need[];
}

class Stepper {
  readonly slots: Slot[] = [];
  /** The free tokens of each slot at the start. */
  readonly free: number[] = [];
  readonly places: Map<string, SystemPlace>;
  private readonly slotIndex = new Map<string, number>();
  private readonly from = new Map<string, Array<{ transition: SystemTransition; possible: Expr[]; certain: Expr[] }>>();

  /** `unknown`: the owner fields whose value the net does not know. */
  constructor(readonly net: SystemNet, readonly unknown: ReadonlySet<string>) {
    this.places = new Map(net.places.map(place => [place.id, place]));
    net.places.forEach(place => {
      const by = place.capacityBy;
      if (!by) return;
      Object.keys({ ...by.limits, ...place.units, ...place.free }).forEach(unit => {
        this.slotIndex.set(tableKey(place.id, unit), this.slots.length);
        this.slots.push({ place: place.id, token: { [by.field]: unit }, limit: by.limits[unit] ?? Infinity });
        this.free.push(place.free?.[unit] ?? 0);
      });
    });
    net.transitions.forEach(transition => {
      const entry = {
        transition,
        possible: transition.guard.map(part => canBeTrue(part, unknown)),
        certain: transition.guard.map(part => isCertain(part, unknown)),
      };
      this.from.set(transition.from, [...(this.from.get(transition.from) || []), entry]);
    });
  }

  private needs(arcs: ResourceArc[], owner: Token): Need[] {
    return arcs.flatMap(arc => {
      const by = this.places.get(arc.place)?.capacityBy;
      if (!by) throw new Error(`Place "${arc.place}" holds no resources.`);
      const token = Object.fromEntries(Object.entries(arc.token).map(([field, expr]) => [field, evaluate(expr, owner, this.net)]));
      if (arc.optional && token[by.field] === '') return [];
      const slot = this.slotIndex.get(tableKey(arc.place, token[by.field])) ?? -1;
      return [{ slot, place: arc.place, token, count: arc.count, delay: arc.delay }];
    });
  }

  /** The transitions whose guard the owner can meet, in net order. */
  options(owner: OwnerMarking): Option[] {
    const holds = (parts: Expr[], token: Token): boolean => parts.every(part => evaluate(part, token, this.net) === true);
    return (this.from.get(owner.place) || []).flatMap(({ transition, possible, certain }) => (
      this.choices(owner.token, transition.choose).filter(token => holds(possible, token)).map(token => ({
        transition,
        token,
        outside: transition.outside === true || !holds(certain, token),
        takes: this.needs(transition.takes, token),
        gives: this.needs(transition.gives, token),
      }))
    ));
  }

  private choices(token: Token, choose: Choice | undefined): Token[] {
    if (!choose) return [token];
    return Object.keys(this.places.get(choose.place)?.units || {}).map(unit => ({ ...token, [choose.as]: unit }));
  }

  /** True when the owner has nothing left to do: its behaviour has no transition here, and it does not want to move on. */
  isFinished(owner: OwnerMarking): boolean {
    return (this.from.get(owner.place) || []).every(({ transition }) => transition.move) && this.options(owner).length === 0;
  }

  /** The owner token after the transition. */
  after(owner: OwnerMarking, { transition, token: chosen }: Option): OwnerMarking {
    const token: Token = { ...owner.token };
    Object.keys(transition.set).forEach(field => {
      if (field in token) token[field] = evaluate(transition.set[field], chosen, this.net);
    });
    return { place: transition.to, token };
  }

  /**
   * What the option lacks. `free` are the tokens to take, `held` are the
   * tokens that need room, and `others` are the other owners in the target place.
   */
  lacks({ transition, takes, gives }: Option, free: ArrayLike<number>, held: ArrayLike<number>, others: number): Missing[] {
    const missing: Missing[] = [];
    const change: Record<number, number> = {};
    takes.forEach(({ slot, place, token, count }) => {
      if (slot < 0 || free[slot] + (change[slot] || 0) < count) missing.push({ place, token });
      change[slot] = (change[slot] || 0) - count;
    });
    if (missing.length > 0) return missing;
    gives.forEach(({ slot, place, token, count }) => {
      change[slot] = (change[slot] || 0) + count;
      if (slot < 0 || held[slot] + change[slot] > this.slots[slot].limit) missing.push({ place, token });
    });
    const { id, capacity } = this.places.get(transition.to)!;
    if (transition.to !== transition.from && capacity !== null && others + 1 > capacity) missing.push({ place: id, token: {} });
    return missing;
  }
}

export interface Wait {
  owner: string;
  /** Where the owner token is. */
  place: string;
  token: Token;
  /** What each transition that the owner wants to fire does not find. */
  needs: Array<{ transition: string; place: string; token: Token }>;
}

/** One firing. `chosen` is the unit that the owner took, if the transition has a choice. */
export interface Step {
  owner: string;
  transition: string;
  chosen?: string;
}

export interface StuckSituation {
  /** The owners that can never move again, and what they wait for. */
  waits: Wait[];
  /** The firings from the start to this situation. */
  path: Step[];
}

export interface SystemCheck {
  /** The situations of the whole system, or those that the check looked at when it is not complete. */
  situations: number;
  /** False when the check stopped at the limit. A stuck owner that it found is still stuck in the net. */
  complete: boolean;
  /** Situations in which no owner can move and at least one of them is stuck. */
  deadlocks: number;
  /**
   * Situations in which at least one owner can never move again, also when
   * other owners still move. An owner in a final state is finished, not stuck.
   */
  stuckSituations: number;
  /** The nearest situation in which every stuck owner already waits. */
  firstStuck?: StuckSituation;
  /** The variables that the check expects to have any value. */
  assumed: string[];
  /** The most owners that are in each owner place at the same time. */
  mostOwners: Record<string, number>;
  /** Transitions that no owner can ever fire. Empty when the check is not complete. */
  neverFired: string[];
}

export interface CheckOptions {
  /** The most situations to look at, for each part of the net that shares nothing with the other parts. */
  limit?: number;
  /**
   * False: an owner does not count on an outside event or a measured value to
   * get out of a wait, unless it can do nothing else. This shows the stops
   * that only such an event could end. The check still looks at what happens
   * after each event. The default is true.
   */
  trustOutside?: boolean;
}

export const SITUATION_LIMIT = 100000;

/** The options of an owner state in the check. Many situations have the same owner state, so the check finds them one time. */
interface CheckedOption extends Option {
  /** The owner counts on it to get out of a wait. */
  counted: boolean;
  /** The owner state after it, when the check knows it. */
  target?: number;
}

/** The parts of a net that have no place in common. Owners of different parts never wait for each other. */
function independentParts(net: SystemNet): SystemNet[] {
  const partOf = new Map(net.places.map((place, part) => [place.id, part]));
  const placesOf = ({ from, to, takes, gives, choose }: SystemTransition): string[] => (
    [from, to, ...[...takes, ...gives].map(arc => arc.place), ...(choose ? [choose.place] : [])]
  );
  net.transitions.forEach(transition => {
    const joined = new Set(placesOf(transition).map(place => partOf.get(place)!));
    const [first] = Array.from(joined);
    partOf.forEach((part, place) => { if (joined.has(part)) partOf.set(place, first); });
  });
  return Array.from(new Set(partOf.values())).map(part => ({
    ...net,
    places: net.places.filter(place => partOf.get(place.id) === part),
    transitions: net.transitions.filter(({ from }) => partOf.get(from) === part),
  }));
}

/**
 * Follows every order of firings, without time. It looks at each independent
 * part alone and then combines the results, so parts that do not influence
 * each other do not multiply the situations to look at.
 */
export function checkSystemNet(net: SystemNet, options: CheckOptions = {}): SystemCheck {
  const parts = independentParts(net).map(part => checkPart(part, options));
  const product = (of: (part: PartCheck) => number): number => parts.reduce((total, part) => total * of(part), 1);
  const complete = parts.every(part => part.complete);
  const neverFired = new Set(parts.flatMap(part => part.neverFired));
  const stuck = parts.filter(part => part.firstStuck).sort((a, b) => a.firstStuck!.path.length - b.firstStuck!.path.length);
  return {
    situations: complete ? product(part => part.situations) : parts.reduce((total, part) => total + part.situations, 0),
    complete,
    deadlocks: product(part => part.deadlocks + part.finished) - product(part => part.finished),
    stuckSituations: product(part => part.situations) - product(part => part.situations - part.stuckSituations),
    ...(stuck.length > 0 && { firstStuck: stuck[0].firstStuck }),
    assumed: Array.from(new Set(parts.flatMap(part => part.assumed))),
    mostOwners: Object.assign({}, ...parts.map(part => part.mostOwners)),
    neverFired: complete ? net.transitions.map(transition => transition.id).filter(id => neverFired.has(id)) : [],
  };
}

interface PartCheck extends SystemCheck {
  /** Situations in which no owner can move and none of them is stuck. */
  finished: number;
}

/**
 * Measured fields leave the tokens, so a battery level does not make the
 * number of situations grow, and a guard part that reads one can be true.
 */
function checkPart(net: SystemNet, options: CheckOptions): PartCheck {
  const limit = options.limit ?? SITUATION_LIMIT;
  const trustOutside = options.trustOutside ?? true;
  const unknown = dependentFields(net.transitions.map(transition => transition.set), net.measured || []);
  const stepper = new Stepper(net, unknown);

  const states: Array<OwnerMarking & { options?: CheckedOption[] }> = [];
  const stateIndex = new Map<string, number>();
  const stateOf = (owner: OwnerMarking): number => {
    const key = owner.place + colourOf(owner.token);
    let state = stateIndex.get(key);
    if (state === undefined) {
      state = states.length;
      stateIndex.set(key, state);
      states.push(owner);
    }
    return state;
  };
  const optionsOf = (state: number): CheckedOption[] => {
    const owner = states[state];
    if (owner.options) return owner.options;
    const found = stepper.options(owner);
    /** A step that changes nothing, such as a timer that only asks again, does not get the owner out of its state. */
    const changesNothing = (option: Option): boolean => (
      option.takes.length + option.gives.length === 0 && stateOf(stepper.after(owner, option)) === state
    );
    const canCountOnItself = !trustOutside && found.some(option => !option.outside && !changesNothing(option));
    owner.options = found.map(option => ({ ...option, counted: !(option.outside && canCountOnItself) }));
    return owner.options;
  };

  const start = initialOwners(net).map(({ place, token }) => stateOf({
    place, token: Object.fromEntries(Object.entries(token).filter(([field]) => !unknown.has(field))),
  }));
  const owners = start.length;
  /** A situation: the state of each owner, then the free tokens of each slot. */
  const markings: number[][] = [[...start, ...stepper.free]];
  const index = new Map([[markings[0].join(), 0]]);
  const parents: Array<{ from: number; owner: number; option: Option } | undefined> = [undefined];
  /** The firings that owners count on: situation before, situation after, owner. */
  const edges: { from: number[]; to: number[]; owner: number[] } = { from: [], to: [], owner: [] };
  /** Situations with a firing to a situation past the limit. Any owner may still move after it. */
  const open = new Set<number>();
  let complete = true;
  let deadlocks = 0;
  let finished = 0;
  const mostOwners: Record<string, number> = {};
  const fired = new Set<string>();
  const othersIn = (marking: number[], owner: number, place: string): number => {
    let others = 0;
    for (let i = 0; i < owners; i += 1) if (i !== owner && states[marking[i]].place === place) others += 1;
    return others;
  };
  for (let current = 0; current < markings.length; current += 1) {
    const marking = markings[current];
    const free = marking.slice(owners);
    let moves = 0;
    const inPlace: Record<string, number> = {};
    for (let owner = 0; owner < owners; owner += 1) {
      const { place } = states[marking[owner]];
      inPlace[place] = (inPlace[place] || 0) + 1;
    }
    Object.keys(inPlace).forEach(place => { mostOwners[place] = Math.max(mostOwners[place] || 0, inPlace[place]); });
    for (let owner = 0; owner < owners; owner += 1) {
      const from = marking[owner];
      for (const option of optionsOf(from)) {
        if (stepper.lacks(option, free, free, othersIn(marking, owner, option.transition.to)).length > 0) continue;
        if (option.target === undefined) option.target = stateOf(stepper.after(states[from], option));
        if (option.counted) moves += 1;
        fired.add(option.transition.id);
        const next = marking.slice();
        next[owner] = option.target;
        option.takes.forEach(({ slot, count }) => { next[owners + slot] -= count; });
        option.gives.forEach(({ slot, count }) => { next[owners + slot] += count; });
        const key = next.join();
        let target = index.get(key);
        if (target === undefined) {
          if (markings.length >= limit) {
            complete = false;
            if (option.counted) open.add(current);
            continue;
          }
          target = markings.length;
          markings.push(next);
          index.set(key, target);
          parents.push({ from: current, owner, option });
        }
        if (option.counted) {
          edges.from.push(current);
          edges.to.push(target);
          edges.owner.push(owner);
        }
      }
    }
    if (moves > 0) continue;
    if (start.every((_, owner) => stepper.isFinished(states[marking[owner]]))) finished += 1;
    else deadlocks += 1;
  }

  // The edges into each situation, as ranges in one list.
  const first = new Int32Array(markings.length + 1);
  edges.to.forEach(target => { first[target + 1] += 1; });
  for (let i = 1; i < first.length; i += 1) first[i] += first[i - 1];
  const cursor = first.slice();
  const incoming = new Int32Array(edges.to.length);
  edges.to.forEach((target, edge) => {
    incoming[cursor[target]] = edges.from[edge];
    cursor[target] += 1;
  });

  /** For each owner, the situations from which a firing of that owner can still follow. */
  const canMove = start.map((_, owner) => {
    const reached = new Uint8Array(markings.length);
    const queue: number[] = [];
    const add = (situation: number) => {
      if (reached[situation]) return;
      reached[situation] = 1;
      queue.push(situation);
    };
    open.forEach(add);
    edges.from.forEach((from, edge) => { if (edges.owner[edge] === owner) add(from); });
    for (let next = 0; next < queue.length; next += 1) {
      for (let edge = first[queue[next]]; edge < first[queue[next] + 1]; edge += 1) add(incoming[edge]);
    }
    return reached;
  });
  const stuckIn = (situation: number): number[] => (
    canMove.map((reached, owner) => (reached[situation] ? -1 : owner))
      .filter(owner => owner >= 0 && !stepper.isFinished(states[markings[situation][owner]]))
  );
  let stuckSituations = 0;
  let nearest = -1;
  markings.forEach((_, situation) => {
    if (stuckIn(situation).length === 0) return;
    stuckSituations += 1;
    if (nearest < 0) nearest = situation;
  });
  const result: PartCheck = {
    situations: markings.length, complete, deadlocks, finished, stuckSituations, mostOwners, assumed: Array.from(unknown),
    neverFired: complete ? net.transitions.map(transition => transition.id).filter(id => !fired.has(id)) : [],
  };
  if (nearest < 0) return result;

  const path: StuckSituation['path'] = [];
  for (let at = parents[nearest], situation = nearest; at; situation = at.from, at = parents[situation]) {
    const { transition, token } = at.option;
    path.unshift({
      owner: String(token[OWNER]), transition: transition.id, ...(transition.choose && { chosen: String(token[transition.choose.as]) }),
    });
  }
  const marking = markings[nearest];
  const free = marking.slice(owners);
  result.firstStuck = {
    path,
    waits: stuckIn(nearest).map(owner => waitOf(
      states[marking[owner]], optionsOf(marking[owner]).filter(({ counted }) => counted),
      option => stepper.lacks(option, free, free, othersIn(marking, owner, option.transition.to))
    )),
  };
  return result;
}

const waitOf = ({ place, token }: OwnerMarking, options: Option[], lacks: (option: Option) => Missing[]): Wait => ({
  owner: String(token[OWNER]), place, token,
  needs: options.flatMap(option => lacks(option).map(need => ({ transition: option.transition.id, ...need }))),
});

export interface Firing {
  t: number;
  owner: string;
  transition: string;
}

export interface Interval {
  from: number;
  to: number;
}

export interface SystemRun {
  firings: Firing[];
  /** When each owner stood ready and a missing resource blocked it. */
  blocked: Record<string, Interval[]>;
  /** The sum of the taken units over time, in unit seconds, by resource place and unit. */
  taken: Record<string, Record<string, number>>;
  /** The time at which the run ended. */
  end: number;
  /** Set when the run stopped before `seconds` because no owner can move. */
  stopped?: Wait[];
}

const SAME_TIME_LIMIT = 10000;
/** A run stops here, so that a very fast cycle cannot fill the memory. */
const FIRING_LIMIT = 200000;

interface RunOwner extends OwnerMarking {
  /** The time from which the token can be used. */
  readyAt: number;
  /** The time at which the owner was ready in its state for the first time. A move in the space does not change it. */
  since: number;
  /** What the owner can do in its state, and from when. */
  options: Array<{ option: Option; from: number }>;
}

/**
 * One run with time. Before each firing, the owner that could go on for the
 * longest time is asked first, then the order of the owner IDs decides. An
 * owner fires the first transition in net order that can fire.
 */
export function simulateSystemNet(net: SystemNet, seconds: number): SystemRun {
  const stepper = new Stepper(net, dependentFields(net.transitions.map(transition => transition.set), net.sensors || []));
  const runOwner = (owner: OwnerMarking, readyAt: number, since: number): RunOwner => ({
    ...owner, readyAt, since,
    options: readyAt === Infinity ? [] : stepper.options(owner).map(option => ({
      option,
      from: Math.max(readyAt, since + secondsOf(option.transition.after, owner.token, net)
        + (option.outside ? secondsOf(option.transition.expected, owner.token, net) : 0)),
    })),
  });
  const owners = initialOwners(net).map(owner => runOwner(owner, 0, 0));
  const free = stepper.free.slice();
  /** The free tokens and the tokens that come back later. They all need room. */
  const held = free.slice();
  let returning: Array<{ slot: number; count: number; readyAt: number }> = [];
  const firings: Firing[] = [];
  const blocked: Record<string, Interval[]> = {};
  owners.forEach(owner => { blocked[String(owner.token[OWNER])] = []; });
  const taken: SystemRun['taken'] = {};
  net.places.filter(place => place.units).forEach(place => {
    taken[place.id] = Object.fromEntries(Object.keys(place.units!).map(unit => [unit, 0]));
  });

  /** For each slot, its turn: the slot that is free for the longest time has the lowest number. */
  const turn = stepper.slots.map((_, slot) => slot);
  let turns = turn.length;
  const giveBack = (slot: number, count: number) => {
    free[slot] += count;
    turn[slot] = turns;
    turns += 1;
  };

  const lacksOf = (index: number) => (option: Option): Missing[] => (
    stepper.lacks(option, free, held, owners.filter((other, i) => i !== index && other.place === option.transition.to).length)
  );
  let now = 0;
  let firedNow = 0;
  const fire = (index: number, option: Option) => {
    const { transition, takes, gives, token } = option;
    const owner = owners[index];
    takes.forEach(({ slot, count }) => { free[slot] -= count; held[slot] -= count; });
    gives.forEach(({ slot, count, delay }) => {
      const readyAt = now + secondsOf(delay, token, net);
      held[slot] += count;
      if (readyAt <= now) giveBack(slot, count);
      else returning.push({ slot, count, readyAt });
    });
    const readyAt = now + secondsOf(transition.delay, token, net);
    owners[index] = runOwner(stepper.after(owner, option), readyAt, transition.move ? owner.since : readyAt);
  };
  const pass = (until: number, waiting: string[]) => {
    waiting.forEach(owner => {
      const last = blocked[owner][blocked[owner].length - 1];
      if (last && last.to === now) last.to = until;
      else blocked[owner].push({ from: now, to: until });
    });
    stepper.slots.forEach(({ place, token }, slot) => {
      const { capacityBy, units } = stepper.places.get(place)!;
      const unit = String(token[capacityBy!.field]);
      if (units && units[unit] !== undefined) taken[place][unit] += Math.max(0, units[unit] - free[slot]) * (until - now);
    });
    now = until;
    returning = returning.filter(({ slot, count, readyAt }) => {
      if (readyAt > now) return true;
      giveBack(slot, count);
      return false;
    });
  };
  const numbersOf = ({ transition, token, takes }: Option): number[] => {
    const { rank, tie } = transition.choose!;
    const numbers = (parts: Expr[]) => parts.map(part => Number(evaluate(part, token, net)));
    return [...numbers(rank), ...takes.map(({ slot }) => turn[slot]), ...numbers(tie)];
  };
  /** The best choice of all owners that can choose now. Owners that waited choose before owners that are ready only now. */
  const bestChoice = (ready: Array<{ index: number; options: RunOwner['options']; from: number }>, first: Option, from: number) => {
    const { place } = first.transition.choose!;
    return ready.filter(owner => (owner.from < now) === (from < now)).flatMap(({ index, options }) => {
      const lacks = lacksOf(index);
      const possible = options.map(({ option }) => option).filter(option => lacks(option).length === 0);
      if (possible.length === 0 || possible[0].transition.choose?.place !== place) return [];
      return possible.filter(option => option.transition === possible[0].transition).map(option => ({ index, option, numbers: numbersOf(option) }));
    }).reduce((best, other) => {
      const differs = best.numbers.findIndex((number, i) => number !== other.numbers[i]);
      return differs >= 0 && other.numbers[differs] < best.numbers[differs] ? other : best;
    });
  };
  for (;;) {
    const waiting: string[] = [];
    const ready = owners.map(({ options }, index) => {
      const open = options.filter(({ from }) => from <= now);
      return { index, options: open, from: Math.min(...open.map(({ from }) => from)) };
    }).filter(({ options }) => options.length > 0).sort((a, b) => a.from - b.from || a.index - b.index);
    let next: { index: number; option: Option } | undefined;
    for (const { index, options, from } of ready) {
      const lacks = lacksOf(index);
      const possible = options.find(({ option }) => lacks(option).length === 0);
      if (possible) {
        next = possible.option.transition.choose ? bestChoice(ready, possible.option, from) : { index, option: possible.option };
        break;
      }
      waiting.push(String(owners[index].token[OWNER]));
    }
    if (next) {
      const { transition } = next.option;
      firings.push({ t: now, owner: String(owners[next.index].token[OWNER]), transition: transition.id });
      fire(next.index, next.option);
      firedNow += 1;
      if (firedNow > SAME_TIME_LIMIT) {
        throw new Error(`The run never gets past ${now} s: "${transition.name}" and other steps repeat without taking time.`
          + ' Give one of them a time.');
      }
      if (firings.length > FIRING_LIMIT) throw new Error(`The run has more than ${FIRING_LIMIT} steps. Use a shorter time.`);
      continue;
    }
    const later = [
      ...owners.map(owner => owner.readyAt),
      ...returning.map(({ readyAt }) => readyAt),
      ...owners.flatMap(owner => owner.options.map(({ from }) => from)),
    ].reduce((least, t) => (t > now ? Math.min(least, t) : least), Infinity);
    if (later === Infinity) {
      return {
        firings, blocked, taken, end: now,
        stopped: owners.map((owner, index) => waitOf(owner, owner.options.map(({ option }) => option), lacksOf(index))),
      };
    }
    pass(Math.min(later, seconds), waiting);
    if (later > seconds) return { firings, blocked, taken, end: seconds };
    firedNow = 0;
  }
}

export interface Stay extends Interval {
  place: string;
}

export interface OwnerRun {
  owner: string;
  /** The places of the owner over time, one after the other. */
  stays: Stay[];
  /** Seconds in each place. */
  seconds: Record<string, number>;
  blocked: Interval[];
  blockedSeconds: number;
}

export interface ResourceRun {
  place: string;
  unit: string;
  total: number;
  /** The part of the time that the units were taken, from 0 to 1. */
  use: number;
}

export interface RunSummary {
  owners: OwnerRun[];
  resources: ResourceRun[];
  /** How often each transition fired. */
  fired: Record<string, number>;
}

/** The numbers of a run that a user reads: where each owner was, how long it was blocked, and how busy each resource was. */
export function summariseRun(net: SystemNet, run: SystemRun): RunSummary {
  const target: Record<string, string> = {};
  net.transitions.forEach(transition => { target[transition.id] = transition.to; });
  const fired: Record<string, number> = {};
  const stays: Record<string, Stay[]> = {};
  const owners = initialOwners(net);
  owners.forEach(owner => { stays[String(owner.token[OWNER])] = [{ place: owner.place, from: 0, to: run.end }]; });
  run.firings.forEach(({ t, owner, transition }) => {
    fired[transition] = (fired[transition] || 0) + 1;
    const last = stays[owner][stays[owner].length - 1];
    if (target[transition] === last.place) return;
    last.to = t;
    stays[owner].push({ place: target[transition], from: t, to: run.end });
  });
  const sum = (intervals: Interval[]) => intervals.reduce((total, { from, to }) => total + to - from, 0);
  return {
    owners: owners.map(({ token }) => {
      const owner = String(token[OWNER]);
      const seconds: Record<string, number> = {};
      stays[owner].forEach(stay => { seconds[stay.place] = (seconds[stay.place] || 0) + stay.to - stay.from; });
      return { owner, stays: stays[owner], seconds, blocked: run.blocked[owner], blockedSeconds: sum(run.blocked[owner]) };
    }),
    resources: net.places.filter(place => run.taken[place.id]).flatMap(place => Object.keys(place.units!).map(unit => ({
      place: place.id, unit, total: place.units![unit],
      use: run.end > 0 && place.units![unit] > 0 ? run.taken[place.id][unit] / run.end / place.units![unit] : 0,
    }))),
    fired,
  };
}
