/**
 * A coloured, timed Petri net for a whole system, and its two analyses.
 *
 * Colour: a token carries named fields. Time: a token has a time from which it
 * can be used. The net is plain JSON, so another tool can read it.
 *
 * Each transition moves one owner token, as the Behaviour library requires,
 * and takes and gives resource tokens whose fields follow from that owner.
 */

export type Value = string | number | boolean;
export type Token = Record<string, Value>;

export type Operator = 'add' | 'sub' | 'mul' | 'div' | 'min' | 'max' | 'le' | 'ge' | 'eq' | 'ne' | 'and' | 'or' | 'not';

export type Expr =
  | Value
  /** A field of the owner token. */
  | { field: string }
  /** A row of a table of the net, by the joined keys. */
  | { table: string; key: Expr[] }
  | { op: Operator; args: Expr[] };

export interface SystemPlace {
  id: string;
  name: string;
  /** The names of the token fields. */
  tokenType: string[];
  /** The most tokens of the place, for owners; null when there is no limit. */
  capacity: number | null;
  /** The most tokens with each value of one field, for resources. */
  capacityBy?: { field: string; limits: Record<string, number> };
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
  trace: TraceLink[];
}

/** The field that names the owner on each owner token. */
export const OWNER = 'owner';

export const tableKey = (...parts: Value[]): string => parts.join('|');

const isObject = (expr: Expr): expr is Exclude<Expr, Value> => typeof expr === 'object';

export function evaluate(expr: Expr, token: Token, net: SystemNet): Value {
  if (!isObject(expr)) return expr;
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
    case 'le': return a <= b;
    case 'ge': return a >= b;
    case 'eq': return args[0] === args[1];
    case 'ne': return args[0] !== args[1];
    default: return args[0] !== true;
  }
}

const reads = (expr: Expr, fields: ReadonlySet<string>): boolean => {
  if (!isObject(expr)) return false;
  if ('field' in expr) return fields.has(expr.field);
  return ('table' in expr ? expr.key : expr.args).some(part => reads(part, fields));
};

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

const resolve = (arc: ResourceArc, owner: Token, net: SystemNet): Token => Object.fromEntries(
  Object.entries(arc.token).map(([field, expr]) => [field, evaluate(expr, owner, net)])
);

class Stepper {
  readonly places: Map<string, SystemPlace>;
  readonly from = new Map<string, SystemTransition[]>();

  constructor(readonly net: SystemNet, readonly ignored: ReadonlySet<string> = new Set(), readonly assume = true) {
    this.places = new Map(net.places.map(place => [place.id, place]));
    net.transitions.forEach(transition => {
      this.from.set(transition.from, [...(this.from.get(transition.from) || []), transition]);
    });
  }

  /** The transitions whose guard the owner meets. A guard part that reads an ignored field has the value of `assume`. */
  candidates(owner: Owner): SystemTransition[] {
    return (this.from.get(owner.place) || []).filter(transition => transition.guard.every(part => (
      reads(part, this.ignored) ? this.assume : evaluate(part, owner.token, this.net) === true
    )));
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
      const readyAt = now + (arc.delay === undefined ? 0 : Number(evaluate(arc.delay, owner.token, this.net)));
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
    owners[index] = { place: target.id, token, readyAt: now + Number(evaluate(transition.delay, owner.token, this.net)) };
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
}

/**
 * Follows every order of firings, without time. Fields in `ignore` leave the
 * tokens, so a measured value such as a battery level does not make the number
 * of situations grow. Guards that read them count as true, as in the check of
 * one behaviour. That can report a stop that the real guards prevent, and it
 * hides a stop that only such a guard could end. With `assume` false they
 * count as false, which shows those stops.
 */
export function checkSystemNet(
  net: SystemNet, options: { limit?: number; ignore?: string[]; assume?: boolean } = {}
): SystemCheck {
  const limit = options.limit ?? 100000;
  const ignored = new Set(options.ignore || []);
  // Delays may read ignored fields, and this check has no time.
  const untimed: SystemNet = {
    ...net,
    transitions: net.transitions.map(t => ({ ...t, delay: 0, gives: t.gives.map(arc => ({ ...arc, delay: undefined })) })),
  };
  const stepper = new Stepper(untimed, ignored, options.assume ?? true);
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
  for (let current = 0; current < markings.length; current += 1) {
    let moves = 0;
    for (let owner = 0; owner < owners; owner += 1) {
      for (const transition of stepper.candidates(markings[current].owners[owner])) {
        const next = stepper.fire(markings[current], owner, transition, 0);
        if (Array.isArray(next)) continue;
        moves += 1;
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
  const result: SystemCheck = { situations: markings.length, complete: open.size === 0, deadlocks, stuckSituations };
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

export interface SystemRun {
  firings: Firing[];
  /** Seconds that each owner stood ready with a firing blocked by a missing resource. */
  waiting: Record<string, number>;
  /** The time at which the run ended. */
  end: number;
  /** Set when the run stopped before `seconds` because no owner can move. */
  stopped?: Wait[];
}

const SAME_TIME_LIMIT = 10000;

/**
 * One run with time. An owner fires the first transition in net order that
 * can fire, as the robot brain does. The owner that is ready for the longest
 * time goes first, then the order of the owner IDs.
 */
export function simulateSystemNet(net: SystemNet, seconds: number): SystemRun {
  const stepper = new Stepper(net);
  let marking = initialSystemMarking(net);
  const firings: Firing[] = [];
  const waiting: Record<string, number> = {};
  marking.owners.forEach(owner => { waiting[String(owner.token[OWNER])] = 0; });
  let now = 0;
  let firedNow = 0;
  for (;;) {
    let fired = false;
    const blocked: string[] = [];
    const ready = marking.owners.map((owner, index) => ({ index, readyAt: owner.readyAt }))
      .filter(owner => owner.readyAt <= now)
      .sort((a, b) => a.readyAt - b.readyAt || a.index - b.index);
    for (const { index } of ready) {
      const owner = marking.owners[index];
      const candidates = stepper.candidates(owner);
      const next = candidates.map(transition => ({ transition, result: stepper.fire(marking, index, transition, now) }))
        .find(({ result }) => !Array.isArray(result));
      if (next) {
        marking = next.result as SystemMarking;
        firings.push({ t: now, owner: String(owner.token[OWNER]), transition: next.transition.id });
        fired = true;
        firedNow += 1;
        if (firedNow > SAME_TIME_LIMIT) {
          throw new Error(`Net "${net.name}" fires without end at ${now} s. Give a delay to a step of its cycle.`);
        }
      } else if (candidates.length > 0) {
        blocked.push(String(owner.token[OWNER]));
      }
    }
    if (fired) continue;
    const next = Math.min(...[...marking.owners, ...marking.resources].map(token => token.readyAt).filter(t => t > now));
    const until = Math.min(next, seconds);
    if (next === Infinity) {
      return { firings, waiting, end: now, stopped: marking.owners.map((_, index) => waitOf(stepper, marking, index, now)) };
    }
    blocked.forEach(owner => { waiting[owner] += until - now; });
    if (next > seconds) return { firings, waiting, end: seconds };
    now = next;
    firedNow = 0;
  }
}
