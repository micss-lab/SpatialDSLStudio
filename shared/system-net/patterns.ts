import { Expr, Value } from '../behaviour/expression';
import { OWNER, ResourceArc, SystemNet, SystemPlace, SystemTransition } from './timed-net';

/**
 * The patterns of a system net. They know no language: a binding gives
 * them the units, the jobs and the zones.
 */

/** A thing that owners share, such as a charger or a unit of heating power. */
export interface ResourceUnit {
  id: string;
  /** The model elements that stand for the unit. */
  sources: string[];
  tokens: number;
  capacity: number | null;
}

/** The owner field with the action word that needs a job, and the job that a step takes. No variable can have such a name. */
export const JOB_WORD = 'job/word';
export const CHOSEN_JOB = 'job/chosen';

/** The job of an owner that has none. */
export const NO_JOB = '';

export interface JobTables {
  /** For each word that goes to a part of a job and each job: the goal. */
  goal: Record<string, Value>;
  /** For each owner and job: the owner can do the job. */
  allowed: Record<string, Value>;
}

/**
 * One place for the jobs that wait. An owner without a job that must go to a
 * part of a job takes one, and gives it back when the job is done.
 */
export function sharedJobs(
  net: SystemNet, id: string, name: string, jobs: Array<{ id: string; waits: boolean }>, tables: JobTables, rank: Expr[], tie: Expr[]
) {
  const pool = sharedResourcePool(net, id, name, jobs.map(job => ({ id: job.id, sources: [job.id], tokens: 1, capacity: 1 })), 'sharedJobs');
  const { free } = net.places.find(place => place.id === id)!;
  jobs.filter(job => !job.waits).forEach(job => { free![job.id] = 0; });
  net.tables[`${id}/goal`] = tables.goal;
  net.tables[`${id}/allowed`] = tables.allowed;
  const job: Expr = { field: 'job' }, word: Expr = { field: JOB_WORD }, chosen: Expr = { field: CHOSEN_JOB };
  return {
    goalOf: (action: string): Expr => ({ table: `${id}/goal`, key: [action, job] }),
    /** True while the owner does not wait for a job. */
    isSet: { op: 'or', args: [{ op: 'ne', args: [job, NO_JOB] }, { op: 'eq', args: [word, ''] }] } as Expr,
    done: { ...pool.arc(job, 1), optional: true } as ResourceArc,
    take: (transitionId: string, transitionName: string, place: string): SystemTransition => ({
      id: transitionId, name: transitionName, from: place, to: place, move: true,
      choose: { as: CHOSEN_JOB, place: id, rank, tie },
      guard: [{ op: 'eq', args: [job, NO_JOB] }, { op: 'ne', args: [word, ''] }, { table: `${id}/allowed`, key: [{ field: OWNER }, chosen] }],
      takes: [pool.arc(chosen, 1)], gives: [],
      set: { job: chosen, goal: { table: `${id}/goal`, key: [word, chosen] } },
      delay: 0,
    }),
  };
}

/** A part of the space that holds a limited number of owners. */
export interface Zone {
  id: string;
  capacity: number;
  /** The owners that start in the zone. */
  occupied: number;
}

/** One place for all units: the `unit` field of a token names the unit, so more units add no places. */
export function sharedResourcePool(net: SystemNet, id: string, name: string, units: ResourceUnit[], rule = 'sharedResourcePool') {
  const limits: Record<string, number> = {};
  units.forEach(unit => { if (unit.capacity !== null) limits[unit.id] = unit.capacity; });
  const place: SystemPlace = {
    id, name, tokenType: ['unit'], capacity: null, capacityBy: { field: 'unit', limits },
    units: Object.fromEntries(units.map(unit => [unit.id, unit.tokens])),
    free: Object.fromEntries(units.map(unit => [unit.id, unit.tokens])), tokens: [],
  };
  net.places.push(place);
  units.forEach(unit => net.trace.push({ target: `${id}/${unit.id}`, sources: unit.sources, rule }));
  return { arc: (unit: Expr, count: number): ResourceArc => ({ place: id, token: { unit }, count }) };
}

export interface ZoneFields {
  /** The owner field with the zone that the owner is in. */
  at: string;
  /** The owner field with the zone that the owner goes to. */
  goal: string;
}

/** The next zone and the goal of an owner that has no way to go. No such zone exists, so the owner waits for it. */
export const NO_ZONE = '';

export interface ZoneTables {
  /** The next zone on the way, by zone and goal. */
  next: Record<string, Value>;
  /** Metres through a zone, by the zone before it, the zone, and the zone after it. */
  cross: Record<string, Value>;
}

export interface MoveTime {
  /** Seconds to drive a distance in a zone. */
  seconds: (distance: Expr, zone: Expr) => Expr;
  /** What a move changes on the owner token, for a distance. */
  set: (distance: Expr) => Record<string, Expr>;
}

/**
 * One place for the free room of all zones. An owner moves from its zone to
 * the next zone only when that zone has room, and gives the room of its old
 * zone back. Then it takes the time to cross the zone, so it asks for the next
 * room at the border.
 */
export function zoneWithCapacity(
  net: SystemNet, id: string, name: string, zones: Zone[], tables: ZoneTables, fields: ZoneFields, time: MoveTime
) {
  const limits: Record<string, number> = {};
  zones.forEach(zone => { limits[zone.id] = zone.capacity; });
  net.places.push({
    id, name, tokenType: ['zone'], capacity: null, capacityBy: { field: 'zone', limits }, units: { ...limits },
    free: Object.fromEntries(zones.map(zone => [zone.id, zone.capacity - zone.occupied])), tokens: [],
  });
  zones.forEach(zone => net.trace.push({ target: `${id}/${zone.id}`, sources: [zone.id], rule: 'zoneWithCapacity' }));
  net.tables[`${id}/next`] = tables.next;
  net.tables[`${id}/cross`] = tables.cross;
  const at: Expr = { field: fields.at };
  const goal: Expr = { field: fields.goal };
  const next: Expr = { table: `${id}/next`, key: [at, goal] };
  const metres: Expr = { table: `${id}/cross`, key: [at, next, { table: `${id}/next`, key: [next, goal] }] };
  return {
    /** The transition that moves an owner one zone on while it stays in a place of its behaviour. */
    advance: (transitionId: string, transitionName: string, place: string): SystemTransition => ({
      id: transitionId, name: transitionName, from: place, to: place, move: true,
      guard: [{ op: 'ne', args: [at, goal] }],
      takes: [{ place: id, token: { zone: next }, count: 1 }],
      gives: [{ place: id, token: { zone: at }, count: 1 }],
      set: { [fields.at]: next, ...time.set(metres) },
      delay: time.seconds(metres, next),
    }),
  };
}
