import {
  BehaviourElement,
  BehaviourLanguage,
  BehaviourNet,
  WordList,
  hasRole,
  isBehaviour,
  isSharedPlace,
  isTransition,
  lookup,
  modelBehaviours,
  parseActions,
  single,
} from './behaviour-net';

/**
 * Checks of a behaviour net before a run.
 *
 * The firing rule is the rule of the runtimes, such as the robot brain
 * (warehouse_sim/behaviour.py). A place that is `shared` or has
 * `initialTokens` above 0 holds shared tokens. Every other place holds owners, and each owner is one token.
 * A transition fires when its input places hold enough tokens and its output
 * places have room within their capacity after the step. A runtime also needs
 * the guard to be true; these checks treat every guard as possibly true.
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
  /** The behaviour, transition, place, state or arc that the finding is about. Not set for a finding about the language. */
  elementId?: string;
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

/** The start marking: the shared tokens, and one token for each owner in the place where owners start. */
export const initialMarking = (net: BehaviourNet, owners: number): Marking => (
  net.places.map(place => place.initialTokens + (place.robotStart ? owners : 0))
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
 * The reachability graph of a net for a number of owners, stopped at `limit` markings.
 * If a marking covers an earlier marking on its path and grows only in places
 * without a capacity, the firing sequence between them can repeat without end,
 * so those places become Infinity. This keeps the graph finite.
 */
export function reachabilityGraph(net: BehaviourNet, owners: number, limit = MARKING_LIMIT): ReachabilityGraph {
  const capacities = net.places.map(place => place.capacity);
  const steps = stepsOf(net);
  const initial = initialMarking(net, owners);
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

export function analyseNet(net: BehaviourNet, owners: number, limit = MARKING_LIMIT): NetAnalysis {
  const graph = reachabilityGraph(net, owners, limit);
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

const ownerWord = (owners: number) => (owners === 1 ? '1 owner' : `${owners} owners`);

const GUARD_NOTE = 'This check treats every guard as possibly true.';

/** The problems that stop a runtime before a run, as the robot brain reports them. */
function runProblems(net: BehaviourNet, owners: number, location: string): BehaviourFinding[] | null {
  const starts = net.places.filter(place => place.robotStart);
  if (starts.length !== 1) return null;
  const owner = `of behaviour ${quoted(net.name)}`;
  const start = starts[0];
  if (isSharedPlace(start)) {
    return [{
      severity: 'error', elementId: start.id, location,
      message: `Place ${quoted(start.name)} ${owner} is where owners start, so it cannot hold shared tokens (InitialTokens or Shared).`,
    }];
  }
  const findings: BehaviourFinding[] = [];
  if (start.capacity !== null && start.capacity < owners) {
    findings.push({
      severity: 'error', elementId: start.id, location,
      message: `Place ${quoted(start.name)} ${owner} has Capacity ${start.capacity}, but ${ownerWord(owners)} start there.`,
    });
  }
  const ownerPlaces = new Set(net.places.filter(place => !isSharedPlace(place)).map(place => place.id));
  let incomplete = false;
  net.transitions.forEach(transition => {
    const inputs = net.arcs.filter(arc => arc.to === transition.id);
    const outputs = net.arcs.filter(arc => arc.from === transition.id);
    if (inputs.length === 0 || outputs.length === 0) {
      incomplete = true;
      return;
    }
    const ownerIn = inputs.filter(arc => ownerPlaces.has(arc.from));
    const ownerOut = outputs.filter(arc => ownerPlaces.has(arc.to));
    if (ownerIn.length !== 1 || ownerOut.length !== 1 || ownerIn[0].weight !== 1 || ownerOut[0].weight !== 1) {
      findings.push({
        severity: 'error', elementId: transition.id, location,
        message: `Transition ${quoted(transition.name)} ${owner} needs one arc of weight 1 from a place that holds owners`
          + ' and one arc of weight 1 to such a place. A place with InitialTokens or Shared holds shared tokens, not owners.',
      });
    }
  });
  return incomplete && findings.length === 0 ? null : findings;
}

/** The findings for one net. Missing starts and missing arcs are left to the structure checks. */
export function netFindings(net: BehaviourNet, owners: number, limit = MARKING_LIMIT): BehaviourFinding[] {
  const location = 'behaviourAnalysis';
  const problems = runProblems(net, owners, `${location}.cannotRun`);
  if (problems === null) return [];
  if (problems.length > 0) return problems;

  const analysis = analyseNet(net, owners, limit);
  const { graph } = analysis;
  const owner = `of behaviour ${quoted(net.name)}`;
  const nameOf: Record<string, string> = {};
  [...net.places, ...net.transitions].forEach(item => { nameOf[item.id] = item.name; });
  const findings: BehaviourFinding[] = [];

  if (!graph.complete) {
    findings.push({
      severity: 'warning', elementId: net.id, location: `${location}.limit`,
      message: `The check of behaviour ${quoted(net.name)} stopped after ${limit} situations, before it saw all of them.`
        + ' It can miss deadlocks, and it does not report transitions that never fire or states that no owner reaches.',
    });
  }

  if (analysis.deadlocks.length > 0) {
    const marking = graph.markings[analysis.deadlocks[0]];
    const ownerPlaces = net.places
      .map((place, index) => ({ place, tokens: marking[index] }))
      .filter(({ place, tokens }) => !isSharedPlace(place) && tokens > 0);
    const where = ownerPlaces.map(({ place, tokens }) => `${ownerWord(tokens)} in ${quoted(place.name)}`).join(' and ');
    const path = pathTo(graph, analysis.deadlocks[0]).map(id => quoted(nameOf[id]));
    const others = analysis.deadlocks.length - 1;
    findings.push({
      severity: 'error', elementId: net.id, location: `${location}.deadlock`,
      relatedElementIds: ownerPlaces.map(({ place }) => place.id),
      message: `Deadlock in behaviour ${quoted(net.name)} with ${ownerWord(owners)}: no transition can fire`
        + ` when there is ${where}, so the owners stop for good.`
        + (path.length > 0 ? ` These transitions lead there: ${path.join(', ')}.` : '')
        + (others > 0 ? ` ${others} other ${others === 1 ? 'situation also stops' : 'situations also stop'} the owners.` : '')
        + ` ${GUARD_NOTE}`,
    });
  }

  analysis.deadTransitions.forEach(id => findings.push({
    severity: 'error', elementId: id, relatedElementIds: [net.id], location: `${location}.deadTransition`,
    message: `Transition ${quoted(nameOf[id])} ${owner} can never fire with ${ownerWord(owners)}. ${GUARD_NOTE}`,
  }));

  analysis.unboundedPlaces.forEach(id => findings.push({
    severity: 'warning', elementId: id, relatedElementIds: [net.id], location: `${location}.unboundedPlace`,
    message: `Place ${quoted(nameOf[id])} ${owner} has no token limit: its tokens can grow without end.`
      + ' Give it a Capacity, or change its arcs.',
  }));

  if (net.source === 'StateMachine') {
    analysis.emptyPlaces.forEach(id => findings.push({
      severity: 'warning', elementId: id, relatedElementIds: [net.id], location: `${location}.unreachableState`,
      message: `No owner can reach state ${quoted(nameOf[id])} ${owner}. ${GUARD_NOTE}`,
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


const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === '';

/**
 * The structure checks of the Behaviour library: one start in each state
 * machine and Petri net, one default behaviour at most, valid tokens and
 * capacities, arcs that join a place and a transition, and net transitions
 * with arcs in and out.
 */
export function structureFindings(elements: BehaviourElement[]): BehaviourFinding[] {
  const location = 'behaviourStructure';
  const find = lookup(elements);
  const arcs = elements.filter(element => hasRole(element, 'Arc'));
  const defaults = elements.filter(element => isBehaviour(element) && element.attributes.Default === true);
  const findings: BehaviourFinding[] = [];
  elements.forEach(element => {
    const name = quoted(element.name);
    if (isBehaviour(element)) {
      const machine = hasRole(element, 'StateMachine');
      const starts = (machine ? find(element.references.states, 'State') : find(element.references.places, 'Place'))
        .filter(start => start.attributes.Initial === true);
      if (starts.length !== 1) {
        findings.push({
          severity: 'error', elementId: element.id, relatedElementIds: starts.map(start => start.id), location: `${location}.start`,
          message: machine
            ? `State machine ${name} needs exactly one initial state (Initial), but it has ${starts.length}. Each owner starts in it.`
            : `Petri net ${name} needs exactly one start place (Initial), but it has ${starts.length}.`
              + ' Each owner that follows the net is a token that starts in it.',
        });
      }
      if (defaults.length > 1 && element.attributes.Default === true) {
        findings.push({
          severity: 'error', elementId: element.id, location: `${location}.default`,
          relatedElementIds: defaults.filter(other => other.id !== element.id).map(other => other.id),
          message: `Behaviour ${name} is one of ${defaults.length} default behaviours (Default). Only one behaviour can be`
            + ' the default. An owner without its own behaviour follows the default behaviour.',
        });
      }
    }
    if (hasRole(element, 'Place')) {
      const tokens = Number(element.attributes.InitialTokens || 0);
      const capacity = Number(element.attributes.Capacity);
      if (!Number.isInteger(tokens) || tokens < 0) {
        findings.push({
          severity: 'error', elementId: element.id, location: `${location}.tokens`,
          message: `Place ${name} has InitialTokens ${String(element.attributes.InitialTokens)}. Use a whole number of 0 or more.`
            + ' These tokens are not owners, for example a free machine.',
        });
      } else if (!isEmpty(element.attributes.Capacity) && (!Number.isInteger(capacity) || capacity < 1 || capacity < tokens)) {
        findings.push({
          severity: 'error', elementId: element.id, location: `${location}.tokens`,
          message: `Place ${name} has Capacity ${String(element.attributes.Capacity)}. Use a whole number of 1 or more that is`
            + ' not less than InitialTokens, or leave Capacity empty for no limit.',
        });
      }
    }
    if (hasRole(element, 'Arc')) {
      const linked = (reference: string) => single(element.references[reference]) !== undefined;
      const fromPlace = linked('fromPlace') && linked('toTransition') && !linked('fromTransition') && !linked('toPlace');
      const fromTransition = linked('fromTransition') && linked('toPlace') && !linked('fromPlace') && !linked('toTransition');
      const weight = isEmpty(element.attributes.Weight) ? 1 : Number(element.attributes.Weight);
      if (!fromPlace && !fromTransition) {
        findings.push({
          severity: 'error', elementId: element.id, location: `${location}.arcEnds`,
          message: `Arc ${name} must go from a place to a transition (fromPlace and toTransition), or from a transition`
            + ' to a place (fromTransition and toPlace). An arc never joins two places or two transitions.',
        });
      }
      if (!Number.isInteger(weight) || weight < 1) {
        findings.push({
          severity: 'error', elementId: element.id, location: `${location}.arcWeight`,
          message: `Arc ${name} has Weight ${String(element.attributes.Weight)}. Use a whole number of 1 or more:`
            + ' the number of tokens that the arc moves.',
        });
      }
    }
    if (hasRole(element, 'NetTransition')) {
      const into = arcs.some(arc => single(arc.references.toTransition) === element.id);
      const out = arcs.some(arc => single(arc.references.fromTransition) === element.id);
      if (!into || !out) {
        findings.push({
          severity: 'error', elementId: element.id, location: `${location}.transitionArcs`,
          message: `Net transition ${name} needs at least one arc from a place and at least one arc to a place.`,
        });
      }
    }
  });
  return findings;
}

const kindOf = (list: WordList): string => (list.setting === 'guardWords' ? 'guard' : 'action');

const listed = (words: string[]): string => (
  words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`
);

const settingTarget = (list: WordList): string => (
  list.description
    ? list.description.charAt(0).toLowerCase() + list.description.slice(1)
    : `the enumeration of the ${kindOf(list)} words`
);

const settingProblem = (list: WordList): string => (
  list.unknownEnum !== undefined
    ? `The import setting ${list.setting} of the Behaviour library names ${quoted(list.unknownEnum)},`
      + ' which is not an enumeration of this metamodel.'
    : `The import of the Behaviour library has no setting ${list.setting}.`
);

/**
 * The guard and action words of each transition that are not words of the
 * language. A setting that names no enumeration leaves the words open, and
 * gives one warning when the transitions use words of that kind.
 */
export function wordFindings(elements: BehaviourElement[], language: BehaviourLanguage): BehaviourFinding[] {
  const location = 'behaviourWords';
  const transitions = elements.filter(isTransition);
  const guardOf = (transition: BehaviourElement): string => (
    typeof transition.attributes.Guard === 'string' ? transition.attributes.Guard.trim() : ''
  );
  const used = (list: WordList): boolean => transitions.some(transition => (
    list === language.guards ? guardOf(transition) !== '' : parseActions(transition.attributes.Action).length > 0
  ));
  const findings: BehaviourFinding[] = [];
  const open = [language.guards, language.actions].filter(list => list.words === undefined && used(list));
  if (open.length > 0) {
    findings.push({
      severity: 'warning', location: `${location}.setting`,
      message: open.map(list => `${settingProblem(list)} Set it to ${settingTarget(list)}.`
        + ` Until then, any ${kindOf(list)} word is accepted.`).join(' '),
    });
  }
  const unknown = (list: WordList, words: string[]): string => {
    const known = list.words || [];
    const use = known.length > 0 ? ` Use ${listed(known)}${list.setting === 'guardWords' ? ', or leave the guard empty' : ''}.` : '';
    const plural = words.length > 1;
    return ` It has the ${kindOf(list)}${plural ? 's' : ''} ${words.map(quoted).join(', ')}, which ${plural ? 'are not words' : 'is not a word'}`
      + ` of ${list.enumName}.${use}`;
  };
  transitions.forEach(transition => {
    const guard = guardOf(transition);
    const guards = language.guards.words;
    const actions = language.actions.words;
    const badGuard = guards !== undefined && guard !== '' && guards.indexOf(guard) < 0 ? [guard] : [];
    const badActions = actions !== undefined ? parseActions(transition.attributes.Action).filter(action => actions.indexOf(action) < 0) : [];
    if (badGuard.length === 0 && badActions.length === 0) return;
    findings.push({
      severity: 'error', elementId: transition.id, location: `${location}.unknown`,
      message: `Transition ${quoted(transition.name)} uses words that the language does not have.`
        + (badGuard.length > 0 ? unknown(language.guards, badGuard) : '')
        + (badActions.length > 0 ? unknown(language.actions, badActions) : ''),
    });
  });
  return findings;
}

/**
 * The net without the shared places that other nets use too. Alone, the net
 * would wait for tokens that only the other nets bring, so only the check of
 * all behaviours together can judge these places.
 */
const withoutCommonPlaces = (net: BehaviourNet, nets: BehaviourNet[]): BehaviourNet => {
  const common = net.places.filter(place => isSharedPlace(place)
    && nets.some(other => other.id !== net.id && other.places.some(candidate => candidate.id === place.id))).map(place => place.id);
  if (common.length === 0) return net;
  return {
    ...net,
    places: net.places.filter(place => common.indexOf(place.id) < 0),
    arcs: net.arcs.filter(arc => common.indexOf(arc.from) < 0 && common.indexOf(arc.to) < 0),
  };
};

/**
 * The findings for the behaviours of a model: the structure checks, the words
 * of the language, and the check of each state machine and Petri net for the
 * number of owners that use it (at least 1).
 */
export function behaviourFindings(
  elements: BehaviourElement[],
  language: BehaviourLanguage,
  limit = MARKING_LIMIT
): BehaviourFinding[] {
  const behaviours = modelBehaviours(elements);
  const nets = behaviours.map(({ net }) => net);
  return [
    ...structureFindings(elements),
    ...wordFindings(elements, language),
    ...behaviours.flatMap(({ net, owners }) => netFindings(withoutCommonPlaces(net, nets), owners, limit)),
  ];
}
