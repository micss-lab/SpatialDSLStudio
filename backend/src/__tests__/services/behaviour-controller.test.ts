import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Handlebars from 'handlebars';
import { behaviourCode } from '../../../../shared/behaviour/behaviour-code';
import { BEHAVIOUR_LIBRARY, behaviourElements, behaviourLanguage, ownerBehaviours } from '../../../../shared/behaviour/behaviour-net';
import { BehaviourRules, rulesText } from '../../../../shared/behaviour/rules';
import { OwnFile } from '../../../../shared/own-files';
import { compileTemplate } from '../../../../shared/raw-blocks';
import { getLibrary, withImports } from '../../../../shared/libraries';
import { modelData } from '../../../../shared/model-data';
import { systemNetOf } from '../../../../shared/system-net/system-net';
import { simulateSystemNet } from '../../../../shared/system-net/timed-net';
import { CodeGenerationTemplate, Metamodel, Model } from '../../../../shared/types';
import { parseObservationLog } from '../../services/cloud-run/run-report';
import { codeGenerationEngine } from '../../services/pipeline/code-generation.engine';

// Example files are read at run time: the backend image has no frontend/ folder.
const root = path.resolve(__dirname, '../../../..');
const readJson = (file: string): any => JSON.parse(fs.readFileSync(path.join(root, 'frontend/src/examples/data', file), 'utf8'));
const project = readJson('behaviour-controller-project.json');
const templates: CodeGenerationTemplate[] = project.templates.map((template: any, index: number) => ({ ...template, id: String(index), targetMetamodelId: '' }));
const starter = (name: string): [Model, Metamodel] => [readJson(`${name}-model.json`), withImports(readJson(`${name}-metamodel.json`))];
const hasPython = spawnSync('python3', ['--version']).status === 0;
const withPython = hasPython ? it : it.skip;

const folders: string[] = [];
afterAll(() => folders.forEach(folder => fs.rmSync(folder, { recursive: true, force: true })));

/** The generated files in a new folder, with the user's own files beside them. */
const generate = async (model: Model, metamodel: Metamodel, ownFiles: OwnFile[] = project.files): Promise<string> => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'behaviour-controller-'));
  folders.push(folder);
  (await codeGenerationEngine.generate(model, metamodel, templates, { ownFiles })).forEach(file => fs.writeFileSync(path.join(folder, file.filename), file.content));
  return folder;
};
const python = (folder: string, args: string[]) => {
  const run = spawnSync('python3', args, { cwd: folder, encoding: 'utf8' });
  if (run.status !== 0) throw new Error(run.stderr || run.stdout);
  return run;
};
const steps = (folder: string, seconds: number) => python(folder, ['main.py', '--simulate', String(seconds), '--json'])
  .stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));

const libraryClass = (name: string) => getLibrary(BEHAVIOUR_LIBRARY, 1)!.classes.find(metaClass => metaClass.name === name)!.id;
const reference = (name: string, target: string) => ({ id: `r-${name}`, name, target, eClass: 'EReference', cardinality: { lowerBound: 0, upperBound: 1 } });
const words = (id: string, literals: string[]) => ({ id, name: id, eClass: 'EEnum', literals: literals.map((name, value) => ({ name, value })) });

/**
 * A language with names that are not valid in code. A maker puts parts in a
 * queue of another net, which starts empty. Both use one tool, which each net
 * has as a place of its own.
 */
