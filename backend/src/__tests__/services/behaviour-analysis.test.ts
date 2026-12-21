import fs from 'fs';
import path from 'path';
import { analyseNet, behaviourFindings, netFindings, reachabilityGraph } from '../../../../shared/behaviour/behaviour-analysis';
import { BehaviourNet, ModelElementLike, NetArc, NetPlace, behaviourElements, behaviourLanguage } from '../../../../shared/behaviour/behaviour-net';
import { withImports } from '../../../../shared/libraries';
import { Metamodel, Model } from '../../../../shared/types';
import { modelValidationEngine } from '../../services/pipeline/model-validation.engine';

// Example files are read at run time: the backend image has no frontend/ folder.
const root = path.resolve(__dirname, '../../../..');
const readJson = (relativePath: string): any => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));

const place = (id: string, extra: Partial<NetPlace> = {}): NetPlace => (
  { id, name: id, robotStart: false, initialTokens: 0, capacity: null, ...extra }
);
const arc = (from: string, to: string, weight = 1): NetArc => ({ from, to, weight });

/** A net from places and transitions given as `[id, inputs, outputs]`. */
const net = (places: NetPlace[], transitions: Array<[string, string[], string[]]>, source: BehaviourNet['source'] = 'PetriNet'): BehaviourNet => ({
  id: 'net',
  name: 'Test net',
  source,
  places,
  transitions: transitions.map(([id]) => ({ id, name: id, guard: '', actions: [] })),
  arcs: transitions.flatMap(([id, inputs, outputs]) => [...inputs.map(from => arc(from, id)), ...outputs.map(to => arc(id, to))]),
});

/** Two robots and two chargers: a robot takes one charger and then waits for the other. */
const twoChargers = net(
  [place('idle', { robotStart: true }), place('hasA'), place('hasB'), place('charging'),
    place('freeA', { initialTokens: 1, capacity: 1 }), place('freeB', { initialTokens: 1, capacity: 1 })],
  [
    ['takeA', ['idle', 'freeA'], ['hasA']],
    ['takeB', ['idle', 'freeB'], ['hasB']],
    ['thenB', ['hasA', 'freeB'], ['charging']],
    ['thenA', ['hasB', 'freeA'], ['charging']],
    ['release', ['charging'], ['idle', 'freeA', 'freeB']],
  ]
);

describe('behaviour analysis', () => {
  it('builds the reachability graph of a state machine for each number of robots', () => {
    const cycle = net([place('a', { robotStart: true }), place('b')], [['go', ['a'], ['b']], ['back', ['b'], ['a']]], 'StateMachine');

    expect(reachabilityGraph(cycle, 1)).toEqual({
      markings: [[1, 0], [0, 1]],
      edges: [{ from: 0, transition: 'go', to: 1 }, { from: 1, transition: 'back', to: 0 }],
      complete: true,
    });
    expect(reachabilityGraph(cycle, 2).markings).toEqual([[2, 0], [1, 1], [0, 2]]);
    expect(netFindings(cycle, 2)).toEqual([]);
  });

  it('finds the deadlock when two robots wait for each other\'s charger', () => {
    const analysis = analyseNet(twoChargers, 2);
    const findings = netFindings(twoChargers, 2);

    expect(analysis.deadlocks.map(index => analysis.graph.markings[index])).toEqual([[0, 1, 1, 0, 0, 0]]);
    expect(findings).toEqual([expect.objectContaining({
      severity: 'error', elementId: 'net', location: 'behaviourAnalysis.deadlock', relatedElementIds: ['hasA', 'hasB'],
    })]);
    expect(findings[0].message).toBe(
      'Deadlock in behaviour "Test net" with 2 owners: no transition can fire when there is 1 owner in "hasA" and 1 owner in "hasB",'
      + ' so the owners stop for good. These transitions lead there: "takeA", "takeB". This check treats every guard as possibly true.'
    );
    expect(netFindings(twoChargers, 1)).toEqual([]);
  });

  it('respects the capacity of output places, as the robot brain does', () => {
    const oneSpot = net(
      [place('waiting', { robotStart: true }), place('spot', { capacity: 1 })],
      [['enter', ['waiting'], ['spot']], ['leave', ['spot'], ['waiting']]]
    );

    expect(reachabilityGraph(oneSpot, 3).markings).toEqual([[3, 0], [2, 1]]);
  });

  it('finds transitions that never fire and states that no robot reaches', () => {
    const machine = net(
      [place('a', { robotStart: true }), place('b'), place('lost')],
      [['go', ['a'], ['b']], ['back', ['b'], ['a']], ['out', ['lost'], ['a']]],
      'StateMachine'
    );
    const findings = netFindings(machine, 1);

    expect(analyseNet(machine, 1)).toEqual(expect.objectContaining({ deadlocks: [], deadTransitions: ['out'], emptyPlaces: ['lost'] }));
    expect(findings.map(finding => [finding.severity, finding.elementId, finding.location])).toEqual([
      ['error', 'out', 'behaviourAnalysis.deadTransition'],
      ['warning', 'lost', 'behaviourAnalysis.unreachableState'],
    ]);
    expect(findings[0].message).toBe('Transition "out" of behaviour "Test net" can never fire with 1 owner. This check treats every guard as possibly true.');
    expect(findings[1].message).toBe('No owner can reach state "lost" of behaviour "Test net". This check treats every guard as possibly true.');
  });

  it('reports a place without a token limit whose tokens grow without end', () => {
    const counter = net(
      [place('loop', { robotStart: true }), place('done', { initialTokens: 1 })],
      [['work', ['loop'], ['loop', 'done']]]
    );
    const findings = netFindings(counter, 1);

    expect(analyseNet(counter, 1).unboundedPlaces).toEqual(['done']);
    expect(reachabilityGraph(counter, 1).markings).toEqual([[1, 1], [1, Infinity]]);
    expect(findings).toEqual([expect.objectContaining({ severity: 'warning', elementId: 'done', location: 'behaviourAnalysis.unboundedPlace' })]);
    expect(netFindings({ ...counter, places: [counter.places[0], { ...counter.places[1], capacity: 3 }] }, 1)).toEqual([
      expect.objectContaining({ location: 'behaviourAnalysis.deadlock' }),
    ]);
  });

  it('warns when the search stops at the limit, and still reports the deadlocks it saw', () => {
    const findings = netFindings(twoChargers, 2, 4);

    expect(reachabilityGraph(twoChargers, 2, 4)).toEqual(expect.objectContaining({ complete: false }));
    expect(findings.map(finding => [finding.severity, finding.location])).toEqual([
      ['warning', 'behaviourAnalysis.limit'],
      ['error', 'behaviourAnalysis.deadlock'],
    ]);
    expect(findings[0].message).toContain('stopped after 4 situations');
  });

  it('reports a net that the robot brain cannot run, and does not search it', () => {
    const sharedStart = net([place('start', { robotStart: true, initialTokens: 1 })], [['stay', ['start'], ['start']]]);
    const twoRobotArcs = net(
      [place('a', { robotStart: true }), place('b'), place('c')],
      [['split', ['a'], ['b', 'c']], ['joinB', ['b'], ['a']], ['joinC', ['c'], ['a']]]
    );
    const smallStart = net([place('a', { robotStart: true, capacity: 1 }), place('b')], [['go', ['a'], ['b']], ['back', ['b'], ['a']]]);

    expect(netFindings(sharedStart, 1).map(finding => finding.elementId)).toEqual(['start']);
    expect(netFindings(twoRobotArcs, 1).map(finding => finding.elementId)).toEqual(['split']);
    expect(netFindings(smallStart, 2).map(finding => finding.message)).toEqual([
      'Place "a" of behaviour "Test net" has Capacity 1, but 2 owners start there.',
    ]);
  });

  it('leaves a net without one start place or with a transition without arcs to the structure checks', () => {
    const noStart = net([place('a'), place('b')], [['go', ['a'], ['b']]]);
    const noOutput = net([place('a', { robotStart: true }), place('b')], [['go', ['a'], ['b']], ['stuck', ['b'], []]]);

    expect(netFindings(noStart, 1)).toEqual([]);
    expect(netFindings(noOutput, 1)).toEqual([]);
  });
});

