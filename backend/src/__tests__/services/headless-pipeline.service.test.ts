import { mockReset } from 'jest-mock-extended';
import { prismaMock } from '../helpers/prisma.mock';
import { headlessPipelineService } from '../../services/pipeline/headless-pipeline.service';
import { projectCheckpointService } from '../../services/lifecycle/project-checkpoint.service';

const projectId = 'project-uuid-1';
const userId = 'user-uuid-1';

const metamodelRow = {
  id: 'metamodel-uuid-1',
  projectId,
  name: 'Robot DSL',
  description: null,
  eClass: null,
  uri: 'urn:robot',
  prefix: 'robot',
  conformsToId: 'package-uuid-1',
  classes: [{
    id: 'robot-class', name: 'Robot', eClass: '', abstract: false, superTypes: [],
    attributes: [{
      id: 'name-attribute', name: 'name', eClass: '', type: 'string', required: true, many: false,
    }],
    references: [],
  }],
  enums: [],
  constraints: [],
};

const validModelRow = {
  id: 'model-uuid-1',
  projectId,
  name: 'Fleet',
  description: null,
  metamodelId: metamodelRow.id,
  conformsToId: metamodelRow.id,
  elements: [{
    id: 'robot-1', modelElementId: 'robot-class', style: { name: 'Alpha' }, references: {},
  }],
  connections: [],
};

beforeEach(() => {
  mockReset(prismaMock);
  jest.restoreAllMocks();
  prismaMock.model.findFirst.mockResolvedValue(validModelRow as any);
  prismaMock.metamodel.findFirst.mockResolvedValue(metamodelRow as any);
  jest.spyOn(projectCheckpointService, 'create').mockResolvedValue({
    id: 'checkpoint-uuid-1',
    projectId,
    sequence: 1,
    contentHash: 'sha256:source-checkpoint',
    createdById: userId,
    createdAt: '2026-07-23T12:00:00.000Z',
  });
  let runNumber = 0;
  (prismaMock.pipelineRun.create as any).mockImplementation(async ({ data }: any) => ({
    id: `run-${++runNumber}`,
    ...data,
    result: null,
    contentHash: null,
    failureMessage: null,
    createdAt: new Date('2026-07-23T12:00:00.000Z'),
    completedAt: null,
  }));
});

describe('HeadlessPipelineService', () => {
  it('queries only the project’s input summaries and enabled transformation rules', async () => {
    const models = [{ id: validModelRow.id, name: validModelRow.name, conformsToId: metamodelRow.id }];
    const generators = [{ id: 'generator-1', name: 'Fleet JSON', targetMetamodelId: metamodelRow.id }];
    const transformationRules = [{ id: 'rule-1', name: 'Assign dock' }];
    prismaMock.model.findMany.mockResolvedValue(models as any);
    prismaMock.codeGenerationProject.findMany.mockResolvedValue(generators as any);
    prismaMock.transformationRule.findMany.mockResolvedValue(transformationRules as any);

    await expect(headlessPipelineService.listInputs(projectId)).resolves.toEqual({ models, generators, transformationRules });
    const orderBy = [{ name: 'asc' }, { id: 'asc' }];
    expect(prismaMock.model.findMany).toHaveBeenCalledWith({
      where: { projectId }, select: { id: true, name: true, conformsToId: true }, orderBy,
    });
    expect(prismaMock.codeGenerationProject.findMany).toHaveBeenCalledWith({
      where: { projectId }, select: { id: true, name: true, targetMetamodelId: true }, orderBy,
    });
    expect(prismaMock.transformationRule.findMany).toHaveBeenCalledWith({
      where: { projectId, enabled: true }, select: { id: true, name: true }, orderBy,
    });
  });

  it('retains a source checkpoint and produces a reproducible result hash', async () => {
    const definition = {
      name: 'Validate fleet',
      steps: [{ id: 'validate', kind: 'validate-model' as const, modelId: validModelRow.id }],
    };

    const first = await headlessPipelineService.run(projectId, definition, userId);
    const second = await headlessPipelineService.run(projectId, definition, userId);

    expect(first.status).toBe('SUCCEEDED');
    expect(first.sourceCheckpointId).toBe('checkpoint-uuid-1');
    expect(second.contentHash).toBe(first.contentHash);
    expect(first.results).toEqual([expect.objectContaining({
      stepId: 'validate', status: 'SUCCEEDED', output: { valid: true, issues: [] },
    })]);
    expect(prismaMock.pipelineRun.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'SUCCEEDED', contentHash: first.contentHash }),
    }));
  });

  it('generates packed AR files from Studio\'s 3D model library in a generate step', async () => {
    prismaMock.codeGenerationProject.findFirst.mockResolvedValue({
      id: 'generator-1',
      projectId,
      name: 'Fleet AR',
      targetMetamodelId: metamodelRow.id,
      templates: [{
        id: 'template-1',
        name: 'Fleet scene',
        language: 'plaintext',
        targetMetamodelId: metamodelRow.id,
        outputPattern: 'fleet.usda',
        settings: { scale: '0.01' },
        packages: ['usdz', 'glb'],
        templateContent: [
          '#usda 1.0',
          '(\n    defaultPrim = "World"\n    metersPerUnit = 1\n    upAxis = "Z"\n)',
          'def Xform "World"\n{',
          '    double3 xformOp:scale = ({{settings.scale}}, {{settings.scale}}, {{settings.scale}})',
          '    uniform token[] xformOpOrder = ["xformOp:scale"]',
          '{{#each Robot}}    def Xform "{{usdIdentifier name}}" (\n        prepend references = @omniverse-assets/warehouse-kit/dock.usda@\n    )\n    {\n    }\n{{/each}}',
          '}',
        ].join('\n'),
      }],
    } as any);
    const definition = {
      name: 'Fleet AR',
      steps: [{ id: 'ar', kind: 'generate' as const, modelId: validModelRow.id, codegenProjectId: 'generator-1' }],
    };

    const run = await headlessPipelineService.run(projectId, definition, userId);
    const files = run.results[0].output!.files;

    expect(run.status).toBe('SUCCEEDED');
    expect(files.map((file: any) => [file.filename, file.kind])).toEqual([
      ['fleet.usda', undefined],
      ['fleet.usdz', 'packed'],
      ['fleet.glb', 'packed'],
      ['omniverse-assets/asset-manifest.json', undefined],
      ['omniverse-assets/warehouse-kit/dock.usda', undefined],
    ]);
    expect(files[1].entries).toEqual(['fleet.usda', 'omniverse-assets/warehouse-kit/dock.usda']);
    expect((await headlessPipelineService.run(projectId, definition, userId)).contentHash).toBe(run.contentHash);
  });

  it('stops at a failed validation and retains its issues', async () => {
    prismaMock.model.findFirst.mockResolvedValue({
      ...validModelRow,
      elements: [{
        id: 'robot-1', modelElementId: 'robot-class', style: { name: 42 }, references: {},
      }],
    } as any);
    const run = await headlessPipelineService.run(projectId, {
      name: 'Fail fast',
      steps: [
        { id: 'validate', kind: 'validate-model', modelId: validModelRow.id },
        { id: 'never-run', kind: 'run-tests', modelId: validModelRow.id },
      ],
    }, userId);

    expect(run.status).toBe('FAILED');
    expect(run.failureMessage).toBe('Model validation failed');
    expect(run.results).toHaveLength(1);
    expect(run.results[0]).toEqual(expect.objectContaining({
      stepId: 'validate', status: 'FAILED', error: 'Model validation failed',
    }));
    expect(run.results[0].output).toEqual(expect.objectContaining({ valid: false }));
  });
});

