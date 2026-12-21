import { BehaviourElement, BehaviourNet, modelBehaviours } from './behaviour-net';

/**
 * Checks of a behaviour net before a run.
 *
 * The firing rule is the rule of the robot brain (warehouse_sim/behaviour.py).
 * A place with `initialTokens` above 0 holds shared tokens. Every other place
 * holds robots, and each robot is one token. A transition fires when its input
 * places hold enough tokens and its output places have room within their
 * capacity after the step. The brain also needs the guard to be true; these
 * checks treat every guard as possibly true.
 */

export const MARKING_LIMIT = 10000;

/** Tokens per place, in the order of `net.places`. Infinity marks a place whose tokens grow without end. */
export type Marking = number[];

export interface ReachabilityEdge {
  from: number;
  transition: string;
  to: number;
}

export interface ReachabilityGraph {
  /** The reachable markings; the first is the initial marking. */
  markings: Marking[];
  edges: ReachabilityEdge[];
  /** False when the search stopped at the marking limit before it saw every marking. */
  complete: boolean;
}

export interface NetAnalysis {
  graph: ReachabilityGraph;
  /** The markings where no transition can fire, by index, nearest to the start first. */
  deadlocks: number[];
  /** Transition IDs. Empty when the search is not complete. */
  deadTransitions: string[];
  unboundedPlaces: string[];
  /** Place IDs that never hold a token. Empty when the search is not complete. */
  emptyPlaces: string[];
}

export interface BehaviourFinding {
  severity: 'error' | 'warning';
  message: string;
  /** The behaviour, transition, place or state that the finding is about. */
  elementId: string;
  relatedElementIds?: string[];
  location: string;
}

interface Step {
  id: string;
  /** Tokens that each input place must hold. */
  needs: Array<[number, number]>;
  /** The change of each place when the transition fires. */
  changes: Array<[number, number]>;
}

const stepsOf = (net: BehaviourNet): Step[] => {
  const index: Record<string, number> = {};
  net.places.forEach((place, i) => { index[place.id] = i; });
  return net.transitions.map(transition => {
    const needs: Record<number, number> = {};
    const changes: Record<number, number> = {};
    net.arcs.forEach(arc => {
      if (arc.to === transition.id && arc.from in index) {
        needs[index[arc.from]] = (needs[index[arc.from]] || 0) + arc.weight;
        changes[index[arc.from]] = (changes[index[arc.from]] || 0) - arc.weight;
      } else if (arc.from === transition.id && arc.to in index) {
        changes[index[arc.to]] = (changes[index[arc.to]] || 0) + arc.weight;
      }
    });
    const pairs = (record: Record<number, number>) => Object.keys(record)
      .map(key => [Number(key), record[Number(key)]] as [number, number])
      .filter(([, value]) => value !== 0);
    return { id: transition.id, needs: pairs(needs), changes: pairs(changes) };
  });
};

const canFire = (step: Step, marking: Marking, capacities: Array<number | null>): boolean => (
  step.needs.every(([place, need]) => marking[place] >= need)
  && step.changes.every(([place, change]) => {
    const capacity = capacities[place];
    return change <= 0 || capacity === null || marking[place] + change <= capacity;
  })
);

const fire = (step: Step, marking: Marking): Marking => {
  const next = marking.slice();
  step.changes.forEach(([place, change]) => { next[place] += change; });
  return next;
};

/** The start marking: the shared tokens, and one token for each robot in the place where robots start. */
export const initialMarking = (net: BehaviourNet, robots: number): Marking => (
  net.places.map(place => place.initialTokens + (place.robotStart ? robots : 0))
);

/** The IDs of the transitions that can fire in a marking, in the order of `net.transitions`. Guards are not read. */
export function enabledTransitions(net: BehaviourNet, marking: Marking): string[] {
  const capacities = net.places.map(place => place.capacity);
  return stepsOf(net).filter(step => canFire(step, marking, capacities)).map(step => step.id);
}

/** The marking after the transition fires. */
export function fireTransition(net: BehaviourNet, marking: Marking, transitionId: string): Marking {
  const step = stepsOf(net).find(candidate => candidate.id === transitionId);
  if (!step || !canFire(step, marking, net.places.map(place => place.capacity))) {
    throw new Error(`Transition ${transitionId} of behaviour "${net.name}" cannot fire.`);
  }
  return fire(step, marking);
}

