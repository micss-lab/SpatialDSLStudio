import { MetaClass, Metamodel, Model, Viewpoint } from '../../models/types';
import { behaviourElements, behaviourLanguage, isBehaviour, behaviourNet } from '../../services/behaviour/behaviour-net';
import { emptyRules, ruleFindings, rulesOf } from '../../services/behaviour/rules';
import { apiClient } from '../../services/core';
import { diagramService } from '../../services/diagram/diagram.service';
import { metamodelService } from '../../services/metamodel';
import { modelService } from '../../services/model';
import { modelApiSyncService } from '../../services/model/model-api-sync.service';
import { modelCrudService } from '../../services/model/model-crud.service';
import { modelValidationService } from '../../services/model/model-validation.service';
import { systemNetOf } from '../../services/system-net/system-net';
import { checkSystemNet, simulateSystemNet } from '../../services/system-net/timed-net';
import { viewpointService } from '../../services/viewpoint.service';
import {
  BEHAVIOUR_PATTERNS, BehaviourPattern, addPatternToLanguage, addTransitionLink, addWords, applyPattern, behaviourDiagram,
  behaviourRepresentations,
  layoutBehaviours, missingFromLanguage, openBehaviourView, ownerClasses, patternConflicts, rebaseRules, removeWord,
  saveLanguage, savePattern, setOwnerBehaviour,
  setUpLanguage, unusableWords, viewpointChanges, withBehaviourLayout, withRules, wordUses,
} from '../../services/behaviour-setup';

jest.mock('../../services/core', () => ({
  ...jest.requireActual('../../services/core'),
  apiClient: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn(), getProjectId: () => 'project-1' },
}));

const api = apiClient as jest.Mocked<typeof apiClient>;

const classOf = (id: string, name: string, superTypes: string[] = []): MetaClass => ({
  id, name, eClass: 'EClass', abstract: false, superTypes, position: { x: 0, y: 40 },
  attributes: [
    { id: `${id}-name`, name: 'name', eClass: 'EAttribute', type: 'string', required: true, many: false },
    { id: `${id}-limit`, name: 'limit', eClass: 'EAttribute', type: 'number', many: false },
  ],
  references: [],
});

const plant = (): Metamodel => ({
  id: 'plant', name: 'Water plant', description: '', eClass: 'EPackage', uri: 'urn:plant', prefix: 'plant', conformsTo: 'core',
  classes: [classOf('unit', 'Unit'), classOf('pump', 'Pump', ['unit']), classOf('meter', 'Meter')], enums: [], constraints: [],
});

const plantModel = (): Model => ({
  id: 'site', name: 'Site', conformsTo: 'plant', metamodelId: 'plant',
  elements: ['P1', 'P2', 'P3', 'P4'].map(name => ({ id: name, modelElementId: 'pump', style: { name, limit: 5 }, references: {} })),
});

const both = { stateMachines: true, petriNets: true };
const setup = { ...both, ownerClassIds: ['unit'], guardWords: [], actionWords: [] };
const language = () => setUpLanguage(plant(), setup);

const choiceFor = (pattern: BehaviourPattern, owners: string[]) => ({
  name: pattern.name,
  owners: Object.fromEntries(pattern.groups.map((group, index) => [group.key, owners.filter((_, i) => i % pattern.groups.length === index)])),
});

const viewpoint = (metamodel: Metamodel): Viewpoint => ({
  id: 'main', name: 'Main', metamodelId: metamodel.id, isDefault: true, sharedConcreteSyntaxByMetaClassId: {},
  representationDescriptions: [{
    id: 'all', name: 'Default Diagram', viewpointId: 'main', kind: 'diagram', isDefault: true,
    visibleMetaClassIds: metamodel.classes.map(({ id }) => id), creatableMetaClassIds: [],
  }],
});

const load = (metamodel: Metamodel, model?: Model, viewpoints: Viewpoint[] = []) => {
  (metamodelService as any).metamodels = [metamodel];
  (metamodelService as any).syncedToDb = new Set([metamodel.id]);
  (viewpointService as any).viewpoints = viewpoints;
  modelCrudService.setModels(model ? [model] : []);
};

const errorsOf = (metamodel: Metamodel, model: Model) => {
  load(metamodel, model);
  return modelValidationService.validateModel(model).issues.map(issue => issue.message);
};

const expectToRun = (metamodel: Metamodel, model: Model) => {
  const { net, problems } = systemNetOf(model, metamodel);
  expect(problems).toEqual([]);
  const check = checkSystemNet(net!);
  expect(check.firstStuck).toBeUndefined();
  expect(check.complete).toBe(true);
  expect(check.neverFired).toEqual([]);
  const run = simulateSystemNet(net!, 600);
  expect(run.end).toBe(600);
  expect(run.firings.length).toBeGreaterThan(0);
  return run;
};

