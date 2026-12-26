import { Expr, Value } from '../behaviour/expression';
import { ResourceArc, SystemNet, SystemPlace, SystemTransition } from './timed-net';

/**
 * The two patterns of a system net. They know no language: a binding gives
 * them the units and the zones.
 */

/** A thing that owners share, such as a charger or a unit of heating power. */
export interface ResourceUnit {
  id: string;
  /** The model elements that stand for the unit. */
  sources: string[];
  tokens: number;
  capacity: number | null;
}

/** A part of the space that holds a limited number of owners. */
export interface Zone {
  id: string;
  capacity: number;
  /** The owners that start in the zone. */
  occupied: number;
}

/** One place for all units: the `unit` field of a token names the unit, so more units add no places. */
export function sharedResourcePool(net: SystemNet, id: string, name: string, units: ResourceUnit[]) {
  const limits: Record<string, number> = {};
  units.forEach(unit => { if (unit.capacity !== null) limits[unit.id] = unit.capacity; });
  const place: SystemPlace = {
    id, name, tokenType: ['unit'], capacity: null, capacityBy: { field: 'unit', limits },
    units: Object.fromEntries(units.map(unit => [unit.id, unit.tokens])),
    free: Object.fromEntries(units.map(unit => [unit.id, unit.tokens])), tokens: [],
  };
  net.places.push(place);
  units.forEach(unit => net.trace.push({ target: `${id}/${unit.id}`, sources: unit.sources, rule: 'sharedResourcePool' }));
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
