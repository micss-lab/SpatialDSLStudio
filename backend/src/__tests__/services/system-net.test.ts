import fs from 'fs';
import path from 'path';
import { behaviourFindings } from '../../../../shared/behaviour/behaviour-analysis';
import { behaviourElements, behaviourLanguage } from '../../../../shared/behaviour/behaviour-net';
import { withImports } from '../../../../shared/libraries';
import { BehaviourRules, emptyRules, rulesOf, rulesText } from '../../../../shared/behaviour/rules';
import { generateSystemNet, SystemNetBinding } from '../../../../shared/system-net/generate';
import { sharedResourcePool } from '../../../../shared/system-net/patterns';
import { bindingOf, systemNetOf } from '../../../../shared/system-net/system-net';
import { checkSystemNet, simulateSystemNet, summariseRun, SystemNet, SystemTransition } from '../../../../shared/system-net/timed-net';
import { border, hopsOf, RouteArea, routesTo } from '../../../../shared/system-net/zone-routes';

// Example files are read at run time: the backend image has no frontend/ or examples/ folder.
const root = path.resolve(__dirname, '../../../..');
const readJson = (file: string): any => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const starter = (name: string) => {
  const metamodel = withImports(readJson(`frontend/src/examples/data/${name}-metamodel.json`));
  return { model: readJson(`frontend/src/examples/data/${name}-model.json`), metamodel, binding: bindingOf(rulesOf(metamodel)) };
};
const generate = ({ model, metamodel, binding }: ReturnType<typeof starter>) => generateSystemNet(model, metamodel, binding);
const roomFor = (binding: SystemNetBinding, capacity: number): SystemNetBinding => ({
  ...binding,
  areas: binding.areas.map(space => ({ ...space, capacity })),
  sites: binding.sites.map(space => ({ ...space, capacity })),
});
const id = (n: string) => `20000000-0000-4000-8000-000000000${n}`;
const homeId = (n: string) => `c2200000-0000-4000-8000-000000000${n}`;
const element = (model: any, elementId: string) => model.elements.find((e: any) => e.id === elementId);

/** Owners that each take resources one by one, in their own order, and then give them all back. */
const takers = (orders: Record<string, string[]>): SystemNet => {
  const net: SystemNet = { id: 'n', name: 'n', places: [], transitions: [], tables: {}, trace: [] };
  const units = [...new Set(Object.values(orders).flat())];
  const pool = sharedResourcePool(net, 'pool', 'Pool', units.map(unit => ({ id: unit, sources: [unit], tokens: 1, capacity: 1 })));
  Object.entries(orders).forEach(([owner, order]) => {
    for (let i = 0; i <= order.length; i += 1) {
      net.places.push({ id: `${owner}${i}`, name: '', tokenType: ['owner'], capacity: null, tokens: i === 0 ? [{ owner }] : [] });
      const last = i === order.length;
      const step: SystemTransition = {
        id: `${owner}-${last ? 'back' : order[i]}`, name: '', from: `${owner}${i}`, to: `${owner}${last ? 0 : i + 1}`,
        guard: [], set: {}, delay: 1,
        takes: last ? [] : [pool.arc(order[i], 1)], gives: last ? order.map(unit => pool.arc(unit, 1)) : [],
      };
      net.transitions.push(step);
    }
  });
  return net;
};