beforeEach(() => {
  jest.resetAllMocks();
  api.put.mockImplementation(async (url: string, body: any) => ({ ...(url.startsWith('/viewpoints') && viewpoint(plant())), ...body }));
  api.post.mockImplementation(async (_url: string, body: any) => body);
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the setup of a language', () => {
  it('adds the import, the owner class and the word lists, and leaves its input as it is', () => {
    const before = plant();
    const copy = JSON.stringify(before);
    const after = setUpLanguage(before, { ...setup, ownerClassIds: ['unit', 'pump'], guardWords: ['TooHigh', 'TooHigh '], actionWords: ['Open'] });

    expect(JSON.stringify(before)).toBe(copy);
    expect(after.imports).toHaveLength(1);
    expect(behaviourLanguage(after).guards).toMatchObject({ enumName: 'WaterPlantGuards', words: ['TooHigh'] });
    expect(behaviourLanguage(after).actions).toMatchObject({ enumName: 'WaterPlantActions', words: ['Open'] });
    expect(after.classes.find(({ id }) => id === 'unit')!.superTypes).toHaveLength(1);
    expect(after.classes.find(({ id }) => id === 'pump')!.superTypes).toEqual(['unit']);
    expect(ownerClasses(after).map(({ name }) => name)).toEqual(['Unit', 'Pump']);
  });

  it('only adds what is missing when it runs again', () => {
    const once = setUpLanguage(plant(), { ...setup, guardWords: ['TooHigh'] });
    expect(setUpLanguage(once, { ...setup, guardWords: ['TooHigh'] })).toEqual(once);
    const more = setUpLanguage(withRules(once, { ...emptyRules(), guards: { TooHigh: { expected: '5' } } }), {
      ...setup, ownerClassIds: ['meter'], guardWords: ['TooLow'],
    });
    expect(behaviourLanguage(more).guards.words).toEqual(['TooHigh', 'TooLow']);
    expect(rulesOf(more).guards).toEqual({ TooHigh: { expected: '5' } });
    expect(ownerClasses(more).map(({ name }) => name)).toEqual(['Unit', 'Pump', 'Meter']);
    expect(more.enums).toHaveLength(2);
  });

  it('refuses a word that is not a name', () => {
    expect(() => addWords(language(), 'guardWords', ['too high'])).toThrow('"too high" is not a word');
  });

  it('adds a link to transitions one time, and rules can read it', () => {
    const linked = addTransitionLink(language(), { name: 'meter', targetClassId: 'meter' });
    const added = linked.classes.filter(({ name }) => name.startsWith('WaterPlant'));
    expect(added.map(({ name }) => name)).toEqual(['WaterPlantTransition', 'WaterPlantNetTransition']);
    expect(addTransitionLink(linked, { name: 'meter', targetClassId: 'meter' })).toBe(linked);
    expect(() => addTransitionLink(linked, { name: 'meter', targetClassId: 'pump' })).toThrow('already has another meaning');
    expect(() => addTransitionLink(linked, { name: 'source', targetClassId: 'pump' })).toThrow('already has a meaning');
    const two = addTransitionLink(linked, { name: 'other', targetClassId: 'pump' });
    expect(two.classes).toHaveLength(linked.classes.length);
    const rules = { ...emptyRules(), variables: [{ name: 'height', default: 1 }], guards: { TooHigh: { condition: 'height > meter.limit' } } };
    expect(ruleFindings(addWords(linked, 'guardWords', ['TooHigh']), rules)).toEqual([]);
  });

  it('tells what uses a word, and removes the word with its rule', () => {
    const pattern = BEHAVIOUR_PATTERNS.find(({ id }) => id === 'timed-job')!;
    const { metamodel, model } = applyPattern(language(), plantModel(), pattern, choiceFor(pattern, ['P1']));
    const uses = wordUses(metamodel, [model], rulesOf(metamodel), 'guardWords', 'JobTimeOver');
    expect(uses).toEqual({ rule: true, transitions: [{ model: 'Site', name: 'Finish the job' }] });
    const shorter = removeWord(metamodel, 'guardWords', 'JobTimeOver');
    expect(behaviourLanguage(shorter).guards.words).toEqual(['JobRequested']);
    expect(ruleFindings(shorter, rulesOf(shorter))).toEqual([]);
  });

  it('does not remove a word that the movement rules need', () => {
    const rules = { ...emptyRules(), actions: { Go: { goTo: { link: 'to', classes: ['Meter'] } } }, movement: { areas: [], sites: [], start: 'Go' } };
    const moving = withRules(addWords(language(), 'actionWords', ['Go']), rules);
    expect(() => removeWord(moving, 'actionWords', 'Go')).toThrow('start action');
  });
});

