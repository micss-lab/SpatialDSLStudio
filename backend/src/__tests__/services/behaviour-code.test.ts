import { BehaviourElement, BehaviourNet, NetTransition } from '../../../../shared/behaviour/behaviour-net';
import { behaviourCode } from '../../../../shared/behaviour/behaviour-code';

const net = (id: string, name: string, overrides: Partial<BehaviourNet> = {}): BehaviourNet => (
  { id, name, source: 'PetriNet', places: [], transitions: [], arcs: [], ...overrides }
);
const place = (id: string, name: string) => ({ id, name, robotStart: false, initialTokens: 0, capacity: null });
const transition = (id: string, name: string, guard = '', actions: string[] = [], links: Partial<NetTransition> = {}): NetTransition => (
  { id, name, guard, actions, ...links }
);

describe('names for the code of behaviour nets', () => {
  it('gives each net a unique Java type name that does not hide a generated type', () => {
    const code = behaviourCode(
      [net('a', 'Robot cycle'), net('b', 'Robot cycle'), net('c', 'Robot'), net('d', '2 robots'), net('e', ''), net('f', 'AGV-cycle')],
      [], []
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
    })], [], []);
    const [codeNet] = code.nets;

    expect(codeNet.places.map(item => item.constant)).toEqual(['CHARGING', 'ID_STATE', 'STATE', 'STATE_1ST_STOP', 'TO_PICKUP']);
    expect(codeNet.transitions.map(item => item.constant)).toEqual(['CHARGING_2', 'LOW_BATTERY_ON_THE_WAY_TO_A_DROP_OFF']);
    expect(codeNet.arcs).toEqual([
      { from: 'p1', to: 't1', weight: 1, fromConstant: 'CHARGING', toConstant: 'CHARGING_2' },
      { from: 't1', to: 'p5', weight: 2, fromConstant: 'CHARGING_2', toConstant: 'TO_PICKUP' },
    ]);
  });

  it('lists only the words that the nets use, as methods that a Java class can implement', () => {
    const transitions = [
      transition('t1', 'Wait for work', 'BatteryLow', ['Wait', 'GoToPickup']),
      transition('t2', 'Pick', '', ['Pick', 'GoToCharger'], { charger: 'c1' }),
    ];
    const elements: BehaviourElement[] = [{ id: 'c1', name: 'Charger A', className: 'ChargingStation', attributes: {}, references: {} }];
    const classes = [
      { id: 'k1', name: 'NetTransition', references: [{ name: 'pickup', target: 'k2' }, { name: 'charger', target: 'k3' }] },
      { id: 'k2', name: 'Conveyor' },
      { id: 'k3', name: 'ChargingStation' },
    ];
    const code = behaviourCode([net('n', 'Cycle', { transitions })], elements, classes);

    expect(code.guards).toEqual([{ word: 'BatteryLow', method: 'batteryLow' }]);
    expect(code.actions).toEqual([
      { word: 'GoToPickup', method: 'goToPickup', link: 'pickup', parameter: 'conveyor' },
      { word: 'GoToCharger', method: 'goToCharger', link: 'charger', parameter: 'chargingStation' },
      { word: 'Pick', method: 'pick' },
      { word: 'Wait', method: 'doWait' },
    ]);
    expect(code.nets[0].transitions.map(item => item.links)).toEqual([{}, { charger: { id: 'c1', name: 'Charger A' } }]);
  });
});
