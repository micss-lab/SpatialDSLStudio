import { checkSystemNet, SystemNet, SystemTransition } from '../../../../shared/system-net/timed-net';
import { sharedResourcePool } from '../../../../shared/system-net/patterns';

/** A small random number generator, so that each run tests the same nets. */
const randomFrom = (seed: number) => (n: number): number => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return (seed >> 8) % n;
};

const STATES = ['s0', 's1', 's2'];
const SENSOR_VALUES = [0, 10];
type Guard = { expr: any; holds: (v: number, sensor: number) => boolean; needsSensor: (v: number) => boolean; event?: true };
const isV = (value: number) => ({ op: 'eq', args: [{ field: 'v' }, value] });
const hot = { op: 'gt', args: [{ field: 'sensor' }, 5] };
const GUARDS: Guard[] = [
  { expr: true, holds: () => true, needsSensor: () => false },
  { expr: true, holds: () => true, needsSensor: () => true, event: true },
  { expr: isV(1), holds: v => v === 1, needsSensor: () => false },
  { expr: hot, holds: (_, sensor) => sensor > 5, needsSensor: () => true },
  { expr: { op: 'and', args: [hot, isV(1)] }, holds: (v, sensor) => sensor > 5 && v === 1, needsSensor: () => true },
  { expr: { op: 'or', args: [{ op: 'not', args: [hot] }, isV(0)] }, holds: (v, sensor) => sensor <= 5 || v === 0, needsSensor: v => v !== 0 },
];
const ACTIONS = [
  { set: {}, value: (v: number) => v },
  { set: { v: { op: 'sub', args: [1, { field: 'v' }] } }, value: (v: number) => 1 - v },
];

interface Step { id: string; from: string; to: string; guard: Guard; action: typeof ACTIONS[number]; takes: string[]; gives: string[] }
interface Situation { owners: Array<{ place: string; v: number }>; free: Record<string, number> }

function randomNet(seed: number) {
  const random = randomFrom(seed);
  const units = ['x', 'y'].map(id => ({ id, sources: [id], tokens: random(3), capacity: 2 }));
  const room = random(2) === 0 ? 1 : null;
  const some = () => units.map(unit => unit.id).filter(() => random(3) === 0);
  const steps: Step[] = Array.from({ length: 3 + random(4) }, (_, i) => ({
    id: `t${i}`, from: STATES[random(3)], to: STATES[random(3)], guard: GUARDS[random(GUARDS.length)],
    action: ACTIONS[random(2)], takes: some(), gives: some(),
  }));
  const owners = Array.from({ length: 1 + random(3) }, (_, i) => `o${i}`);
  const net: SystemNet = { id: 'n', name: 'n', places: [], transitions: [], tables: {}, trace: [], measured: ['sensor'] };
  const pool = sharedResourcePool(net, 'pool', 'Pool', units);
  STATES.forEach((id, i) => net.places.push({
    id, name: id, tokenType: ['owner', 'v', 'sensor'], capacity: i === 1 ? room : null,
    tokens: i === 0 ? owners.map(owner => ({ owner, v: 0, sensor: 0 })) : [],
  }));
  steps.forEach(({ id, from, to, guard, action, takes, gives }) => net.transitions.push({
    id, name: id, from, to, guard: [guard.expr], ...(guard.event && { outside: true }), set: action.set, delay: 1,
    takes: takes.map(unit => pool.arc(unit, 1)), gives: gives.map(unit => pool.arc(unit, 1)),
  } as SystemTransition));
  return { net, steps, units, room, owners };
}

/** The same check, written again in the simplest way. */
function bruteForce({ steps, units, room, owners }: ReturnType<typeof randomNet>, trustOutside: boolean) {
  const start: Situation = {
    owners: owners.map(() => ({ place: 's0', v: 0 })), free: Object.fromEntries(units.map(unit => [unit.id, unit.tokens])),
  };
  const met = ({ place, v }: Situation['owners'][number]) => steps
    .filter(step => step.from === place && SENSOR_VALUES.some(sensor => step.guard.holds(v, sensor)));
  const countsOn = (owner: Situation['owners'][number], step: Step): boolean => trustOutside || !step.guard.needsSensor(owner.v)
    || !met(owner).some(other => !other.guard.needsSensor(owner.v)
      && (other.to !== owner.place || other.action.value(owner.v) !== owner.v || other.takes.length + other.gives.length > 0));
  const after = ({ owners: all, free }: Situation, index: number, step: Step): Situation | undefined => {
    const left = { ...free };
    step.takes.forEach(unit => { left[unit] -= 1; });
    if (Object.values(left).some(count => count < 0)) return undefined;
    step.gives.forEach(unit => { left[unit] += 1; });
    if (units.some(unit => left[unit.id] > unit.capacity)) return undefined;
    if (step.to === 's1' && step.from !== 's1' && room !== null && all.filter(other => other.place === 's1').length >= room) return undefined;
    return { owners: all.map((owner, i) => (i === index ? { place: step.to, v: step.action.value(owner.v) } : owner)), free: left };
  };
  const seen = [start];
  const keys = [JSON.stringify(start)];
  const edges: Array<{ from: number; to: number; owner: number }> = [];
  const fired = new Set<string>();
  for (let from = 0; from < seen.length; from += 1) {
    seen[from].owners.forEach((owner, index) => met(owner).forEach(step => {
      const next = after(seen[from], index, step);
      if (!next) return;
      fired.add(step.id);
      const key = JSON.stringify(next);
      if (!keys.includes(key)) { keys.push(key); seen.push(next); }
      if (countsOn(owner, step)) edges.push({ from, to: keys.indexOf(key), owner: index });
    }));
  }
  const canMove = (situation: number, owner: number): boolean => {
    const reached = [situation];
    for (const at of reached) {
      for (const edge of edges.filter(candidate => candidate.from === at)) {
        if (edge.owner === owner) return true;
        if (!reached.includes(edge.to)) reached.push(edge.to);
      }
    }
    return false;
  };
  const stuck = seen.filter((situation, i) => situation.owners.some((owner, index) => (
    steps.some(step => step.from === owner.place) && !canMove(i, index)
  )));
  return { situations: seen.length, stuckSituations: stuck.length, neverFired: steps.map(step => step.id).filter(id => !fired.has(id)) };
}

describe('the check of a system net', () => {
  [true, false].forEach(trustOutside => {
    it(`finds the same as a simple search on random nets, with trustOutside ${trustOutside}`, () => {
      let withStuck = 0;
      for (let seed = 1; seed <= 300; seed += 1) {
        const random = randomNet(seed);
        const { situations, stuckSituations, neverFired } = checkSystemNet(random.net, { trustOutside });
        const expected = bruteForce(random, trustOutside);
        expect({ seed, situations, stuckSituations, neverFired }).toEqual({ seed, ...expected });
        if (stuckSituations > 0) withStuck += 1;
      }
      expect(withStuck).toBeGreaterThan(50);
      expect(withStuck).toBeLessThan(280);
    });
  });
});