describe('behaviour findings of a model', () => {
  const metamodel = withImports(readJson('frontend/src/examples/data/smart-warehouse-metamodel.json') as Metamodel);
  const model = readJson('frontend/src/examples/data/smart-warehouse-model.json') as Model;
  const language = behaviourLanguage(metamodel);
  const starter = behaviourElements(model.elements, language);

  it('finds no issue in the two starter behaviours', () => {
    expect(starter.filter(element => ['StateMachine', 'PetriNet'].includes(element.className)).map(element => element.name))
      .toEqual(['Default robot cycle', 'Shared charger']);
    expect(behaviourFindings(starter, language)).toEqual([]);
  });

  it('checks each behaviour once, with the number of robots that use it', () => {
    const element = (id: string, className: string, style: Record<string, unknown> = {}, references: Record<string, unknown> = {}): ModelElementLike => (
      { id, modelElementId: metamodel.classes.find(metaClass => metaClass.name === className)!.id, style, references }
    );
    const elements = behaviourElements([
      element('robot-1', 'MobileRobot'),
      element('robot-2', 'MobileRobot'),
      element('chargers', 'PetriNet', { Default: true }, {
        places: ['idle', 'hasA', 'hasB', 'charging', 'freeA', 'freeB'],
        transitions: ['takeA', 'takeB', 'thenB', 'thenA', 'release'],
        arcs: twoChargers.arcs.map((_, index) => `arc-${index}`),
      }),
      ...twoChargers.places.map(item => element(item.id, 'Place', { Initial: item.robotStart, InitialTokens: item.initialTokens, Capacity: item.capacity })),
      ...twoChargers.transitions.map(item => element(item.id, 'RobotNetTransition')),
      ...twoChargers.arcs.map((item, index) => element(`arc-${index}`, 'Arc', { Weight: item.weight },
        twoChargers.places.some(candidate => candidate.id === item.from)
          ? { fromPlace: item.from, toTransition: item.to }
          : { fromTransition: item.from, toPlace: item.to })),
    ], language);

    expect(behaviourFindings(elements, language).map(finding => [finding.elementId, finding.location]))
      .toEqual([['chargers', 'behaviourAnalysis.deadlock']]);
    expect(behaviourFindings(elements.filter(item => item.id !== 'robot-2'), language)).toEqual([]);
  });

  it('adds the findings to the model validation of the pipeline', () => {
    const behaviourIssues = (target: Model) => modelValidationEngine.validate(target, metamodel).issues
      .filter(issue => issue.location?.startsWith('behaviourAnalysis'))
      .map(issue => [issue.elementId, issue.location]);
    const copy = JSON.parse(JSON.stringify(model)) as Model;
    const idOf = (name: string) => copy.elements.find(item => item.style.name === name)!.id;
    copy.elements.find(item => item.id === idOf('Charging'))!.style.Capacity = 0;

    expect(behaviourIssues(model)).toEqual([]);
    expect(behaviourIssues(copy)).toEqual([
      [idOf('Shared charger'), 'behaviourAnalysis.deadlock'],
      [idOf('Start charging'), 'behaviourAnalysis.deadTransition'],
      [idOf('Release the charger'), 'behaviourAnalysis.deadTransition'],
    ]);
  });
});
