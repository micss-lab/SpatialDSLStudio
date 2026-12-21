import metamodelData from '../../examples/data/smart-warehouse-metamodel.json';
import modelData from '../../examples/data/smart-warehouse-model.json';
import homeMetamodelData from '../../examples/data/smart-home-metamodel.json';
import homeModelData from '../../examples/data/smart-home-model.json';
import { Metamodel, Model } from '../../models/types';
import { BehaviourNet, behaviourElements, behaviourLanguage, modelBehaviours } from '../../services/behaviour/behaviour-net';
import {
  ClickThrough,
  back,
  canFireNow,
  fire,
  fireRandom,
  reset,
  startClickThrough,
  tokensByPlace,
} from '../../services/behaviour/behaviour-click-through';

const metamodel = metamodelData as unknown as Metamodel;
const model = modelData as unknown as Model;
const behaviours = modelBehaviours(behaviourElements(model.elements, behaviourLanguage(metamodel)));
const behaviour = (name: string) => behaviours.find(candidate => candidate.net.name === name)!;

const idOf = (net: BehaviourNet, name: string) => (
  [...net.places, ...net.transitions].find(item => item.name === name)!.id
);
const nameOf = (net: BehaviourNet, id: string) => [...net.places, ...net.transitions].find(item => item.id === id)!.name;
const enabledNames = (run: ClickThrough) => canFireNow(run).map(transition => transition.name);
const fireNamed = (run: ClickThrough, ...names: string[]) => names.reduce((current, name) => fire(current, idOf(current.net, name)), run);
/** The places that hold tokens, by name. */
const occupied = (run: ClickThrough) => Object.entries(tokensByPlace(run))
  .filter(([, tokens]) => tokens > 0)
  .map(([id, tokens]) => `${nameOf(run.net, id)}: ${tokens}`);

describe('behaviour click-through', () => {
  it('starts each starter behaviour with one token for each robot that uses it, and at least 1', () => {
    expect(behaviours.map(({ net, owners }) => [net.name, net.source, owners])).toEqual([
      ['Default robot cycle', 'StateMachine', 2],
      ['Shared charger', 'PetriNet', 1],
    ]);
    expect(occupied(startClickThrough(behaviour('Default robot cycle').net, 2))).toEqual(['to_pickup: 2']);
    expect(occupied(startClickThrough(behaviour('Shared charger').net, 1))).toEqual(['To pickup: 1', 'Charger free: 1']);
  });

  it('runs one full cycle of the starter robot state machine and comes back to the start', () => {
    const start = startClickThrough(behaviour('Default robot cycle').net, 1);
    expect(enabledNames(start)).toEqual(['Picked up', 'Low battery on the way to a pickup']);

    const delivered = fireNamed(start, 'Picked up', 'Dropped off');
    expect(occupied(delivered)).toEqual(['to_pickup: 1']);

    const lowBattery = fireNamed(delivered, 'Picked up', 'Low battery on the way to a drop-off');
    expect(occupied(lowBattery)).toEqual(['to_charge: 1']);
    expect(enabledNames(lowBattery)).toEqual(['At the charger']);

    const charged = fireNamed(lowBattery, 'At the charger', 'Charged');
    expect(charged.fired.map(step => [nameOf(charged.net, step.transition), step.from.map(id => nameOf(charged.net, id)), step.to.map(id => nameOf(charged.net, id))]))
      .toEqual([
        ['Picked up', ['to_pickup'], ['to_dropoff']],
        ['Dropped off', ['to_dropoff'], ['to_pickup']],
        ['Picked up', ['to_pickup'], ['to_dropoff']],
        ['Low battery on the way to a drop-off', ['to_dropoff'], ['to_charge']],
        ['At the charger', ['to_charge'], ['charging']],
        ['Charged', ['charging'], ['to_pickup']],
      ]);
    expect(tokensByPlace(charged)).toEqual(tokensByPlace(start));
    expect(enabledNames(charged)).toEqual(enabledNames(start));
  });

  it('never lets two robots in the shared charger net charge at the same time', () => {
    const net = behaviour('Shared charger').net;
    const charging = (run: ClickThrough) => tokensByPlace(run)[idOf(net, 'To charger')] + tokensByPlace(run)[idOf(net, 'Charging')];
    const start = startClickThrough(net, 2);

    const oneCharges = fireNamed(start, 'Claim the charger on the way to a pickup', 'Start charging');
    expect(occupied(oneCharges)).toEqual(['To pickup: 1', 'Charging: 1']);
    expect(enabledNames(oneCharges)).toEqual(['Pick', 'Release the charger']);
    expect(() => fire(oneCharges, idOf(net, 'Claim the charger on the way to a pickup'))).toThrow('cannot fire');

    const seen = new Set<string>();
    const queue = [start];
    let most = 0;
    while (queue.length > 0) {
      const run = queue.shift()!;
      const key = JSON.stringify(tokensByPlace(run));
      if (seen.has(key)) continue;
      seen.add(key);
      most = Math.max(most, charging(run));
      canFireNow(run).forEach(transition => queue.push(fire(run, transition.id)));
    }
    expect(seen.size).toBeGreaterThan(5);
    expect(most).toBe(1);
  });

  it('goes back one step, resets to the start, and fires a random transition that can fire', () => {
    const start = startClickThrough(behaviour('Default robot cycle').net, 2);
    const twice = fireNamed(start, 'Picked up', 'Picked up');

    expect(occupied(twice)).toEqual(['to_dropoff: 2']);
    expect(occupied(back(twice))).toEqual(['to_pickup: 1', 'to_dropoff: 1']);
    expect(back(twice).fired).toHaveLength(1);
    expect(back(start)).toBe(start);
    expect(reset(twice)).toEqual(start);

    expect(nameOf(start.net, fireRandom(start, () => 0).fired[0].transition)).toBe('Picked up');
    expect(nameOf(start.net, fireRandom(start, () => 0.99).fired[0].transition)).toBe('Low battery on the way to a pickup');
  });

  it('reports a deadlock as an empty list of transitions, and a random step then changes nothing', () => {
    const net = behaviour('Shared charger').net;
    const noRoom: BehaviourNet = {
      ...net,
      places: net.places.map(place => (place.name === 'Charging' ? { ...place, capacity: 0 } : place)),
    };
    const stuck = fireNamed(startClickThrough(noRoom, 1), 'Claim the charger on the way to a pickup');

    expect(occupied(stuck)).toEqual(['To charger: 1']);
    expect(canFireNow(stuck)).toEqual([]);
    expect(fireRandom(stuck)).toBe(stuck);
  });
});