describe('the diagrams of a language', () => {
  it('describes both diagrams with the transition classes of the language', () => {
    const linked = addTransitionLink(language(), { name: 'meter', targetClassId: 'meter' });
    const [machine, net] = behaviourRepresentations(linked);
    const names = (ids: string[]) => ids.map(id => linked.classes.find(metaClass => metaClass.id === id)!.name);
    expect(names(machine.creatableMetaClassIds)).toEqual(['State', 'WaterPlantTransition']);
    expect(machine.edgeMappings!.map(edge => edge.referenceName)).toEqual(['source', 'target']);
    expect(names(net.creatableMetaClassIds)).toEqual(['Place', 'WaterPlantNetTransition', 'Arc']);
    expect(net.edgeMappings!.map(edge => edge.referenceName)).toEqual(['fromPlace', 'toTransition', 'fromTransition', 'toPlace']);
    expect(net.toolDefinitions!.map(tool => tool.name)).toEqual(['Place', 'Water Plant Net Transition', 'Arc']);
  });

  it('adds only the missing diagrams, and later only new transition classes', () => {
    const metamodel = language();
    const main = viewpoint(metamodel);
    const [first] = viewpointChanges(metamodel, [main], { stateMachines: true, petriNets: false });
    expect(first.representationDescriptions.map(({ name }) => name)).toEqual(['Default Diagram', 'State Machine']);
    const [second] = viewpointChanges(metamodel, [{ ...main, ...first }], both);
    expect(second.representationDescriptions.map(({ name }) => name)).toEqual(['Default Diagram', 'State Machine', 'Petri Net']);
    const full = { ...main, ...second };
    expect(viewpointChanges(metamodel, [full], both)).toEqual([]);
    const linked = addTransitionLink(metamodel, { name: 'meter', targetClassId: 'meter' });
    const [third] = viewpointChanges(linked, [full], both);
    const added = linked.classes.find(({ name }) => name === 'WaterPlantTransition')!.id;
    expect(third.representationDescriptions[1].creatableMetaClassIds).toContain(added);
    expect(viewpointChanges(linked, [{ ...full, ...third }], both)).toEqual([]);
  });
});

describe('the forms and tools of a behaviour diagram', () => {
  const link = (metamodel: Metamodel, name: string, targetClassId = 'meter') => addTransitionLink(metamodel, { name, targetClassId });
  const diagramsOf = (metamodel: Metamodel, main: Viewpoint) => {
    const [change] = viewpointChanges(metamodel, [main], both);
    return { ...main, ...change } as Viewpoint;
  };
  const sectionOf = (main: Viewpoint, diagram: string, name: string) => (
    main.representationDescriptions.find(candidate => candidate.name === diagram)!.propertySections!.find(section => section.name === name)!
  );

  it('have a field for each link, also for a link that comes later, and keep what a user changed', () => {
    const first = diagramsOf(link(language(), 'meter'), viewpoint(plant()));
    expect(sectionOf(first, 'State Machine', 'Transition')).toMatchObject({ attributeNames: ['Guard', 'Action'], referenceNames: ['meter'] });
    expect(sectionOf(first, 'Petri Net', 'Net Transition')).toMatchObject({ attributeNames: ['Guard', 'Action'], referenceNames: ['meter'] });
    expect(sectionOf(first, 'Petri Net', 'Place').attributeNames).toContain('InitialTokens');

    Object.assign(sectionOf(first, 'State Machine', 'Transition'), { attributeNames: ['Action'] });
    const linked = link(link(language(), 'meter'), 'other', 'pump');
    const second = diagramsOf(linked, first);
    expect(sectionOf(second, 'State Machine', 'Transition')).toMatchObject({ attributeNames: ['Action'], referenceNames: ['meter', 'other'] });
    expect(viewpointChanges(linked, [second], both)).toEqual([]);
  });

  it('come to a diagram that had no form', () => {
    const metamodel = link(language(), 'meter');
    const main = diagramsOf(metamodel, viewpoint(plant()));
    main.representationDescriptions.forEach(representation => { delete representation.propertySections; });
    expect(sectionOf(diagramsOf(metamodel, main), 'State Machine', 'Transition').referenceNames).toEqual(['meter']);
  });

  it('show the links of places', () => {
    const metamodel = language();
    const place = metamodel.classes.find(({ name }) => name === 'Place')!.id;
    const own = { ...classOf('tank', 'Tank', [place]), references: [{
      id: 'tank-unit', name: 'unit', eClass: 'EReference', target: 'unit', containment: false, cardinality: { lowerBound: 0, upperBound: 1 },
    } as any] };
    const net = behaviourRepresentations({ ...metamodel, classes: [...metamodel.classes, own] })[1];
    expect(net.propertySections!.find(({ name }) => name === 'Place')!.referenceNames).toEqual(['unit']);
  });

  it('make new transitions only with the class of the language, and still show plain ones', () => {
    const before = diagramsOf(language(), viewpoint(plant()));
    const linked = link(language(), 'meter');
    const plain = linked.classes.find(({ name }) => name === 'NetTransition')!.id;
    const own = linked.classes.find(({ name }) => name === 'WaterPlantNetTransition')!.id;
    const after = diagramsOf(linked, before).representationDescriptions.find(({ name }) => name === 'Petri Net')!;
    expect(after.toolDefinitions!.map(({ name }) => name)).toEqual(['Place', 'Arc', 'Water Plant Net Transition']);
    expect(after.creatableMetaClassIds).toContain(own);
    expect(after.creatableMetaClassIds).not.toContain(plain);
    expect(after.visibleMetaClassIds).toEqual(expect.arrayContaining([plain, own]));
  });
});