const oddRules: BehaviourRules = {
  variables: [{ name: 'level', attribute: 'Start level', default: 0 }],
  guards: {
    class: { expected: '7' },
    '漢字': { expected: '2' },
    'Überhitzt': { expected: '7.5' },
    'Uberhitzt!': { after: 'part.hold', condition: 'level >= 1' },
    '"full" \n now': { condition: 'level >= part.size * 2 and not (level < 0)' },
  },
  actions: {
    def: { set: { level: 'level + part.size' }, seconds: '3' },
    '9 lives': { set: { level: '0' }, seconds: 'max(level, 1) / 4' },
  },
};
const oddLanguage = (rules: BehaviourRules | string = oddRules): Metamodel => withImports({
  id: 'odd', name: 'Odd "language" \\', eClass: 'EPackage', uri: 'odd', prefix: 'odd',
  classes: [
    { id: 'thing', name: '1st thing', placement: '3d', superTypes: [libraryClass('BehaviourOwner')], attributes: [{ id: 'a1', name: 'Start level', type: 'number' }], references: [reference('part', 'part')] },
    { id: 'part', name: 'lambda', superTypes: [], attributes: [{ id: 'a2', name: 'size', type: 'number' }, { id: 'a3', name: 'hold', type: 'number' }], references: [] },
    { id: 'tool-place', name: 'ToolPlace', superTypes: [libraryClass('Place')], attributes: [], references: [reference('tool', 'part')] },
    { id: 'step', name: 'Step', superTypes: [libraryClass('NetTransition')], attributes: [], references: [{ ...reference('part', 'part'), id: 'r-step-part' }] },
  ],
  enums: [words('odd-guards', Object.keys(oddRules.guards)), words('odd-actions', Object.keys(oddRules.actions))],
  imports: [{
    library: BEHAVIOUR_LIBRARY, version: 1,
    settings: { guardWords: 'odd-guards', actionWords: 'odd-actions', rules: typeof rules === 'string' ? rules : rulesText(rules) },
  }],
} as unknown as Metamodel);

const element = (id: string, modelElementId: string, style: Record<string, unknown> = {}, references: Record<string, unknown> = {}) => (
  { id, modelElementId, style: { name: `${id} 'é" """ {{x}} \\`, ...style }, references }
);
const net = (id: string, places: string[], transitions: Array<[string, string[], string[], Record<string, unknown>, Record<string, unknown>?]>) => {
  const arcs = transitions.flatMap(([step, from, to]) => [
    ...from.map((place, index) => element(`${step}<${index}`, libraryClass('Arc'), { Weight: 1 }, { fromPlace: place, toTransition: step })),
    ...to.map((place, index) => element(`${step}>${index}`, libraryClass('Arc'), { Weight: 1 }, { fromTransition: step, toPlace: place })),
  ]);
  return [
    element(id, libraryClass('PetriNet'), {}, { places, transitions: transitions.map(([step]) => step), arcs: arcs.map(arc => arc.id) }),
    ...transitions.map(([step, , , style, references]) => element(step, 'step', style, references)),
    ...arcs,
  ];
};
const place = (id: string, style: Record<string, unknown> = {}) => element(id, libraryClass('Place'), style);

const oddModel = (): Model => ({
  id: 'odd-model', name: 'Model """ \\', metamodelId: 'odd', conformsTo: 'odd', connections: [],
  elements: [
    element('part', 'part', { size: 1, hold: 4 }), element('big part', 'part', { size: '2.5', hold: 1.5 }), element('hammer', 'part', { size: 1 }),
    element('maker', 'thing', { 'Start level': 1 }, { behaviour: 'making', part: 'part' }),
    element('user 1', 'thing', {}, { behaviour: 'using', part: 'part' }),
    element('user 0', 'thing', { 'Start level': '3' }, { behaviour: 'using', part: 'big part' }),
    ...net('making', ['idle', 'busy', 'tool 1'], [
      ['make', ['idle', 'tool 1'], ['busy'], { Guard: 'class', Action: 'def, 9 lives, def' }, { part: 'big part' }],
      ['put', ['busy'], ['idle', 'tool 1', 'queue'], { Guard: '' }],
      ['rest', ['idle'], ['idle'], { Guard: 'Überhitzt', Action: 'def' }],
    ]),
    place('idle', { Initial: true }), place('busy', { Capacity: 1 }),
    element('tool 1', 'tool-place', { InitialTokens: 1, Capacity: 1 }, { tool: 'hammer' }),
    ...net('using', ['wait', 'work', 'queue', 'tool 2'], [
      ['get', ['wait', 'queue', 'tool 2'], ['work'], { Guard: '', Action: 'def' }],
      ['leave', ['work'], ['wait', 'tool 2'], { Guard: '"full" \n now', Action: '9 lives' }],
      ['time out', ['work'], ['wait', 'tool 2'], { Guard: 'Uberhitzt!' }],
      ['sign', ['work'], ['work'], { Guard: '漢字', Action: 'def' }],
    ]),
    place('wait', { Initial: true }), place('work'), place('queue', { Shared: true, Capacity: 2 }),
    element('tool 2', 'tool-place', { InitialTokens: 1, Capacity: 1 }, { tool: 'hammer' }),
  ],
} as unknown as Model);

