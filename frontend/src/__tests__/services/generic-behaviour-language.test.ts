import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import controllerProject from '../../examples/data/behaviour-controller-project.json';
import { CodeGenerationTemplate, MetaClass, Metamodel, Model, ModelElement } from '../../models/types';
import { behaviourFindings } from '../../services/behaviour/behaviour-analysis';
import { behaviourElements, behaviourLanguage } from '../../services/behaviour/behaviour-net';
import { BehaviourRules, ruleFindings, rulesOf } from '../../services/behaviour/rules';
import { getLibrary } from '../../services/libraries';
import {
  AppliedPattern, BEHAVIOUR_PATTERNS, addTransitionLink, addWords, applyPattern, behaviourRepresentations, missingFromLanguage, setOwnerBehaviour,
  setUpLanguage, withRules,
} from '../../services/behaviour-setup';
import { codegenHandlebarsService } from '../../services/codegeneration/codegen-handlebars.service';
import { codegenModelGenerationService } from '../../services/codegeneration/codegen-model-generation.service';
import { metamodelService } from '../../services/metamodel';
import { modelService } from '../../services/model';
import { modelValidationService } from '../../services/model/model-validation.service';
import { systemNetOf } from '../../services/system-net/system-net';
import { checkSystemNet, simulateSystemNet, summariseRun, SystemNet } from '../../services/system-net/timed-net';

/**
 * A language that has nothing in common with the starters: a greenhouse. It
 * starts empty and gets its behaviours only through the functions that the
 * Behaviours page calls.
 */

const { eClass } = getLibrary('spatialdsl.behaviour', 1)!.classes[0];

const metaClass = (name: string, attributes: Record<string, 'string' | 'number'>): MetaClass => ({
  id: `class-${name}`, name, eClass, abstract: false, superTypes: [], references: [], constraints: [],
  attributes: Object.keys(attributes).map(attribute => ({
    id: `${name}-${attribute}`, name: attribute, type: attributes[attribute], many: false, required: false, eClass: 'EAttribute',
  })),
});

const emptyLanguage: Metamodel = {
  id: 'greenhouse', name: 'Greenhouse', eClass: 'EPackage', uri: 'http://greenhouse', prefix: 'gh', description: '',
  classes: [], conformsTo: 'ecore',
};

const element = (id: string, className: string, style: Record<string, unknown> = {}): ModelElement => ({
  id, modelElementId: `class-${className}`, style: { name: id, ...style }, references: {},
});

const PUMPS = ['pump-1', 'pump-2', 'pump-3'];
const VENTS = ['vent-1', 'vent-2'];

const plants: Model = {
  id: 'plants', name: 'Plants', conformsTo: 'greenhouse', metamodelId: 'greenhouse',
  elements: [
    ...PUMPS.map((id, index) => element(id, 'Pump', { WateringSeconds: 60 * (index + 1) })),
    ...VENTS.map(id => element(id, 'Vent')),
    element('soil', 'SoilSensor', { DryBelow: 30 }),
  ],
};

const pattern = (id: string) => BEHAVIOUR_PATTERNS.find(candidate => candidate.id === id)!;

const withClasses: Metamodel = {
  ...emptyLanguage,
  classes: [
    metaClass('Pump', { name: 'string', WateringSeconds: 'number' }), metaClass('Vent', { name: 'string' }),
    metaClass('SoilSensor', { name: 'string', DryBelow: 'number' }),
  ],
};

const greenhouse = (): Metamodel => addTransitionLink(
  setUpLanguage(withClasses, {
    ownerClassIds: ['class-Pump', 'class-Vent'], guardWords: ['SoilDry'], actionWords: [], stateMachines: true, petriNets: true,
  }),
  { name: 'sensor', targetClassId: 'class-SoilSensor' }
);