describe('patterns', () => {
  BEHAVIOUR_PATTERNS.forEach(pattern => {
    it(`"${pattern.name}" is valid, never gets stuck and runs in a language that had nothing`, () => {
      const before = plantModel();
      const copy = JSON.stringify(before);
      const applied = applyPattern(language(), before, pattern, choiceFor(pattern, ['P1', 'P2', 'P3', 'P4']));

      expect(JSON.stringify(before)).toBe(copy);
      expect(ruleFindings(applied.metamodel, rulesOf(applied.metamodel))).toEqual([]);
      expect(errorsOf(applied.metamodel, applied.model)).toEqual([]);
      expectToRun(applied.metamodel, applied.model);
      expect(missingFromLanguage(applied.metamodel, pattern)).toEqual({ words: [], variables: [], rules: [] });
      expect(addPatternToLanguage(applied.metamodel, pattern)).toBe(applied.metamodel);
    });
  });

  it('work together in one language and one model, and can be used two times', () => {
    let metamodel = language();
    let model: Model = {
      ...plantModel(),
      elements: Array.from({ length: 8 }, (_, i) => ({ id: `E${i}`, modelElementId: 'pump', style: { name: `E${i}` }, references: {} })),
    };
    let next = 0;
    [...BEHAVIOUR_PATTERNS, BEHAVIOUR_PATTERNS[0]].forEach(pattern => {
      const owners = Object.fromEntries(pattern.groups.map(group => [group.key, [`E${next++}`]]));
      ({ metamodel, model } = applyPattern(metamodel, model, pattern, { name: pattern.name, owners }));
    });
    expect(next).toBe(8);
    const names = model.elements.map(element => element.style.name);
    expect(names).toContain('Switch on an event 2');
    expect(names).toContain('Message queue: handle');
    expect(errorsOf(metamodel, model)).toEqual([]);
    const run = expectToRun(metamodel, model);
    expect(run.firings.map(({ owner }) => owner).filter((owner, i, all) => all.indexOf(owner) === i)).toHaveLength(8);
  });

  it('use the shared resource one at a time, or more with more units', () => {
    const pattern = BEHAVIOUR_PATTERNS.find(({ id }) => id === 'shared-resource')!;
    const mostUsers = (units: number) => {
      const { metamodel, model } = applyPattern(language(), plantModel(), pattern, { ...choiceFor(pattern, ['P1', 'P2', 'P3']), options: { units } });
      const using = model.elements.find(element => element.style.name === 'Using')!.id;
      return checkSystemNet(systemNetOf(model, metamodel).net!).mostOwners[using];
    };
    expect(mostUsers(1)).toBe(1);
    expect(mostUsers(2)).toBe(2);
    expect(() => mostUsers(0)).toThrow('Units must be a whole number of 1 or more.');
  });

  it('keep the words and rules that the language has', () => {
    const pattern = BEHAVIOUR_PATTERNS.find(({ id }) => id === 'timed-job')!;
    const own = withRules(addWords(language(), 'guardWords', ['JobRequested']), {
      ...emptyRules(), variables: [{ name: 'jobTime', default: 7 }], guards: { JobRequested: { expected: '3' } },
    });
    const rules = rulesOf(addPatternToLanguage(own, pattern));
    expect(rules.guards.JobRequested).toEqual({ expected: '3' });
    expect(rules.variables).toEqual([{ name: 'jobTime', default: 7 }]);
    const clash = withRules(language(), { ...emptyRules(), variables: [{ name: 'jobTime', default: 'long' }] });
    expect(() => addPatternToLanguage(clash, pattern)).toThrow('does not fit the pattern "Timed job"');
  });

  it('refuse a wrong choice of owners', () => {
    const queue = BEHAVIOUR_PATTERNS.find(({ id }) => id === 'message-queue')!;
    const apply = (owners: Record<string, string[]>) => () => applyPattern(language(), plantModel(), queue, { name: 'Q', owners });
    expect(apply({ producers: ['P1'], consumers: [] })).toThrow('Choose at least one element for "Elements that handle messages".');
    expect(apply({ producers: ['P1'], consumers: ['P1'] })).toThrow('two lists');
  });

  it('give each element a place in the diagram, without overlap', () => {
    BEHAVIOUR_PATTERNS.forEach(pattern => {
      const { metamodel, model } = applyPattern(language(), plantModel(), pattern, choiceFor(pattern, ['P1', 'P2']));
      const elements = behaviourElements(model.elements, behaviourLanguage(metamodel));
      const nets = elements.filter(isBehaviour).map(behaviour => behaviourNet(behaviour, elements));
      const positions = layoutBehaviours(nets);
      const nodes = nets.flatMap(net => [...net.places, ...net.transitions].map(({ id }) => id));
      nodes.filter((id, i) => nodes.indexOf(id) === i).forEach((id, i, all) => all.slice(i + 1).forEach(other => {
        const distance = Math.max(Math.abs(positions[id].x - positions[other].x), Math.abs(positions[id].y - positions[other].y));
        expect(distance).toBeGreaterThan(40);
      }));
      // The toolbar of the view editor is above this line.
      nodes.forEach(id => expect(positions[id].y).toBeGreaterThanOrEqual(200));
      nets.forEach(net => net.arcs.forEach(arc => { if (arc.id) expect(positions[arc.id]).toBeDefined(); }));
    });
  });

  it('let an owner change its behaviour', () => {
    const model = setOwnerBehaviour({ ...plantModel(), connections: [{ id: 'c', sourceId: 'P1', targetId: 'x', referenceName: 'behaviour' }] }, ['P1'], 'b');
    expect(model.elements[0].references.behaviour).toBe('b');
    expect(model.connections).toEqual([]);
  });
});

