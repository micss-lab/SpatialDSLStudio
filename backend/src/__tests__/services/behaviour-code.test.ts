import {
  BEHAVIOUR_LIBRARY, BehaviourElement, BehaviourMetamodel, BehaviourNet, NetTransition, behaviourElements, behaviourLanguage,
  ownerBehaviours,
} from '../../../../shared/behaviour/behaviour-net';
import { behaviourCode } from '../../../../shared/behaviour/behaviour-code';
import { BehaviourRules, RulesMetamodel, rulesText } from '../../../../shared/behaviour/rules';
import { getLibrary } from '../../../../shared/libraries';

const net = (id: string, name: string, overrides: Partial<BehaviourNet> = {}): BehaviourNet => (
  { id, name, source: 'PetriNet', places: [], transitions: [], arcs: [], ...overrides }
);
const place = (id: string, name: string) => ({ id, name, robotStart: false, initialTokens: 0, capacity: null });
const transition = (id: string, name: string, guard = '', actions: string[] = [], params?: Record<string, string>): NetTransition => (
  { id, name, guard, actions, ...(params && { params }) }
);
const noLanguage = behaviourLanguage({ classes: [] });
const libraryClassId = (name: string) => getLibrary(BEHAVIOUR_LIBRARY, 1)!.classes.find(metaClass => metaClass.name === name)!.id;
const words = (id: string, name: string, literals: string[]) => ({ id, name, literals: literals.map(literal => ({ name: literal })) });

/** A language whose net transitions link to a conveyor and a charger, with words from two enumerations when `settings` names them. */
const robotLanguage = (settings?: Record<string, string>): BehaviourMetamodel => ({
  classes: [
    {
      id: 'k1',
      name: 'RobotNetTransition',
      superTypes: [libraryClassId('NetTransition')],
      references: [{ id: 'r1', name: 'pickup', target: 'k2' }, { id: 'r2', name: 'charger', target: 'k3' }],
    },
    { id: 'k2', name: 'Conveyor' },
    { id: 'k3', name: 'ChargingStation' },
  ],
  enums: [
    words('g', 'RobotGuards', ['Arrived', 'BatteryLow']),
    words('a', 'RobotActions', ['GoToPickup', 'GoToCharger', 'Pick', 'Wait']),
  ],
  imports: [{ library: BEHAVIOUR_LIBRARY, version: 1, ...(settings && { settings }) }],
});