describe('behaviour click-through of the Smart Home starter', () => {
  const homeBehaviours = modelBehaviours(behaviourElements(
    (homeModelData as unknown as Model).elements,
    behaviourLanguage(homeMetamodelData as unknown as Metamodel)
  ));
  const homeBehaviour = (name: string) => homeBehaviours.find(candidate => candidate.net.name === name)!;

  it('starts Plug logic with a token for each smart plug and Heating budget with a token for each thermostat', () => {
    expect(homeBehaviours.map(({ net, owners }) => [net.name, net.source, owners])).toEqual([
      ['Plug logic', 'StateMachine', 3],
      ['Heating budget', 'PetriNet', 2],
    ]);
    const plugs = startClickThrough(homeBehaviour('Plug logic').net, 3);
    expect(occupied(plugs)).toEqual(['Off: 3']);
    expect(occupied(fireNamed(plugs, 'Motion seen', 'Motion seen', 'Motion seen'))).toEqual(['On: 3']);
    expect(occupied(startClickThrough(homeBehaviour('Heating budget').net, 2))).toEqual(['Idle: 2', 'Power free: 1']);
  });

  it('never shows both thermostats in Heating, whatever the user fires', () => {
    const net = homeBehaviour('Heating budget').net;
    const start = startClickThrough(net, 2);
    const oneHeats = fireNamed(start, 'Start heating');

    expect(occupied(oneHeats)).toEqual(['Idle: 1', 'Heating: 1']);
    expect(enabledNames(oneHeats)).toEqual(['Stop heating']);
    expect(() => fire(oneHeats, idOf(net, 'Start heating'))).toThrow('cannot fire');

    const seen = new Set<string>();
    const queue = [start];
    let most = 0;
    while (queue.length > 0) {
      const run = queue.shift()!;
      const key = JSON.stringify(tokensByPlace(run));
      if (seen.has(key)) continue;
      seen.add(key);
      most = Math.max(most, tokensByPlace(run)[idOf(net, 'Heating')]);
      canFireNow(run).forEach(transition => queue.push(fire(run, transition.id)));
    }
    expect(seen.size).toBe(2);
    expect(most).toBe(1);
  });
});
