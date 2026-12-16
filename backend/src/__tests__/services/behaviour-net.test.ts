import fs from 'fs';
import path from 'path';
import {
  BehaviourElement,
  behaviourElements,
  behaviourNet,
  parseActions,
  robotBehaviours,
} from '../../../../shared/behaviour/behaviour-net';
import { CodeGenerationTemplate, Metamodel, Model } from '../../../../shared/types';
import { codeGenerationEngine } from '../../services/pipeline/code-generation.engine';

// Example files are read at run time: the backend image has no frontend/ or examples/ folder.
const root = path.resolve(__dirname, '../../../..');
const readJson = (relativePath: string): any => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));
const metamodel = readJson('frontend/src/examples/data/smart-warehouse-metamodel.json') as Metamodel;
const model = readJson('frontend/src/examples/data/smart-warehouse-model.json') as Model;
const classNames = Object.fromEntries(metamodel.classes.map(metaClass => [metaClass.id, metaClass.name]));
const starter = behaviourElements(model.elements, classNames);
const named = (name: string, elements: BehaviourElement[] = starter) => elements.find(element => element.name === name)!;
const robots = starter.filter(element => element.className === 'MobileRobot');

const element = (id: string, className: string, attributes: Record<string, unknown> = {}, references: Record<string, unknown> = {}): BehaviourElement => (
  { id, name: String(attributes.name ?? id), className, attributes, references }
);

describe('behaviour nets', () => {
  it('translates a state machine into one place per state and one transition per state transition', () => {
    const net = behaviourNet(named('Default robot cycle'), starter);
    const nameOf = (id: string) => [...net.places, ...net.transitions].find(item => item.id === id)!.name;

    expect(net).toEqual(expect.objectContaining({ id: named('Default robot cycle').id, name: 'Default robot cycle', source: 'StateMachine' }));
    expect(net.places.map(place => [place.name, place.robotStart, place.initialTokens, place.capacity])).toEqual([
      ['to_pickup', true, 0, null], ['to_dropoff', false, 0, null], ['to_charge', false, 0, null], ['charging', false, 0, null],
    ]);
    expect(net.places.map(place => place.id)).toEqual(['to_pickup', 'to_dropoff', 'to_charge', 'charging'].map(name => named(name).id));
    expect(net.transitions.map(transition => [transition.id, transition.guard, transition.actions])).toEqual([
      [named('Picked up').id, 'Arrived', ['Pick', 'GoToDropoff']],
      [named('Dropped off').id, 'Arrived', ['Drop', 'GoToPickup']],
      [named('Low battery on the way to a pickup').id, 'BatteryLow', ['GoToCharger']],
      [named('Low battery on the way to a drop-off').id, 'BatteryLow', ['GoToCharger']],
      [named('At the charger').id, 'Arrived', ['Charge']],
      [named('Charged').id, 'BatteryFull', ['GoToPickup']],
    ]);
    expect(net.arcs.slice(0, 2).map(arc => [arc.id, nameOf(arc.from), nameOf(arc.to), arc.weight])).toEqual([
      [undefined, 'to_pickup', 'Picked up', 1],
      [undefined, 'Picked up', 'to_dropoff', 1],
    ]);
    expect(net.arcs).toHaveLength(12);
  });

  it('keeps the places, tokens, capacities, destinations and arc IDs of a Petri net', () => {
    const net = behaviourNet(named('Shared charger'), starter);
    const chargerFree = net.places.find(place => place.name === 'Charger free')!;
    const claim = net.transitions.find(transition => transition.name === 'Claim the charger on the way to a pickup')!;

    expect(net.source).toBe('PetriNet');
    expect(net.places.filter(place => place.robotStart).map(place => place.name)).toEqual(['To pickup']);
    expect(chargerFree).toEqual({
      id: named('Charger free').id, name: 'Charger free', robotStart: false, initialTokens: 1, capacity: 1, charger: named('Idle Location').id,
    });
    expect(claim).toEqual(expect.objectContaining({ guard: 'BatteryLow', actions: ['GoToCharger'], charger: named('Idle Location').id }));
    expect(net.arcs).toHaveLength(15);
    expect(net.arcs[5]).toEqual({ id: named('Arc 6').id, from: chargerFree.id, to: claim.id, weight: 1 });
  });

  it('keeps guard and action words outside the vocabulary, so the brain can name them', () => {
    const elements = [
      element('sm', 'StateMachine', {}, { states: ['s'], transitions: ['t'] }),
      element('s', 'State', { Initial: true }),
      element('t', 'StateTransition', { Guard: ' Sometimes ', Action: 'Pick,, Fly ' }, { source: 's', target: 's' }),
    ];

    expect(parseActions(' GoToPickup ,Wait,')).toEqual(['GoToPickup', 'Wait']);
    expect(behaviourNet(elements[0], elements).transitions).toEqual([{ id: 't', name: 't', guard: 'Sometimes', actions: ['Pick', 'Fly'] }]);
  });

  it('gives each robot its own behaviour, otherwise the default, in any element order', () => {
    const elements = [
      element('robot-a', 'MobileRobot'),
      element('robot-b', 'MobileRobot', {}, { petriNet: 'net' }),
      element('robot-c', 'MobileRobot', {}, { stateMachine: 'missing' }),
      element('net', 'PetriNet', { DefaultForMobileRobots: false }, { places: ['p'] }),
      element('p', 'Place', { Initial: true, Capacity: '' }),
      element('sm', 'StateMachine', { DefaultForMobileRobots: true }),
    ];
    const result = robotBehaviours(elements);

    expect(result.netIdByRobot).toEqual({ 'robot-a': 'sm', 'robot-b': 'net', 'robot-c': 'sm' });
    expect(result.nets.map(net => net.id)).toEqual(['net', 'sm']);
    expect(result.nets[0].places).toEqual([{ id: 'p', name: 'p', robotStart: true, initialTokens: 0, capacity: null }]);
    expect(robotBehaviours([...elements].reverse())).toEqual(result);
    expect(robotBehaviours(elements.filter(item => item.id !== 'sm')).netIdByRobot).toEqual({ 'robot-b': 'net' });
  });

  it('matches the nets that the robot brain tests run', () => {
    const testdata = path.join(root, 'examples/omniverse-assets/warehouse_sim/testdata');
    expect(JSON.parse(fs.readFileSync(path.join(testdata, 'default_robot_cycle.json'), 'utf8')))
      .toEqual(behaviourNet(named('Default robot cycle'), starter));
    expect(JSON.parse(fs.readFileSync(path.join(testdata, 'shared_charger.json'), 'utf8')))
      .toEqual(behaviourNet(named('Shared charger'), starter));
  });
});