/** The pumps share one tank, and a pump starts only when the soil is dry. The vents follow a switch. */
const watering = (): AppliedPattern => {
  const pumps = applyPattern(greenhouse(), plants, pattern('shared-resource'), { name: 'Watering', owners: { owners: PUMPS }, options: { units: 1 } });
  const both = applyPattern(pumps.metamodel, pumps.model, pattern('switch-on-event'), { name: 'Air', owners: { owners: VENTS } });
  const rules = rulesOf(both.metamodel);
  const changed: BehaviourRules = {
    ...rules,
    variables: [
      ...rules.variables.map(variable => (variable.name === 'useTime' ? { ...variable, attribute: 'WateringSeconds' } : variable)),
      { name: 'moisture', default: 50, source: 'sensor' },
    ],
    guards: { ...rules.guards, SoilDry: { condition: 'moisture < sensor.DryBelow', expected: '30' } },
  };
  return {
    ...both,
    metamodel: withRules(both.metamodel, changed),
    model: {
      ...both.model,
      elements: both.model.elements.map(item => (item.style.name !== 'Start to use' ? item : {
        ...item, style: { ...item.style, Guard: 'SoilDry' }, references: { ...item.references, sensor: 'soil' },
      })),
    },
  };
};

const netOf = (model: Model, metamodel: Metamodel): SystemNet => {
  const { net, problems } = systemNetOf(model, metamodel);
  expect(problems).toEqual([]);
  return net!;
};

const findingsOf = (model: Model, metamodel: Metamodel) => {
  const language = behaviourLanguage(metamodel);
  return behaviourFindings(behaviourElements(model.elements, language), language);
};

const issuesOf = (model: Model, metamodel: Metamodel) => {
  jest.spyOn(metamodelService, 'getMetamodelById').mockReturnValue(metamodel);
  return modelValidationService.validateModel(model).issues;
};

afterEach(() => jest.restoreAllMocks());

