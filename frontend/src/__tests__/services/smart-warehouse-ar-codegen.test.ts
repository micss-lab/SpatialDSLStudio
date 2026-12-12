/**
 * The Smart Warehouse AR configuration generated in the browser: settings,
 * packed .usdz and .glb outputs, and template options kept through import.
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
import { CodeGenerationProject } from '../../models/types';
import { codegenHandlebarsService } from '../../services/codegeneration/codegen-handlebars.service';
import { codegenModelGenerationService } from '../../services/codegeneration/codegen-model-generation.service';
import { codegenProjectCrudService } from '../../services/codegeneration/codegen-project-crud.service';
import { base64Decode, utf8Decode } from '../../services/codegeneration/packaging/bytes';
import { readUsdz, USDZ_ALIGNMENT } from '../../services/codegeneration/packaging/usdz';

const repoRoot = path.resolve(process.cwd(), '..');
const arProjectJson = JSON.parse(fs.readFileSync(
  path.join(repoRoot, 'examples/codegen-projects/smart-warehouse-ar-project.json'), 'utf8'
));
const readLibrary = async (relativePath: string) => {
  const file = path.join(repoRoot, 'examples/omniverse-assets', relativePath);
  return fs.existsSync(file) ? new Uint8Array(fs.readFileSync(file)) : undefined;
};

let project: CodeGenerationProject;

beforeAll(() => codegenHandlebarsService.registerAllHelpers());

beforeEach(() => {
  codegenProjectCrudService.clearProjects();
  project = codegenProjectCrudService.importProject(arProjectJson);
});

describe('Smart Warehouse AR generation in the browser', () => {
  it('ships the same configuration in the starter and in examples/codegen-projects', () => {
    expect(require('../../examples/data/smart-warehouse-ar-project.json')).toEqual(arProjectJson);
  });

  it('keeps the AR template settings and packed formats through import', () => {
    const arTemplate = project.templates.find(template => template.outputPattern === 'warehouse_ar.usda')!;
    expect(arTemplate.settings).toEqual({ scale: '0.01' });
    expect(arTemplate.packages).toEqual(['usdz', 'glb']);
    expect(project.templates.filter(template => template.packages)).toHaveLength(1);
  });

  it('writes the layers, the AR scene, and aligned .usdz and binary glTF files', async () => {
    const { files } = await codegenModelGenerationService.generateProjectCodeFromModel(
      smartWarehouseModel.id, project.id, readLibrary
    );

    expect(files.slice(0, 5).map(file => [file.filename, file.kind || 'text'])).toEqual([
      ['warehouse_layout.usda', 'text'],
      ['warehouse_assets.usda', 'text'],
      ['warehouse_ar.usda', 'text'],
      ['warehouse_ar.usdz', 'packed'],
      ['warehouse_ar.glb', 'packed'],
    ]);
    expect(files.slice(5).map(file => file.filename)).toContain('omniverse-assets/asset-manifest.json');
    expect(files[2].content).toContain('double3 xformOp:scale = (0.01, 0.01, 0.01)');
    const stored = readUsdz(base64Decode(files[3].content));
    expect(stored.map(entry => entry.path)).toEqual(files[3].entries);
    expect(stored.map(entry => entry.path)).toContain('omniverse-assets/warehouse-kit/no_go_area.usda');
    expect(stored[0].path).toBe('warehouse_ar.usda');
    expect(utf8Decode(stored[0].data)).toBe(files[2].content);
    stored.forEach(entry => expect(entry.dataOffset % USDZ_ALIGNMENT).toBe(0));
    const glb = base64Decode(files[4].content);
    expect(utf8Decode(glb.subarray(0, 4))).toBe('glTF');
    const jsonLength = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true);
    const scene = JSON.parse(utf8Decode(glb.subarray(20, 20 + jsonLength)));
    expect(scene.nodes).toContainEqual(expect.objectContaining({ name: 'Closed_Inspection_Area_0' }));
    expect(scene.materials).toContainEqual(expect.objectContaining({
      alphaMode: 'BLEND',
      pbrMetallicRoughness: expect.objectContaining({ baseColorFactor: [0.85, 0.04, 0.04, 0.5] }),
    }));
  });

  it('rejects the run when a template fails', async () => {
    const template = project.templates[0];
    template.templateContent = '{{#if missing}}';
    await expect(codegenModelGenerationService.generateProjectCodeFromModel(smartWarehouseModel.id, project.id, readLibrary))
      .rejects.toThrow(`Template ${template.name}:`);
  });

  it('names the template when Studio\'s 3D model library cannot be read', async () => {
    const failing = async () => {
      throw new Error('Could not load omniverse-assets/warehouse-kit/dock.usda from Studio\'s 3D model library: Download failed: 503');
    };

    await expect(codegenModelGenerationService.generateProjectCodeFromModel(smartWarehouseModel.id, project.id, failing))
      .rejects.toThrow('Template Generate AR Scene: Could not load omniverse-assets/warehouse-kit/dock.usda');
  });

  it('refuses imported templates with unknown packed formats or setting names', () => {
    const withTemplate = (changes: Record<string, unknown>) => ({
      ...arProjectJson,
      id: undefined,
      templates: [{ ...arProjectJson.templates[2], id: undefined, ...changes }],
    });

    expect(() => codegenProjectCrudService.importProject(withTemplate({ packages: ['zip'] })))
      .toThrow('packages must list usdz or glb');
    expect(() => codegenProjectCrudService.importProject(withTemplate({ settings: { '1scale': '0.01' } })))
      .toThrow('settings must map names');
    expect(() => codegenProjectCrudService.importProject(withTemplate({ settings: { scale: 0.01 } })))
      .toThrow('settings must map names');
  });
});
