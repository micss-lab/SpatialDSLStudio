import { OWNER, OwnerRun, SystemNet, SystemRun, initialOwners, summariseRun } from '../system-net/timed-net';
import { NetNames, Named } from './names';
import { WaitReport, describeWait } from './waits';

export interface BehaviourRunReport {
  behaviour: Named;
  states: Array<{ id: string; state: Named }>;
  owners: Array<OwnerRun & { name: Named }>;
}

export interface UseRow {
  id: string;
  unit: Named;
  /** Room in an area, not a shared resource. */
  space: boolean;
  total: number;
  /** From 0 to 1. */
  use: number;
}

export interface RunReport {
  /** The seconds at which the run ended. */
  end: number;
  behaviours: BehaviourRunReport[];
  /** The busiest first. */
  use: UseRow[];
  fired: Array<{ id: string; behaviour: Named; transition: Named; times: number }>;
  /** Why the run stopped before its time, for each owner. */
  stopped?: WaitReport[];
}

export function runReport(net: SystemNet, names: NetNames, run: SystemRun): RunReport {
  const summary = summariseRun(net, run);
  const start: Record<string, string> = {};
  initialOwners(net).forEach(owner => { start[String(owner.token[OWNER])] = owner.place; });
  const behaviours: BehaviourRunReport[] = [];
  const keyOf = (behaviour: Named): string => behaviour.id || behaviour.name;
  net.places.filter(place => place.tokenType.indexOf(OWNER) >= 0).forEach(place => {
    const behaviour = names.behaviourOf(place.id);
    let group = behaviours.find(candidate => keyOf(candidate.behaviour) === keyOf(behaviour));
    if (!group) {
      group = {
        behaviour, states: [],
        owners: summary.owners.filter(({ owner }) => keyOf(names.behaviourOf(start[owner])) === keyOf(behaviour))
          .map(owner => ({ ...owner, name: names.owner(owner.owner) })),
      };
      behaviours.push(group);
    }
    group.states.push({ id: place.id, state: names.state(place.id) });
  });
  return {
    end: run.end,
    behaviours,
    use: summary.resources
      .map(({ place, unit, total, use }) => ({ id: `${place}/${unit}`, unit: names.unit(place, unit), space: names.isSpace(place), total, use }))
      // The room outside the space has no limit that an owner can meet.
      .filter(row => row.total > 0 && !(row.space && row.unit.id === undefined))
      .sort((a, b) => b.use - a.use),
    fired: net.transitions.map(({ id }) => ({
      id, behaviour: names.behaviourOf(id), transition: names.transition(id), times: summary.fired[id] || 0,
    })),
    ...(run.stopped && {
      stopped: run.stopped.map(wait => describeWait(net, names, wait, run.stopped!)),
    }),
  };
}