describe('behaviours for a language that starts empty', () => {
  it('says that a language without behaviours has none', () => {
    expect(systemNetOf({ ...plants, elements: [] }, emptyLanguage).problems).toEqual(['The language has no behaviours yet.']);
    expect(systemNetOf(plants, greenhouse()).problems).toEqual(['No element of this model follows a behaviour.']);
  });

  it('gives the greenhouse a valid language and model, with a diagram for each kind of behaviour', () => {
    const { metamodel, model } = watering();

    expect(ruleFindings(metamodel, rulesOf(metamodel))).toEqual([]);
    expect(issuesOf(model, metamodel)).toEqual([]);
    expect(behaviourRepresentations(metamodel).map(representation => representation.name)).toEqual(['State Machine', 'Petri Net']);
  });

  it('checks all behaviours together, also when no outside event helps', () => {
    const { metamodel, model } = watering();
    const net = netOf(model, metamodel);

    [true, false].forEach(trustOutside => {
      expect(checkSystemNet(net, { trustOutside })).toMatchObject({ complete: true, deadlocks: 0, stuckSituations: 0, neverFired: [] });
    });
  });

  it('runs with time: one pump at a time uses the tank, for the seconds in its own attribute', () => {
    const { metamodel, model } = watering();
    const net = netOf(model, metamodel);
    const placeOf = (name: string) => net.places.find(place => place.name === name)!.id;

    const run = simulateSystemNet(net, 3600);
    const { owners, resources } = summariseRun(net, run);

    expect(run.stopped).toBeUndefined();
    const watered = owners.filter(({ owner }) => PUMPS.indexOf(owner) >= 0)
      .flatMap(({ owner, stays }) => stays.filter(stay => stay.place === placeOf('Using')).map(stay => ({ owner, ...stay })))
      .sort((a, b) => a.from - b.from);
    expect(PUMPS.map(pump => watered.filter(({ owner }) => owner === pump).length > 1)).toEqual([true, true, true]);
    watered.slice(1).forEach((stay, index) => expect(stay.from).toBeGreaterThanOrEqual(watered[index].to));
    watered.filter(({ to }) => to < run.end).forEach(({ owner, from, to }) => {
      expect(to - from).toBe(60 * (PUMPS.indexOf(owner) + 1));
    });
    expect(owners.some(({ blockedSeconds }) => blockedSeconds > 0)).toBe(true);
    expect(resources).toHaveLength(1);
    expect(resources[0]).toMatchObject({ total: 1 });
    expect(resources[0].use).toBeGreaterThan(0.9);
  });

  const withPython = spawnSync('python3', ['--version']).status === 0 ? it : it.skip;
  withPython('generates a Python controller that takes the same steps as the timed run', () => {
    codegenHandlebarsService.registerAllHelpers();
    const { metamodel, model } = watering();
    jest.spyOn(metamodelService, 'getMetamodelById').mockReturnValue(metamodel);
    jest.spyOn(modelService, 'getModelById').mockReturnValue(model);
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'greenhouse-'));
    try {
      controllerProject.templates.forEach((template, index) => {
        const { filename, content, error } = codegenModelGenerationService.previewTemplate(model.id, {
          ...template, id: String(index), targetMetamodelId: metamodel.id,
        } as CodeGenerationTemplate);
        expect(error).toBeUndefined();
        fs.writeFileSync(path.join(folder, filename), content);
      });
      controllerProject.files.forEach(file => fs.writeFileSync(path.join(folder, file.path), file.content));
      const lines = execFileSync('python3', ['main.py', '--simulate', '3600', '--json'], { cwd: folder, encoding: 'utf8' }).trim().split('\n');

      expect(lines.map(line => JSON.parse(line))).toEqual(simulateSystemNet(netOf(model, metamodel), 3600).firings);
      expect(fs.readFileSync(path.join(folder, 'device_hooks.py'), 'utf8')).toContain('def read_moisture(self, owner):');
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it('finds a queue that no element empties, which the check of each behaviour alone cannot see', () => {
    const { metamodel, model } = applyPattern(greenhouse(), plants, pattern('message-queue'), {
      name: 'Requests', owners: { producers: PUMPS, consumers: VENTS }, options: { capacity: 2 },
    });
    expect(checkSystemNet(netOf(model, metamodel))).toMatchObject({ complete: true, stuckSituations: 0 });

    const idle = setOwnerBehaviour(model, VENTS, null);

    expect(findingsOf(idle, metamodel)).toEqual([]);
    const check = checkSystemNet(netOf(idle, metamodel));
    expect(check.deadlocks).toBe(1);
    const queue = model.elements.find(item => item.style.name === 'Queue')!.id;
    expect(check.firstStuck!.waits.map(wait => wait.needs.map(need => need.token.unit))).toEqual([[queue]]);
    expect(simulateSystemNet(netOf(idle, metamodel), 3600).stopped).toHaveLength(3);
  });

  it.each(BEHAVIOUR_PATTERNS.map(({ id }) => id))('adds the pattern %s, which checks and runs without a stop', id => {
    const chosen = pattern(id);
    const [first, second] = chosen.groups;
    const { metamodel, model, behaviourIds } = applyPattern(greenhouse(), plants, chosen, {
      name: 'New', owners: { [first.key]: PUMPS, ...(second && { [second.key]: VENTS }) },
    });
    const net = netOf(model, metamodel);

    expect(behaviourIds).toHaveLength(chosen.groups.length);
    expect(missingFromLanguage(metamodel, chosen)).toEqual({ words: [], variables: [], rules: [] });
    expect(issuesOf(model, metamodel)).toEqual([]);
    expect(checkSystemNet(net)).toMatchObject({ complete: true, stuckSituations: 0, neverFired: [] });
    expect(checkSystemNet(net, { trustOutside: false })).toMatchObject({ complete: true, stuckSituations: 0 });
    const run = simulateSystemNet(net, 3600);
    expect(run.stopped).toBeUndefined();
    expect(run.firings.length).toBeGreaterThan(5);
  });

  it('refuses a rule that reads a link or a variable that the language does not have', () => {
    const metamodel = addWords(greenhouse(), 'guardWords', ['TankLow']);
    const guards = { SoilDry: { condition: 'soil.DryBelow > 3' }, TankLow: { condition: 'litres < 10' } };

    const { net, problems } = systemNetOf(plants, withRules(metamodel, { variables: [], guards, actions: {} }));

    expect(net).toBeUndefined();
    expect(problems).toEqual([
      'Rule guards.SoilDry.condition: No transition and no class that has a behaviour has the link "soil".',
      'Rule guards.TankLow.condition: "litres" is not a variable. Add it to the variables, or write text in quotes.',
    ]);
  });
});
