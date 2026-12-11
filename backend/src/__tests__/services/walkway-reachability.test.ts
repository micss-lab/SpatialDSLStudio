import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { evaluateSpatialRules } from '../../../../shared/spatial-rules';
import { NavigationLayout } from '../../../../shared/walkway-reachability';
import { CodeGenerationProject, Metamodel, Model } from '../../../../shared/types';
import { codeGenerationEngine } from '../../services/pipeline/code-generation.engine';

const root = path.resolve(__dirname, '../../../..');
const simulation = path.join(root, 'examples/omniverse-assets/warehouse_sim');
const read = <T>(filename: string): T => JSON.parse(fs.readFileSync(path.join(root, filename), 'utf8'));
const metamodel = read<Metamodel>('frontend/src/examples/data/smart-warehouse-metamodel.json');
const rule = metamodel.spatialRules!.find(item => item.kind === 'walkwayReachability')!;
const routeMetamodel = { ...metamodel, spatialRules: [rule] };
const classes = rule.walkwayClasses!;
type RecordGroup = keyof NavigationLayout;
type Coordinates = { id?: string; name: string; x: number; y: number; length?: number; width?: number; yaw?: number; direction?: string };
type TestLayout = Partial<Record<RecordGroup, Coordinates[]>>;

function python(script: string, input?: object): string {
  return execFileSync('python3', ['-c', script], {
    cwd: simulation, encoding: 'utf8', input: input && JSON.stringify(input), env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  }).trim();
}

function brainVerdict(layout: TestLayout): string {
  return python(`
import json
import sys
from warehouse_brain import WarehouseMAS, check_reachable

layout = json.load(sys.stdin)
try:
    mas = WarehouseMAS(layout)
    check_reachable(mas.grid, layout)
except ValueError as error:
    print(error)
`, layout);
}

const classForGroup: Record<RecordGroup, string> = {
  robots: rule.sourceClassId, pickups: rule.targetClassId, dropoffs: classes.dropoffs[0],
  chargers: classes.chargers[0], walkways: classes.walkways[0], obstacles: classes.obstacles[0], noGoAreas: classes.noGoAreas[0],
};

function modelFor(layout: TestLayout): Model {
  return {
    id: 'route-test', name: 'Route test', metamodelId: metamodel.id, conformsTo: metamodel.id,
    elements: (Object.keys(classForGroup) as RecordGroup[]).flatMap(group => (layout[group] || []).map((item, index) => ({
      id: item.id || group + index,
      modelElementId: classForGroup[group],
      style: { name: item.name, ...(item.direction && { Direction: item.direction }) },
      references: {},
      presentation: {
        position3D: { x: item.x * 1000, y: item.y * 1000, z: 0 },
        rotationZ: item.yaw,
        size3D: { widthMm: (item.length ?? 1) * 1000, heightMm: (item.width ?? 1) * 1000, depthMm: 100 },
      },
    }))),
  };
}

it('agrees with the brain on the generated starter layout', async () => {
  const model = read<Model>('frontend/src/examples/data/smart-warehouse-model.json');
  const configuration = read<CodeGenerationProject>('examples/codegen-projects/smart-warehouse-omniverse-project.json');
  const generated = await codeGenerationEngine.generate(model, metamodel, configuration.templates, { assets: configuration.assets });
  const layout = JSON.parse(generated.find(file => file.filename === 'warehouse_layout.json')!.content);
  expect(brainVerdict(layout)).toBe('');
  expect(evaluateSpatialRules(routeMetamodel, model)).toEqual([]);
});

it('agrees with the brain on the test ring and its one-way dead end', () => {
  const layout: TestLayout = JSON.parse(python(`
import json
from test_brain import make_layout, ring_walkways

layout = make_layout()
layout["walkways"] = ring_walkways()
print(json.dumps(layout))
`));
  expect(brainVerdict(layout)).toBe('');
  expect(evaluateSpatialRules(routeMetamodel, modelFor(layout))).toEqual([]);

  layout.walkways!.forEach(lane => { lane.direction = 'Forward'; });
  const verdict = brainVerdict(layout);
  expect(verdict).toMatch(/No route keeps the walkway directions: .*Output to Conv A/);
  const routeText = evaluateSpatialRules(routeMetamodel, modelFor(layout)).map(issue => issue.message).join(' ');
  const brainTrips = verdict.match(/directions: (.+)\. Change/)![1].split(', ');
  brainTrips.forEach(trip => expect(routeText).toContain('No route from ' + trip + '.'));
  expect(routeText.match(/No route from /g)).toHaveLength(brainTrips.length);
});

it('groups trips to and from an unreachable charger in one issue with model links', () => {
  const layout: TestLayout = {
    robots: [{ name: 'Robot A', x: -6, y: 0 }],
    pickups: [{ name: 'Pickup', x: -5, y: 0 }],
    dropoffs: [{ name: 'Output', x: -3, y: 0 }],
    chargers: [{ name: 'Charger', x: 6, y: 0 }],
    obstacles: [],
    walkways: [{ name: 'Main walkway', x: 0, y: 0, length: 16, width: 6 }],
    noGoAreas: [{ name: 'Closed Area', x: 0, y: 0, length: 1, width: 7 }],
  };
  expect(brainVerdict(layout)).toMatch(/avoids no-go areas: .*Pickup to Charger.*Charger to Pickup/);
  const issues = evaluateSpatialRules(routeMetamodel, modelFor(layout));
  expect(issues).toEqual([expect.objectContaining({
    elementId: 'chargers0', relatedElementIds: ['pickups0', 'dropoffs0'], constraintId: rule.id,
    message: expect.stringContaining('No robot can reach Charger.'),
  })]);
  expect(issues[0].message).toContain('No route from Charger to Pickup.');
});
