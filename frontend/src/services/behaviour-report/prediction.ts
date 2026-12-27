import { OWNER, SystemNet, SystemRun, initialOwners } from '../system-net/timed-net';
import { NetNames, Named } from './names';

/** The steps of one owner in a recorded run, with the element IDs of the net. */
export interface RecordedOwner {
  owner: string;
  steps: Array<{ t: number; transition: string }>;
}

export interface StepTimes {
  times: number;
  /** The median of the seconds since the step before it. */
  seconds?: number;
}

export interface StepComparison {
  transition: Named;
  recorded: StepTimes;
  predicted: StepTimes;
}

export interface OwnerComparison {
  owner: Named;
  recorded: number;
  predicted: number;
  /** How many steps from the start are the same in both runs. */
  sameFromStart: number;
  steps: StepComparison[];
}

type Step = RecordedOwner['steps'][number];

const median = (values: number[]): number | undefined => {
  const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
  return sorted.length === 0 ? undefined : (sorted[Math.ceil(sorted.length / 2) - 1] + sorted[middle]) / 2;
};

const timesOf = (steps: Step[], transition: string): StepTimes => {
  const waits = steps.flatMap((step, index) => (step.transition === transition ? [step.t - (index > 0 ? steps[index - 1].t : 0)] : []));
  return { times: waits.length, seconds: median(waits) };
};

/** Compares the steps of a recorded run with a timed run of the same length, owner by owner. */
export function comparePrediction(net: SystemNet, names: NetNames, run: SystemRun, recording: RecordedOwner[]): OwnerComparison[] {
  const owners = new Set(initialOwners(net).map(({ token }) => String(token[OWNER])));
  return recording.filter(({ owner }) => owners.has(owner)).map(({ owner, steps }) => {
    const predicted = run.firings.filter(firing => firing.owner === owner && !names.isMove(firing.transition));
    const different = steps.findIndex((step, index) => step.transition !== predicted[index]?.transition);
    const used = new Set([...steps, ...predicted].map(({ transition }) => transition));
    return {
      owner: names.owner(owner),
      recorded: steps.length,
      predicted: predicted.length,
      sameFromStart: different < 0 ? steps.length : different,
      steps: net.transitions.filter(({ id }) => used.has(id)).map(({ id }) => ({
        transition: names.transition(id), recorded: timesOf(steps, id), predicted: timesOf(predicted, id),
      })),
    };
  });
}
