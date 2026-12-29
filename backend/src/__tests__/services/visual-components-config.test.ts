import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { CodeGenerationProject, Metamodel, Model, ModelElement } from '../../../../shared/types';
import { codeGenerationEngine } from '../../services/pipeline/code-generation.engine';

// Example files are read at run time: the backend image has no frontend/ or examples/ folder.
const root = path.resolve(__dirname, '../../../..');
const read = <T>(filename: string): T => JSON.parse(fs.readFileSync(path.join(root, filename), 'utf8'));
const metamodel = read<Metamodel>('frontend/src/examples/data/smart-warehouse-metamodel.json');
const project = read<CodeGenerationProject>('examples/codegen-projects/smart-warehouse-visual-components-project.json');
const starterModel = (): Model => read<Model>('frontend/src/examples/data/smart-warehouse-model.json');

const generate = async (model: Model) => Object.fromEntries(
  (await codeGenerationEngine.generate(model, metamodel, project.templates)).map(file => [file.filename, file.content])
);
const element = (model: Model, name: string): ModelElement => model.elements.find(item => item.style?.name === name)!;
const metaClass = (name: string) => metamodel.classes.find(item => item.name === name)!;
const defaultOf = (className: string, attribute: string): unknown => (
  metaClass(className).attributes.find(item => item.name === attribute)!.defaultValue
);
const javaLiteral = (value: unknown): string => (typeof value === 'string' ? JSON.stringify(value) : String(value));

const constants = (config: string): Record<string, string> => Object.fromEntries(
  [...config.matchAll(/static final [^=;]+? (\w+) = ([^;]*);/g)].map(([, name, value]) => [name, value.trim()])
);
const records = (config: string, record: string): string[][] => [...config.matchAll(new RegExp(`new ${record}\\(([^;]*?)\\)\\);`, 'g'))]
  .map(([, values]) => values.replace(/new String\[\] \{[^}]*\}/g, 'array').split(',').map(value => value.trim()));
const emptyValues = (config: string): string[] => [
  ...[...config.matchAll(/static final [^=;]+? (\w+) = ;/g)].map(([, name]) => name),
  ...(config.match(/\(\s*,|,\s*[,)]/g) || []),
];
const DEFAULTS = {
  SERVER_NAME: javaLiteral(defaultOf('WarehouseSystem', 'name')),
  SERVER_PORT: javaLiteral(defaultOf('WarehouseSystem', 'OpcuaServerPort')),
  NAMESPACE_URI: javaLiteral(defaultOf('WarehouseSystem', 'NamespaceURI')),
  UPDATE_INTERVAL: javaLiteral(defaultOf('WarehouseSystem', 'UpdateInterval')),
  INITIAL_BATTERY: javaLiteral(defaultOf('MobileRobot', 'BatteryLevel')),
  LOW_BATTERY_THRESHOLD: javaLiteral(defaultOf('MobileRobot', 'LowBatteryThreshold')),
  CHARGE_RATE: javaLiteral(defaultOf('MobileRobot', 'ChargeRate')),
};

const javac = (() => {
  try {
    execFileSync('javac', ['-version'], { stdio: 'pipe' });
    return true;
  } catch (error: any) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
})();

// RobotBehaviourAgent.java is left out: it needs the JADE library.
const compileJava = (files: Record<string, string>): void => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-components-config-'));
  try {
    const sources = ['Config.java', 'RobotBehaviours.java', 'BehaviourActions.java'].map(name => {
      const source = path.join(directory, 'warehouse', 'mas', name);
      fs.mkdirSync(path.dirname(source), { recursive: true });
      fs.writeFileSync(source, files[name]);
      return source;
    });
    execFileSync('javac', ['--release', '8', '-Xlint:-options', '-d', path.join(directory, 'classes'), ...sources], { stdio: 'pipe' });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
};

// Compiles SimulationScript.py and the component scripts that it holds as text.
const compilePython = (script: string): void => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-components-script-'));
  try {
    const file = path.join(directory, 'SimulationScript.py');
    fs.writeFileSync(file, script);
    execFileSync('python3', ['-m', 'py_compile', file], { stdio: 'pipe' });
    execFileSync('python3', ['-c', `
import ast
import sys

source = open(sys.argv[1]).read()
for statement in ast.parse(source).body:
    if isinstance(statement, ast.Assign) and isinstance(statement.value, ast.Constant) and isinstance(statement.value.value, str):
        for target in statement.targets:
            if isinstance(target, ast.Name) and target.id.endswith("Script"):
                compile(statement.value.value, target.id, "exec")
`, file], { stdio: 'pipe' });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
};