describe('system net analysis', () => {
  it('finds the deadlock of two behaviours that take the same resources in the opposite order', () => {
    expect(checkSystemNet(takers({ a: ['x', 'y'] })).stuckSituations).toBe(0);
    expect(checkSystemNet(takers({ b: ['y', 'x'] })).stuckSituations).toBe(0);

    const check = checkSystemNet(takers({ a: ['x', 'y'], b: ['y', 'x'] }));

    expect(check).toMatchObject({ complete: true, deadlocks: 1, stuckSituations: 1 });
    expect(check.firstStuck!.path.map(step => step.transition)).toEqual(['a-x', 'b-y']);
    expect(check.firstStuck!.waits.map(wait => [wait.owner, wait.needs[0].token])).toEqual([['a', { unit: 'y' }], ['b', { unit: 'x' }]]);
  });

  it('finds stuck owners while another owner still moves', () => {
    const check = checkSystemNet(takers({ a: ['x', 'y'], b: ['y', 'x'], c: ['z'] }));

    expect(check.deadlocks).toBe(0);
    expect(check.stuckSituations).toBe(2);
    expect(check.firstStuck!.waits.map(wait => wait.owner)).toEqual(['a', 'b']);
  });

  it('does not call an owner stuck when the check stopped at its limit', () => {
    expect(checkSystemNet(takers({ a: ['x', 'y'], c: ['z'] }), { limit: 2 })).toMatchObject({ complete: false, stuckSituations: 0 });
  });

  it('does not call an owner in a final state stuck, unless it blocks another owner', () => {
    const net = takers({ a: ['x'], b: ['y'] });
    net.transitions = net.transitions.filter(transition => transition.id !== 'a-back');
    expect(checkSystemNet(net)).toMatchObject({ complete: true, deadlocks: 0, stuckSituations: 0 });

    const blocking = takers({ a: ['x'], b: ['x'] });
    blocking.transitions = blocking.transitions.filter(transition => transition.id !== 'a-back');
    const check = checkSystemNet(blocking);
    expect(check.deadlocks).toBe(1);
    expect(check.firstStuck!.waits.map(wait => wait.owner)).toEqual(['b']);
  });

  it('runs with time, lets the longest waiting owner go first, and reports a stop', () => {
    const run = simulateSystemNet(takers({ a: ['x'], b: ['x'] }), 5);
    expect(run.firings.map(f => `${f.t} ${f.transition}`)).toEqual(['0 a-x', '1 a-back', '1 b-x', '2 b-back', '2 a-x', '3 a-back', '3 b-x', '4 b-back', '4 a-x', '5 a-back', '5 b-x']);
    expect(run.blocked).toEqual({ a: [], b: [{ from: 0, to: 1 }] });
    expect(simulateSystemNet(takers({ a: ['x', 'y'], b: ['y', 'x'] }), 50)).toMatchObject({ end: 1, stopped: [{ owner: 'a' }, { owner: 'b' }] });
  });

  it('rejects a cycle that takes no time', () => {
    const net = takers({ a: ['x'] });
    net.transitions.forEach(transition => { transition.delay = 0; });
    expect(() => simulateSystemNet(net, 5)).toThrow('repeat without taking time');
  });
});

describe('zone routes', () => {
  const area = (name: string, x: number, extra: Partial<RouteArea> = {}): RouteArea => (
    { id: name, x, y: 0, length: 10000, width: 4000, yaw: 0, site: false, ...extra }
  );

  it('joins areas that touch, also rotated ones, and measures by the border', () => {
    const turned = area('b', 7000, { yaw: 90 });
    expect(border(area('a', 0), turned)!.x).toBeCloseTo(5000);
    expect(border(area('a', 0), area('b', 10001))).toBeUndefined();
    expect(hopsOf([area('a', 0), turned]).a[0].metres).toBeCloseTo(7);
  });

  it('follows one-way areas and does not pass through a site', () => {
    const line = (extra: Partial<RouteArea>) => [area('a', 0), area('b', 10000, extra), area('c', 20000)];
    const reach = (areas: RouteArea[], goal: string) => Object.keys(routesTo(goal, areas, hopsOf(areas))).sort();
    expect(reach(line({ direction: 'Forward' }), 'c')).toEqual(['a', 'b', 'c']);
    expect(reach(line({ direction: 'Forward' }), 'a')).toEqual(['a']);
    expect(reach(line({ direction: 'Forward', yaw: 180 }), 'a')).toEqual(['a', 'b', 'c']);
    expect(reach(line({ site: true }), 'c')).toEqual(['b', 'c']);
  });
});