describe('saving', () => {
  it('saves the language, then its diagrams', async () => {
    const before = plant();
    load(before, undefined, []);
    api.get.mockResolvedValueOnce([]).mockResolvedValue([viewpoint(before)]);
    api.post.mockImplementation(async () => viewpoint(before));
    await saveLanguage('plant', current => setUpLanguage(current, setup), both);

    expect(api.put.mock.calls.map(([url]) => url)).toEqual(['/metamodels/plant', '/viewpoints/main']);
    expect(metamodelService.getMetamodelById('plant')!.imports).toHaveLength(1);
    expect(viewpointService.getCachedViewpoints('plant')[0].representationDescriptions).toHaveLength(3);
  });

  it('keeps the language as it was when a save fails', async () => {
    const before = plant();
    load(before);
    api.get.mockResolvedValue([viewpoint(before)]);
    api.put.mockRejectedValueOnce(new Error('Offline'));
    await expect(saveLanguage('plant', current => setUpLanguage(current, setup), both)).rejects.toThrow('Offline');
    expect(metamodelService.getMetamodelById('plant')).toBe(before);

    api.put.mockImplementation(async (url: string, body: any) => {
      if (url.startsWith('/viewpoints')) throw new Error('No room');
      return body;
    });
    await expect(saveLanguage('plant', current => setUpLanguage(current, setup), both)).rejects.toThrow('could not save the diagrams, so it changed nothing: No room');
    expect(metamodelService.getMetamodelById('plant')!.imports || []).toEqual([]);
    expect((api.put.mock.calls[api.put.mock.calls.length - 1][1] as any).classes[0].superTypes).toEqual([]);
  });

  it('puts the language back when the model of a pattern cannot be saved', async () => {
    const metamodel = language();
    const model = plantModel();
    load(metamodel, model);
    api.post.mockRejectedValue(new Error('Too big'));
    await expect(savePattern('plant', 'site', BEHAVIOUR_PATTERNS[0], choiceFor(BEHAVIOUR_PATTERNS[0], ['P1']))).rejects.toThrow('Too big');
    expect(behaviourLanguage(metamodelService.getMetamodelById('plant')!).guards.words).toEqual([]);
    expect(modelService.getModelById('site')).toBe(model);
  });

  it('makes a view for a behaviour one time, and shows the queue in the view of the consumer', async () => {
    const queue = BEHAVIOUR_PATTERNS.find(({ id }) => id === 'message-queue')!;
    const applied = applyPattern(language(), plantModel(), queue, choiceFor(queue, ['P1', 'P2']));
    load(applied.metamodel, applied.model, [viewpoint(applied.metamodel)]);
    api.get.mockResolvedValue([viewpoint(applied.metamodel)]);
    const consumer = applied.behaviourIds[1];
    await expect(openBehaviourView('plant', 'site', consumer, false)).rejects.toThrow('has no diagram');

    const id = await openBehaviourView('plant', 'site', consumer, true);
    const view = diagramService.getDiagramById(id)!;
    const nodes = view.elements.filter(element => element.type === 'node').map(element => element.style.name);
    expect(nodes).toEqual(expect.arrayContaining(['Free', 'Handling', 'Queue', 'Receive a message', 'Finish the message']));
    expect(view.elements.filter(element => element.type === 'edge')).toHaveLength(10);
    expect(await openBehaviourView('plant', 'site', consumer, true)).toBe(id);
    expect(await openBehaviourView('plant', 'site', applied.behaviourIds[0], true)).not.toBe(id);
  });
});

const timedJob = BEHAVIOUR_PATTERNS.find(({ id }) => id === 'timed-job')!;
/** A language that imports the library and has no word lists, so it accepts any word. */
const openLanguage = (): Metamodel => {
  const metamodel = language();
  return { ...metamodel, enums: [], imports: [{ library: 'spatialdsl.behaviour', version: 1 }] };
};
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

describe('a language without word lists', () => {
  const applied = () => applyPattern(openLanguage(), plantModel(), timedJob, choiceFor(timedJob, ['P1']));

  it('still accepts any word after a new owner class', () => {
    const { metamodel, model } = applied();
    const more = setUpLanguage(metamodel, { ...setup, ownerClassIds: ['meter'] }, [model]);
    expect(behaviourLanguage(more).guards.words).toBeUndefined();
    expect(behaviourLanguage(more).actions.words).toBeUndefined();
    expect(errorsOf(more, model)).toEqual(errorsOf(metamodel, model));
  });

  it('gets the words of its models and rules with the first word', () => {
    const { metamodel, model } = applied();
    const listed = setUpLanguage(metamodel, { ...setup, guardWords: ['TooHigh'], actionWords: ['Open'] }, [model]);
    expect(behaviourLanguage(listed).guards.words).toEqual(['JobRequested', 'JobTimeOver', 'TooHigh']);
    expect(behaviourLanguage(listed).actions.words).toEqual(['StartJob', 'FinishJob', 'ReportJob', 'Open']);
    expect(errorsOf(listed, model)).toEqual([]);
    expect(ruleFindings(listed, rulesOf(listed))).toEqual([]);
  });

  it('gets a new word also when a model uses one that no list can hold, and names that transition', () => {
    const { metamodel, model } = applied();
    const odd = { ...model, elements: model.elements.map(element => (
      element.style.Guard === 'JobRequested' ? { ...element, style: { ...element.style, Guard: 'job wanted' } } : element
    )) };
    expect(behaviourLanguage(addWords(metamodel, 'guardWords', ['TooHigh'], [odd])).guards.words).toEqual(['JobTimeOver', 'JobRequested', 'TooHigh']);
    expect(unusableWords(metamodel, [odd], 'guardWords')).toEqual([{ word: 'job wanted', model: 'Site', name: 'Start the job' }]);
  });
});

