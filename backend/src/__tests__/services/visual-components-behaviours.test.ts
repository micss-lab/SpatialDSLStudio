import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { behaviourElements, behaviourLanguage, ownerBehaviours } from '../../../../shared/behaviour/behaviour-net';
import { withImports } from '../../../../shared/libraries';
import { CodeGenerationProject, Metamodel, Model } from '../../../../shared/types';
import { codeGenerationEngine } from '../../services/pipeline/code-generation.engine';

// Example files are read at run time: the backend image has no frontend/ or examples/ folder.
const root = path.resolve(__dirname, '../../../..');
const read = <T>(filename: string): T => JSON.parse(fs.readFileSync(path.join(root, filename), 'utf8'));
const metamodel = withImports(read<Metamodel>('frontend/src/examples/data/smart-warehouse-metamodel.json'));
const project = read<CodeGenerationProject>('examples/codegen-projects/smart-warehouse-visual-components-project.json');
const JAVA_FILES = ['RobotBehaviours.java', 'BehaviourActions.java', 'RobotBehaviourAgent.java'];
const SHARED_CHARGER = '20000000-0000-4000-8000-000000000220';

const starterModel = (): Model => read<Model>('frontend/src/examples/data/smart-warehouse-model.json');
const robotClassId = metamodel.classes.find(metaClass => metaClass.name === 'MobileRobot')!.id;
const withSharedCharger = (model: Model): Model => {
  model.elements.filter(element => element.modelElementId === robotClassId)
    .forEach(element => { element.references = { ...element.references, behaviour: SHARED_CHARGER }; });
  return model;
};
const generate = async (model: Model) => Object.fromEntries(
  (await codeGenerationEngine.generate(model, metamodel, project.templates)).map(file => [file.filename, file.content])
);
const idOf = (model: Model, name: string) => model.elements.find(element => element.style?.name === name)!.id;

const javac = (() => {
  try {
    execFileSync('javac', ['-version'], { stdio: 'pipe' });
    return true;
  } catch (error: any) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
})();

// Steps the robots named in the arguments "Robot1:arrived,batteryLow" with those guard methods true.
const HARNESS = `
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import warehouse.mas.BehaviourActions.Actions;
import warehouse.mas.BehaviourActions.Guards;
import warehouse.mas.RobotBehaviours;

public class Harness {
    public static void main(String[] args) {
        RobotBehaviours behaviours = new RobotBehaviours();
        final Set<String> holding = new HashSet<>();
        final List<String> calls = new ArrayList<>();
        Object robot = Proxy.newProxyInstance(Harness.class.getClassLoader(), new Class<?>[] { Guards.class, Actions.class },
            (proxy, method, arguments) -> {
                if (method.getReturnType() == boolean.class) return holding.contains(method.getName());
                calls.add(method.getName() + (arguments == null ? "" : Arrays.toString(arguments)));
                return null;
            });
        for (String step : args) {
            String[] parts = step.split(":", -1);
            holding.clear();
            holding.addAll(Arrays.asList(parts[1].split(",")));
            calls.clear();
            RobotBehaviours.Transition fired = behaviours.robot(parts[0]).step((Guards) robot, (Actions) robot);
            System.out.println((fired == null ? "-" : fired.id) + " " + calls);
        }
    }
}
`;

const runJava = (files: Record<string, string>, steps: string[]): string[] => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'robot-behaviours-'));
  try {
    const sources = path.join(directory, 'warehouse', 'mas');
    fs.mkdirSync(sources, { recursive: true });
    ['RobotBehaviours.java', 'BehaviourActions.java'].forEach(name => fs.writeFileSync(path.join(sources, name), files[name]));
    fs.writeFileSync(path.join(directory, 'Harness.java'), HARNESS);
    const classes = path.join(directory, 'classes');
    execFileSync('javac', ['--release', '8', '-Xlint:-options', '-d', classes,
      path.join(sources, 'RobotBehaviours.java'), path.join(sources, 'BehaviourActions.java'), path.join(directory, 'Harness.java')],
    { stdio: 'pipe' });
    return execFileSync('java', ['-cp', classes, 'Harness', ...steps], { encoding: 'utf8' }).trim().split('\n');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
};