describe('system net of the Smart Warehouse', () => {
  it('finds no blockage with the robots of the starter', () => {
    const net = generate(starter('smart-warehouse'));
    [true, false].forEach(trustOutside => {
      expect(checkSystemNet(net, { trustOutside })).toMatchObject({ complete: true, deadlocks: 0, stuckSituations: 0 });
    });
    expect(simulateSystemNet(net, 600).stopped).toBeUndefined();
  });

  it('finds two robots too wide to pass that block each other, which the check of each behaviour misses', () => {
    const source = starter('smart-warehouse');
    [id('002'), id('003')].forEach(robot => { Object.assign(element(source.model, robot).placement.size, { extentXMm: 3000, extentYMm: 3000 }); });
    const language = behaviourLanguage(source.metamodel);
    expect(behaviourFindings(behaviourElements(source.model.elements, language), language)).toEqual([]);

    const check = checkSystemNet(generate(source), { trustOutside: false });

    expect(check.complete).toBe(true);
    expect(check.deadlocks).toBeGreaterThan(0);
    const [first, second] = check.firstStuck!.waits;
    expect([first.owner, second.owner]).toEqual([id('002'), id('003')]);
    expect(first.needs.map(need => need.token.zone)).toEqual([second.token.at]);
    expect(second.needs.map(need => need.token.zone)).toEqual([first.token.at]);
    expect(element(source.model, String(first.token.at)).style.name).toMatch(/^Pathway Area/);
    expect(simulateSystemNet(generate(source), 600).stopped).toHaveLength(2);
  });

  it('has no stop when each area has room for two robots', () => {
    const source = starter('smart-warehouse');
    const net = generate({ ...source, binding: roomFor(source.binding, 2) });
    [true, false].forEach(trustOutside => {
      expect(checkSystemNet(net, { trustOutside })).toMatchObject({ complete: true, stuckSituations: 0 });
    });
    const run = simulateSystemNet(net, 600);
    expect(run.stopped).toBeUndefined();
    expect(run.firings.filter(firing => firing.transition === id('212')).length).toBeGreaterThan(5);
  });

  it('keeps the same places and transitions with more robots and chargers', () => {
    const source = starter('smart-warehouse');
    const before = generate(source);
    const robot = { ...element(source.model, id('002')), id: 'robot-3', placement: { ...element(source.model, id('002')).placement, position: { x: 12000, y: 13300, z: 0 } } };
    const task = element(source.model, id('102'));
    source.model.elements.push(robot, { ...task, id: 'task-3', references: { ...task.references, assignedTo: 'robot-3' } },
      { ...element(source.model, id('007')), id: 'charger-3', placement: { ...element(source.model, id('007')).placement, position: { x: 12000, y: 16000, z: 0 } } });
    const after = generate(source);
    expect(after.places.map(place => place.id)).toEqual(before.places.map(place => place.id));
    expect(after.transitions).toEqual(before.transitions);
  });

  it('follows the layout: a slower walkway makes the run slower', () => {
    const source = starter('smart-warehouse');
    const firstPick = () => simulateSystemNet(generate({ ...source, binding: roomFor(source.binding, 2) }), 200)
      .firings.find(firing => firing.transition === id('211') && firing.owner === id('002'))!.t;
    const before = firstPick();
    element(source.model, id('011')).style.SpeedLimitMmPerS = 300;
    expect(firstPick()).toBeGreaterThan(before + 5);
  });

  it('links each place and transition to elements of the model, and makes the same net each time', () => {
    const source = starter('smart-warehouse');
    const net = generate(source);
    const linked = new Set(net.trace.map(link => link.target));
    net.transitions.forEach(transition => expect(linked).toContain(transition.id));
    net.places.forEach(place => expect([...linked].some(target => target === place.id || target.startsWith(`${place.id}/`))).toBe(true));
    net.trace.forEach(link => link.sources.forEach(sourceId => expect(element(source.model, sourceId)).toBeDefined()));
    expect(JSON.stringify(generate(starter('smart-warehouse')))).toBe(JSON.stringify(net));
    expect(JSON.parse(JSON.stringify(net))).toEqual(net);
  });

  it('sends each owner to its own link, also when another owner has no link', () => {
    const source = starter('smart-warehouse');
    const rules = source.binding.actions;
    const word = Object.keys(rules).find(name => rules[name].goTo?.link === 'dropoff')!;
    const tasks = source.model.elements.filter((candidate: any) => candidate.references?.dropoff && candidate.references?.assignedTo);
    delete tasks[0].references.dropoff;
    const table = generate(source).tables[`goalFrom/${word}`];
    tasks.slice(1).forEach((task: any) => {
      const rows = Object.keys(table).filter(key => key.startsWith(`${task.id}|`));
      expect(rows.length).toBeGreaterThan(0);
      rows.forEach(key => expect(table[key]).toBe(task.references.dropoff));
    });
  });

  it('names a task without a robot', () => {
    const source = starter('smart-warehouse');
    delete element(source.model, id('102')).references.assignedTo;
    expect(() => generate(source)).toThrow('Task "Task 1" needs an owner in assignedTo.');
  });

  it('uses the shared charger of a Petri net behaviour as a resource', () => {
    const source = starter('smart-warehouse');
    [id('002'), id('003')].forEach(robot => { element(source.model, robot).references.behaviour = id('220'); });
    const net = generate({ ...source, binding: roomFor(source.binding, 2) });
    expect(net.places.find(place => place.id === 'system/resources')!.free).toEqual({ [id('007')]: 1 });
    expect(net.trace.find(link => link.rule === 'sharedResourcePool')!.sources).toEqual([id('007'), id('223')]);
    expect(checkSystemNet(net)).toMatchObject({ complete: true, stuckSituations: 0 });
  });

  it('joins places of two behaviours that link to the same charger', () => {
    const source = starter('smart-warehouse');
    const copied = [id('220'), ...['221', '222', '223', '224', '225', '231', '232', '233', '234', '235', '236'].map(id),
      ...Array.from({ length: 15 }, (_, i) => id(String(241 + i)))];
    const copy = JSON.parse(JSON.stringify(copied.map(elementId => element(source.model, elementId))).replace(/20000000-0000-4000-8000-0000000002/g, 'copy-'));
    source.model.elements.push(...copy);
    element(source.model, id('002')).references.behaviour = id('220');
    element(source.model, id('003')).references.behaviour = 'copy-20';

    const net = generate(source);

    expect(net.places.find(place => place.id === 'system/resources')!.free).toEqual({ [id('007')]: 1 });
    expect(net.trace.find(link => link.rule === 'sharedResourcePool')!.sources.sort()).toEqual([id('007'), id('223'), 'copy-23']);
    element(source.model, 'copy-23').style.Capacity = 2;
    expect(() => generate(source)).toThrow('InitialTokens or Capacity differ');
  });
});