describe('robot behaviour in the generated warehouse layout', () => {
  const project = readJson('examples/codegen-projects/smart-warehouse-omniverse-project.json');
  const layoutOf = async (target: Model) => {
    const files = await codeGenerationEngine.generate(target, metamodel, project.templates as CodeGenerationTemplate[]);
    return JSON.parse(files.find(file => file.filename === 'warehouse_layout.json')!.content);
  };

  it('writes the default behaviour of the starter for every robot', async () => {
    const layout = await layoutOf(model);

    expect(layout.robots.map((robot: any) => robot.behaviour)).toEqual(robots.map(() => named('Default robot cycle').id));
    expect(layout.behaviours).toEqual([behaviourNet(named('Default robot cycle'), starter)]);
  });

  it("lets a robot's own behaviour override the default", async () => {
    const copy = JSON.parse(JSON.stringify(model)) as Model;
    copy.elements.find(item => item.id === robots[1].id)!.references.petriNet = named('Shared charger').id;
    const layout = await layoutOf(copy);
    const behaviourOf = (robotId: string) => layout.robots.find((robot: any) => robot.id === robotId).behaviour;

    expect([behaviourOf(robots[0].id), behaviourOf(robots[1].id)]).toEqual([named('Default robot cycle').id, named('Shared charger').id]);
    expect(layout.behaviours.map((net: any) => net.name)).toEqual(['Default robot cycle', 'Shared charger']);
  });

  it('writes no behaviour when the model has none, so the brain runs its built-in cycle', async () => {
    const behaviourClasses = new Set(['StateMachine', 'PetriNet'].map(name => metamodel.classes.find(cls => cls.name === name)!.id));
    const layout = await layoutOf({ ...model, elements: model.elements.filter(item => !behaviourClasses.has(item.modelElementId)) });

    expect(layout.behaviours).toEqual([]);
    expect(layout.robots.every((robot: any) => !('behaviour' in robot))).toBe(true);
  });
});
