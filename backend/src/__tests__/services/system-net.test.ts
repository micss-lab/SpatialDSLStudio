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
/** The Smart Warehouse with a fixed robot for each task. */
const assignedWarehouse = () => {
  const source = starter('smart-warehouse');
  [['102', '002'], ['103', '003']].forEach(([task, robot]) => { element(source.model, id(task)).references.assignedTo = id(robot); });
  return source;
};
const element = (model: any, elementId: string) => model.elements.find((e: any) => e.id === elementId);

/** Owners that each take resources one by one, in their own order, and then give them all back. */
const takers = (orders: Record<string, string[]>, poolId = 'pool'): SystemNet => {
  const net: SystemNet = { id: 'n', name: 'n', places: [], transitions: [], tables: {}, trace: [] };
  const units = [...new Set(Object.values(orders).flat())];
  const pool = sharedResourcePool(net, poolId, 'Pool', units.map(unit => ({ id: unit, sources: [unit], tokens: 1, capacity: 1 })));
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

  it('looks at parts that share nothing one by one, and gives the numbers of the whole net', () => {
    const join = (a: SystemNet, b: SystemNet): SystemNet => ({ ...a, places: [...a.places, ...b.places], transitions: [...a.transitions, ...b.transitions] });
    const blocked = { a: ['x', 'y'], b: ['y', 'x'] };
    const more: Array<Record<string, string[]>> = [{ c: ['z'] }, { c: ['z', 'w'], d: ['w', 'z'] }];
    more.forEach(others => {
      // In one pool, the same owners are one part.
      const { firstStuck, ...whole } = checkSystemNet(takers({ ...blocked, ...others }));
      const { firstStuck: nearest, ...parts } = checkSystemNet(join(takers(blocked), takers(others, 'other pool')));
      expect({ ...parts, mostOwners: { ...parts.mostOwners, pool: 0 } }).toEqual({ ...whole, mostOwners: { ...whole.mostOwners, pool: 0 } });
      expect(nearest!.path).toEqual(firstStuck!.path);
    });
    const limited = join(takers(blocked), takers({ c: ['z', 'w'], d: ['w', 'z'] }, 'other pool'));
    expect(checkSystemNet(limited, { limit: 10 })).toMatchObject({ complete: true, situations: checkSystemNet(limited).situations });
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
    const source = assignedWarehouse();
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
    const source = assignedWarehouse();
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
    const source = assignedWarehouse();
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

  describe('with tasks that name no robot', () => {
    const robots = [id('002'), id('003')];
    const picks = (net: SystemNet) => simulateSystemNet(net, 600).firings.filter(firing => firing.transition === id('211'));
    const firstJobs = (net: SystemNet) => net.places.flatMap(place => place.tokens).map(token => [token.owner, token.job]);

    it('sends each robot to the nearest conveyor, so the first picks are sooner', () => {
      const net = generate(starter('smart-warehouse'));
      expect(firstJobs(net)).toEqual([[id('002'), id('103')], [id('003'), id('102')]]);
      const before = picks(generate(assignedWarehouse()));
      robots.forEach(robot => {
        const first = (firings: typeof before) => firings.find(firing => firing.owner === robot)!.t;
        expect(first(picks(net))).toBeLessThan(first(before) - 5);
      });
    });

    it('lets robots share one task, and a robot without a task waits', () => {
      const source = starter('smart-warehouse');
      source.model.elements = source.model.elements.filter((candidate: any) => candidate.id !== id('102'));
      const net = generate({ ...source, binding: roomFor(source.binding, 2) });
      const run = picks(net);
      expect(run.slice(0, 4).map(firing => firing.owner)).toEqual([id('002'), id('003'), id('002'), id('003')]);
      expect(checkSystemNet(net)).toMatchObject({ complete: true, deadlocks: 0, stuckSituations: 0 });
    });

    it('follows the policy of the controller in the model', () => {
      const source = starter('smart-warehouse');
      const controller = element(source.model, id('101'));
      // One robot and two tasks: the policy alone decides.
      source.model.elements = source.model.elements.filter((candidate: any) => candidate.id !== id('003'));
      const first = () => firstJobs(generate(source))[0][1];
      expect(first()).toBe(id('103'));
      controller.style.DispatchPolicy = 'priority-first';
      expect(first()).toBe(id('102'));
      element(source.model, id('102')).style.Priority = 9;
      expect(first()).toBe(id('103'));
      controller.style.DispatchPolicy = 'fifo';
      expect(first()).toBe(id('102'));
      const jobs = simulateSystemNet(generate(source), 600).firings.filter(firing => firing.transition === id('212'));
      expect(jobs.length).toBeGreaterThan(2);
      controller.style.DispatchPolicy = 'cheapest';
      expect(() => generate(source)).toThrow('"Main Controller" has the DispatchPolicy "cheapest". Use nearest-first, priority-first, fifo.');
    });

    it('gives a task only to the robot that it names, also when another robot waits', () => {
      const source = starter('smart-warehouse');
      element(source.model, id('102')).references.assignedTo = id('002');
      expect(firstJobs(generate(source))).toEqual([[id('002'), id('103')], [id('003'), '']]);
    });

    it('names the element that it cannot use', () => {
      const source = starter('smart-warehouse');
      delete element(source.model, id('102')).references.dropoff;
      expect(() => generate(source)).toThrow('Task "Task 1" needs an element in dropoff, because owners choose their jobs.');
      const wrong = starter('smart-warehouse');
      element(wrong.model, id('102')).references.assignedTo = id('004');
      expect(() => generate(wrong)).toThrow('Task "Task 1" names an element in assignedTo that has no behaviour or does not move.');
    });
  });

  it('keeps an owner that stands still out of the space, the jobs and the runs of the others', () => {
    const without = generate(starter('smart-warehouse'));
    const source = starter('smart-warehouse');
    const lib = (n: string) => `b0000000-0000-4000-8000-00000000000${n}`;
    const add = (elementId: string, modelElementId: string, style = {}, references = {}) => source.model.elements.push({ id: elementId, modelElementId, style: { name: elementId, ...style }, references });
    source.metamodel.classes.push({ id: 'gate', name: 'Gate', superTypes: [lib('1')], attributes: [], references: [] } as any);
    source.binding.actions.Swing = { set: {}, delay: 5 };
    add('gate 1', 'gate', {}, { behaviour: 'gate logic' });
    add('gate logic', lib('3'), {}, { states: ['closed', 'open'], transitions: ['opens', 'closes'] });
    add('closed', lib('4'), { Initial: true });
    add('open', lib('4'));
    add('opens', lib('5'), { Guard: '', Action: 'Swing' }, { source: 'closed', target: 'open' });
    add('closes', lib('5'), { Guard: '', Action: 'Swing' }, { source: 'open', target: 'closed' });

    const net = generate(source);

    const { firings } = simulateSystemNet(net, 300);
    expect(firings.filter(({ owner }) => owner !== 'gate 1')).toEqual(simulateSystemNet(without, 300).firings);
    expect(firings.filter(({ owner }) => owner === 'gate 1').slice(0, 3).map(({ t, transition }) => [t, transition])).toEqual([[0, 'opens'], [5, 'closes'], [10, 'opens']]);
    const check = checkSystemNet(net);
    expect(check).toMatchObject({ complete: true, stuckSituations: 0, situations: 2 * checkSystemNet(without).situations });
    element(source.model, id('102')).references.assignedTo = 'gate 1';
    expect(() => generate(source)).toThrow('has no behaviour or does not move');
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

/** Drones that water the beds along one path. A visit names only a bed, and no class or word is one of a starter. */
const farm = (jobs: Partial<BehaviourRules['jobs'] & object> = {}) => {
  const lib = (n: string) => `b0000000-0000-4000-8000-00000000000${n}`;
  const metaClass = (name: string, superTypes: string[] = [], attributes: any[] = [], references: any[] = []) => ({ id: name, name, superTypes, attributes, references });
  const rules: BehaviourRules = {
    variables: [{ name: 'pace', default: 1000 }],
    guards: { There: { condition: 'arrived' } },
    actions: { FlyToBed: { goTo: { link: 'bed', classes: ['Bed'] } }, Water: { seconds: '20' } },
    movement: { areas: [{ class: 'Path', capacity: 9 }], sites: [{ class: 'Bed', capacity: 1 }], start: 'FlyToBed', speed: 'pace' },
    jobs: { class: 'Visit', owner: 'drone', done: 'Water', ...jobs },
  };
  const metamodel = withImports({
    id: 'farm', name: 'Farm', enums: [], imports: [{ library: 'spatialdsl.behaviour', version: 1, settings: { rules: rulesText(rules) } }],
    classes: [
      metaClass('Drone', [lib('1')]), metaClass('Path'), metaClass('Bed'),
      metaClass('Visit', [], [{ id: 'urgency', name: 'Urgency', eClass: 'EAttribute', type: 'number', many: false, required: false }],
        [{ id: 'bed', name: 'bed', target: 'Bed' }, { id: 'drone', name: 'drone', target: 'Drone' }]),
    ],
  } as any) as any;
  const el = (elementId: string, modelElementId: string, style: any = {}, references: any = {}, at?: [number, number, number, number]) => ({
    id: elementId, modelElementId, style: { name: elementId, ...style }, references,
    ...(at && { placement: { position: { x: at[0] * 1000, y: at[1] * 1000, z: 0 }, size: { extentXMm: at[2] * 1000, extentYMm: at[3] * 1000, extentZMm: 100 }, rotationZ: 0 } }),
  });
  const model = {
    id: 'm', name: 'Farm', elements: [
      el('path', 'Path', {}, {}, [0, 0, 40, 4]),
      ...[['west', -15], ['middle', 2], ['east', 15]].map(([name, x]) => el(`bed-${name}`, 'Bed', {}, {}, [x as number, 4, 4, 4])),
      ...['east', 'middle', 'west'].map((name, i) => el(`visit-${name}`, 'Visit', { Urgency: 3 - i }, { bed: `bed-${name}` })),
      el('drone-a', 'Drone', {}, { behaviour: 'round' }, [-10, 0, 1, 1]), el('drone-b', 'Drone', {}, { behaviour: 'round' }, [12, 0, 1, 1]),
      el('round', lib('6'), {}, { places: ['flying', 'watering'], transitions: ['reach', 'leave'], arcs: ['a1', 'a2', 'a3', 'a4'] }),
      el('flying', lib('7'), { Initial: true }), el('watering', lib('7')),
      el('reach', lib('8'), { Guard: 'There', Action: 'Water' }), el('leave', lib('8'), { Guard: '', Action: 'FlyToBed' }),
      el('a1', lib('9'), {}, { fromPlace: 'flying', toTransition: 'reach' }), el('a2', lib('9'), {}, { fromTransition: 'reach', toPlace: 'watering' }),
      el('a3', lib('9'), {}, { fromPlace: 'watering', toTransition: 'leave' }), el('a4', lib('9'), {}, { fromTransition: 'leave', toPlace: 'flying' }),
    ],
  };
  return { metamodel, model };
};

describe('jobs that any owner can do, in a language of a farm', () => {
  const netFor = (jobs: Parameters<typeof farm>[0] = {}) => {
    const { metamodel, model } = farm(jobs);
    const { net, problems } = systemNetOf(model as any, metamodel);
    expect(problems).toEqual([]);
    return net!;
  };
  const firstJobs = (net: SystemNet) => net.places.flatMap(place => place.tokens).map(token => [token.owner, token.job]);

  /** The beds that a drone used in a run. */
  const wateredBeds = (net: SystemNet) => {
    const run = simulateSystemNet(net, 600);
    expect(run.stopped).toBeUndefined();
    return ['bed-west', 'bed-middle', 'bed-east'].filter(bed => run.taken['system/space'][bed] > 0);
  };

  it('gives each drone the nearest bed, also when that is the bed it just left', () => {
    const net = netFor();
    expect(firstJobs(net)).toEqual([['drone-a', 'visit-west'], ['drone-b', 'visit-east']]);
    expect(checkSystemNet(net)).toMatchObject({ complete: true, deadlocks: 0, stuckSituations: 0 });
    expect(wateredBeds(net)).toEqual(['bed-west', 'bed-east']);
  });

  it('serves every bed in turn with fifo', () => {
    const net = netFor({ policy: 'fifo' });
    expect(checkSystemNet(net)).toMatchObject({ complete: true, deadlocks: 0, stuckSituations: 0 });
    expect(wateredBeds(net)).toEqual(['bed-west', 'bed-middle', 'bed-east']);
  });

  it('follows the policy of the rules', () => {
    expect(firstJobs(netFor({ policy: 'priority-first', priority: 'Urgency' })).map(([, job]) => job).sort()).toEqual(['visit-middle', 'visit-west']);
    expect(firstJobs(netFor({ policy: 'fifo' })).map(([, job]) => job).sort()).toEqual(['visit-east', 'visit-middle']);
  });
});