// Unset values as a model can hold them: no value, an empty text, or the 0 that Studio stores for a number without a default.
const withValuesMissing = (): Model => {
  const model = starterModel();
  const robot = element(model, 'Mobile Robot Resource');
  robot.style.BatteryLevel = '';
  delete robot.style.LowBatteryThreshold;
  robot.style.ChargeRate = 0;
  delete element(model, 'Mobile Robot Resource #2').references!.assignedStation;
  const controller = element(model, 'Main Controller');
  delete controller.style.UpdateInterval;
  controller.style.DispatchPolicy = '';
  const system = element(model, 'WarehouseMAS');
  delete system.style.OpcuaServerPort;
  delete system.style.ApplicationURI;
  system.style.NamespaceURI = '';
  system.style.UpdateInterval = 0;
  const task = element(model, 'Task 1');
  delete task.style.Status;
  delete task.style.Priority;
  const assigned = element(model, 'Task 2');
  assigned.style.Priority = 0;
  assigned.references!.assignedTo = element(model, 'Mobile Robot Resource #2').id;
  const product = element(model, 'Pallet 1');
  delete product.style.WeightKg;
  delete product.references!.locatedAt;
  return model;
};

// A model with no element to read the values from, and a no-go area without a size.
const withoutValueElements = (): Model => {
  const model = starterModel();
  const removed = ['WarehouseSystem', 'MobileRobot', 'Conveyor'].map(name => metaClass(name).id);
  model.elements = model.elements.filter(item => !removed.includes(item.modelElementId));
  delete element(model, 'Closed Inspection Area').placement!.size;
  return model;
};

describe('Config.java and the other files of the Visual Components configuration', () => {
  it('reads the WarehouseSystem element and the first robot of the starter by class', async () => {
    const files = await generate(starterModel());
    const config = files['Config.java'];

    expect(emptyValues(config)).toEqual([]);
    expect(constants(config)).toMatchObject({
      SERVER_NAME: '"WarehouseMAS"',
      SERVER_PORT: '4840',
      NAMESPACE_URI: '"urn:warehouse:mas"',
      UPDATE_INTERVAL: '1000',
      INITIAL_BATTERY: '100',
      LOW_BATTERY_THRESHOLD: '1',
      CHARGE_RATE: '10',
    });
    expect(files['OPCUAConfig.xml']).toContain('<OpcUA:ServerUrl>opc.tcp://localhost:4840</OpcUA:ServerUrl>');
    expect(files['OPCUAConfig.xml']).toContain(
      '<Array:string>urn:localhost:4840/WarehouseMAS</Array:string>\n              <Array:string>urn:warehouse:mas</Array:string>'
    );
    expect(files['SimulationScript.py']).toContain('MobileRobotQuantity = 2\nConveyorQuantity = 2\n');
  });

  it('writes the metamodel default of each value that a model leaves unset', async () => {
    const files = await generate(withValuesMissing());
    const config = files['Config.java'];

    expect(emptyValues(config)).toEqual([]);
    expect(constants(config)).toMatchObject({ ...DEFAULTS, SERVER_NAME: '"WarehouseMAS"' });
    expect(records(config, 'ControllerSpec')).toEqual([[
      '"Controller1"', '"Main Controller"', javaLiteral(defaultOf('WarehouseController', 'DispatchPolicy')),
      javaLiteral(defaultOf('WarehouseController', 'UpdateInterval')), 'array', 'array',
    ]]);
    expect(records(config, 'TaskSpec')).toEqual([
      ['"Task1"', '"Task 1"', javaLiteral(defaultOf('Task', 'Status')), javaLiteral(defaultOf('Task', 'Priority')), '""', '"Conveyor"', '"Output Location"'],
      ['"Task2"', '"Task 2"', '"InProgress"', '0', '"Robot2"', '"Conveyor #2"', '"Output Location"'],
    ]);
    expect(records(config, 'ProductSpec')[0]).toEqual(['"Product1"', '"Pallet 1"', '"SKU-0001"', javaLiteral(defaultOf('Product', 'WeightKg')), '""']);
    expect(files['OPCUAConfig.xml']).toContain(`opc.tcp://localhost:${defaultOf('WarehouseSystem', 'OpcuaServerPort')}<`);
    expect(files['OPCUAConfig.xml']).toContain(`<Array:string>${defaultOf('WarehouseSystem', 'ApplicationURI')}</Array:string>`);
    expect(files['OPCUAConfig.xml']).toContain(`<Array:string>${defaultOf('WarehouseSystem', 'NamespaceURI')}</Array:string>`);
  });

  it('writes the defaults when the model has no WarehouseSystem, no robot and no conveyor, and skips a no-go area without a size', async () => {
    const files = await generate(withoutValueElements());
    const config = files['Config.java'];

    expect(emptyValues(config)).toEqual([]);
    expect(constants(config)).toMatchObject(DEFAULTS);
    expect(files['SimulationScript.py']).toContain('MobileRobotQuantity = 0\nConveyorQuantity = 0\n');
    expect(files['SimulationScript.py']).toContain('NO_GO_AREAS = [\n]');
  });

  it('generates Python that compiles for the starter and for models with values missing', async () => {
    const models = [starterModel(), withValuesMissing(), withoutValueElements()];
    for (const model of models) compilePython((await generate(model))['SimulationScript.py']);
  }, 30000);

  (javac ? it : it.skip)('generates Java 8 that compiles for the starter and for models with values missing', async () => {
    const models = [starterModel(), withValuesMissing(), withoutValueElements()];
    for (const model of models) compileJava(await generate(model));
  }, 60000);
});
