import { randomUUID } from 'node:crypto';
import fs from 'fs';
import path from 'path';
import prisma from '../../config/database';
import { projectCheckpointBranchService } from '../../services/lifecycle/project-checkpoint-branch.service';
import { projectCheckpointService } from '../../services/lifecycle/project-checkpoint.service';

// The regular Jest configuration maps database imports to a mock. This suite
// uses the migrated PostgreSQL test database explicitly supplied by CI.
jest.mock('../../config/database', () => {
  const { PrismaClient } = jest.requireActual('@prisma/client');
  return { __esModule: true, default: new PrismaClient({ datasourceUrl: process.env.LIFECYCLE_TEST_DATABASE_URL }) };
});

const describeWithDatabase = process.env.LIFECYCLE_TEST_DATABASE_URL ? describe : describe.skip;

// Example files are read at run time: the backend image has no frontend/ folder.
const readExample = (name: string): any => JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../../../frontend/src/examples/data', name), 'utf8')
);

describeWithDatabase('Checkpoint workflows on PostgreSQL', () => {
  const owners = [randomUUID(), randomUUID()];
  const projects: string[] = [];

  beforeAll(async () => {
    await prisma.user.createMany({
      data: owners.map(id => ({ id, email: `${id}@checkpoint.test`, password: 'unused-fixture-password' })),
    });
  });

  afterAll(async () => {
    try {
      await prisma.metamodel.deleteMany({ where: { projectId: { in: projects } } });
      await prisma.studioProject.deleteMany({ where: { id: { in: projects } } });
      await prisma.user.deleteMany({ where: { id: { in: owners } } });
    } finally {
      await prisma.$disconnect();
    }
  });

  async function makeProject(name: string) {
    const project = await prisma.studioProject.create({ data: { name, ownerId: owners[0] } });
    projects.push(project.id);
    return project.id;
  }

  function makePackage(projectId: string, name: string) {
    return prisma.ePackage.create({
      data: { name, nsPrefix: 'fixture', nsURI: `urn:fixture:${randomUUID()}`, userId: owners[0], projectId },
    });
  }

  async function makeMetamodel(projectId: string) {
    const ePackage = await makePackage(projectId, 'Core package');
    return prisma.metamodel.create({
      data: {
        name: 'Warehouse DSL', prefix: 'warehouse', uri: 'urn:warehouse', conformsToId: ePackage.id,
        projectId, userId: owners[0],
      },
    });
  }

  it('rejects stale previews and preserves a restorable copy of the exact replaced graph', async () => {
    const projectId = await makeProject('Approved layout');
    const baselinePackage = await makePackage(projectId, 'Baseline package');
    const baseline = await projectCheckpointService.create(projectId, owners[0]);
    await prisma.studioProject.update({ where: { id: projectId }, data: { name: 'Draft layout' } });
    await prisma.ePackage.update({ where: { id: baselinePackage.id }, data: { name: 'Draft package' } });
    const laterPackage = await makePackage(projectId, 'Added after baseline');
    const membership = await prisma.projectMembership.create({
      data: { projectId, userId: owners[1], role: 'MODELER' },
    });

    const stale = await projectCheckpointService.previewRestore(projectId, baseline.id);
    expect(stale.currentProject.name).toBe('Draft layout');
    expect(stale.targetProject.name).toBe('Approved layout');
    expect(stale.diff.changed).toEqual([{ type: 'epackage', id: baselinePackage.id, name: baselinePackage.name }]);
    expect(stale.diff.removed).toEqual([{ type: 'epackage', id: laterPackage.id, name: laterPackage.name }]);
    await prisma.ePackage.update({ where: { id: laterPackage.id }, data: { name: 'Latest work' } });

    await expect(projectCheckpointService.restoreWithRecovery(
      projectId, baseline.id, baseline.contentHash, stale.diff.fromHash, owners[0]
    )).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('changed after the preview') });
    expect(await prisma.projectCheckpoint.count({ where: { projectId } })).toBe(1);

    const current = await projectCheckpointService.previewRestore(projectId, baseline.id);
    const result = await projectCheckpointService.restoreWithRecovery(
      projectId, baseline.id, current.diff.toHash, current.diff.fromHash, owners[0]
    );
    expect(result.contentHash).toBe(baseline.contentHash);
    expect(result.recoveryCheckpoint).toMatchObject({ sequence: 2, contentHash: current.diff.fromHash });
    expect((await projectCheckpointService.buildManifest(projectId)).contentHash).toBe(baseline.contentHash);
    expect(await prisma.ePackage.findUnique({ where: { id: laterPackage.id } })).toBeNull();
    expect(await prisma.projectMembership.findUnique({ where: { id: membership.id } })).toMatchObject({ role: 'MODELER' });

    const recovery = await projectCheckpointService.previewRestore(projectId, result.recoveryCheckpoint.id);
    await projectCheckpointService.restoreWithRecovery(
      projectId, result.recoveryCheckpoint.id, recovery.diff.toHash, recovery.diff.fromHash, owners[0]
    );
    expect((await projectCheckpointService.buildManifest(projectId)).contentHash).toBe(current.diff.fromHash);
    expect(await prisma.ePackage.findUnique({ where: { id: laterPackage.id } })).toMatchObject({ name: 'Latest work' });
  });

  it('gives the classes of a checkpoint from before the Placement setting their placement on restore and fork', async () => {
    const declared = readExample('smart-warehouse-metamodel.json');
    const example = readExample('smart-warehouse-model.json');
    const projectId = await makeProject('Warehouse before placement');
    const ePackage = await makePackage(projectId, 'Core package');
    const metamodel = await prisma.metamodel.create({
      data: {
        name: declared.name, prefix: declared.prefix, uri: declared.uri, conformsToId: ePackage.id, projectId, userId: owners[0],
        classes: declared.classes.map(({ placement, ...metaClass }: any) => metaClass),
        spatialRules: declared.spatialRules,
      },
    });
    await prisma.model.create({
      data: {
        name: example.name, metamodelId: metamodel.id, conformsToId: metamodel.id, projectId, userId: owners[0],
        elements: example.elements, connections: example.connections,
      },
    });
    const beforePlacement = await projectCheckpointService.create(projectId, owners[0]);
    await prisma.metamodel.update({ where: { id: metamodel.id }, data: { name: 'Renamed later' } });
    const expected = declared.classes.map((metaClass: any) => [metaClass.name, metaClass.placement ?? 'none']);
    const placements = async (id: string) => ((await prisma.metamodel.findUniqueOrThrow({ where: { id } })).classes as any[])
      .map(metaClass => [metaClass.name, metaClass.placement]);

    const review = await projectCheckpointService.previewRestore(projectId, beforePlacement.id);
    expect(review.diff.toHash).toBe(beforePlacement.contentHash);
    const result = await projectCheckpointService.restoreWithRecovery(
      projectId, beforePlacement.id, review.diff.toHash, review.diff.fromHash, owners[0]
    );

    expect(await placements(metamodel.id)).toEqual(expected);
    expect(expected.filter(([, placement]: string[]) => placement === '3d')).toHaveLength(10);
    expect((await projectCheckpointService.buildManifest(projectId)).contentHash).toBe(result.contentHash);
    await expect(projectCheckpointService.restoreWithRecovery(
      projectId, beforePlacement.id, beforePlacement.contentHash, result.contentHash, owners[0]
    )).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('already matches') });

    const fork = await projectCheckpointService.fork(projectId, beforePlacement.id, 'Forked warehouse', beforePlacement.contentHash, owners[0]);
    projects.push(fork.projectId);
    const forked = await prisma.metamodel.findFirstOrThrow({ where: { projectId: fork.projectId } });
    expect(await placements(forked.id)).toEqual(expected);
  });

  it('moves the placement of a checkpoint from before the placement field into it, and its old views to version 2, on restore and fork', async () => {
    const metamodelData = readExample('smart-warehouse-metamodel.json');
    const example = readExample('smart-warehouse-model.json');
    const robot = example.elements.find((element: any) => element.style.name === 'Mobile Robot Resource');
    const legacy = (element: any) => {
      const { placement, presentation, ...rest } = element;
      if (!placement) return element;
      return {
        ...rest,
        presentation: {
          ...presentation,
          ...(placement.position && { position3D: placement.position }),
          ...(placement.size && {
            size3D: { widthMm: placement.size.extentXMm, heightMm: placement.size.extentYMm, depthMm: placement.size.extentZMm },
          }),
          ...(placement.rotationZ !== undefined && { rotationZ: placement.rotationZ }),
        },
      };
    };
    const projectId = await makeProject('Warehouse before the placement field');
    const ePackage = await makePackage(projectId, 'Core package');
    const metamodel = await prisma.metamodel.create({
      data: {
        name: metamodelData.name, prefix: metamodelData.prefix, uri: metamodelData.uri, conformsToId: ePackage.id,
        projectId, userId: owners[0], classes: metamodelData.classes, spatialRules: metamodelData.spatialRules,
      },
    });
    const model = await prisma.model.create({
      data: {
        name: example.name, metamodelId: metamodel.id, conformsToId: metamodel.id, projectId, userId: owners[0],
        elements: example.elements.map(legacy), connections: example.connections,
      },
    });
    const view = await prisma.diagram.create({
      data: {
        name: 'Old robot view', modelId: model.id, projectId, userId: owners[0], schemaVersion: 1, includedElementIds: [],
        elements: [
          { id: 'robot-node', type: 'node', modelElementId: robot.modelElementId, x: 1, y: 2, width: 3, height: 4,
            style: { linkedModelElementId: robot.id, position3D: { x: 0, y: 0, z: 0 } } },
          { id: 'robot-edge', type: 'edge', sourceId: 'robot-node', targetId: 'robot-node', style: {} },
        ],
      },
    });
    const beforeField = await projectCheckpointService.create(projectId, owners[0]);
    await prisma.model.update({ where: { id: model.id }, data: { name: 'Renamed later' } });

    const review = await projectCheckpointService.previewRestore(projectId, beforeField.id);
    await projectCheckpointService.restoreWithRecovery(projectId, beforeField.id, review.diff.toHash, review.diff.fromHash, owners[0]);

    const expectRestored = async (modelId: string, viewId: string) => {
      const elements = (await prisma.model.findUniqueOrThrow({ where: { id: modelId } })).elements as any[];
      expect(elements.map(element => element.placement)).toEqual(example.elements.map((element: any) => element.placement));
      expect(elements.filter(element => ['position3D', 'size3D', 'rotationZ'].some(field => field in (element.presentation || {}))))
        .toEqual([]);
      expect(await prisma.diagram.findUniqueOrThrow({ where: { id: viewId } })).toMatchObject({
        elements: [],
        includedElementIds: [robot.id],
        schemaVersion: 2,
        migrationWarnings: ['Edges left out: 1. The view now shows the links of the model.'],
      });
    };
    await expectRestored(model.id, view.id);

    const fork = await projectCheckpointService.fork(projectId, beforeField.id, 'Forked warehouse', beforeField.contentHash, owners[0]);
    projects.push(fork.projectId);
    const forkedModel = await prisma.model.findFirstOrThrow({ where: { projectId: fork.projectId } });
    const forkedView = await prisma.diagram.findFirstOrThrow({ where: { projectId: fork.projectId } });
    await expectRestored(forkedModel.id, forkedView.id);
  });

  it('rolls back the recovery checkpoint and local writes when an artifact ID belongs to another project', async () => {
    const projectId = await makeProject('Source project');
    const otherProjectId = await makeProject('Separate project');
    const packageRow = await makePackage(projectId, 'Original package');
    const baseline = await projectCheckpointService.create(projectId, owners[0]);
    await prisma.ePackage.update({
      where: { id: packageRow.id }, data: { projectId: otherProjectId, name: 'Other project package' },
    });
    await makePackage(projectId, 'Current local package');
    await prisma.studioProject.update({ where: { id: projectId }, data: { name: 'Current project name' } });

    const review = await projectCheckpointService.previewRestore(projectId, baseline.id);
    await expect(projectCheckpointService.restoreWithRecovery(
      projectId, baseline.id, review.diff.toHash, review.diff.fromHash, owners[0]
    )).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('conflicts with this restore') });

    expect(await prisma.ePackage.findUnique({ where: { id: packageRow.id } })).toMatchObject({
      projectId: otherProjectId, name: 'Other project package',
    });
    expect((await projectCheckpointService.buildManifest(projectId)).contentHash).toBe(review.diff.fromHash);
    expect(await prisma.projectCheckpoint.count({ where: { projectId } })).toBe(1);
  });

  it('forks all nine artifact kinds from the saved checkpoint and isolates the new project', async () => {
    const projectId = await makeProject('Warehouse');
    await prisma.projectMembership.create({ data: { projectId, userId: owners[1], role: 'MODELER' } });
    const metamodel = await makeMetamodel(projectId);
    const bytes = Buffer.from([0, 88, 255, 91]);
    const file = await prisma.storedFile.create({
      data: {
        projectId, userId: owners[1], filename: 'rack.glb', mimetype: 'model/gltf-binary',
        type: 'model', size: bytes.length, data: bytes,
      },
    });
    const viewpointId = randomUUID();
    const viewpoint = await prisma.viewpoint.create({
      data: {
        id: viewpointId, name: 'Operations', projectId, userId: owners[0], metamodelId: metamodel.id,
        representationDescriptions: [{
          id: 'floor-diagram', viewpointId,
          concreteSyntaxByMetaClassId: { rack: { three_d: { modelFileId: file.id } } },
        }],
      },
    });
    const model = await prisma.model.create({
      data: {
        name: 'Approved floor', projectId, userId: owners[1], metamodelId: metamodel.id, conformsToId: metamodel.id,
        elements: [{
          id: 'rack-01', modelElementId: 'rack', references: {},
          style: { label: file.id },
          presentation: { appearance: { modelFileId: file.id } },
          placement: { position: { x: 1, y: 2, z: 3 } },
        }],
      },
    });
    const view = await prisma.diagram.create({
      data: {
        name: 'Floor plan', projectId, userId: owners[0], modelId: model.id, viewpointId,
        representationDescriptionId: 'floor-diagram', includedElementIds: ['rack-01'],
      },
    });
    await prisma.transformationRule.create({
      data: {
        projectId, userId: owners[1], name: 'Assign dock', diagramId: view.id,
        lhs: { id: 'lhs', diagramId: view.id, elements: [] }, rhs: { id: 'rhs', elements: [] },
      },
    });
    await prisma.codeGenerationProject.create({
      data: {
        projectId, userId: owners[0], name: 'Generate JSON', targetMetamodelId: metamodel.id,
        templates: [{ id: 'json', targetMetamodelId: metamodel.id, templateContent: model.id }],
        files: [{ path: 'brain.py', content: 'x' }],
      },
    });
    await prisma.testCase.create({
      data: {
        projectId, userId: owners[1], name: 'Verify rack', type: 'attribute',
        targetMetaClassId: 'rack', targetMetaClassName: 'Rack', modelId: model.id,
      },
    });
    await prisma.sharedResource.create({
      data: {
        resourceType: 'MODEL', resourceId: model.id, permission: 'VIEWER', ownerId: owners[0], sharedWithId: owners[1],
      },
    });
    const saved = await projectCheckpointService.create(projectId, owners[0]);
    await prisma.pipelineRun.create({
      data: { projectId, name: 'Source run', definition: {}, createdById: owners[0], sourceCheckpointId: saved.id },
    });
    await prisma.model.update({ where: { id: model.id }, data: { name: 'Uncheckpointed draft' } });

    const fork = await projectCheckpointService.fork(projectId, saved.id, 'Warehouse experiment', saved.contentHash, owners[0]);
    projects.push(fork.projectId);
    expect(fork.projectId).not.toBe(projectId);
    const baseline = await projectCheckpointService.get(fork.projectId, fork.checkpointId);
    const copied = await projectCheckpointService.buildManifest(fork.projectId);
    expect(baseline).toMatchObject({ sequence: 1, tag: 'fork-base', contentHash: copied.contentHash });
    expect(copied.project.name).toBe('Warehouse experiment');
    expect(copied.artifacts).toHaveLength(9);

    const byType = Object.fromEntries(copied.artifacts.map(artifact => [artifact.type, artifact]));
    for (const artifact of saved.manifest!.artifacts) {
      expect(byType[artifact.type].id).not.toBe(artifact.id);
      expect(byType[artifact.type].data.userId).toBe(owners[0]);
    }
    expect(byType.metamodel.data.conformsToId).toBe(byType.epackage.id);
    expect(byType.viewpoint.data).toMatchObject({
      metamodelId: byType.metamodel.id,
      representationDescriptions: [{
        id: 'floor-diagram', viewpointId: byType.viewpoint.id,
        concreteSyntaxByMetaClassId: { rack: { three_d: { modelFileId: byType.file.id } } },
      }],
    });
    expect(byType.generator.data.files).toEqual([{ path: 'brain.py', content: 'x' }]);
    expect(byType.model.data).toMatchObject({
      name: 'Approved floor', metamodelId: byType.metamodel.id, conformsToId: byType.metamodel.id,
      elements: [{
        id: 'rack-01', style: { label: file.id },
        presentation: { appearance: { modelFileId: byType.file.id } },
        placement: { position: { x: 1, y: 2, z: 3 } },
      }],
    });
    expect(byType.view.data).toMatchObject({
      modelId: byType.model.id, viewpointId: byType.viewpoint.id, includedElementIds: ['rack-01'],
      representationDescriptionId: 'floor-diagram',
    });
    expect(byType.transformation.data).toMatchObject({ diagramId: byType.view.id, lhs: { diagramId: byType.view.id } });
    expect(byType.generator.data).toMatchObject({
      targetMetamodelId: byType.metamodel.id, templates: [{ targetMetamodelId: byType.metamodel.id, templateContent: model.id }],
    });
    expect(byType.test.data.modelId).toBe(byType.model.id);
    expect(byType.file.data.dataBase64).toBe(bytes.toString('base64'));
    expect(await prisma.projectMembership.findMany({ where: { projectId: fork.projectId } }))
      .toEqual([expect.objectContaining({ userId: owners[0], role: 'OWNER' })]);
    expect(await prisma.sharedResource.count({ where: { resourceId: byType.model.id } })).toBe(0);
    expect(await prisma.pipelineRun.count({ where: { projectId: fork.projectId } })).toBe(0);
    expect(await prisma.projectWorkspace.findUnique({ where: { projectId: fork.projectId } }))
      .toMatchObject({ checkpointId: fork.checkpointId });
    expect(await prisma.viewpoint.findUnique({ where: { id: viewpoint.id } })).toMatchObject({ projectId });
    await prisma.model.update({ where: { id: byType.model.id }, data: { name: 'Fork edit' } });
    expect(await prisma.model.findUnique({ where: { id: model.id } })).toMatchObject({ name: 'Uncheckpointed draft' });

    await expect(projectCheckpointService.fork(
      fork.projectId, saved.id, 'Foreign checkpoint', saved.contentHash, owners[0]
    )).rejects.toMatchObject({ statusCode: 404 });
  });

  it('rolls back the project when copied artifacts collide under the new owner', async () => {
    const projectId = await makeProject('Legacy workspace');
    const metamodel = await makeMetamodel(projectId);
    await prisma.viewpoint.createMany({
      data: owners.map(userId => ({ projectId, userId, metamodelId: metamodel.id, name: 'Duplicate viewpoint' })),
    });
    const checkpoint = await projectCheckpointService.create(projectId, owners[0]);
    const name = `Failed fork ${projectId}`;

    await expect(projectCheckpointService.fork(
      projectId, checkpoint.id, name, checkpoint.contentHash, owners[0]
    )).rejects.toMatchObject({ code: 'P2002' });
    expect(await prisma.studioProject.count({ where: { name } })).toBe(0);
    expect(await prisma.viewpoint.count({ where: { projectId } })).toBe(2);
  });

  it('commits a single new checkpoint when concurrent saves address the same branch revision', async () => {
    const projectId = await makeProject('Branch workspace');
    const pkg = await makePackage(projectId, 'Approved design');
    const base = await projectCheckpointService.create(projectId, owners[0], { tag: 'approved' });
    const branch = await projectCheckpointBranchService.create(projectId, base.id, 'Experiment', owners[0]);
    expect(branch).toMatchObject({
      baseCheckpoint: { id: base.id, sequence: 1, tag: 'approved' },
      headCheckpoint: { id: base.id, sequence: 1 },
      revision: 1,
    });
    await prisma.ePackage.update({ where: { id: pkg.id }, data: { name: 'Experiment design' } });

    const results = await Promise.allSettled([
      projectCheckpointBranchService.save(projectId, branch.id, branch.revision, owners[0], 'First experiment'),
      projectCheckpointBranchService.save(projectId, branch.id, branch.revision, owners[0], 'Second experiment'),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toMatchObject([{ reason: { statusCode: 409 } }]);
    const [current] = await projectCheckpointBranchService.list(projectId);
    expect(current).toMatchObject({ id: branch.id, revision: 2, baseCheckpoint: { id: base.id }, headCheckpoint: { sequence: 2 } });
    const checkpoints = await projectCheckpointService.list(projectId);
    expect(checkpoints.map(checkpoint => checkpoint.id)).toEqual([current.headCheckpoint.id, base.id]);
    const comparison = await projectCheckpointService.diff(projectId, base.id, current.headCheckpoint.id);
    expect(comparison.changed).toEqual([{ type: 'epackage', id: pkg.id, name: 'Experiment design' }]);
  });

  it('isolates branch names per project and prevents cross-project heads at the database boundary', async () => {
    const project = await makeProject('Local branch project');
    const other = await makeProject('Other branch project');
    const local = await projectCheckpointService.create(project, owners[0]);
    const foreign = await projectCheckpointService.create(other, owners[0]);
    const branch = await projectCheckpointBranchService.create(project, local.id, 'Testing', owners[0]);

    await expect(projectCheckpointBranchService.create(
      project, local.id, 'Testing', owners[0]
    )).rejects.toMatchObject({ statusCode: 409 });
    await expect(projectCheckpointBranchService.create(
      project, foreign.id, 'Foreign base', owners[0]
    )).rejects.toMatchObject({ statusCode: 404 });
    await expect(projectCheckpointBranchService.save(
      other, branch.id, branch.revision, owners[0]
    )).rejects.toMatchObject({ statusCode: 404 });
    await expect(prisma.projectCheckpointBranch.update({
      where: { id: branch.id }, data: { headCheckpointId: foreign.id },
    })).rejects.toMatchObject({ code: 'P2003' });
    await expect(projectCheckpointBranchService.create(
      other, foreign.id, 'Testing', owners[0]
    )).resolves.toMatchObject({ name: 'Testing', headCheckpoint: { id: foreign.id } });
    expect(await projectCheckpointBranchService.list(project)).toEqual([branch]);
  });

  it('previews the immutable heads against an explicit base, even after the live project changes', async () => {
    const projectId = await makeProject('Merge review');
    const rack = await makePackage(projectId, 'Rack');
    const dock = await makePackage(projectId, 'Dock');
    const base = await projectCheckpointService.create(projectId, owners[0]);
    await prisma.ePackage.update({ where: { id: rack.id }, data: { name: 'Revised rack' } });
    const source = await projectCheckpointService.create(projectId, owners[0]);
    await prisma.ePackage.update({ where: { id: rack.id }, data: { name: rack.name } });
    await prisma.ePackage.update({ where: { id: dock.id }, data: { name: 'Revised dock' } });
    const target = await projectCheckpointService.create(projectId, owners[0]);
    await prisma.ePackage.update({ where: { id: dock.id }, data: { name: 'Unsaved to History' } });

    const result = await projectCheckpointService.previewMerge(projectId, base.id, source.id, target.id);
    expect(result).toMatchObject({
      base: { id: base.id }, source: { id: source.id }, target: { id: target.id },
      projectChanges: [], missingDependencies: [],
    });
    expect(result.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: rack.id, name: expect.any(String), disposition: 'source', source: { kind: 'changed', name: 'Revised rack' } }),
      expect.objectContaining({ id: dock.id, name: 'Revised dock', disposition: 'target' }),
    ]));
    expect(await projectCheckpointService.list(projectId)).toHaveLength(3);
    expect(await prisma.ePackage.findUnique({ where: { id: dock.id } })).toMatchObject({ name: 'Unsaved to History' });
    await expect(projectCheckpointService.previewMerge(
      projectId, target.id, source.id, target.id
    )).rejects.toMatchObject({ statusCode: 400 });
    const other = await makeProject('Other merge project');
    const foreign = await projectCheckpointService.create(other, owners[0]);
    await expect(projectCheckpointService.previewMerge(
      projectId, base.id, source.id, foreign.id
    )).rejects.toMatchObject({ statusCode: 404 });
  });

  it('saves a clean merge with two parents and reuses the source head as the next common base', async () => {
    const projectId = await makeProject('Merge workspace');
    const rack = await makePackage(projectId, 'Rack');
    const dock = await makePackage(projectId, 'Dock');
    const base = await projectCheckpointService.create(projectId, owners[0]);
    const source = await projectCheckpointBranchService.create(projectId, base.id, 'Experiment', owners[0]);
    const target = await projectCheckpointBranchService.create(projectId, base.id, 'Review', owners[0]);
    await prisma.ePackage.update({ where: { id: rack.id }, data: { name: 'Revised rack' } });
    const incoming = await projectCheckpointBranchService.save(projectId, source.id, source.revision, owners[0]);
    await projectCheckpointService.restore(projectId, base.id, base.contentHash);
    await prisma.ePackage.update({ where: { id: dock.id }, data: { name: 'Revised dock' } });
    const destination = await projectCheckpointBranchService.save(projectId, target.id, target.revision, owners[0]);
    const preview = await projectCheckpointService.previewMerge(
      projectId, base.id, incoming.headCheckpoint.id, destination.headCheckpoint.id
    );
    expect(preview.merge?.contentHash).toMatch(/^sha256:/);
    const request = {
      sourceBranchId: source.id, baseCheckpointId: base.id, sourceCheckpointId: incoming.headCheckpoint.id,
      targetCheckpointId: destination.headCheckpoint.id, confirmContentHash: preview.merge!.contentHash!,
    };
    await expect(projectCheckpointBranchService.applyMerge(
      projectId, target.id, { ...request, confirmContentHash: base.contentHash }, owners[0]
    )).rejects.toMatchObject({ statusCode: 409 });
    await expect(projectCheckpointBranchService.applyMerge(
      projectId, target.id, { ...request, sourceCheckpointId: base.id }, owners[0]
    )).rejects.toMatchObject({ statusCode: 409 });
    expect(await prisma.projectCheckpoint.count({ where: { projectId } })).toBe(3);

    const merged = await projectCheckpointBranchService.applyMerge(projectId, target.id, request, owners[0]);
    expect(merged).toMatchObject({ id: target.id, revision: destination.revision + 1 });
    expect(await prisma.projectCheckpointParent.findMany({ where: { projectId, checkpointId: merged.headCheckpoint.id } }))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ parentCheckpointId: incoming.headCheckpoint.id }),
        expect.objectContaining({ parentCheckpointId: destination.headCheckpoint.id }),
      ]));
    expect((await projectCheckpointService.buildManifest(projectId)).artifacts.find(row => row.id === rack.id)?.name).toBe('Rack');
    const checkpoint = await projectCheckpointService.get(projectId, merged.headCheckpoint.id);
    expect(checkpoint.contentHash).toBe(request.confirmContentHash);
    expect(checkpoint.manifest?.artifacts.map(row => row.name).sort()).toEqual(['Revised dock', 'Revised rack']);
    await expect(projectCheckpointBranchService.applyMerge(projectId, target.id, request, owners[0]))
      .rejects.toMatchObject({ statusCode: 409 });
    const repeated = await projectCheckpointService.previewMerge(projectId, base.id, incoming.headCheckpoint.id, checkpoint.id);
    expect(repeated.merge?.blocker).toMatch(/already includes/);
    await expect(projectCheckpointBranchService.save(projectId, target.id, merged.revision, owners[0]))
      .rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining(`Restore checkpoint #${checkpoint.sequence}`) });

    await projectCheckpointService.restore(projectId, checkpoint.id, checkpoint.contentHash);
    expect((await projectCheckpointService.buildManifest(projectId)).contentHash).toBe(checkpoint.contentHash);
    await expect(projectCheckpointBranchService.save(projectId, target.id, merged.revision, owners[0]))
      .resolves.toMatchObject({ revision: merged.revision + 1 });
    const sourceHead = await projectCheckpointService.get(projectId, incoming.headCheckpoint.id);
    await projectCheckpointService.restore(projectId, sourceHead.id, sourceHead.contentHash);
    await prisma.ePackage.update({ where: { id: rack.id }, data: { name: 'Reverted rack' } });
    const next = await projectCheckpointBranchService.save(projectId, source.id, incoming.revision, owners[0]);
    const later = await projectCheckpointService.previewMerge(projectId, base.id, next.headCheckpoint.id, checkpoint.id);
    expect(later.merge?.recommendedBase?.id).toBe(incoming.headCheckpoint.id);
  });

  it('saves to a branch only when the workspace includes the branch head', async () => {
    const projectId = await makeProject('Workspace lineage');
    const rack = await makePackage(projectId, 'Rack');
    const base = await projectCheckpointService.create(projectId, owners[0]);
    const branch = await projectCheckpointBranchService.create(projectId, base.id, 'Layout', owners[0]);
    await prisma.ePackage.update({ where: { id: rack.id }, data: { name: 'Wide rack' } });
    const snapshot = await projectCheckpointService.create(projectId, owners[0], { message: 'Side snapshot' });
    const saved = await projectCheckpointBranchService.save(projectId, branch.id, branch.revision, owners[0]);
    expect(await prisma.projectCheckpointParent.findMany({
      where: { projectId }, select: { checkpointId: true, parentCheckpointId: true },
    })).toEqual(expect.arrayContaining([
      { checkpointId: snapshot.id, parentCheckpointId: base.id },
      { checkpointId: saved.headCheckpoint.id, parentCheckpointId: snapshot.id },
    ]));

    const refused = { statusCode: 409, message: expect.stringContaining(`Restore checkpoint #${saved.headCheckpoint.sequence}`) };
    await projectCheckpointService.restore(projectId, base.id, base.contentHash);
    await expect(projectCheckpointBranchService.save(projectId, branch.id, saved.revision, owners[0])).rejects.toMatchObject(refused);
    await prisma.projectWorkspace.delete({ where: { projectId } });
    await expect(projectCheckpointBranchService.save(projectId, branch.id, saved.revision, owners[0])).rejects.toMatchObject(refused);
    expect(await prisma.projectCheckpoint.count({ where: { projectId } })).toBe(3);

    const head = await projectCheckpointService.get(projectId, saved.headCheckpoint.id);
    await projectCheckpointService.restore(projectId, head.id, head.contentHash);
    await expect(projectCheckpointBranchService.save(projectId, branch.id, saved.revision, owners[0]))
      .resolves.toMatchObject({ revision: saved.revision + 1 });
  });

  it('saves a merge with a chosen version for each conflict and restores the result', async () => {
    const projectId = await makeProject('Conflict workspace');
    const metamodel = await makeMetamodel(projectId);
    const floor = await prisma.model.create({
      data: { name: 'Floor', projectId, userId: owners[0], metamodelId: metamodel.id, conformsToId: metamodel.id },
    });
    await prisma.testCase.create({
      data: {
        projectId, userId: owners[0], name: 'Floor check', type: 'attribute',
        targetMetaClassId: 'rack', targetMetaClassName: 'Rack', modelId: floor.id,
      },
    });
    const base = await projectCheckpointService.create(projectId, owners[0]);
    const source = await projectCheckpointBranchService.create(projectId, base.id, 'Cleanup', owners[0]);
    const target = await projectCheckpointBranchService.create(projectId, base.id, 'Layout', owners[0]);
    await prisma.model.delete({ where: { id: floor.id } });
    await prisma.studioProject.update({ where: { id: projectId }, data: { name: 'Cleanup name' } });
    const incoming = await projectCheckpointBranchService.save(projectId, source.id, source.revision, owners[0]);
    await projectCheckpointService.restore(projectId, base.id, base.contentHash);
    await prisma.model.update({ where: { id: floor.id }, data: { name: 'Revised floor' } });
    const plan = await prisma.diagram.create({ data: { name: 'Floor plan', projectId, userId: owners[0], modelId: floor.id } });
    await prisma.studioProject.update({ where: { id: projectId }, data: { name: 'Layout name' } });
    const destination = await projectCheckpointBranchService.save(projectId, target.id, target.revision, owners[0]);
    const heads = [projectId, base.id, incoming.headCheckpoint.id, destination.headCheckpoint.id] as const;

    const open = await projectCheckpointService.previewMerge(...heads);
    expect(open.changes).toEqual(expect.arrayContaining([expect.objectContaining({
      id: floor.id, disposition: 'conflict', source: { kind: 'removed', name: 'Floor' }, target: { kind: 'changed', name: 'Revised floor' },
    })]));
    expect(open.projectChanges).toMatchObject([{ field: 'name', disposition: 'conflict' }]);
    expect(open.merge?.blocker).toMatch(/Choose the source or target version/);

    const keepName = { field: 'name' as const, keep: 'target' as const };
    const removal = await projectCheckpointService.previewMerge(...heads, {
      artifacts: [{ type: 'model', id: floor.id, keep: 'source' }], project: [keepName],
    });
    expect(removal.missingDependencies).toEqual([{
      artifact: { type: 'view', id: plan.id, name: 'Floor plan' }, dependency: { type: 'model', id: floor.id, name: 'Floor' },
    }]);
    expect(removal.merge).toEqual({ blocker: 'Missing dependencies prevent saving this merge.' });

    const resolutions = { artifacts: [{ type: 'model' as const, id: floor.id, keep: 'target' as const }], project: [keepName] };
    const resolved = await projectCheckpointService.previewMerge(...heads, resolutions);
    expect(resolved.merge?.contentHash).toMatch(/^sha256:/);
    await expect(projectCheckpointService.previewMerge(...heads, {
      ...resolutions, artifacts: [...resolutions.artifacts, { type: 'view', id: plan.id, keep: 'source' }],
    })).rejects.toMatchObject({ statusCode: 400 });

    const request = {
      sourceBranchId: source.id, baseCheckpointId: base.id, sourceCheckpointId: incoming.headCheckpoint.id,
      targetCheckpointId: destination.headCheckpoint.id, confirmContentHash: resolved.merge!.contentHash!, resolutions,
    };
    await expect(projectCheckpointBranchService.applyMerge(projectId, target.id, { ...request, resolutions: undefined }, owners[0]))
      .rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('Choose the source or target version') });
    await expect(projectCheckpointBranchService.applyMerge(projectId, target.id, {
      ...request, resolutions: { ...resolutions, project: [{ field: 'name', keep: 'source' }] },
    }, owners[0])).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('no longer matches the preview') });

    const merged = await projectCheckpointBranchService.applyMerge(projectId, target.id, request, owners[0]);
    const checkpoint = await projectCheckpointService.get(projectId, merged.headCheckpoint.id);
    expect(checkpoint.message).toContain('Kept 0 source and 2 target versions of conflicting edits.');
    expect(checkpoint.manifest?.project.name).toBe('Layout name');
    expect(checkpoint.manifest?.artifacts.find(artifact => artifact.type === 'test')?.dependencies)
      .toEqual([{ type: 'model', id: floor.id }]);
    expect((await prisma.projectCheckpointParent.findMany({ where: { projectId, checkpointId: checkpoint.id } }))
      .map(edge => edge.parentCheckpointId).sort()).toEqual([incoming.headCheckpoint.id, destination.headCheckpoint.id].sort());

    await projectCheckpointService.restore(projectId, checkpoint.id, checkpoint.contentHash);
    expect((await projectCheckpointService.buildManifest(projectId)).contentHash).toBe(checkpoint.contentHash);
    expect(await prisma.model.findUnique({ where: { id: floor.id } })).toMatchObject({ name: 'Revised floor' });
  });
});