describe('names for the code of behaviour nets', () => {
  it('gives each net a unique Java type name that does not hide a generated type', () => {
    const code = behaviourCode(
      [net('a', 'Robot cycle'), net('b', 'Robot cycle'), net('c', 'Robot'), net('d', '2 robots'), net('e', ''), net('f', 'AGV-cycle')],
      [], noLanguage
    );

    expect(code.nets.map(item => item.typeName)).toEqual(['RobotCycle', 'RobotCycle2', 'RobotBehaviour', 'Behaviour2Robots', 'Behaviour', 'AGVCycle']);
    expect(code.typeNames).toEqual({
      a: 'RobotCycle', b: 'RobotCycle2', c: 'RobotBehaviour', d: 'Behaviour2Robots', e: 'Behaviour', f: 'AGVCycle',
    });
  });

  it('gives each place and transition a constant that is unique in its net, and names the arcs by these constants', () => {
    const code = behaviourCode([net('n', 'Charger', {
      source: 'StateMachine',
      places: [place('p1', 'Charging'), place('p2', 'Id'), place('p3', ''), place('p4', '1st stop'), place('p5', 'to_pickup')],
      transitions: [transition('t1', 'Charging'), transition('t2', 'Low battery on the way to a drop-off')],
      arcs: [{ from: 'p1', to: 't1', weight: 1 }, { from: 't1', to: 'p5', weight: 2 }],
    })], [], noLanguage);
    const [codeNet] = code.nets;

    expect(codeNet.places.map(item => item.constant)).toEqual(['CHARGING', 'ID_STATE', 'STATE', 'STATE_1ST_STOP', 'TO_PICKUP']);
    expect(codeNet.transitions.map(item => item.constant)).toEqual(['CHARGING_2', 'LOW_BATTERY_ON_THE_WAY_TO_A_DROP_OFF']);
    expect(codeNet.arcs).toEqual([
      { from: 'p1', to: 't1', weight: 1, fromConstant: 'CHARGING', toConstant: 'CHARGING_2' },
      { from: 't1', to: 'p5', weight: 2, fromConstant: 'CHARGING_2', toConstant: 'TO_PICKUP' },
    ]);
  });

  const transitions = [
    transition('t1', 'Wait for work', 'BatteryLow', ['Wait', 'GoToPickup']),
    transition('t2', 'Pick', '', ['Pick', 'GoToCharger'], { charger: 'c1' }),
  ];
  const elements: BehaviourElement[] = [
    { id: 'c1', name: 'Charger A', classId: 'charging-station', className: 'ChargingStation', roles: [], attributes: {}, references: {}, params: {} },
  ];

  it("lists only the words that the nets use, in the order of the language's words, as methods that a Java class can implement", () => {
    const language = behaviourLanguage(robotLanguage({ guardWords: 'g', actionWords: 'a' }));
    const code = behaviourCode([net('n', 'Cycle', { transitions })], elements, language);

    expect(code.guards).toEqual([{ word: 'BatteryLow', method: 'batteryLow', hook: 'check_battery_low', event: true }]);
    expect(code.actions).toEqual([
      { word: 'GoToPickup', method: 'goToPickup', hook: 'do_go_to_pickup', set: [] },
      { word: 'GoToCharger', method: 'goToCharger', hook: 'do_go_to_charger', set: [] },
      { word: 'Pick', method: 'pick', hook: 'do_pick', set: [] },
      { word: 'Wait', method: 'doWait', hook: 'do_wait', set: [] },
    ]);
  });

  it('lists the words in the order of first use when the language does not name its words', () => {
    const code = behaviourCode([net('n', 'Cycle', { transitions })], elements, behaviourLanguage(robotLanguage()));

    expect(code.actions.map(action => action.word)).toEqual(['Wait', 'GoToPickup', 'Pick', 'GoToCharger']);
  });

  it('names the element and the class of each parameter link', () => {
    const code = behaviourCode([net('n', 'Cycle', { transitions })], elements, behaviourLanguage(robotLanguage()));

    expect(code.nets[0].transitions.map(item => item.params)).toEqual([{}, { charger: { id: 'c1', name: 'Charger A' } }]);
    expect(code.parameters).toEqual({
      pickup: { name: 'pickup', className: 'Conveyor', variable: 'conveyor' },
      charger: { name: 'charger', className: 'ChargingStation', variable: 'chargingStation' },
    });
  });
});

