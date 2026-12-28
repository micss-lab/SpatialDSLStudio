import { analyzeRun, parseObservationLog } from '../../services/cloud-run/run-report';
import { Metamodel, Model } from '../../../../shared/types';

const metamodel = {
  id: 'garden', name: 'Garden', eClass: 'EPackage', uri: 'g', prefix: 'g',
  classes: [{ id: 'cart', name: 'Cart', superTypes: [], attributes: [], references: [], placement: '3d' }],
  spatialRules: [],
} as unknown as Metamodel;
const cart = (id: string, x: number) => ({
  id, name: id, modelElementId: 'cart', style: {}, references: {},
  placement: { position: { x, y: 0, z: 0 }, rotationZ: 90, size: { extentXMm: 500, extentYMm: 500, extentZMm: 500 } },
});
const model = { id: 'm', name: 'My garden', conformsTo: 'garden', elements: [cart('a', 1000), cart('b', 9000)] } as unknown as Model;
const log = (...records: object[]) => parseObservationLog(
  [{ schema: 'spatialdsl.observations/1', source: 'my own program' }, ...records].map(record => JSON.stringify(record)).join('\n'), 'log'
);
const pose = (t: number, elementId: string, x: number, yaw = 90) => ({ t, elementId, x, y: 0, z: 0, yaw });
const report = (observations: ReturnType<typeof log>, authored?: ReturnType<typeof log>) => analyzeRun({
  model, metamodel, modelHash: 'h', metamodelHash: 'h', generatedFiles: [], observations, authored,
}).report;

describe('report of a run', () => {
  it('gives the path of each element that moved, in the units of the model', () => {
    const { tracks, provenance } = report(log(pose(0, 'a', 1), pose(0, 'b', 9), pose(0.5, 'a', 1.25, -170), pose(0.5, 'b', 9)));

    expect(tracks).toEqual([{ elementId: 'a', t: [0, 0.5], x: [1000, 1250], y: [0, 0], z: [0, 0], rotationZ: [90, -170] }]);
    expect(provenance.observation).toMatchObject({ source: 'my own program', samples: 2, durationS: 0.5 });
  });

  it('shows an element that starts away from its place, when the run gives the authored places', () => {
    const authored = log(pose(0, 'a', 1), pose(0, 'b', 9));
    const { tracks, summary } = report(log(pose(0, 'a', 1), pose(0, 'b', 9.2)), authored);

    expect(tracks).toMatchObject([{ elementId: 'b', x: [9200] }]);
    expect(summary.realizationOffsets).toBe(1);
  });

  it('accepts a run of software only, with steps and no positions', () => {
    const step = { kind: 'transition', behaviourId: 'n', transitionId: 'go', from: 'p', to: 'q' };
    const { behaviour, tracks, provenance } = report(log({ ...step, t: 2, ownerId: 'a' }, { ...step, t: 7, robotId: 'b' }));

    expect(behaviour.map(item => [item.robot.elementName, item.steps.length])).toEqual([['a', 1], ['b', 1]]);
    expect(tracks).toEqual([]);
    expect(provenance.observation).toMatchObject({ samples: 0, durationS: 7 });
  });

  it('refuses an empty recording and a recording of another model', () => {
    expect(() => log()).toThrow('no samples and no behaviour steps');
    expect(() => parseObservationLog('{"schema":"spatialdsl.observations/1"}\n{oops', 'log')).toThrow('Line 2 of log is not JSON');
    expect(() => report(log(pose(0, 'stranger', 1)))).toThrow('a different model');
  });
});