describe('system net of the Smart Home', () => {
  it('needs no space, shares the heating power, and has no stop', () => {
    const { model, metamodel } = starter('smart-home');
    const { net, problems } = systemNetOf(model, metamodel);
    expect(problems).toEqual([]);
    expect(net!.trace.filter(link => link.rule === 'sharedResourcePool').map(link => link.sources)).toEqual([[homeId('413')]]);
    [true, false].forEach(trustOutside => {
      expect(checkSystemNet(net!, { trustOutside })).toMatchObject({ complete: true, deadlocks: 0, stuckSituations: 0, neverFired: [] });
    });
    expect(checkSystemNet(net!).mostOwners[homeId('412')]).toBe(1);

    // The first thermostat is too cold after 1800 s and heats for 900 s. The second one waits for the power.
    const summary = summariseRun(net!, simulateSystemNet(net!, 3600));
    const owner = (id: string) => summary.owners.find(entry => entry.owner === id)!;
    expect(owner(homeId('205')).seconds[homeId('412')]).toBe(900);
    expect(owner(homeId('20e')).blocked).toEqual([{ from: 1800, to: 2700 }]);
    expect(summary.resources).toEqual([{ place: 'system/resources', unit: homeId('413'), total: 1, use: 0.5 }]);
  });

  it('can also limit the active devices in each room with the zone pattern', () => {
    const source = starter('smart-home');
    const goTo = { link: 'room', classes: ['Room'] };
    const rules: BehaviourRules = {
      variables: [],
      guards: { NoMotion: { condition: 'arrived' }, WarmEnough: { condition: 'arrived' } },
      actions: {
        TurnOn: { goTo }, StartHeating: { goTo }, TurnOff: { leave: true, seconds: '300' }, StopHeating: { leave: true, seconds: '900' },
      },
      movement: { areas: [], sites: [{ class: 'Room', capacity: 1 }], startOutside: true },
    };
    source.metamodel.imports[0].settings.rules = rulesText(rules);
    const { net, problems } = systemNetOf(source.model, source.metamodel, { eventSeconds: 10 });
    expect(problems).toEqual([]);
    expect(checkSystemNet(net!)).toMatchObject({ complete: true, stuckSituations: 0 });
  });
});