describe('robot behaviours in the Visual Components configuration', () => {
  it('keeps the behaviour templates of the starter configuration identical', () => {
    const starter = read<CodeGenerationProject>('frontend/src/examples/data/smart-warehouse-project.json');
    JAVA_FILES.forEach(filename => {
      const template = (configuration: CodeGenerationProject) => configuration.templates.find(file => file.outputPattern === filename);
      expect(template(project)?.templateContent).toBeTruthy();
      expect(template(starter)?.templateContent).toBe(template(project)?.templateContent);
    });
  });

  it('generates one class per behaviour net, a lookup from each robot, and the words that the model uses', async () => {
    const model = starterModel();
    const files = await generate(model);
    const behaviours = files['RobotBehaviours.java'];
    const constant = (name: string, element: string) => `public static final String ${name} = "${idOf(model, element)}";`;

    expect(behaviours).toContain('public static final class DefaultRobotCycle extends Net {');
    expect(behaviours).toContain(`public static final String ID = "${idOf(model, 'Default robot cycle')}";`);
    expect(behaviours).toContain(constant('TO_PICKUP', 'to_pickup'));
    expect(behaviours).toContain(constant('CHARGING', 'charging'));
    expect(behaviours).toContain(constant('PICKED_UP', 'Picked up'));
    expect(behaviours).toContain(constant('LOW_BATTERY_ON_THE_WAY_TO_A_DROP_OFF', 'Low battery on the way to a drop-off'));
    expect(behaviours).toContain('new Transition(PICKED_UP, "Picked up", "Arrived", words("Pick", "GoToDropoff"),');
    expect(behaviours).toContain('new Arc(null, TO_PICKUP, PICKED_UP, 1),');
    expect(behaviours).not.toContain('class SharedCharger');
    expect(behaviours).toContain(`add(nets, "${idOf(model, 'Mobile Robot Resource')}", "Mobile Robot Resource", "Robot1", DefaultRobotCycle.ID);`);
    expect(behaviours).toContain(`add(nets, "${idOf(model, 'Mobile Robot Resource #2')}", "Mobile Robot Resource #2", "Robot2", DefaultRobotCycle.ID);`);

    const methods = [...files['BehaviourActions.java'].matchAll(/^ {8}(boolean|void) (\w+\([^)]*\));$/gm)].map(match => match[2]);
    expect(methods).toEqual([
      'arrived()', 'batteryLow()', 'batteryFull()',
      'goToPickup(String conveyorId, String conveyorName)',
      'goToDropoff(String outputLocationId, String outputLocationName)',
      'goToCharger(String chargingStationId, String chargingStationName)',
      'pick()', 'drop()', 'charge()',
    ]);

    const agent = files['RobotBehaviourAgent.java'];
    expect(agent).toContain('public class RobotBehaviourAgent extends Agent {');
    expect(agent).toContain(`if (Arrays.asList("${idOf(model, 'Mobile Robot Resource')}", "${idOf(model, 'Mobile Robot Resource #2')}").contains(robotId)) {\n            return 500;`);
    expect(JAVA_FILES.filter(filename => /^import jade\./m.test(files[filename]))).toEqual(['RobotBehaviourAgent.java']);
  });

  it('keeps the shared tokens, the capacity and the GoTo links of a Petri net', async () => {
    const model = withSharedCharger(starterModel());
    const behaviours = (await generate(model))['RobotBehaviours.java'];

    expect(behaviours).toContain('public static final class SharedCharger extends Net {');
    expect(behaviours).toContain(`new Place(CHARGER_FREE, "Charger free", false, 1, 1, "${idOf(model, 'Idle Location')}"),`);
    expect(behaviours).toContain(`new Arc("${idOf(model, 'Arc 15')}", RELEASE_THE_CHARGER, CHARGER_FREE, 1),`);
    expect(behaviours).toContain(`null, null, new Link("${idOf(model, 'Idle Location')}", "Idle Location")),`);
    expect(behaviours).toContain(`add(nets, "${idOf(model, 'Mobile Robot Resource')}", "Mobile Robot Resource", "Robot1", SharedCharger.ID);`);
  });

  (javac ? it : it.skip)('keeps a Shared place that starts empty as shared tokens', async () => {
    const model = withSharedCharger(starterModel());
    Object.assign(model.elements.find(element => element.style.name === 'Charger free')!.style, { InitialTokens: 0, Shared: true });
    const files = await generate(model);
    expect(files['RobotBehaviours.java']).toContain(`new Place(CHARGER_FREE, "Charger free", false, 0, 1, "${idOf(model, 'Idle Location')}"),`);
    expect(runJava(files, ['Robot1:batteryLow', 'Robot1:arrived'])).toEqual(['- []', expect.stringContaining('[pick, ')]);
  }, 60000);

  (javac ? it : it.skip)('keeps one number of tokens for a place that two nets share', async () => {
    const model = starterModel();
    const library = (name: string) => metamodel.classes.find(metaClass => metaClass.name === name && metaClass.id.startsWith('b0000000'))!.id;
    const add = (id: string, className: string, style: Record<string, unknown> = {}, references: Record<string, unknown> = {}) => (
      model.elements.push({ id, modelElementId: library(className), style: { name: id, ...style }, references } as any)
    );
    const net = (id: string, transition: string, guard: string, start: string, queue: 'fromPlace' | 'toPlace') => {
      const end = queue === 'toPlace' ? 'fromTransition' : 'toTransition';
      add(id, 'PetriNet', {}, { places: queue === 'toPlace' ? [start, 'queue'] : [start], transitions: [transition], arcs: [`${id}1`, `${id}2`, `${id}3`] });
      add(start, 'Place', { Initial: true });
      add(transition, 'NetTransition', { Guard: guard });
      add(`${id}1`, 'Arc', { Weight: 1 }, { fromPlace: start, toTransition: transition });
      add(`${id}2`, 'Arc', { Weight: 1 }, { fromTransition: transition, toPlace: start });
      add(`${id}3`, 'Arc', { Weight: 1 }, { [queue]: 'queue', [end]: transition });
    };
    net('make', 'put', '', 'making', 'toPlace');
    net('use', 'get', '', 'using', 'fromPlace');
    add('queue', 'Place', { Shared: true, Capacity: 2 });
    const robots = model.elements.filter(element => element.modelElementId === robotClassId);
    robots.forEach((robot, index) => { robot.references = { ...robot.references, behaviour: index === 0 ? 'make' : 'use' }; });

    const steps = ['Robot2:', 'Robot1:', 'Robot1:', 'Robot1:', 'Robot2:', 'Robot2:', 'Robot2:'];
    expect(runJava(await generate(model), steps)).toEqual(['- []', 'put []', 'put []', '- []', 'get []', 'get []', '- []']);
  }, 60000);

  (javac ? it : it.skip)('compiles as Java 8 and steps like the robot brain', async () => {
    const model = starterModel();
    const cycle = runJava(await generate(model), [
      'Robot1:', 'Robot1:arrived', 'Robot1:arrived', 'Robot1:batteryLow', 'Robot1:arrived', 'Robot1:batteryFull',
    ]);
    expect(cycle).toEqual([
      '- []',
      `${idOf(model, 'Picked up')} [pick, goToDropoff[null, null]]`,
      `${idOf(model, 'Dropped off')} [drop, goToPickup[null, null]]`,
      `${idOf(model, 'Low battery on the way to a pickup')} [goToCharger[null, null]]`,
      `${idOf(model, 'At the charger')} [charge]`,
      `${idOf(model, 'Charged')} [goToPickup[null, null]]`,
    ]);

    const charger = runJava(await generate(withSharedCharger(starterModel())), [
      'Robot1:batteryLow', 'Robot2:batteryLow', 'Robot1:arrived', 'Robot2:batteryLow', 'Robot1:batteryFull', 'Robot2:batteryLow',
    ]);
    const claim = idOf(model, 'Claim the charger on the way to a pickup');
    expect(charger).toEqual([
      `${claim} [goToCharger[${idOf(model, 'Idle Location')}, Idle Location]]`,
      '- []',
      `${idOf(model, 'Start charging')} [charge]`,
      '- []',
      `${idOf(model, 'Release the charger')} [goToPickup[null, null]]`,
      `${claim} [goToCharger[${idOf(model, 'Idle Location')}, Idle Location]]`,
    ]);

    // The same random steps through the robot brain's net (warehouse_sim/behaviour.py) fire the same transitions.
    const steps: string[] = [];
    let seed = 20261221;
    const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let index = 0; index < 400; index++) {
      const guards = ['arrived', 'batteryLow', 'batteryFull'].filter(() => random() < 0.35);
      steps.push(`Robot${random() < 0.5 ? 1 : 2}:${guards.join(',')}`);
    }
    const sharedModel = withSharedCharger(starterModel());
    const java = runJava(await generate(sharedModel), steps).map(line => line.split(' ')[0]);
    const nets = ownerBehaviours(behaviourElements(sharedModel.elements, behaviourLanguage(metamodel)));
    const brain = execFileSync('python3', ['-c', `
import json
import sys
from behaviour import BehaviourNet

nets, robots, steps = json.loads(sys.stdin.read())
net = BehaviourNet(nets["nets"][0], {"pickup": set(), "dropoff": set(), "charger": {"${idOf(model, 'Idle Location')}"}})
for robot in robots:
    net.add_robot(robot)
words = {"arrived": "Arrived", "batteryLow": "BatteryLow", "batteryFull": "BatteryFull"}
for step in steps:
    key, guards = step.split(":")
    robot = robots[int(key[-1]) - 1]
    holding = {words[word] for word in guards.split(",") if word}
    fired = "-"
    for transition in net.candidates(robot):
        if (transition["guard"] == "" or transition["guard"] in holding) and net.can_fire(robot, transition):
            net.fire(robot, transition)
            fired = transition["id"]
            break
    print(fired)
`], {
      cwd: path.join(root, 'examples/omniverse-assets/warehouse_sim'),
      input: JSON.stringify([nets, [idOf(model, 'Mobile Robot Resource'), idOf(model, 'Mobile Robot Resource #2')], steps]),
      encoding: 'utf8',
    }).trim().split('\n');
    expect(java.filter(id => id !== '-').length).toBeGreaterThan(100);
    expect(java).toEqual(brain);
  }, 60000);
});
