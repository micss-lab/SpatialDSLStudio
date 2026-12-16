import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { CodeGenerationProject, Metamodel, Model } from '../../../../shared/types';
import { codeGenerationEngine } from '../../services/pipeline/code-generation.engine';

const root = path.resolve(__dirname, '../../../..');
const read = <T>(filename: string): T => JSON.parse(fs.readFileSync(path.join(root, filename), 'utf8'));

it('gives way in the generated Visual Components script by the priority and distances of each robot in the model', async () => {
  const model = read<Model>('frontend/src/examples/data/smart-warehouse-model.json');
  const metamodel = read<Metamodel>('frontend/src/examples/data/smart-warehouse-metamodel.json');
  const project = read<CodeGenerationProject>('examples/codegen-projects/smart-warehouse-visual-components-project.json');
  const starter = read<CodeGenerationProject>('frontend/src/examples/data/smart-warehouse-project.json');
  const template = (configuration: CodeGenerationProject, filename: string) =>
    configuration.templates.find(file => file.outputPattern === filename)?.templateContent;
  for (const filename of ['SimulationScript.py', 'RobotLocation.json']) {
    expect(template(starter, filename)).toBe(template(project, filename));
  }

  const first = model.elements.find(element => element.style.name === 'Mobile Robot Resource')!;
  const second = model.elements.find(element => element.style.name === 'Mobile Robot Resource #2')!;
  first.style.Priority = 0;
  second.style.CollisionThreshold = '3500.0';
  second.style.AvoidanceOffset = '900.0';
  const files = Object.fromEntries(
    (await codeGenerationEngine.generate(model, metamodel, project.templates)).map(file => [file.filename, file.content])
  );
  const robots = JSON.parse(files['RobotLocation.json']);
  expect(robots.map((row: Record<string, unknown>) => [row.Name, row.Priority, row.CollisionThreshold, row.AvoidanceOffset]))
    .toEqual([
      ['Mobile Robot Resource', 0, 2800, 1500],
      ['Mobile Robot Resource #2', 2, 3500, 900],
    ]);

  execFileSync('python3', ['-c', `
import ast
import json
import sys
from collections import deque
from types import ModuleType, SimpleNamespace

payload = json.load(sys.stdin)
vector = lambda x, y, z: SimpleNamespace(X=x, Y=y, Z=z)

class Component:
    def __init__(self, name):
        self.Name = name
        self.props = {}
        self.WorldPositionMatrix = SimpleNamespace(P=vector(0, 0, 0), N=vector(1, 0, 0))
        self.vehicle = SimpleNamespace(clearMove=lambda: None, addControlPoint=lambda point: None, MaxSpeed=1400)

    def getProperty(self, name):
        return self.props.get(name)

    def createProperty(self, kind, name):
        self.props[name] = SimpleNamespace(Value=None)
        return self.props[name]

    def findBehaviour(self, name):
        return self.vehicle

    def place(self, x, y):
        self.WorldPositionMatrix = SimpleNamespace(P=vector(x, y, 0), N=vector(1, 0, 0))

sys.modules["vcScript"] = ModuleType("vcScript")
sys.modules["vcScript"].getApplication = lambda: SimpleNamespace(Components=[])
sys.modules["vcScript"].getComponent = lambda: Component("Robot manager")
sys.modules["vcScript"].VC_REAL = "real"
for module in ("vcMatrix", "vcVector"):
    sys.modules[module] = ModuleType(module)
script = next(ast.literal_eval(statement.value) for statement in ast.parse(payload["script"]).body
              if isinstance(statement, ast.Assign) and statement.targets[0].id == "RobotScript")
scope = {}
exec(compile(script, "RobotScript", "exec"), scope)

leader, follower = (Component(row["Name"]) for row in payload["robots"])
for robot, row in zip((leader, follower), payload["robots"]):
    scope["set_give_way_rules"](robot, row)
robots = [leader, follower]
follower.place(0, 0)
leader.place(3200, 0)
assert scope["should_robot_avoid"](follower, robots)[0]
assert not scope["should_robot_avoid"](leader, robots)[0]
aside = scope["get_avoidance_position"](follower, leader.WorldPositionMatrix.P, leader)
assert (aside[0], abs(aside[1])) == (0, 900), aside

scope["pathway_graph"] = SimpleNamespace(bfs=lambda *points: [])
state = {"previous_target": "", "is_avoiding": True, "saved_target": "", "index": 2, "max_speed": 1400,
         "remaining_path": deque(), "waypoint": None}
scope["robot_states"][follower.Name] = state
leader.place(3400, 0)
scope["process_robot"](follower, robots)
assert state["is_avoiding"]
leader.place(3600, 0)
scope["process_robot"](follower, robots)
assert not state["is_avoiding"]
`], {
    input: JSON.stringify({ script: files['SimulationScript.py'], robots }), encoding: 'utf8',
  });
});