describe('names that are in use', () => {
  it('compares diagram names without case', () => {
    const main = viewpoint(plant());
    main.representationDescriptions[0].name = ' State machine';
    expect(viewpointChanges(language(), [main], both)[0].representationDescriptions.map(({ name }) => name))
      .toEqual([' State machine', 'State Machine 2', 'Petri Net']);
  });

  const behaviourReference = (target: string) => ({
    id: 'own', name: 'behaviour', eClass: 'EReference' as const, target, containment: false,
    cardinality: { lowerBound: 0, upperBound: 1 as const }, allowSelfReference: false, isMultiValued: false,
  });
  it.each([
    ['its own', 'unit', 'unit', '"Unit" cannot have a behaviour, because it already has its own'],
    ['one of a supertype', 'unit', 'pump', '"Pump" cannot have a behaviour, because it gets another "behaviour" from "Unit"'],
    ['one of a subclass', 'pump', 'unit', '"Pump" cannot have a behaviour, because it already has its own'],
  ])('refuses an owner class with another feature "behaviour": %s', (_, holder, owner, message) => {
    const metamodel = plant();
    metamodel.classes.find(({ id }) => id === holder)!.references = [behaviourReference('meter') as any];
    expect(() => setUpLanguage(metamodel, { ...setup, ownerClassIds: [owner] })).toThrow(message);
  });

  it('refuses a link with the name of another feature of a transition class', () => {
    const linked = addTransitionLink(language(), { name: 'meter', targetClassId: 'meter' });
    const own = linked.classes.find(({ name }) => name === 'WaterPlantTransition')!;
    own.attributes = [{ id: 'due', name: 'due', eClass: 'EAttribute', type: 'number', many: false }];
    expect(() => addTransitionLink(linked, { name: 'due', targetClassId: 'pump' })).toThrow('already has another meaning');
    const child = { ...classOf('child', 'Child', [own.id]), references: [{ ...behaviourReference('pump'), name: 'tank' } as any] };
    expect(() => addTransitionLink({ ...linked, classes: [...linked.classes, child] }, { name: 'tank', targetClassId: 'pump' }))
      .toThrow('the class "Child"');
  });
});

describe('unsaved rules', () => {
  const base = {
    variables: [{ name: 'level', default: 1 }, { name: 'spare', default: 2 }],
    guards: { A: { expected: '1' }, B: { expected: '2' } }, actions: { Go: { seconds: '1' } }, jobs: { class: 'Order', owner: 'by', done: 'Go' },
  };
  it('keep changes, new names and deletions when the stored rules change', () => {
    const { jobs, ...rest } = base;
    const edited = { ...rest, variables: [{ name: 'level', default: 5 }, { name: 'reserve', default: 2 }], guards: { A: { expected: '1' } } };
    const stored = {
      ...base, variables: [...base.variables, { name: 'speed', default: 3 }],
      guards: { B: { expected: '2' }, C: { expected: '3' } }, actions: { Go: { seconds: '9' } },
    };
    expect(rebaseRules(base, edited, stored)).toEqual({
      variables: [{ name: 'level', default: 5 }, { name: 'reserve', default: 2 }, { name: 'speed', default: 3 }],
      guards: { C: { expected: '3' } }, actions: { Go: { seconds: '9' } },
    });
  });
  it('take new stored movement and jobs only when the user did not change them', () => {
    const movement = { areas: [], sites: [], startOutside: true };
    const stored = { ...base, movement, jobs: { ...base.jobs, done: 'Stop' } };
    expect(rebaseRules(base, base, stored)).toEqual(stored);
    expect(rebaseRules(base, { ...base, jobs: { ...base.jobs, owner: 'other' } }, stored)).toMatchObject({ movement, jobs: { owner: 'other', done: 'Go' } });
  });
});

it('tells where a pattern and the language do not mean the same', () => {
  const plain = applyPattern(openLanguage(), plantModel(), timedJob, choiceFor(timedJob, ['P1']));
  const own = withRules(plain.metamodel, {
    ...emptyRules(), variables: [{ name: 'jobTime', default: 7 }], actions: { StartJob: { seconds: '600' } }, guards: { JobTimeOver: { after: '5' } },
  });
  expect(patternConflicts(own, [plain.model], timedJob)).toEqual({
    kept: ['jobTime', 'JobTimeOver', 'StartJob'],
    changed: [{ word: 'JobRequested', transitions: [{ model: 'Site', name: 'Start the job' }] }],
  });
  expect(patternConflicts(addWords(language(), 'guardWords', ['JobRequested']), [], timedJob))
    .toEqual({ kept: [], changed: [{ word: 'JobRequested', transitions: [] }] });
  expect(patternConflicts(plain.metamodel, [plain.model], timedJob)).toEqual({ kept: [], changed: [] });
  expect(patternConflicts(language(), [], timedJob)).toEqual({ kept: [], changed: [] });
});