/** A language of message producers and consumers: no layout, a queue that starts empty, and a link with a limit. */
const queueLanguage = (rules: BehaviourRules = emptyRules()) => {
  const lib = (n: string) => `b0000000-0000-4000-8000-00000000000${n}`;
  const attribute = (name: string, type: string) => ({ id: name, name, eClass: 'EAttribute', type, many: false, required: false });
  const metamodel = withImports({
    id: 'mm', name: 'Queue', classes: [
      { id: 'node', name: 'Node', superTypes: [lib('1')], attributes: [attribute('Level', 'number'), attribute('Mode', 'string')],
        references: [{ id: 'gw', name: 'gateway', target: 'gate' }] },
      { id: 'gate', name: 'Gateway', superTypes: [], attributes: [attribute('Limit', 'number')], references: [] },
    ],
    enums: [], imports: [{ library: 'spatialdsl.behaviour', version: 1, settings: { rules: rulesText(rules) } }],
  } as any) as any;
  const el = (elementId: string, modelElementId: string, style: any = {}, references: any = {}) => ({ id: elementId, modelElementId, style: { name: elementId, ...style }, references });
  const arc = (from: string, to: string, out: boolean) => el(`${from}-${to}`, lib('9'), {}, out ? { fromTransition: from, toPlace: to } : { fromPlace: from, toTransition: to });
  const netOf = (prefix: string, guard: string, shared: any) => [
    el(`${prefix}-net`, lib('6'), {}, { places: prefix === 'send' ? ['send-idle', 'queue'] : ['read-idle'], transitions: [prefix], arcs: [`${prefix}-idle-${prefix}`, `${prefix}-${prefix}-idle`, shared.id] }),
    el(`${prefix}-idle`, lib('7'), { Initial: true }), el(prefix, lib('8'), { Guard: guard, Action: '' }),
    arc(`${prefix}-idle`, prefix, false), arc(prefix, `${prefix}-idle`, true), shared,
  ];
  const model = {
    id: 'm', name: 'Site', elements: [
      el('gateway', 'gate', { Limit: '3' }),
      el('sensor', 'node', { Level: 5 }, { behaviour: 'send-net', gateway: 'gateway' }),
      el('reader', 'node', {}, { behaviour: 'read-net', gateway: 'gateway' }),
      el('queue', lib('7'), { Shared: true, Capacity: 2 }),
      ...netOf('send', 'Measured', arc('send', 'queue', true)),
      ...netOf('read', '', arc('queue', 'read', false)),
    ],
  };
  return { metamodel, model };
};

