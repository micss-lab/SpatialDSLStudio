import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { CodeGenerationProject, Metamodel, Model } from '../../../../shared/types';
import { codeGenerationEngine } from '../../services/pipeline/code-generation.engine';

const root = path.resolve(__dirname, '../../../..');
const read = <T>(filename: string): T => JSON.parse(fs.readFileSync(path.join(root, filename), 'utf8'));

it('lets the robot brain choose the nearest robot for the starter tasks, which name no robot', async () => {
  const model = read<Model>('frontend/src/examples/data/smart-warehouse-model.json');
  const metamodel = read<Metamodel>('frontend/src/examples/data/smart-warehouse-metamodel.json');
  const generate = async (filename: string) => {
    const project = read<CodeGenerationProject>(`examples/codegen-projects/${filename}`);
    const files = await codeGenerationEngine.generate(model, metamodel, project.templates, { assets: project.assets });
    return Object.fromEntries(files.map(file => [file.filename, file.content]));
  };
  const config = (await generate('smart-warehouse-visual-components-project.json'))['Config.java'];
  const layout = (await generate('smart-warehouse-omniverse-project.json'))['warehouse_layout.json'];

  const tasks = [...config.matchAll(/new TaskSpec\(\s*("[^"]*"),\s*("[^"]*"),\s*"[^"]*",\s*\d+,\s*("[^"]*"),\s*("[^"]*"),\s*("[^"]*")/g)]
    .map(([, , name, robot, pickup, dropoff]) => [name, robot, pickup, dropoff].map(value => JSON.parse(value)));
  expect(tasks).toEqual([
    ['Task 1', '', 'Conveyor', 'Output Location'],
    ['Task 2', '', 'Conveyor #2', 'Output Location'],
  ]);
  expect(config).toContain('"nearest-first"');
  expect(JSON.parse(layout).controllers).toEqual([expect.objectContaining({ dispatchPolicy: 'nearest-first' })]);

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'warehouse-dispatch-'));
  try {
    fs.writeFileSync(path.join(directory, 'warehouse_layout.json'), layout);
    const brainOrder = JSON.parse(execFileSync('python3', ['-c', `
import json
import sys
from layout import load_layout
from warehouse_brain import WarehouseMAS

layout = load_layout(sys.argv[1])
mas = WarehouseMAS(layout)
names = {rec["id"]: rec["name"] for group in ("pickups", "dropoffs") for rec in layout[group]}
tasks = {task["id"]: task for task in layout["tasks"]}
opc = mas.opc_names()
print(json.dumps([[tasks[record["task"]]["name"], opc[record["robot"]], names[tasks[record["task"]]["pickup"]],
                   names[tasks[record["task"]]["dropoff"]]] for record in mas.dispatch.dispatched]))
`, path.join(directory, 'warehouse_layout.json')], {
      cwd: path.join(root, 'examples/omniverse-assets/warehouse_sim'),
      encoding: 'utf8',
    }));
    expect(brainOrder.sort()).toEqual([
      ['Task 1', 'Robot2', 'Conveyor', 'Output Location'],
      ['Task 2', 'Robot1', 'Conveyor #2', 'Output Location'],
    ]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