describe('a behaviour diagram that a user changed', () => {
  it('stays the behaviour diagram with an ID of a deleted class or with another class', () => {
    const linked = addTransitionLink(language(), { name: 'meter', targetClassId: 'meter' });
    const [change] = viewpointChanges(linked, [viewpoint(linked)], both);
    const main = { ...viewpoint(linked), ...change } as Viewpoint;
    const own = linked.classes.find(({ name }) => name === 'WaterPlantTransition')!.id;
    const gone = { ...linked, classes: linked.classes.filter(({ id }) => id !== own) };
    expect(behaviourDiagram(gone, [main], 'stateMachines')!.representation.name).toBe('State Machine');
    const [repaired] = viewpointChanges(gone, [main], both);
    expect(repaired.representationDescriptions.map(({ name }) => name)).toEqual(['Default Diagram', 'State Machine', 'Petri Net']);
    expect(repaired.representationDescriptions[1].creatableMetaClassIds).toEqual(
      ['State', 'Transition'].map(name => gone.classes.find(metaClass => metaClass.name === name)!.id)
    );

    main.representationDescriptions[1].visibleMetaClassIds.push('meter');
    expect(behaviourDiagram(linked, [main], 'stateMachines')!.representation.name).toBe('State Machine');
    expect(behaviourDiagram(linked, [viewpoint(linked)], 'stateMachines')).toBeUndefined();
  });

  it('is put back when a later viewpoint cannot be saved', async () => {
    const base = language();
    const [change] = viewpointChanges(base, [viewpoint(base)], { stateMachines: true, petriNets: false });
    const first = { ...viewpoint(base), ...change } as Viewpoint;
    const second: Viewpoint = {
      ...viewpoint(base), id: 'two', name: 'Two', isDefault: false,
      representationDescriptions: behaviourRepresentations(base, { stateMachines: false, petriNets: true }),
    };
    load(base, undefined, [first, second]);
    api.get.mockResolvedValue([first, second]);
    api.put.mockImplementation(async (url: string, body: any) => {
      if (url.endsWith('/two')) throw new Error('Offline');
      return { ...(url.startsWith('/viewpoints') && first), ...body };
    });
    await expect(saveLanguage('plant', current => addTransitionLink(current, { name: 'meter', targetClassId: 'meter' }), { stateMachines: false, petriNets: false }))
      .rejects.toThrow('changed nothing: Offline');
    expect(viewpointService.getCachedViewpoints('plant')[0].representationDescriptions).toEqual(first.representationDescriptions);
    expect(metamodelService.getMetamodelById('plant')!.classes.some(({ name }) => name === 'WaterPlantTransition')).toBe(false);
  });

  it('keeps what another person added on the server', async () => {
    const applied = applyPattern(language(), plantModel(), BEHAVIOUR_PATTERNS[0], choiceFor(BEHAVIOUR_PATTERNS[0], ['P1']));
    const cached = viewpoint(plant());
    load(applied.metamodel, applied.model, [cached]);
    api.get.mockResolvedValue([{ ...cached, representationDescriptions: [...cached.representationDescriptions, { ...cached.representationDescriptions[0], id: 'new', name: 'Added' }] }]);
    await openBehaviourView('plant', 'site', applied.behaviourIds[0], true);
    const [, body] = api.put.mock.calls.find(([url]) => url.startsWith('/viewpoints'))! as [string, any];
    expect(body.representationDescriptions.map(({ name }: any) => name)).toEqual(['Default Diagram', 'Added', 'State Machine']);
  });
});