describe('system net of a language without a layout', () => {
  it('runs outside events after a time, and uses a queue that starts empty', () => {
    const { metamodel, model } = queueLanguage();
    const { net, problems } = systemNetOf(model, metamodel, { eventSeconds: 10 });
    expect(problems).toEqual([]);
    expect(net!.trace.find(link => link.rule === 'sharedResourcePool')!.sources).toEqual(['queue']);
    const language = behaviourLanguage(metamodel);
    expect(behaviourFindings(behaviourElements(model.elements, language), language).filter(finding => finding.severity === 'error')).toEqual([]);
    expect(checkSystemNet(net!)).toMatchObject({ complete: true, stuckSituations: 0, neverFired: [] });
    expect(simulateSystemNet(net!, 25).firings).toEqual([
      { t: 10, owner: 'sensor', transition: 'send' }, { t: 10, owner: 'reader', transition: 'read' },
      { t: 20, owner: 'sensor', transition: 'send' }, { t: 20, owner: 'reader', transition: 'read' },
    ]);
    expect(() => simulateSystemNet(systemNetOf(model, metamodel).net!, 25)).toThrow('repeat without taking time');
  });

  it('reads variables of the owner and attributes of a linked element', () => {
    const { metamodel, model } = queueLanguage({
      variables: [{ name: 'level', attribute: 'Level', default: 0 }],
      guards: { Measured: { condition: 'level > gateway.Limit', after: '5' } }, actions: {},
    });
    const { net } = systemNetOf(model, metamodel);
    expect(simulateSystemNet(net!, 12).firings.filter(firing => firing.transition === 'send').map(firing => firing.t)).toEqual([5, 10]);
    model.elements[0].style.Limit = '9';
    const blocked = systemNetOf(model, metamodel).net!;
    expect(checkSystemNet(blocked)).toMatchObject({ deadlocks: 1, neverFired: ['read', 'send'] });
  });

  it('stops at the limit when a queue has no Capacity', () => {
    const { metamodel, model } = queueLanguage();
    model.elements.filter(element => element.id === 'queue').forEach(queue => { delete queue.style.Capacity; });
    expect(checkSystemNet(systemNetOf(model, metamodel).net!)).toMatchObject({ situations: 100000, complete: false, stuckSituations: 0 });
  });

  it('serves the owner that could go on for the longest time first', () => {
    const net = takers({ a: ['x'], b: ['x'], c: ['x'] });
    const step = (owner: string) => net.transitions.find(transition => transition.id === `${owner}-x`)!;
    step('c').delay = 100;
    step('a').after = 60;
    step('b').after = 50;
    expect(simulateSystemNet(net, 150).firings.map(({ t, owner }) => [t, owner])).toEqual([[0, 'c'], [100, 'c'], [100, 'b'], [101, 'b'], [101, 'a'], [102, 'a']]
      .concat([[102, 'c']]));
  });

  it('checks the start places with the real number of owners', () => {
    const { metamodel, model } = queueLanguage();
    model.elements.filter(element => element.id === 'read-idle').forEach(place => { place.style.Capacity = 1; });
    model.elements.push({ ...model.elements[2], id: 'reader-2' });
    expect(systemNetOf(model, metamodel).problems).toEqual(['Place "read-idle" of behaviour "read-net" has Capacity 1, but 2 owners start there.']);
  });

  it('says that a rule divides by zero', () => {
    const { metamodel, model } = queueLanguage({
      variables: [{ name: 'level', attribute: 'Level', default: 0 }], guards: { Measured: { condition: '6 / (level - 5) > 3' } }, actions: {},
    });
    expect(() => checkSystemNet(systemNetOf(model, metamodel).net!)).toThrow('A rule divides by zero for sensor.');
  });

  it('gives the reasons when it cannot make a net, and never throws', () => {
    const { metamodel, model } = queueLanguage({ variables: [], guards: { Measured: { condition: 'temp > 3' } }, actions: {} });
    expect(systemNetOf(model, metamodel).problems).toEqual(['Rule guards.Measured.condition: "temp" is not a variable. Add it to the variables, or write text in quotes.']);
    metamodel.imports[0].settings.rules = '{';
    expect(systemNetOf(model, metamodel).problems).toEqual(['The behaviour rules are not valid JSON.']);
    expect(systemNetOf({ ...model, elements: [] }, queueLanguage().metamodel).problems).toEqual(['No element of this model follows a behaviour.']);
    expect(systemNetOf(model, { classes: [] }).problems).toEqual(['The language has no behaviours yet.']);
  });
});