/**
 * The reachability graph of a net for a number of robots, stopped at `limit` markings.
 * If a marking covers an earlier marking on its path and grows only in places
 * without a capacity, the firing sequence between them can repeat without end,
 * so those places become Infinity. This keeps the graph finite.
 */
export function reachabilityGraph(net: BehaviourNet, robots: number, limit = MARKING_LIMIT): ReachabilityGraph {
  const capacities = net.places.map(place => place.capacity);
  const steps = stepsOf(net);
  const initial = initialMarking(net, robots);
  const markings: Marking[] = [initial];
  const parents: number[] = [-1];
  const indexByKey = new Map<string, number>([[initial.join(','), 0]]);
  const edges: ReachabilityEdge[] = [];
  let complete = true;

  for (let current = 0; current < markings.length; current++) {
    const marking = markings[current];
    for (const step of steps) {
      if (!canFire(step, marking, capacities)) continue;
      const next = fire(step, marking);
      for (let ancestor = current; ancestor >= 0; ancestor = parents[ancestor]) {
        const earlier = markings[ancestor];
        const covers = next.every((tokens, place) => (
          capacities[place] === null ? tokens >= earlier[place] : tokens === earlier[place]
        ));
        if (covers) next.forEach((tokens, place) => { if (tokens > earlier[place]) next[place] = Infinity; });
      }
      const key = next.join(',');
      let target = indexByKey.get(key);
      if (target === undefined) {
        if (markings.length >= limit) {
          complete = false;
          continue;
        }
        target = markings.length;
        markings.push(next);
        parents.push(current);
        indexByKey.set(key, target);
      }
      edges.push({ from: current, transition: step.id, to: target });
    }
  }
  return { markings, edges, complete };
}

export function analyseNet(net: BehaviourNet, robots: number, limit = MARKING_LIMIT): NetAnalysis {
  const graph = reachabilityGraph(net, robots, limit);
  const capacities = net.places.map(place => place.capacity);
  const steps = stepsOf(net);
  const fired = new Set(graph.edges.map(edge => edge.transition));
  return {
    graph,
    deadlocks: graph.markings.map((_, index) => index)
      .filter(index => steps.every(step => !canFire(step, graph.markings[index], capacities))),
    deadTransitions: graph.complete ? net.transitions.map(t => t.id).filter(id => !fired.has(id)) : [],
    unboundedPlaces: net.places.filter((_, place) => graph.markings.some(m => m[place] === Infinity)).map(p => p.id),
    emptyPlaces: graph.complete
      ? net.places.filter((_, place) => graph.markings.every(m => m[place] === 0)).map(p => p.id)
      : [],
  };
}

const quoted = (name: string) => `"${name}"`;

const robotWord = (robots: number) => (robots === 1 ? '1 robot' : `${robots} robots`);

const GUARD_NOTE = 'This check treats every guard as possibly true.';

/** The problems that stop the robot brain before a run, as the brain reports them. */
function runProblems(net: BehaviourNet, robots: number, location: string): BehaviourFinding[] | null {
  const starts = net.places.filter(place => place.robotStart);
  if (starts.length !== 1) return null;
  const owner = `of behaviour ${quoted(net.name)}`;
  const start = starts[0];
  if (start.initialTokens > 0) {
    return [{
      severity: 'error', elementId: start.id, location,
      message: `Place ${quoted(start.name)} ${owner} is where robots start, so it cannot hold shared tokens (InitialTokens).`,
    }];
  }
  const findings: BehaviourFinding[] = [];
  if (start.capacity !== null && start.capacity < robots) {
    findings.push({
      severity: 'error', elementId: start.id, location,
      message: `Place ${quoted(start.name)} ${owner} has Capacity ${start.capacity}, but ${robotWord(robots)} start there.`,
    });
  }
  const robotPlaces = new Set(net.places.filter(place => place.initialTokens === 0).map(place => place.id));
  let incomplete = false;
  net.transitions.forEach(transition => {
    const inputs = net.arcs.filter(arc => arc.to === transition.id);
    const outputs = net.arcs.filter(arc => arc.from === transition.id);
    if (inputs.length === 0 || outputs.length === 0) {
      incomplete = true;
      return;
    }
    const robotIn = inputs.filter(arc => robotPlaces.has(arc.from));
    const robotOut = outputs.filter(arc => robotPlaces.has(arc.to));
    if (robotIn.length !== 1 || robotOut.length !== 1 || robotIn[0].weight !== 1 || robotOut[0].weight !== 1) {
      findings.push({
        severity: 'error', elementId: transition.id, location,
        message: `Transition ${quoted(transition.name)} ${owner} needs one arc of weight 1 from a place that holds robots`
          + ' and one arc of weight 1 to such a place. A place with InitialTokens holds shared tokens, not robots.',
      });
    }
  });
  return incomplete && findings.length === 0 ? null : findings;
}