describe('the layout of a behaviour', () => {
  const byHand = () => {
    const { metamodel, model, behaviourIds: [id] } = applyPattern(language(), plantModel(), timedJob, choiceFor(timedJob, ['P1']));
    return { metamodel, id, model: { ...model, elements: model.elements.map((element, i) => (
      element.presentation ? { ...element, presentation: { position2D: { x: 900 + i * 90, y: 400 + i * 80 } } } : element
    )) } };
  };
  const stateClass = () => language().classes.find(({ name }) => name === 'State')!.id;
  const withState = (model: Model, machine: string, presentation?: any): Model => ({
    ...model,
    elements: [
      ...model.elements.map(element => (element.id !== machine ? element : {
        ...element, references: { ...element.references, states: [...element.references.states as string[], 'S9'] },
      })),
      { id: 'S9', modelElementId: stateClass(), style: { name: 'Paused' }, references: {}, ...(presentation && { presentation }) },
    ],
  });

  it('stays, and only an element without a position gets one', () => {
    const { metamodel, model, id } = byHand();
    expect(withBehaviourLayout(metamodel, model, id)).toBe(model);
    const more = withState(model, id);
    const arranged = withBehaviourLayout(metamodel, more, id);
    expect(arranged.elements.slice(0, -1)).toEqual(more.elements.slice(0, -1));
    const added = arranged.elements[arranged.elements.length - 1].presentation!.position2D!;
    model.elements.filter(element => element.presentation).forEach(({ presentation }) => {
      const { x, y } = presentation!.position2D!;
      expect(Math.abs(x - added.x) >= 130 || Math.abs(y - added.y) >= 50 || x + 12 <= added.x).toBe(true);
    });
    expect(withBehaviourLayout(metamodel, arranged, id)).toBe(arranged);
  });

  it('reads the older position in the style, as a view does', () => {
    const { metamodel, model, id } = byHand();
    const old = { ...model, elements: model.elements.map(({ presentation, ...element }) => (
      presentation ? { ...element, style: { ...element.style, position: presentation.position2D } } : element
    )) };
    expect(withBehaviourLayout(metamodel, old, id)).toBe(old);
  });

  it('moves an element at 0, 0 only when it covers another one', () => {
    const { metamodel, model, id } = byHand();
    const alone = withState(model, id, { position2D: { x: 0, y: 0 } });
    expect(withBehaviourLayout(metamodel, alone, id)).toBe(alone);
    const heap = { ...alone, elements: alone.elements.map(element => (element.presentation ? { ...element, presentation: { position2D: { x: 0, y: 0 } } } : element)) };
    const spots = withBehaviourLayout(metamodel, heap, id).elements.filter(element => element.presentation)
      .map(({ presentation }) => JSON.stringify(presentation!.position2D));
    expect(spots.filter((spot, i) => spots.indexOf(spot) === i)).toHaveLength(spots.length);
  });
});

describe('an edit during a save', () => {
  /** The first PUT waits until the test ends it. */
  const holdFirstSave = () => {
    const bodies: any[] = [];
    let end: (error?: Error) => void = () => {};
    api.put.mockImplementation((_url: string, body: any) => {
      bodies.push(JSON.parse(JSON.stringify(body)));
      return bodies.length > 1 ? Promise.resolve(body)
        : new Promise((resolve, reject) => { end = error => (error ? reject(error) : resolve(body)); });
    });
    return { bodies, end: (error?: Error) => end(error) };
  };
  const last = (bodies: any[]) => bodies[bodies.length - 1];

  it('of the language stays in Studio and on the server, with the saved change', async () => {
    load(language());
    const { bodies, end } = holdFirstSave();
    const saving = metamodelService.saveMetamodel('plant', current => addWords(current, 'guardWords', ['TooHigh']));
    await tick();
    metamodelService.updateMetaClass('plant', 'meter', { name: 'Valve' });
    await tick();
    expect(bodies).toHaveLength(1);
    end();
    await saving;
    await metamodelService.waitForPendingSave('plant');
    const now = metamodelService.getMetamodelById('plant')!;
    expect(now.classes.map(({ name }) => name)).toContain('Valve');
    expect(behaviourLanguage(now).guards.words).toEqual(['TooHigh']);
    expect(last(bodies).classes.map(({ name }: any) => name)).toContain('Valve');
    expect(last(bodies).enums[0].literals).toHaveLength(1);
  });

  it('of the model stays in Studio and on the server, with the saved change', async () => {
    load(language(), plantModel());
    api.get.mockResolvedValue([plantModel()]);
    await modelApiSyncService.loadFromAPI();
    const { bodies, end } = holdFirstSave();
    const saving = modelService.saveModel('site', current => setOwnerBehaviour(current, ['P1'], 'b'));
    await tick();
    modelService.updateModelElementProperties('site', 'P2', { limit: 9 });
    modelService.updateModel('site', { description: 'Edited' });
    await tick();
    expect(bodies).toHaveLength(1);
    end();
    await saving;
    await modelApiSyncService.waitForPendingSave('site');
    const now = modelService.getModelById('site')!;
    [now, last(bodies)].forEach(({ description, elements }) => {
      expect(description).toBe('Edited');
      expect(elements[0].references.behaviour).toBe('b');
      expect(elements[1].style.limit).toBe(9);
    });
  });

  it('stays when the save fails', async () => {
    load(language(), plantModel());
    api.get.mockResolvedValue([plantModel()]);
    await modelApiSyncService.loadFromAPI();
    const { bodies, end } = holdFirstSave();
    const saving = modelService.saveModel('site', current => setOwnerBehaviour(current, ['P1'], 'b'));
    modelService.updateModelElementProperties('site', 'P2', { limit: 9 });
    end(new Error('Offline'));
    await expect(saving).rejects.toThrow('Offline');
    await modelApiSyncService.waitForPendingSave('site');
    expect(modelService.getModelById('site')!.elements[1].style.limit).toBe(9);
    expect(last(bodies).elements[0].references.behaviour).toBeUndefined();
    expect(last(bodies).elements[1].style.limit).toBe(9);
  });

  it('two changes at the same time are both saved', async () => {
    load(language());
    const { end } = holdFirstSave();
    const first = saveLanguage('plant', current => addWords(current, 'guardWords', ['TooHigh']));
    const second = saveLanguage('plant', current => addWords(current, 'guardWords', ['TooLow']));
    await tick();
    end();
    await Promise.all([first, second]);
    expect(behaviourLanguage(metamodelService.getMetamodelById('plant')!).guards.words).toEqual(['TooHigh', 'TooLow']);
  });
});
