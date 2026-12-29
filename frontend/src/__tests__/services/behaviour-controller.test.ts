import Handlebars from 'handlebars';
import controllerProject from '../../examples/data/behaviour-controller-project.json';
import homeMetamodelData from '../../examples/data/smart-home-metamodel.json';
import homeModelData from '../../examples/data/smart-home-model.json';
import activityMetamodelData from '../../examples/data/activity-diagram-metamodel.json';
import { Metamodel, Model } from '../../models/types';
import { behaviourCode } from '../../services/behaviour/behaviour-code';
import { behaviourElements, behaviourLanguage, ownerBehaviours } from '../../services/behaviour/behaviour-net';
import { codeGenerationService } from '../../services/codegeneration';
import { addBehaviourController, hasBehaviours } from '../../services/codegeneration/behaviour-controller.service';
import { codegenApiSyncService } from '../../services/codegeneration/codegen-api-sync.service';
import { modelData } from '../../services/codegeneration/model-data';
import { compileTemplate } from '../../services/codegeneration/raw-blocks';
import { apiClient } from '../../services/core';
import { withImports } from '../../services/libraries';
import { metamodelService } from '../../services/metamodel';
import { modelService } from '../../services/model';
import * as systemNet from '../../services/system-net/system-net';

const metamodel = withImports(homeMetamodelData as unknown as Metamodel);
const model = homeModelData as unknown as Model;

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(codegenApiSyncService, 'saveProject').mockResolvedValue(undefined);
  jest.spyOn(metamodelService, 'getMetamodelById').mockReturnValue(metamodel);
  jest.spyOn(metamodelService, 'getAllMetamodels').mockReturnValue([metamodel]);
  jest.spyOn(modelService, 'getModelById').mockReturnValue(model);
  jest.spyOn(modelService, 'getAllModels').mockReturnValue([model]);
  jest.spyOn(modelService, 'getModelsByMetamodelId').mockReturnValue([model]);
});
afterEach(() => jest.restoreAllMocks());

it('offers the controller only for a language whose own classes follow behaviours', () => {
  expect(hasBehaviours(metamodel)).toBe(true);
  expect(hasBehaviours(withImports({ ...activityMetamodelData, imports: metamodel.imports } as unknown as Metamodel))).toBe(false);
  expect(hasBehaviours(activityMetamodelData as unknown as Metamodel)).toBe(false);
});

it('adds a project of the user for the metamodel, with new IDs each time', async () => {
  const first = await addBehaviourController(metamodel);
  const second = await addBehaviourController(metamodel);

  expect([first.name, second.name]).toEqual(['Behaviour controller (Python)', 'Behaviour controller (Python) 2']);
  [first, second].forEach(project => {
    expect(project.isExample).toBe(false);
    expect(project.targetMetamodelId).toBe(metamodel.id);
    expect(project.templates.every(template => template.targetMetamodelId === metamodel.id)).toBe(true);
  });
  const ids = [first, second].flatMap(project => [project.id, ...project.templates.map(template => template.id)]);
  expect(new Set(ids).size).toBe(ids.length);
});

it('keeps no project when the save fails', async () => {
  (codegenApiSyncService.saveProject as jest.Mock).mockRestore();
  jest.spyOn(apiClient, 'post').mockRejectedValue(new Error('offline'));
  const before = codeGenerationService.getAllProjects().length;

  await expect(addBehaviourController(metamodel)).rejects.toThrow('offline');

  expect(codeGenerationService.getAllProjects()).toHaveLength(before);
});

it('keeps the changed code of the user in each generation, and never replaces a generated file with it', async () => {
  const project = await addBehaviourController(metamodel);
  const mine = [{ path: 'my_devices.py', content: 'print("{{name}}")' }];
  codeGenerationService.setOwnFiles(project.id, mine);
  const { files } = await codeGenerationService.generateProjectCodeFromModel(model.id, project.id);
  expect(files.filter(file => file.own)).toEqual([{ filename: 'my_devices.py', content: 'print("{{name}}")', own: true }]);

  codeGenerationService.setOwnFiles(project.id, [...mine, { path: 'main.py', content: '' }]);
  await expect(codeGenerationService.generateProjectCodeFromModel(model.id, project.id))
    .rejects.toThrow('My files has "main.py", but Studio also generates "main.py". Rename one of them.');
  expect(() => codeGenerationService.setOwnFiles(project.id, [{ path: '../x', content: '' }])).toThrow('not a possible file name');
});

it('imports the files of a configuration, and refuses files that are not valid', () => {
  const data = { ...controllerProject, targetMetamodelId: metamodel.id };
  expect(codeGenerationService.importProject(data).files).toEqual(controllerProject.files);
  expect(() => codeGenerationService.importProject({ ...data, files: [{ path: '/etc/x', content: '' }] })).toThrow('invalid files');
});

// The pipeline engine has the same test, and both copies of the shared functions are identical, so both engines write the same files.
it('gives a template the behaviour code and the system net of the shared functions', async () => {
  const project = await addBehaviourController(metamodel);
  codeGenerationService.addTemplateToProject(project.id, 'Net', 'json', '{{json systemNet}}', 'net.json');
  const language = behaviourLanguage(metamodel);
  const elements = behaviourElements(model.elements, language);
  const handlebars = Handlebars.create();
  handlebars.registerHelper('json', value => JSON.stringify(value === undefined ? null : value));
  handlebars.registerHelper('eq', (a, b) => a === b);
  const context = {
    model, modelElements: modelData(model.elements, metamodel), behaviourCode: behaviourCode(ownerBehaviours(elements).nets, elements, language, metamodel),
  };
  const expected = controllerProject.templates.map(template => compileTemplate(handlebars, template.templateContent)(context));

  const { files } = await codeGenerationService.generateProjectCodeFromModel(model.id, project.id);

  const own = controllerProject.files.map(file => file.content);
  expect(files.map(file => file.content)).toEqual([...expected, JSON.stringify(systemNet.systemNetOf(model, metamodel)), ...own]);
});

it('makes the system net only for a template that reads it', async () => {
  const make = jest.spyOn(systemNet, 'systemNetOf');
  const [template] = (await addBehaviourController(metamodel)).templates;

  expect(codeGenerationService.previewTemplate(model.id, template).error).toBeUndefined();
  expect(make).not.toHaveBeenCalled();

  const preview = codeGenerationService.previewTemplate(model.id, { ...template, templateContent: '{{systemNet.net.name}} {{systemNet.problems.length}}' });
  expect(preview.content).toBe(`${model.name} 0`);
  expect(make).toHaveBeenCalledTimes(1);
});
