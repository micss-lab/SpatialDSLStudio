/**
 * What the Templates tab shows for the Smart Warehouse Omniverse USD
 * configuration matches what Generate Code writes.
 */

jest.mock('../../services/core', () => ({
  apiClient: {
    get: jest.fn().mockResolvedValue([]),
    post: jest.fn().mockResolvedValue(undefined),
    put: jest.fn().mockResolvedValue(undefined),
    delete: jest.fn().mockResolvedValue(undefined),
  },
  API_ENDPOINTS: { CODEGEN_PROJECTS: '/codegen/projects' },
}));
jest.mock('../../services/model', () => {
  const model = require('../../examples/data/smart-warehouse-model.json');
  return {
    modelService: {
      getModelById: (id: string) => (id === model.id ? model : undefined),
      getModelsByMetamodelId: () => [model],
    },
  };
});
jest.mock('../../services/metamodel', () => {
  const metamodel = require('../../examples/data/smart-warehouse-metamodel.json');
  return {
    metamodelService: {
      getMetamodelById: (id: string) => (id === metamodel.id ? metamodel : undefined),
      getAllMetamodels: () => [metamodel],
    },
  };
});

import fs from 'fs';
import path from 'path';
import smartWarehouseModel from '../../examples/data/smart-warehouse-model.json';
import omniverseProjectJson from '../../examples/data/smart-warehouse-omniverse-project.json';
import { pickInputModel } from '../../components/codegeneration/utils/inputModel';
import { CodeGenerationProject, Model } from '../../models/types';
import { codegenHandlebarsService } from '../../services/codegeneration/codegen-handlebars.service';
import { codegenModelGenerationService } from '../../services/codegeneration/codegen-model-generation.service';
import { codegenProjectCrudService } from '../../services/codegeneration/codegen-project-crud.service';

let project: CodeGenerationProject;

const readLibrary = async (relativePath: string) => {
  const file = path.resolve(process.cwd(), '..', 'examples/omniverse-assets', relativePath);
  return fs.existsSync(file) ? new Uint8Array(fs.readFileSync(file)) : undefined;
};
const listLibrary = async (folder: string) => fs.readdirSync(path.resolve(process.cwd(), '..', 'examples/omniverse-assets', folder));

beforeAll(() => codegenHandlebarsService.registerAllHelpers());

beforeEach(() => {
  codegenProjectCrudService.clearProjects();
  project = codegenProjectCrudService.importProject(omniverseProjectJson);
});

describe('Template previews of the Smart Warehouse Omniverse USD configuration', () => {
  it('shows each file exactly as Generate Code writes them', async () => {
    const previews = project.templates.map(template => (
      codegenModelGenerationService.previewTemplate(smartWarehouseModel.id, template, project.assets)
    ));
    const { files } = await codegenModelGenerationService.generateProjectCodeFromModel(
      smartWarehouseModel.id, project.id, readLibrary, async () => undefined, listLibrary
    );

    expect(previews.map(preview => preview.error)).toEqual(previews.map(() => undefined));
    expect(previews.map(preview => [preview.filename, preview.content])).toEqual(
      files.slice(0, previews.length).map(file => [file.filename, file.content])
    );
    expect(previews.map(preview => preview.filename)).toEqual([
      'generate_warehouse_usd.py',
      'warehouse_layout.json',
      'warehouse_layout.usda',
      'warehouse_assets.usda',
      'warehouse_physics.usda',
      'warehouse_simulation.usda',
      'isaac_sim_without_screen.ipynb',
    ]);
  });

  it('lists the robots the layout file loops over and their positions', () => {
    const layout = project.templates.find(template => template.outputPattern === 'warehouse_layout.json')!;
    const { values } = codegenModelGenerationService.previewTemplate(smartWarehouseModel.id, layout, project.assets);

    const loop = values.find(entry => entry.path === 'placedElementsByClassName.MobileRobot')!;
    expect(loop.uses).toEqual(['loop']);
    const robotCount = (loop.values![0] as unknown[]).length;
    expect(robotCount).toBeGreaterThan(0);

    const x = values.find(entry => entry.path === 'X' && entry.blocks[0] === '#each placedElementsByClassName.MobileRobot')!;
    expect(x.values).toHaveLength(robotCount);
  });

  it('reports a template that fails instead of dropping it silently', () => {
    const broken = { ...project.templates[0], templateContent: '{{#each elementsByClassName.MobileRobot}}' };
    const preview = codegenModelGenerationService.previewTemplate(smartWarehouseModel.id, broken);
    expect(preview.error).toBeTruthy();
    expect(preview.content).toBe('');
  });
});

describe('pickInputModel', () => {
  const model = (id: string, name: string): Model => ({ id, name, conformsTo: 'mm', elements: [] } as unknown as Model);
  const configuration = (templateContent: string) => ({
    ...project,
    targetMetamodelId: 'mm',
    templates: [{ ...project.templates[0], templateContent }],
  });

  it('uses the model the page was opened for', () => {
    const requested = model('b', 'Second');
    expect(pickInputModel(configuration(''), [model('a', 'First'), requested], requested)).toBe(requested);
  });

  it('refuses a model of another metamodel', () => {
    expect(() => pickInputModel(configuration(''), [model('a', 'First')], model('z', 'Other'))).toThrow(/does not target/);
  });

  it('otherwise uses the first model a template names, then the first model', () => {
    const candidates = [model('a', 'First'), model('b', 'Second')];
    expect(pickInputModel(configuration('{{Second.name}}'), candidates).id).toBe('b');
    expect(pickInputModel(configuration('{{name}}'), candidates).id).toBe('a');
  });

  it('fails when no model conforms to the metamodel', () => {
    expect(() => pickInputModel(configuration(''), [])).toThrow(/No models found/);
  });
});
