import { Expr, Value, fieldsOf, isCompound } from '../behaviour/expression';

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
  tokens: Token[];
}

export interface ResourceArc {
  place: string;
  token: Record<string, Expr>;
  count: number;
  /** Seconds after the firing before a given token can be used. */
  delay?: Expr;
}

export interface SystemTransition {
  id: string;
  name: string;
  from: string;
  to: string;
  /** All parts must be true. */
  guard: Expr[];
  /** Seconds that the owner must be ready in the place before. */
  after?: Expr;
  /** An event from outside or a sensor starts the transition, so nothing in the net says when it happens. */
  outside?: boolean;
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
    case 'div': return a / b;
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

const colourOf = (token: Token): string => JSON.stringify(Object.keys(token).sort().map(key => [key, token[key]]));

interface Owner {
  place: string;
  token: Token;
  readyAt: number;
}

interface Resource {
  place: string;
  token: Token;
  readyAt: number;
}

export interface SystemMarking {
  owners: Owner[];
  resources: Resource[];
}

export function initialSystemMarking(net: SystemNet): SystemMarking {
  const marking: SystemMarking = { owners: [], resources: [] };
  net.places.forEach(place => place.tokens.forEach(token => {
    (OWNER in token ? marking.owners : marking.resources).push({ place: place.id, token, readyAt: 0 });
  }));
  marking.owners.sort((a, b) => (String(a.token[OWNER]) < String(b.token[OWNER]) ? -1 : 1));
  return marking;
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

const resolve = (arc: ResourceArc, owner: Token, net: SystemNet): Token => Object.fromEntries(
  Object.entries(arc.token).map(([field, expr]) => [field, evaluate(expr, owner, net)])
);

class Stepper {
  readonly places: Map<string, SystemPlace>;
  readonly from = new Map<string, SystemTransition[]>();

  constructor(readonly net: SystemNet, readonly ignored: ReadonlySet<string> = new Set(), readonly trustOutside = true) {
    this.places = new Map(net.places.map(place => [place.id, place]));
    net.transitions.forEach(transition => {
      this.from.set(transition.from, [...(this.from.get(transition.from) || []), transition]);
    });
  }

  private readonly isOutside = (transition: SystemTransition): boolean => (
    transition.outside === true || transition.guard.some(part => reads(part, this.ignored))
  );

  /**
   * The transitions whose guard the owner meets. A guard part that reads an
   * ignored field can be true. Without `trustOutside`, an owner counts on an
   * outside event or an ignored field only when it can do nothing else.
   */
  candidates(owner: Owner): SystemTransition[] {
    const met = (this.from.get(owner.place) || []).filter(transition => transition.guard.every(part => (
      reads(part, this.ignored) || evaluate(part, owner.token, this.net) === true
    )));
    if (this.trustOutside) return met;
    const own = met.filter(transition => !this.isOutside(transition));
    return own.length > 0 ? own : met;
  }

  /** The time from which the owner can fire the transition, when its guard is met. */
  readyFor(owner: Owner, transition: SystemTransition): number {
    return owner.readyAt + secondsOf(transition.after, owner.token, this.net);
  }

  /** The marking after the firing, or the resource tokens or the room that it lacks. */
  fire(marking: SystemMarking, index: number, transition: SystemTransition, now: number): SystemMarking | Missing[] {
    const owner = marking.owners[index];
    const left = marking.resources.slice();
    const missing: Missing[] = [];
    transition.takes.forEach(arc => {
      const token = resolve(arc, owner.token, this.net);
      const colour = colourOf(token);
      for (let taken = 0; taken < arc.count; taken += 1) {
        const found = left.findIndex(r => r.place === arc.place && r.readyAt <= now && colourOf(r.token) === colour);
        if (found < 0) {
          missing.push({ place: arc.place, token });
          return;
        }
        left.splice(found, 1);
      }
    });
    if (missing.length > 0) return missing;

    transition.gives.forEach(arc => {
      const token = resolve(arc, owner.token, this.net);
      const readyAt = now + secondsOf(arc.delay, owner.token, this.net);
      for (let given = 0; given < arc.count; given += 1) left.push({ place: arc.place, token, readyAt });
      const by = this.places.get(arc.place)!.capacityBy;
      if (!by) return;
      const value = String(token[by.field]);
      const held = left.filter(r => r.place === arc.place && String(r.token[by.field]) === value).length;
      if (by.limits[value] !== undefined && held > by.limits[value]) missing.push({ place: arc.place, token });
    });
    const target = this.places.get(transition.to)!;
    const others = marking.owners.filter((other, i) => i !== index && other.place === target.id).length;
    if (transition.to !== transition.from && target.capacity !== null && others + 1 > target.capacity) {
      missing.push({ place: target.id, token: {} });
    }
    if (missing.length > 0) return missing;

    const token: Token = { ...owner.token };
    Object.entries(transition.set).forEach(([field, expr]) => {
      if (!this.ignored.has(field)) token[field] = evaluate(expr, owner.token, this.net);
    });
    const owners = marking.owners.slice();
    owners[index] = { place: target.id, token, readyAt: now + secondsOf(transition.delay, owner.token, this.net) };
    return { owners, resources: left };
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

export interface StuckSituation {
  /** The owners that can never move again, and what they wait for. */
  waits: Wait[];
  /** The firings from the start to this situation. */
  path: Array<{ owner: string; transition: string }>;
}

export interface SystemCheck {
  situations: number;
  /** False when the check stopped at the limit. A stuck owner that it found is still stuck in the net. */
  complete: boolean;
  /** Situations in which no owner can move. */
  deadlocks: number;
  /** Situations in which at least one owner can never move again, also when other owners still move. */
  stuckSituations: number;
  /** The nearest situation in which every stuck owner already waits. */
  firstStuck?: StuckSituation;
  /** The most owners that are in each owner place at the same time. */
  mostOwners: Record<string, number>;
  /** Transitions that no owner can ever fire. Empty when the check is not complete. */
  neverFired: string[];
}

export interface CheckOptions {
  /** The most situations to look at. */
  limit?: number;
  /**
   * False: an owner does not count on an outside event or a measured value to
   * get out of a wait, unless it can do nothing else. This shows the stops
   * that only such an event could end. The default is true.
   */
  trustOutside?: boolean;
}

export const SITUATION_LIMIT = 100000;

/** The measured fields, and the fields whose new value depends on them. */
const uncertainFields = (net: SystemNet): Set<string> => {
  const uncertain = new Set(net.measured || []);
  for (let size = -1; size !== uncertain.size;) {
    size = uncertain.size;
    net.transitions.forEach(transition => Object.keys(transition.set).forEach(field => {
      if (reads(transition.set[field], uncertain)) uncertain.add(field);
    }));
  }
  return uncertain;
};

/**
 * Follows every order of firings, without time. Measured fields leave the
 * tokens, so a battery level does not make the number of situations grow, and
 * a guard that reads one can always be true.
 */
export function checkSystemNet(net: SystemNet, options: CheckOptions = {}): SystemCheck {
  const limit = options.limit ?? SITUATION_LIMIT;
  const ignored = uncertainFields(net);
  // Times may read ignored fields, and this check has no time.
  const untimed: SystemNet = {
    ...net,
    transitions: net.transitions.map(t => ({ ...t, delay: 0, after: undefined, gives: t.gives.map(arc => ({ ...arc, delay: undefined })) })),
  };
  const stepper = new Stepper(untimed, ignored, options.trustOutside ?? true);
  const start = initialSystemMarking(net);
  start.owners = start.owners.map(owner => ({
    ...owner, token: Object.fromEntries(Object.entries(owner.token).filter(([field]) => !ignored.has(field))),
  }));
  const keyOf = (marking: SystemMarking): string => [
    ...marking.owners.map(owner => owner.place + colourOf(owner.token)),
    ...marking.resources.map(resource => resource.place + colourOf(resource.token)).sort(),
  ].join(';');

  const markings = [start];
  const index = new Map([[keyOf(start), 0]]);
  const parents: Array<{ from: number; owner: number; transition: string } | undefined> = [undefined];
  const owners = start.owners.length;
  const incoming: Array<Array<{ from: number; owner: number }>> = [[]];
  /** Situations with a firing to a situation past the limit. Any owner may still move after it. */
  const open = new Set<number>();
  let deadlocks = 0;
  const mostOwners: Record<string, number> = {};
  const fired = new Set<string>();
  for (let current = 0; current < markings.length; current += 1) {
    let moves = 0;
    const inPlace: Record<string, number> = {};
    markings[current].owners.forEach(({ place }) => { inPlace[place] = (inPlace[place] || 0) + 1; });
    Object.keys(inPlace).forEach(place => { mostOwners[place] = Math.max(mostOwners[place] || 0, inPlace[place]); });
    for (let owner = 0; owner < owners; owner += 1) {
      for (const transition of stepper.candidates(markings[current].owners[owner])) {
        const next = stepper.fire(markings[current], owner, transition, 0);
        if (Array.isArray(next)) continue;
        moves += 1;
        fired.add(transition.id);
        const key = keyOf(next);
        let target = index.get(key);
        if (target === undefined) {
          if (markings.length >= limit) {
            open.add(current);
            continue;
          }
          target = markings.length;
          markings.push(next);
          index.set(key, target);
          parents.push({ from: current, owner, transition: transition.id });
          incoming.push([]);
        }
        incoming[target].push({ from: current, owner });
      }
    }
    if (moves === 0) deadlocks += 1;
  }

  /** For each owner, the situations from which a firing of that owner can still follow. */
  const canMove = Array.from({ length: owners }, (_, owner) => {
    const reached = new Uint8Array(markings.length);
    const queue: number[] = [];
    const add = (situation: number) => {
      if (reached[situation]) return;
      reached[situation] = 1;
      queue.push(situation);
    };
    open.forEach(add);
    incoming.forEach(edges => edges.forEach(edge => { if (edge.owner === owner) add(edge.from); }));
    for (let cursor = 0; cursor < queue.length; cursor += 1) incoming[queue[cursor]].forEach(edge => add(edge.from));
    return reached;
  });
  const stuckIn = (situation: number): number[] => (
    canMove.map((reached, owner) => (reached[situation] ? -1 : owner)).filter(owner => owner >= 0)
  );
  let stuckSituations = 0;
  let first = -1;
  markings.forEach((_, situation) => {
    if (stuckIn(situation).length === 0) return;
    stuckSituations += 1;
    if (first < 0) first = situation;
  });
  const complete = open.size === 0;
  const result: SystemCheck = {
    situations: markings.length, complete, deadlocks, stuckSituations, mostOwners,
    neverFired: complete ? net.transitions.map(transition => transition.id).filter(id => !fired.has(id)) : [],
  };
  if (first < 0) return result;

  const path: StuckSituation['path'] = [];
  for (let at = parents[first], situation = first; at; situation = at.from, at = parents[situation]) {
    path.unshift({ owner: String(markings[situation].owners[at.owner].token[OWNER]), transition: at.transition });
  }
  result.firstStuck = { path, waits: stuckIn(first).map(owner => waitOf(stepper, markings[first], owner)) };
  return result;
}

function waitOf(stepper: Stepper, marking: SystemMarking, index: number, now = 0): Wait {
  const owner = marking.owners[index];
  return {
    owner: String(owner.token[OWNER]),
    place: owner.place,
    token: owner.token,
    needs: stepper.candidates(owner).flatMap(transition => {
      const missing = stepper.fire(marking, index, transition, now);
      return Array.isArray(missing) ? missing.map(need => ({ transition: transition.id, ...need })) : [];
    }),
  };
}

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

/**
 * One run with time. An owner fires the first transition in net order that
 * can fire. The owner that is ready for the longest time goes first, then the
 * order of the owner IDs.
 */
export function simulateSystemNet(net: SystemNet, seconds: number): SystemRun {
  const stepper = new Stepper(net, new Set(net.sensors || []));
  let marking = initialSystemMarking(net);
  const firings: Firing[] = [];
  const blocked: Record<string, Interval[]> = {};
  marking.owners.forEach(owner => { blocked[String(owner.token[OWNER])] = []; });
  const pools = net.places.filter(place => place.capacityBy && place.units);
  const taken: SystemRun['taken'] = Object.fromEntries(pools.map(place => (
    [place.id, Object.fromEntries(Object.keys(place.units!).map(unit => [unit, 0]))]
  )));
  let now = 0;
  let firedNow = 0;
  const pass = (until: number, waiting: string[]) => {
    waiting.forEach(owner => {
      const last = blocked[owner][blocked[owner].length - 1];
      if (last && last.to === now) last.to = until;
      else blocked[owner].push({ from: now, to: until });
    });
    pools.forEach(place => {
      const free: Record<string, number> = {};
      marking.resources.forEach(resource => {
        if (resource.place !== place.id || resource.readyAt > now) return;
        const unit = String(resource.token[place.capacityBy!.field]);
        free[unit] = (free[unit] || 0) + 1;
      });
      Object.keys(place.units!).forEach(unit => {
        taken[place.id][unit] += Math.max(0, place.units![unit] - (free[unit] || 0)) * (until - now);
      });
    });
    now = until;
  };
  for (;;) {
    let fired = false;
    const waiting: string[] = [];
    const ready = marking.owners.map((owner, index) => ({ index, readyAt: owner.readyAt }))
      .filter(owner => owner.readyAt <= now)
      .sort((a, b) => a.readyAt - b.readyAt || a.index - b.index);
    ready.forEach(({ index }) => {
      const owner = marking.owners[index];
      const candidates = stepper.candidates(owner).filter(transition => stepper.readyFor(owner, transition) <= now);
      const next = candidates.map(transition => ({ transition, result: stepper.fire(marking, index, transition, now) }))
        .find(({ result }) => !Array.isArray(result));
      if (next) {
        marking = next.result as SystemMarking;
        firings.push({ t: now, owner: String(owner.token[OWNER]), transition: next.transition.id });
        fired = true;
        firedNow += 1;
        if (firedNow > SAME_TIME_LIMIT) {
          const name = net.transitions.find(transition => transition.id === next.transition.id)!.name;
          throw new Error(`The run never gets past ${now} s: "${name}" and other steps repeat without taking time.`
            + ' Give one of them a time.');
        }
      } else if (candidates.length > 0) {
        waiting.push(String(owner.token[OWNER]));
      }
    });
    if (fired) {
      if (firings.length > FIRING_LIMIT) throw new Error(`The run has more than ${FIRING_LIMIT} steps. Use a shorter time.`);
      continue;
    }
    const times = [
      ...marking.owners.map(owner => owner.readyAt),
      ...marking.resources.map(resource => resource.readyAt),
      ...marking.owners.filter(owner => owner.readyAt < Infinity)
        .flatMap(owner => stepper.candidates(owner).map(transition => stepper.readyFor(owner, transition))),
    ].filter(t => t > now);
    const next = times.reduce((least, t) => Math.min(least, t), Infinity);
    if (next === Infinity) {
      return { firings, blocked, taken, end: now, stopped: marking.owners.map((_, index) => waitOf(stepper, marking, index, now)) };
    }
    pass(Math.min(next, seconds), waiting);
    if (next > seconds) return { firings, blocked, taken, end: seconds };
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
  const owners = initialSystemMarking(net).owners;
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
