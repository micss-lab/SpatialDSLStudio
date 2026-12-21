import {
  BEHAVIOUR_LIBRARY, BehaviourElement, BehaviourMetamodel, BehaviourNet, NetTransition, behaviourLanguage,
} from '../../../../shared/behaviour/behaviour-net';
import { behaviourCode } from '../../../../shared/behaviour/behaviour-code';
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
    { id: 'c1', name: 'Charger A', className: 'ChargingStation', roles: [], attributes: {}, references: {}, params: {} },
  ];

  it("lists only the words that the nets use, in the order of the language's words, as methods that a Java class can implement", () => {
    const language = behaviourLanguage(robotLanguage({ guardWords: 'g', actionWords: 'a' }));
    const code = behaviourCode([net('n', 'Cycle', { transitions })], elements, language);

    expect(code.guards).toEqual([{ word: 'BatteryLow', method: 'batteryLow' }]);
    expect(code.actions).toEqual([
      { word: 'GoToPickup', method: 'goToPickup' },
      { word: 'GoToCharger', method: 'goToCharger' },
      { word: 'Pick', method: 'pick' },
      { word: 'Wait', method: 'doWait' },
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