describe('rules for the code of behaviour nets', () => {
  const tankRules: BehaviourRules = {
    variables: [
      { name: 'level', default: 0, source: 'sensor' }, { name: 'limit', attribute: 'Limit', default: 10 }, { name: 'stock', default: 5, source: 'estimate' },
    ],
    guards: {
      High: { condition: 'level > limit or level > valve.maximum', expected: '60' },
      'Time over': { after: 'valve.delay' },
      'Time-over': { condition: 'arrived', after: '3' },
    },
    actions: {
      Open: { set: { stock: 'max(0, stock - 1)' }, seconds: 'valve.delay * 2' },
      Go: { goTo: { link: 'valve', classes: ['Valve'] }, set: { stock: 'limit' } },
    },
    movement: { areas: [], sites: [{ class: 'Valve', capacity: 1 }] },
  };
  const language = (rules: string): RulesMetamodel => ({
    classes: [
      { id: 'tank', name: 'Tank', superTypes: [libraryClassId('BehaviourOwner')], references: [{ id: 'r', name: 'valve', target: 'valve' }], attributes: [{ name: 'Limit', type: 'number' }] },
      { id: 'valve', name: 'Valve', attributes: [{ name: 'maximum', type: 'number' }, { name: 'delay', type: 'number' }] },
      { id: 'step', name: 'Step', superTypes: [libraryClassId('Transition')], references: [{ id: 's', name: 'valve', target: 'valve' }] },
    ],
    enums: [],
    imports: [{ library: BEHAVIOUR_LIBRARY, version: 1, settings: { rules } }],
  });
  const step = (id: string, source: string, target: string, Guard: string, Action: string, references = {}) => (
    { id, modelElementId: 'step', style: { Guard, Action }, references: { source, target, ...references } }
  );
  const model = () => [
    { id: 'v1', name: 'Valve 1', modelElementId: 'valve', style: { maximum: '8', delay: 2 } as Record<string, unknown> },
    { id: 'v2', name: 'Valve 2', modelElementId: 'valve', style: { maximum: 9, delay: 4 } as Record<string, unknown> },
    { id: 't1', name: 'Tank 1', modelElementId: 'tank', style: { Limit: '7' }, references: { valve: 'v1' } },
    { id: 't2', name: 'Tank 2', modelElementId: 'tank', references: { valve: 'v2' } },
    { id: 'm', name: 'Fill', modelElementId: libraryClassId('StateMachine'), style: { Default: true }, references: { states: ['a', 'b'], transitions: ['x', 'y', 'z'] } },
    { id: 'a', modelElementId: libraryClassId('State'), style: { Initial: true } },
    { id: 'b', modelElementId: libraryClassId('State') },
    step('x', 'a', 'b', 'High', 'Open', { valve: 'v2' }),
    step('y', 'b', 'a', 'Time over', 'Go'),
    step('z', 'b', 'a', 'Time-over', ''),
  ];
  const codeOf = (rules: string, elements = model()) => {
    const metamodel = language(rules);
    const inputs = behaviourElements(elements, behaviourLanguage(metamodel));
    return behaviourCode(ownerBehaviours(inputs).nets, inputs, behaviourLanguage(metamodel), metamodel);
  };

  it('gives the rule of each word as Python and JavaScript, and says which words the user must write', () => {
    const code = codeOf(rulesText(tankRules));

    expect(code.problems).toEqual([]);
    expect(code.guards).toEqual([
      {
        word: 'High', method: 'high', hook: 'check_high', sensor: true, sensors: ['level'], condition: 'level > limit or level > valve.maximum',
        python: '(owner["level"] > owner["limit"]) or (owner["level"] > owner["valve.maximum"])',
        javascript: '(owner["level"] > owner["limit"]) || (owner["level"] > owner["valve.maximum"])',
        possiblePython: 'True or True', possibleJavascript: 'true || true', certainPython: 'False or False', certainJavascript: 'false || false',
        expected: '60', expectedPython: '60', expectedJavascript: '60',
      },
      {
        word: 'Time over', method: 'timeOver', hook: expect.stringMatching(/^check_time_over_\w+$/),
        after: 'valve.delay', afterPython: 'owner["valve.delay"]', afterJavascript: 'owner["valve.delay"]',
      },
      {
        word: 'Time-over', method: 'timeOver', hook: expect.stringMatching(/^check_time_over_\w+$/), condition: 'arrived', after: '3', afterPython: '3', afterJavascript: '3', manual: true,
      },
    ]);
    expect(code.actions[0]).toMatchObject({
      set: [{ variable: 'stock', text: 'max(0, stock - 1)', python: 'max(0, owner["stock"] - 1)', javascript: 'Math.max(0, owner["stock"] - 1)' }],
      seconds: 'valve.delay * 2', secondsPython: 'owner["valve.delay"] * 2',
    });
    expect(code.actions[1]).toMatchObject({ hook: 'do_go', goTo: { link: 'valve', classes: ['Valve'] } });
  });

  it('gives the start values, and the values of linked elements from the transition first and then from the owner', () => {
    const code = codeOf(rulesText(tankRules));

    expect(code.variables.map(({ name, hook, start }) => [name, hook, start])).toEqual([
      ['level', 'read_level', { t1: 0, t2: 0 }], ['limit', undefined, { t1: 7, t2: 10 }], ['stock', 'read_stock', { t1: 5, t2: 5 }],
    ]);
    expect(code.nets[0].transitions.map(transition => transition.values)).toEqual([{ 'valve.maximum': 9, 'valve.delay': 4 }, {}, {}]);
    expect(code.owners).toEqual([
      { id: 't1', name: 'Tank 1', className: 'Tank', netId: 'm', links: { valve: { id: 'v1', name: 'Valve 1' } }, values: { level: 0, limit: 7, stock: 5 }, linkValues: { 'valve.delay': 2 } },
      { id: 't2', name: 'Tank 2', className: 'Tank', netId: 'm', links: { valve: { id: 'v2', name: 'Valve 2' } }, values: { level: 0, limit: 10, stock: 5 }, linkValues: { 'valve.delay': 4 } },
    ]);
  });

  it('splits a condition into what the sensor decides and what it does not, also through a variable that an action sets', () => {
    const { guards } = codeOf(rulesText({
      ...tankRules,
      guards: { High: { condition: 'limit > 3 and not (stock > 1)' }, 'Time over': { condition: 'limit > 3' } },
      actions: { Open: { set: { stock: 'level' } } },
    }));

    expect(guards[0]).toMatchObject({
      sensor: true, possiblePython: '(owner["limit"] > 3) and (not False)', certainPython: '(owner["limit"] > 3) and (not True)',
    });
    expect(guards[1]).not.toHaveProperty('sensor');
    expect(guards[1]).not.toHaveProperty('possiblePython');
  });

  it('reads the value of a linked element by the type in the class of that element', () => {
    const metamodel = language(rulesText({ ...tankRules, guards: { High: { condition: 'level > valve.maximum' } } }));
    metamodel.classes.push({ id: 'label', name: 'Label', attributes: [{ name: 'delay', type: 'string' }, { name: 'maximum', type: 'string' }] });
    metamodel.classes[1].attributes = [{ name: 'delay', type: 'number' }];
    metamodel.classes[1].superTypes = ['part'];
    metamodel.classes.push({ id: 'part', name: 'Part', attributes: [{ name: 'maximum', type: 'number' }] });
    const inputs = behaviourElements(model(), behaviourLanguage(metamodel));

    const code = behaviourCode(ownerBehaviours(inputs).nets, inputs, behaviourLanguage(metamodel), metamodel);

    expect(code.problems).toEqual([]);
    expect(code.nets[0].transitions[0].values).toEqual({ 'valve.maximum': 9, 'valve.delay': 4 });
  });

  it('names a function from its word only, in any alphabet', () => {
    const hooksOf = (used: string[], literals?: string[]) => {
      const metamodel = language(rulesText(tankRules));
      if (literals) {
        metamodel.enums = [{ id: 'words', name: 'words', literals: literals.map((name, value) => ({ name, value })) }] as any;
        metamodel.imports = [{ library: BEHAVIOUR_LIBRARY, version: 1, settings: { rules: rulesText(tankRules), actionWords: 'words' } }];
      }
      const net: BehaviourNet = {
        id: 'n', name: 'N', source: 'PetriNet', places: [], arcs: [], transitions: [{ id: 't', name: 't', guard: '', actions: used }],
      };
      const { actions } = behaviourCode([net], [], behaviourLanguage(metamodel), metamodel);
      return Object.fromEntries(actions.map(action => [action.word, action.hook]));
    };
    const all = hooksOf(['开门', '关门', 'Größe', '!!', '??', 'Открыть дверь', 'Take unit']);
    expect(all).toMatchObject({ '开门': 'do_开门', '关门': 'do_关门', 'Größe': 'do_große', 'Открыть дверь': 'do_открыть_дверь', 'Take unit': 'do_take_unit' });
    expect(all['!!']).toMatch(/^do_word_[a-z0-9]+$/);
    expect(all['??']).not.toBe(all['!!']);
    expect(hooksOf(['??', '关门'])).toEqual({ '??': all['??'], '关门': all['关门'] });

    const both = hooksOf(['Open it', 'Open-it'], ['Open it', 'Open-it']);
    expect(both['Open it']).not.toBe(both['Open-it']);
    expect(hooksOf(['Open-it'], ['Open it', 'Open-it'])['Open-it']).toBe(both['Open-it']);
  });

  it('turns a broken rule into a problem and leaves its word to the user', () => {
    const wrong = { ...tankRules, guards: { ...tankRules.guards, High: { condition: 'level >' } } };
    const code = codeOf(rulesText(wrong));
    expect(code.problems).toEqual(['Rule guards.High.condition: The expression ends too early.']);
    expect(code.guards[0]).toEqual({ word: 'High', method: 'high', hook: 'check_high', condition: 'level >', manual: true });

    const unreadable = codeOf('{"variables": 1}');
    expect(unreadable.problems).toEqual(['The behaviour rules have a part that Studio cannot read.']);
    expect(unreadable.guards.every(guard => guard.event)).toBe(true);

    const elements = model();
    delete (elements[0].style as Record<string, unknown>).delay;
    const missing = codeOf(rulesText(tankRules), elements);
    expect(missing.problems).toEqual(['Rule guards.Time over.after: "Valve 1" has no value for "delay", but the rule reads "valve.delay".']);
    expect(missing.guards[1]).toEqual({ word: 'Time over', method: 'timeOver', hook: expect.stringMatching(/^check_time_over_\w+$/), after: 'valve.delay', manual: true });
  });
});