/** The findings for one net. Missing starts and missing arcs are left to the structure constraints. */
export function netFindings(net: BehaviourNet, robots: number, limit = MARKING_LIMIT): BehaviourFinding[] {
  const location = 'behaviourAnalysis';
  const problems = runProblems(net, robots, `${location}.cannotRun`);
  if (problems === null) return [];
  if (problems.length > 0) return problems;

  const analysis = analyseNet(net, robots, limit);
  const { graph } = analysis;
  const owner = `of behaviour ${quoted(net.name)}`;
  const nameOf: Record<string, string> = {};
  [...net.places, ...net.transitions].forEach(item => { nameOf[item.id] = item.name; });
  const findings: BehaviourFinding[] = [];

  if (!graph.complete) {
    findings.push({
      severity: 'warning', elementId: net.id, location: `${location}.limit`,
      message: `The check of behaviour ${quoted(net.name)} stopped after ${limit} situations, before it saw all of them.`
        + ' It can miss deadlocks, and it does not report transitions that never fire or states that no robot reaches.',
    });
  }

  if (analysis.deadlocks.length > 0) {
    const marking = graph.markings[analysis.deadlocks[0]];
    const robotPlaces = net.places
      .map((place, index) => ({ place, tokens: marking[index] }))
      .filter(({ place, tokens }) => place.initialTokens === 0 && tokens > 0);
    const where = robotPlaces.map(({ place, tokens }) => `${robotWord(tokens)} in ${quoted(place.name)}`).join(' and ');
    const path = pathTo(graph, analysis.deadlocks[0]).map(id => quoted(nameOf[id]));
    const others = analysis.deadlocks.length - 1;
    findings.push({
      severity: 'error', elementId: net.id, location: `${location}.deadlock`,
      relatedElementIds: robotPlaces.map(({ place }) => place.id),
      message: `Deadlock in behaviour ${quoted(net.name)} with ${robotWord(robots)}: no transition can fire`
        + ` when there is ${where}, so the robots stop for good.`
        + (path.length > 0 ? ` These transitions lead there: ${path.join(', ')}.` : '')
        + (others > 0 ? ` ${others} other ${others === 1 ? 'situation also stops' : 'situations also stop'} the robots.` : '')
        + ` ${GUARD_NOTE}`,
    });
  }

  analysis.deadTransitions.forEach(id => findings.push({
    severity: 'error', elementId: id, relatedElementIds: [net.id], location: `${location}.deadTransition`,
    message: `Transition ${quoted(nameOf[id])} ${owner} can never fire with ${robotWord(robots)}. ${GUARD_NOTE}`,
  }));

  analysis.unboundedPlaces.forEach(id => findings.push({
    severity: 'warning', elementId: id, relatedElementIds: [net.id], location: `${location}.unboundedPlace`,
    message: `Place ${quoted(nameOf[id])} ${owner} has no token limit: its tokens can grow without end.`
      + ' Give it a Capacity, or change its arcs.',
  }));

  if (net.source === 'StateMachine') {
    analysis.emptyPlaces.forEach(id => findings.push({
      severity: 'warning', elementId: id, relatedElementIds: [net.id], location: `${location}.unreachableState`,
      message: `No robot can reach state ${quoted(nameOf[id])} ${owner}. ${GUARD_NOTE}`,
    }));
  }
  return findings;
}

const pathTo = (graph: ReachabilityGraph, target: number): string[] => {
  const via = new Map<number, ReachabilityEdge>();
  for (const edge of graph.edges) {
    if (edge.to !== 0 && !via.has(edge.to)) via.set(edge.to, edge);
  }
  const path: string[] = [];
  for (let marking = target; marking !== 0;) {
    const edge = via.get(marking);
    if (!edge) break;
    path.unshift(edge.transition);
    marking = edge.from;
  }
  return path;
};

/**
 * The findings for every StateMachine and PetriNet of a model. Each behaviour
 * is checked once, for the number of mobile robots that use it (at least 1).
 */
export function behaviourFindings(elements: BehaviourElement[], limit = MARKING_LIMIT): BehaviourFinding[] {
  return modelBehaviours(elements).flatMap(({ net, robots }) => netFindings(net, robots, limit));
}