/** Things with a start level that all follow the behaviour `net`. */
const levelModel = (levels: Record<string, number>, elements: Model['elements'][number][]): Model => ({
  ...oddModel(), elements: [
    ...Object.keys(levels).map(id => element(id, 'thing', { 'Start level': levels[id] }, { behaviour: 'net' })), ...elements,
  ],
} as unknown as Model);

const expectSameRun = async (model: Model, metamodel: Metamodel, seconds: number, least: number) => {
  const { net, problems } = systemNetOf(model, metamodel);
  expect(problems).toEqual([]);
  const expected = simulateSystemNet(net!, seconds).firings;
  const folder = await generate(model, metamodel);
  python(folder, ['-m', 'py_compile', ...project.templates.map((template: any) => template.outputPattern).filter((name: string) => name.endsWith('.py'))]);
  expect(expected.length).toBeGreaterThan(least);
  expect(steps(folder, seconds)).toEqual(expected);
  return expected;
};

describe('behaviour controller project', () => {
  it('has no words of an example language, and uses only helpers that both engines have', () => {
    // `robotStart` is the name of a field that user templates already read.
    const text = JSON.stringify(project).replace(/robotStart/g, '');
    expect(text).not.toMatch(/warehouse|robot|charger|pickup|thermostat|heating|lamp|farm|valve|pump|soil|crop/i);
    expect(Array.from(text.matchAll(/\{\{#?(?:if \()?(\w+) [^}]/g), match => match[1]).filter((name, index, all) => all.indexOf(name) === index).sort())
      .toEqual(['each', 'else', 'eq', 'if', 'json']);
  });

  it('gives a template the behaviour code and the system net of the shared functions', async () => {
    for (const [model, metamodel] of [starter('smart-home'), [oddModel(), oddLanguage()] as [Model, Metamodel]]) {
      const language = behaviourLanguage(metamodel);
      const elements = behaviourElements(model.elements, language);
      const handlebars = Handlebars.create();
      handlebars.registerHelper('json', value => JSON.stringify(value === undefined ? null : value));
      handlebars.registerHelper('eq', (a, b) => a === b);
      const context = {
        model, modelElements: modelData(model.elements, metamodel), behaviourCode: behaviourCode(ownerBehaviours(elements).nets, elements, language, metamodel),
      };
      const expected = templates.map(template => compileTemplate(handlebars, template.templateContent)(context));
      const net = { ...templates[0], outputPattern: 'net.json', templateContent: '{{json systemNet}}' };

      const files = await codeGenerationEngine.generate(model, metamodel, [...templates, net]);

      expect(files.map(file => file.content)).toEqual([...expected, JSON.stringify(systemNetOf(model, metamodel))]);
    }
  });

  withPython('steps like the run in Studio for the Smart Home', async () => {
    await expectSameRun(...starter('smart-home'), 40000, 20);
  });

  withPython('steps like the run in Studio for odd names, a queue between nets, a common tool, timers and link values', async () => {
    const firings = await expectSameRun(oddModel(), oddLanguage(), 800, 100);
    expect(Array.from(new Set(firings.map(firing => firing.transition))).sort()).toEqual(['get', 'leave', 'make', 'put', 'rest', 'sign', 'time out']);
  });

  withPython('gives a token that comes free to the owner that could go on for the longest time, not to the first ID', async () => {
    const rules = { ...oddRules, guards: { class: { after: 'level' } }, actions: { def: { seconds: '10' } } };
    const model = levelModel({ holder: 0, waiter: 1, newcomer: 10 }, [
      ...net('net', ['start', 'end', 'tool'], [['use', ['start', 'tool'], ['end', 'tool'], { Guard: 'class', Action: 'def' }]]),
      place('start', { Initial: true }), place('end'), place('tool', { Shared: true, InitialTokens: 1, Capacity: 1 }),
    ] as any);

    const firings = await expectSameRun(model, oddLanguage(rules), 100, 2);

    expect(firings.map(({ t, owner }) => [t, owner])).toEqual([[0, 'holder'], [10, 'waiter'], [20, 'newcomer']]);
  });

  withPython('fires a condition that a sensor decides in part only when the known part allows it', async () => {
    const rules: BehaviourRules = {
      variables: [...oddRules.variables, { name: 'temp', default: 0, source: 'sensor' }, { name: 'heat', default: 0 }],
      guards: {
        class: { condition: 'level >= 1 and temp > 30', expected: '7' },
        '漢字': { condition: 'level >= 3 or not (heat < 5)', expected: '4' },
      },
      actions: { def: { set: { heat: 'temp' } } },
    };
    const model = levelModel({ off: 0, on: 1, sure: 3 }, [
      ...net('net', ['cold', 'warm'], [
        ['warm up', ['cold'], ['warm'], { Guard: 'class', Action: 'def' }], ['cool down', ['warm'], ['cold'], { Guard: '漢字' }],
      ]),
      place('cold', { Initial: true }), place('warm'),
    ] as any);

    const firings = await expectSameRun(model, oddLanguage(rules), 20, 5);

    expect(firings.map(({ t, owner, transition }) => [t, owner, transition])).toEqual([
      [7, 'on', 'warm up'], [7, 'sure', 'warm up'], [7, 'sure', 'cool down'], [11, 'on', 'cool down'],
      [14, 'sure', 'warm up'], [14, 'sure', 'cool down'], [18, 'on', 'warm up'],
    ]);
  });

  withPython('runs a language whose owners move, and says which guards it cannot calculate', async () => {
    const folder = await generate(...starter('smart-warehouse'));
    const run = python(folder, ['main.py', '--simulate', '600']);
    expect(run.stderr).toContain('Studio cannot calculate "Arrived" here. The simulation waits 60 s for it.');
    expect(run.stdout.split('\n').length).toBeGreaterThan(10);
    expect(fs.readFileSync(path.join(folder, 'device_hooks.py'), 'utf8')).toContain('# Condition: "arrived"');
  });

  withPython('generates code that starts when the rules are broken', async () => {
    const wrong = { ...oddRules, guards: { ...oddRules.guards, class: { condition: 'level >' } }, actions: { ...oddRules.actions, def: { set: { level: 'nothing + 1' }, seconds: 'part.hold' } } };
    const noHold = oddModel();
    delete (noHold.elements[0].style as any).hold;
    for (const [model, rules, problem] of [
      [oddModel(), '{', 'not valid JSON'], [oddModel(), wrong, 'guards.class.condition'], [noHold, oddRules, 'has no value for "hold"'],
    ] as const) {
      const { stderr } = spawnSync('python3', ['main.py', '--simulate', '3'], { cwd: await generate(model, oddLanguage(rules)), encoding: 'utf8' });
      expect(stderr).toContain(problem);
      expect(stderr).not.toContain('Traceback');
    }
  });

  withPython('runs in real time with the code of the user', async () => {
    const folder = await generate(oddModel(), oddLanguage({
      ...oddRules, actions: { def: { set: { level: 'level + part.size' }, seconds: '0.05' }, '9 lives': { set: { level: '0' } } },
    }));
    const output = execFileSync('python3', ['-c', `
import json, logging, threading, time
import behaviour_runtime as runtime
from my_devices import MyDevices
logging.disable(logging.CRITICAL)
runtime.POLL_SECONDS = 0.01
seen = []

class Mine(MyDevices):
    def start(self):
        seen.append("start")
    def stop(self):
        seen.append("stop")
    def do_def(self, owner, links):
        seen.append(["def", owner.id, links["part"]["id"]])
    def do_9_lives(self, owner, links):
        seen.append(["9 lives", owner.id, owner.values["level"]])
        raise RuntimeError("broken device")
    def check_uberhitzt(self, owner):
        raise RuntimeError("broken sensor")

controller = runtime.Controller(Mine(), lambda now, owner, step: seen.append(step.id))
thread = threading.Thread(target=controller.run)
thread.start()
time.sleep(0.1)
before = list(seen)
controller.send_event("maker", "class")
deadline = time.monotonic() + 10
while "leave" not in seen and "sign" not in seen and "get" not in seen and time.monotonic() < deadline:
    time.sleep(0.01)
try:
    controller.send_event("maker", "nonsense")
except ValueError as error:
    seen.append(str(error))
controller.stop()
thread.join(10)
print(json.dumps([before, seen]))
`], { cwd: folder, encoding: 'utf8' });
    const [before, seen] = JSON.parse(output);
    expect(before).toEqual(['start']);
    expect(seen.slice(0, 6)).toEqual([
      'start', 'make', ['def', 'maker', 'big part'], ['9 lives', 'maker', 2.5], ['def', 'maker', 'big part'], 'put',
    ]);
    expect(seen).toContain('get');
    expect(seen).toContain("'nonsense' is not an event of the model.");
    expect(seen[seen.length - 1]).toBe('stop');
  }, 30000);

  withPython('heats one room at a time in the pretend home of the Smart Home starter', async () => {
    const [model, metamodel] = starter('smart-home');
    const folder = await generate(model, metamodel, readJson('smart-home-brain-project.json').files);
    const run = python(folder, ['main.py', '--simulate', '3600', '--devices', '--json']);
    const name = (id: string) => model.elements.find(element => element.id === id)!.style.name;
    const seen: Array<[number, string, string]> = run.stdout.trim().split('\n').map(line => JSON.parse(line)).map(({ t, owner, transition }) => [t, name(owner), name(transition)]);

    const heating = seen.filter(([, owner]) => owner.startsWith('TH-'));
    expect(heating.length).toBeGreaterThan(10);
    heating.forEach(([, owner, step], index) => {
      expect(step).toBe(index % 2 === 0 ? 'Start heating' : 'Stop heating');
      if (index % 2 === 1) expect(owner).toBe(heating[index - 1][1]);
    });
    expect(new Set(heating.map(([, owner]) => owner)).size).toBe(2);
    // The person is in the hallway from 240 s to 255 s, and the plugs wait 120 s after that.
    const plug = seen.filter(([, owner]) => owner === 'PLUG-KIT').slice(0, 2);
    expect(plug.map(([, , step]) => step)).toEqual(['Motion seen', 'No motion']);
    expect(plug[0][0]).toBeCloseTo(240, 0);
    expect(plug[1][0]).toBeCloseTo(375, 0);
    expect(run.stderr).toMatch(/Bedroom: 2\d\.\d degrees at the end, heated for \d+ s/);
  });

  withPython('runs the pretend farm of the Smart Farm starter: one valve at the pump, no robots that meet, and equal turns for the jobs', async () => {
    const [model, metamodel] = starter('smart-farm');
    const folder = await generate(model, metamodel, readJson('smart-farm-brain-project.json').files);
    const run = python(folder, ['main.py', '--simulate', '3600', '--devices', '--json', '--record', 'run.jsonl']);
    const name = (id: string) => model.elements.find(element => element.id === id)!.style.name as string;
    const seen: Array<[number, string, string]> = run.stdout.trim().split('\n').map(line => JSON.parse(line)).map(({ t, owner, transition }) => [t, name(owner), name(transition)]);

    const atPump = seen.filter(([, owner, step]) => owner !== 'Valve garden' && /watering$/.test(step));
    expect(atPump.length).toBeGreaterThan(6);
    atPump.forEach(([, owner, step], index) => {
      expect(step).toBe(index % 2 === 0 ? 'Start watering' : 'Stop watering');
      if (index % 2 === 1) expect(owner).toBe(atPump[index - 1][1]);
    });
    // The garden does not need the pump, so it waters while a valve at the pump is open.
    expect(seen.filter(([, owner, step]) => owner === 'Valve garden' && step === 'Soil is dry').length).toBeGreaterThan(1);

    const jobs = Array.from(run.stderr.matchAll(/takes the job: (.*)/g), match => match[1]);
    const turns = Array.from(new Set(jobs)).map(job => jobs.filter(other => other === job).length);
    expect(turns).toHaveLength(4);
    expect(Math.max(...turns) - Math.min(...turns)).toBeLessThanOrEqual(1);
    ['Robot 1', 'Robot 2'].forEach(robot => expect(seen.filter(([, owner, step]) => owner === robot && step === 'Charged').length).toBeGreaterThan(1));

    const samples = parseObservationLog(fs.readFileSync(path.join(folder, 'run.jsonl'), 'utf8'), 'run.jsonl').samples.map(sample => Array.from(sample.poses.values()));
    expect(samples.length).toBeGreaterThan(3500);
    const paths = modelData(model.elements, metamodel).filter(element => element.class === 'Path');
    let nearest = Infinity;
    let offThePaths = 0;
    let fastest = 0;
    samples.forEach((robots, index) => {
      nearest = Math.min(nearest, Math.hypot(robots[0].x - robots[1].x, robots[0].y - robots[1].y));
      robots.forEach((robot, i) => {
        if (!paths.some(({ position, size }) => [robot.x, robot.y].every((value, axis) => Math.abs(value - position![axis]) <= size![axis] / 2 - 0.4))) offThePaths += 1;
        if (index > 0) fastest = Math.max(fastest, Math.hypot(robot.x - samples[index - 1][i].x, robot.y - samples[index - 1][i].y));
      });
    });
    expect(nearest).toBeGreaterThan(1.5);
    expect(offThePaths).toBe(0);
    expect(fastest).toBeLessThan(1.15);
  });

  withPython('runs the devices of the user with a simulated clock, in two languages', async () => {
    const devices = (methods: string): OwnFile[] => [
      { path: 'pretend.py', content: 'def temperature(now):\n    return 15 if now < 100 else 25\n' },
      { path: 'my_devices.py', content: `import pretend\nfrom device_hooks import DeviceHooks\n\n\nclass MyDevices(DeviceHooks):\n${methods}` },
    ];
    const run = (folder: string, seconds: number) => python(folder, ['main.py', '--simulate', String(seconds), '--devices', '--json'])
      .stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));

    const odd = await generate(oddModel(), oddLanguage(), devices('    def check_class(self, owner):\n        return self.now >= 42\n'));
    const first = run(odd, 60)[0];
    expect([first.owner, first.t]).toEqual(['maker', 42]);
    expect(steps(odd, 60)[0].t).toBe(7);

    const [model, metamodel] = starter('smart-home');
    const home = await generate(model, metamodel, devices('    def read_temperature(self, owner):\n        return pretend.temperature(self.now)\n'));
    const thermostat = run(home, 300).filter(step => step.t > 0);
    expect(thermostat.length).toBeGreaterThan(0);
    expect(Math.min(...thermostat.map(step => step.t))).toBe(100);
  }, 30000);

  withPython('gives the code of the user the elements of the model, and records the positions that it reports', async () => {
    const model = oddModel();
    model.elements.find(({ id }) => id === 'maker')!.placement = { position: { x: 1500, y: -250, z: 0 } } as any;
    const folder = await generate(model, oddLanguage(), [{ path: 'my_devices.py', content: `import json
from device_hooks import DeviceHooks
from model_elements import ELEMENTS, of_class


class MyDevices(DeviceHooks):
    def start(self):
        print(json.dumps([[thing["id"], thing["attributes"].get("Start level"), ELEMENTS[thing["links"]["part"]]["attributes"]["size"], thing["position"]]
                          for thing in of_class("BehaviourOwner")]))

    def update(self):
        if self.now in (0, 1):
            self.record_positions({"maker": (self.now, 2, 0, 90)})
` }]);

    const { stdout } = python(folder, ['main.py', '--simulate', '2', '--devices', '--record', 'run.jsonl']);

    expect(JSON.parse(stdout.split('\n')[0])).toEqual([['maker', 1, 1, [1.5, -0.25, 0]], ['user 1', null, 1, null], ['user 0', 3, 2.5, null]]);
    const [header, ...lines] = fs.readFileSync(path.join(folder, 'run.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
    expect(header).toEqual({ schema: 'spatialdsl.observations/1', source: 'simulated', controlledElementIds: ['maker', 'user 0', 'user 1'] });
    expect(lines.filter(line => !line.kind)).toEqual([0, 1].map(t => ({ t, elementId: 'maker', x: t, y: 2, z: 0, yaw: 90 })));
  });

  describe('in real time', () => {
    const rules: BehaviourRules = {
      variables: [
        { name: 'level', attribute: 'Start level', default: 0 }, { name: 'temp', default: 0, source: 'sensor' },
        { name: 'pressed', default: false, source: 'sensor' }, { name: 'last', default: 0 },
      ],
      guards: {
        class: { condition: 'temp < 30 and temp > 26' }, '漢字': { condition: 'pressed' }, 'Überhitzt': { condition: '6 / level > 1' }, 'Uberhitzt!': {},
      },
      actions: { def: { set: { last: 'temp' } } },
    };
    /** Runs the program for a short time. `code` gives the class of the user, and `then` runs in the main thread. */
    const realRun = async (levels: Record<string, number>, guard: string, code: string, then = 'time.sleep(0.4)', back = guard) => {
      const model = levelModel(levels, [
        ...net('net', ['off', 'on'], [['go', ['off'], ['on'], { Guard: guard, Action: 'def' }], ['back', ['on'], ['off'], { Guard: back }]]),
        place('off', { Initial: true }), place('on'),
      ] as any);
      const folder = await generate(model, oddLanguage(rules));
      const { stdout, stderr } = python(folder, ['-c', `
import json, logging, threading, time
import behaviour_runtime as runtime
from my_devices import MyDevices
logging.basicConfig(level=logging.WARNING, format="LOG %(message)s")
seen = []
${code}
controller = runtime.Controller(Mine(), lambda now, owner, step: seen.append([owner.id, step.id]))
def run():
    try:
        controller.run()
    except Exception as error:
        seen.append(repr(error))
thread = threading.Thread(target=run)
thread.start()
cpu = time.process_time()
${then}
cpu = time.process_time() - cpu
controller.stop()
thread.join(10)
print(json.dumps({"seen": seen, "cpu": cpu, "values": {o.id: o.values for o in controller.owners}}))
`]);
      return { ...JSON.parse(stdout), log: stderr.split('\n').filter(line => line.startsWith('LOG ')) };
    };
    const hook = (word: string) => behaviourCode(
      ownerBehaviours(behaviourElements(oddModel().elements, behaviourLanguage(oddLanguage(rules)))).nets, [], behaviourLanguage(oddLanguage(rules)), oddLanguage(rules)
    ).guards.find(guard => guard.word === word)!.hook;

    withPython('changes the value of a device to the type of its variable, and ignores a value that has another type', async () => {
      const temp = await realRun({ a: 0, b: 0, c: 0, d: 0 }, 'class', `
class Mine(MyDevices):
    def read_temp(self, owner):
        return {"a": "26.5", "b": "warm", "c": b"27", "d": lambda: 1}[owner.id]
`);
      expect(temp.seen.map(([owner]: string[]) => owner).filter((id: string, i: number, all: string[]) => all.indexOf(id) === i)).toEqual(['a', 'c']);
      expect(temp.values.a.temp).toBe(26.5);
      expect(temp.values.b.temp).toBe(0);
      expect(temp.log.filter((line: string) => line.includes('read_temp failed for') && line.includes('could not convert'))).toHaveLength(1);

      const pressed = await realRun({ a: 0, b: 0, c: 0 }, '漢字', `
class Mine(MyDevices):
    def read_pressed(self, owner):
        if owner.id == "c":
            raise OSError("no wire")
        return {"a": 1, "b": "off"}[owner.id]
`);
      expect(pressed.values.a.pressed).toBe(true);
      expect(pressed.values.b.pressed).toBe(false);
      expect(pressed.seen.every(([owner]: string[]) => owner === 'a')).toBe(true);
      expect(pressed.seen.length).toBeGreaterThan(1);
    }, 30000);

    withPython('takes each true value of an event method, and does not use all of the processor for steps without time', async () => {
      const run = await realRun({ a: 0, b: 0 }, 'Uberhitzt!', `
class Mine(MyDevices):
    def ${hook('Uberhitzt!')}(self, owner):
        return 1
    def check_old_word(self, owner):
        return 1
`, 'time.sleep(1)');
      expect(run.seen.length).toBeGreaterThan(6);
      expect(run.seen.length).toBeLessThan(30);
      expect(run.cpu).toBeLessThan(0.5);
      expect(run.log).toEqual(['LOG No event, action or variable of the model uses the method check_old_word.']);
    }, 30000);

    withPython('waits for the first value of a sensor', async () => {
      const run = await realRun({ a: 0 }, 'class', `
class Mine(MyDevices):
    value = None
    def read_temp(self, owner):
        return Mine.value
`, 'time.sleep(0.3)\nseen.append("value")\nMine.value = 28\ntime.sleep(0.3)');
      expect(run.seen.slice(0, 2)).toEqual(['value', ['a', 'go']]);
      expect(run.log).toHaveLength(1);
      expect(run.log[0]).toContain('waits for the first value of temp.');
    }, 30000);

    withPython('holds only the owner whose rule divides by zero, and a simulation says which rule it is', async () => {
      const run = await realRun({ a: 0, b: 2 }, 'Überhitzt', 'class Mine(MyDevices):\n    pass\n');
      expect(run.seen.length).toBeGreaterThan(1);
      expect(run.seen.every(([owner]: string[]) => owner === 'b')).toBe(true);
      expect(run.log).toHaveLength(1);
      expect(run.log[0]).toMatch(/The rule of "Überhitzt" fails for "a .*division by zero\. The owner waits\./);

      const model = levelModel({ a: 0 }, [
        ...net('net', ['off', 'on'], [['go', ['off'], ['on'], { Guard: 'Überhitzt' }]]), place('off', { Initial: true }), place('on'),
      ] as any);
      const { status, stderr } = spawnSync('python3', ['main.py', '--simulate', '5'], { cwd: await generate(model, oddLanguage(rules)), encoding: 'utf8' });
      expect(status).toBe(1);
      expect(stderr).toMatch(/^Error: The rule of "Überhitzt" fails for "a .*division by zero\.$/m);
    }, 30000);

    withPython('always calls stop, and asks for the ID when owners have the same name', async () => {
      const failed = await realRun({ a: 0 }, 'Uberhitzt!', `
class Mine(MyDevices):
    def start(self):
        raise OSError("second device missing")
    def stop(self):
        seen.append("stop")
`);
      expect(failed.seen).toEqual(['stop', "OSError('second device missing')"]);

      const names = await realRun({ a: 0, b: 0 }, 'Uberhitzt!', 'class Mine(MyDevices):\n    pass\n', `
controller.owners[0].name = controller.owners[1].name = "Vent"
try:
    controller.send_event("Vent", "Uberhitzt!")
except ValueError as error:
    seen.append(str(error))
controller.send_event("b", "Uberhitzt!")
time.sleep(0.3)`);
      expect(names.seen).toEqual(["2 owners have the name 'Vent'. Use an ID: a, b.", ['b', 'go']]);
    }, 30000);
  });
});
