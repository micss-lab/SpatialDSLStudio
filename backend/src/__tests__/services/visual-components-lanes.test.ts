import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { CodeGenerationProject, Metamodel, Model } from '../../../../shared/types';
import { codeGenerationEngine } from '../../services/pipeline/code-generation.engine';

const root = path.resolve(__dirname, '../../../..');
const read = <T>(filename: string): T => JSON.parse(fs.readFileSync(path.join(root, filename), 'utf8'));

it('applies lane directions, speed limits and no-go areas in the generated Visual Components script', async () => {
  const model = read<Model>('frontend/src/examples/data/smart-warehouse-model.json');
  const metamodel = read<Metamodel>('frontend/src/examples/data/smart-warehouse-metamodel.json');
  const project = read<CodeGenerationProject>('examples/codegen-projects/smart-warehouse-visual-components-project.json');
  const starter = read<CodeGenerationProject>('frontend/src/examples/data/smart-warehouse-project.json');
  for (const filename of ['SimulationScript.py', 'PathwayAreaLocation.json']) {
    const template = (configuration: CodeGenerationProject) => configuration.templates.find(file => file.outputPattern === filename);
    expect(template(starter)?.templateContent).toBe(template(project)?.templateContent);
  }
  const generate = async () => Object.fromEntries(
    (await codeGenerationEngine.generate(model, metamodel, project.templates)).map(file => [file.filename, file.content])
  );
  const baseline = await generate();
  const oneWay = model.elements.find(element => element.style.name === 'Pathway Area #13')!;
  oneWay.style.Direction = 'Forward';
  const closed = model.elements.find(element => element.style.name === 'Closed Inspection Area')!;
  const covered = model.elements.find(element => element.style.name === 'Pathway Area #4')!;
  closed.presentation!.position3D = covered.presentation!.position3D;

  const files = await generate();
  const pathways = JSON.parse(files['PathwayAreaLocation.json']);
  expect(pathways).toContainEqual(expect.objectContaining({
    Name: 'Pathway Area #13', Direction: 'Forward', SpeedLimitMmPerS: 600,
  }));

  execFileSync('python3', ['-c', `
import ast
import json
import math
import sys
from types import ModuleType, SimpleNamespace

payload = json.load(sys.stdin)
vector = lambda x, y, z: SimpleNamespace(X=x, Y=y, Z=z)

class Component:
    def __init__(self, row):
        self.Name = row["Name"]
        angle = math.radians(row["Rz"])
        self.WorldPositionMatrix = SimpleNamespace(
            P=vector(row["X"], row["Y"], 0), N=vector(math.cos(angle), math.sin(angle), 0))
        self.props = row

    def getProperty(self, name):
        return SimpleNamespace(Value=self.props[name]) if name in self.props else None

for module in ("vcScript", "vcMatrix", "vcVector"):
    sys.modules[module] = ModuleType(module)
app = SimpleNamespace(Components=[])
sys.modules["vcScript"].getApplication = lambda: app
sys.modules["vcScript"].getComponent = lambda: None
sys.modules["vcVector"].new = vector

def load(script, pathways):
    app.Components = [Component(row) for row in pathways]
    nested = {target.id: ast.literal_eval(statement.value) for statement in ast.parse(script).body
              if isinstance(statement, ast.Assign) for target in statement.targets
              if isinstance(target, ast.Name) and target.id in ("RobotScript", "PathwayAreaScript")}
    scope = {}
    exec(compile(nested["RobotScript"], "RobotScript", "exec"), scope)
    compile(nested["PathwayAreaScript"], "PathwayAreaScript", "exec")
    return scope

baseline = payload["baseline"]
scope = load(baseline["SimulationScript.py"], json.loads(baseline["PathwayAreaLocation.json"]))
graph = scope["PathwayGraph"]()
robots = json.loads(baseline["RobotLocation.json"])
pickups = json.loads(baseline["ConveyorLocation.json"])
dropoffs = json.loads(baseline["OutputLocation.json"])
chargers = json.loads(baseline["ChargingStationLocation.json"])
for starts, ends in ((robots, pickups), (pickups, dropoffs), (dropoffs, pickups),
                     (pickups + dropoffs, chargers), (chargers, pickups)):
    for a in starts:
        for b in ends:
            assert graph.bfs(a["X"], a["Y"], 0, b["X"], b["Y"], 0), (a["Name"], b["Name"])

scope = load(payload["script"], payload["pathways"])
graph = scope["PathwayGraph"]()

zone = next(c for c in app.Components if c.Name == "Pathway Area #4").WorldPositionMatrix.P
assert not any(node.point == (zone.X, zone.Y, 0) for node in graph.nodes)
assert graph.plan_legs((zone.X - 50, zone.Y, 0), [(zone.X + 50, zone.Y, 0)]) is None
assert any(b not in a.neighbors for a in graph.nodes for b in graph.nodes if a in b.neighbors)
assert any(speed == 600 for node in graph.nodes for legs in node.neighbors.values() for point, speed in legs)

lane = next(c for c in app.Components if c.Name == "Pathway Area #13").WorldPositionMatrix.P
start = (lane.X - 100, lane.Y, 0)
end = (lane.X + 100, lane.Y, 0)
path = graph.bfs(*(start + end))
assert path == [(end, 600)], path
assert graph.bfs(*(end + start)) == []

vehicle = SimpleNamespace(MaxSpeed=1400, clearMove=lambda: None, addControlPoint=lambda point: None)
robot = SimpleNamespace(WorldPositionMatrix=SimpleNamespace(P=vector(*start)))
state = {"max_speed": 1400}
scope["set_route"](robot, vehicle, state, path)
assert vehicle.MaxSpeed == 600
`], {
    input: JSON.stringify({ script: files['SimulationScript.py'], pathways, baseline }), encoding: 'utf8',
  });
});
