import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { ApiError } from '../../middleware';
import {
  CheckpointMergePreview,
  ProjectArtifactManifest,
  ProjectArtifactRef,
  ProjectArtifactSnapshot,
  ProjectArtifactType,
  ProjectCheckpoint,
  ProjectCheckpointDiff,
  ProjectCheckpointForkResult,
  ProjectCheckpointRestorePreview,
  ProjectCheckpointRestoreResult,
} from '../../../../shared/types';
import { contentHash } from './canonical';
import { ArtifactWrite, artifactsForFork } from './checkpoint-fork';
import {
  checkpointAncestors, compareCheckpointManifests, findMergeBase, mergeArtifactCollision,
} from './checkpoint-merge-preview';

const ARTIFACT_ORDER: ProjectArtifactType[] = [
  'epackage',
  'metamodel',
  'viewpoint',
  'model',
  'view',
  'transformation',
  'generator',
  'test',
  'file',
];

const artifactKey = (value: ProjectArtifactRef): string => `${value.type}:${value.id}`;
const groupArtifacts = (artifacts: ArtifactWrite[]): Map<ProjectArtifactType, ArtifactWrite[]> => {
  const groups = new Map<ProjectArtifactType, ArtifactWrite[]>(ARTIFACT_ORDER.map(type => [type, []]));
  artifacts.forEach(artifact => groups.get(artifact.type)?.push(artifact));
  return groups;
};
const nullableJson = (value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull => (
  value === null || value === undefined ? Prisma.JsonNull : value as Prisma.InputJsonValue
);

const nonEmptyArray = (value: unknown): unknown[] | undefined => (
  Array.isArray(value) && value.length > 0 ? value : undefined
);
const sortRefs = <T extends ProjectArtifactRef>(values: T[]): T[] => (
  [...values].sort((left, right) => artifactKey(left).localeCompare(artifactKey(right)))
);

function assembleManifest(
  projectId: string, project: ProjectArtifactManifest['project'], artifacts: ProjectArtifactSnapshot[]
): ProjectArtifactManifest {
  const ordered = [...artifacts].sort((left, right) => {
    const typeDelta = ARTIFACT_ORDER.indexOf(left.type) - ARTIFACT_ORDER.indexOf(right.type);
    return typeDelta || left.id.localeCompare(right.id);
  });
  const base = { schemaVersion: 1 as const, projectId, project, artifacts: ordered };
  return { ...base, contentHash: contentHash(base) };
}

const fileReferences = (value: unknown, knownFileIds: Set<string>): ProjectArtifactRef[] => {
  const found = new Set<string>();
  const visit = (candidate: unknown, key?: string): void => {
    if (Array.isArray(candidate)) {
      candidate.forEach(item => visit(item, key));
      return;
    }
    if (!candidate || typeof candidate !== 'object') {
      if (
        typeof candidate === 'string'
        && key?.toLowerCase().endsWith('fileid')
        && knownFileIds.has(candidate)
      ) {
        found.add(candidate);
      }
      return;
    }
    Object.entries(candidate as Record<string, unknown>).forEach(([childKey, child]) => (
      visit(child, childKey)
    ));
  };
  visit(value);
  return [...found].sort().map(id => ({ type: 'file', id }));
};

const checkpointFromRow = (row: any, includeManifest = false): ProjectCheckpoint => ({
  id: row.id,
  projectId: row.projectId,
  sequence: row.sequence,
  tag: row.tag || undefined,
  message: row.message || undefined,
  contentHash: row.contentHash,
  ...(includeManifest && { manifest: row.manifest as ProjectArtifactManifest }),
  createdById: row.createdById,
  createdAt: row.createdAt.toISOString(),
});

type SnapshotInput = Omit<ProjectArtifactSnapshot, 'contentHash'>;

class ProjectCheckpointService {
  async buildManifest(projectId: string, client: Prisma.TransactionClient = prisma): Promise<ProjectArtifactManifest> {
    const [
      project,
      ePackages,
      metamodels,
      viewpoints,
      models,
      diagrams,
      transformations,
      generators,
      tests,
      files,
    ] = await Promise.all([
      client.studioProject.findUnique({
        where: { id: projectId },
        select: { id: true, name: true, description: true },
      }),
      client.ePackage.findMany({ where: { projectId }, orderBy: { id: 'asc' } }),
      client.metamodel.findMany({ where: { projectId }, orderBy: { id: 'asc' } }),
      client.viewpoint.findMany({ where: { projectId }, orderBy: { id: 'asc' } }),
      client.model.findMany({ where: { projectId }, orderBy: { id: 'asc' } }),
      client.diagram.findMany({ where: { projectId }, orderBy: { id: 'asc' } }),
      client.transformationRule.findMany({ where: { projectId }, orderBy: { id: 'asc' } }),
      client.codeGenerationProject.findMany({ where: { projectId }, orderBy: { id: 'asc' } }),
      client.testCase.findMany({ where: { projectId }, orderBy: { id: 'asc' } }),
      client.storedFile.findMany({ where: { projectId }, orderBy: { id: 'asc' } }),
    ]);

    if (!project) throw new ApiError(404, 'Project not found');

    const rows = {
      ePackages: ePackages || [],
      metamodels: metamodels || [],
      viewpoints: viewpoints || [],
      models: models || [],
      diagrams: diagrams || [],
      transformations: transformations || [],
      generators: generators || [],
      tests: tests || [],
      files: files || [],
    };
    const ids = {
      epackage: new Set(rows.ePackages.map((row: any) => row.id)),
      metamodel: new Set(rows.metamodels.map((row: any) => row.id)),
      viewpoint: new Set(rows.viewpoints.map((row: any) => row.id)),
      model: new Set(rows.models.map((row: any) => row.id)),
      view: new Set(rows.diagrams.map((row: any) => row.id)),
      file: new Set(rows.files.map((row: any) => row.id)),
    };

    const requireDependency = (
      owner: ProjectArtifactRef,
      dependency: ProjectArtifactRef | undefined
    ): ProjectArtifactRef[] => {
      if (!dependency) return [];
      const known = ids[dependency.type as keyof typeof ids];
      if (known && !known.has(dependency.id)) {
        throw new ApiError(
          409,
          `${artifactKey(owner)} references ${artifactKey(dependency)} outside this project`
        );
      }
      return [dependency];
    };

    const inputs: SnapshotInput[] = [];
    const add = (
      type: ProjectArtifactType,
      row: any,
      data: Record<string, any>,
      dependencies: ProjectArtifactRef[] = []
    ): void => {
      const fileDeps = type === 'file' ? [] : fileReferences(data, ids.file);
      const unique = new Map<string, ProjectArtifactRef>();
      [...dependencies, ...fileDeps].forEach(dependency => unique.set(artifactKey(dependency), dependency));
      inputs.push({
        type,
        id: row.id,
        name: row.name || row.filename || row.id,
        data,
        dependencies: sortRefs([...unique.values()]),
      });
    };

    rows.ePackages.forEach((row: any) => add('epackage', row, {
      name: row.name,
      nsURI: row.nsURI,
      nsPrefix: row.nsPrefix,
      classes: row.classes,
      userId: row.userId,
    }));
    rows.metamodels.forEach((row: any) => add('metamodel', row, {
      name: row.name,
      description: row.description,
      uri: row.uri,
      prefix: row.prefix,
      eClass: row.eClass,
      classes: row.classes,
      enums: row.enums,
      constraints: row.constraints,
      // Omitted when empty so checkpoints taken before spatial rules existed
      // keep verifying against the same content hash.
      spatialRules: nonEmptyArray(row.spatialRules),
      conformsToId: row.conformsToId,
      userId: row.userId,
    }, requireDependency(
      { type: 'metamodel', id: row.id },
      row.conformsToId ? { type: 'epackage', id: row.conformsToId } : undefined
    )));
    rows.viewpoints.forEach((row: any) => add('viewpoint', row, {
      name: row.name,
      description: row.description,
      metamodelId: row.metamodelId,
      representationDescriptions: row.representationDescriptions,
      sharedConcreteSyntax: row.sharedConcreteSyntax,
      isDefault: row.isDefault,
      userId: row.userId,
    }, requireDependency(
      { type: 'viewpoint', id: row.id },
      { type: 'metamodel', id: row.metamodelId }
    )));
    rows.models.forEach((row: any) => add('model', row, {
      name: row.name,
      description: row.description,
      metamodelId: row.metamodelId,
      elements: row.elements,
      connections: row.connections,
      conformsToId: row.conformsToId,
      userId: row.userId,
    }, requireDependency(
      { type: 'model', id: row.id },
      { type: 'metamodel', id: row.conformsToId }
    )));
    rows.diagrams.forEach((row: any) => add('view', row, {
      name: row.name,
      description: row.description,
      modelId: row.modelId,
      elements: row.elements,
      viewpointId: row.viewpointId,
      representationDescriptionId: row.representationDescriptionId,
      includedElementIds: row.includedElementIds,
      schemaVersion: row.schemaVersion,
      migrationWarnings: row.migrationWarnings,
      gridSettings: row.gridSettings,
      userId: row.userId,
    }, [
      ...requireDependency({ type: 'view', id: row.id }, { type: 'model', id: row.modelId }),
      ...requireDependency(
        { type: 'view', id: row.id },
        row.viewpointId ? { type: 'viewpoint', id: row.viewpointId } : undefined
      ),
    ]));
    rows.transformations.forEach((row: any) => add('transformation', row, {
      name: row.name,
      description: row.description,
      priority: row.priority,
      enabled: row.enabled,
      lhs: row.lhs,
      rhs: row.rhs,
      nacs: row.nacs,
      conditions: row.conditions,
      diagramId: row.diagramId,
      userId: row.userId,
    }, requireDependency(
      { type: 'transformation', id: row.id },
      row.diagramId ? { type: 'view', id: row.diagramId } : undefined
    )));
    rows.generators.forEach((row: any) => add('generator', row, {
      name: row.name,
      description: row.description,
      isExample: row.isExample,
      targetMetamodelId: row.targetMetamodelId,
      templates: row.templates,
      userId: row.userId,
    }, requireDependency(
      { type: 'generator', id: row.id },
      row.targetMetamodelId ? { type: 'metamodel', id: row.targetMetamodelId } : undefined
    )));
    rows.tests.forEach((row: any) => {
      const target = row.modelId
        ? ids.model.has(row.modelId)
          ? { type: 'model' as const, id: row.modelId }
          : ids.metamodel.has(row.modelId)
            ? { type: 'metamodel' as const, id: row.modelId }
            : undefined
        : undefined;
      add('test', row, {
        name: row.name,
        description: row.description,
        type: row.type,
        targetMetaClassId: row.targetMetaClassId,
        targetMetaClassName: row.targetMetaClassName,
        targetProperty: row.targetProperty,
        status: row.status,
        errorMessage: row.errorMessage,
        constraintId: row.constraintId,
        constraintType: row.constraintType,
        originalInput: row.originalInput,
        expectedOutput: row.expectedOutput,
        actualOutput: row.actualOutput,
        testValues: row.testValues,
        modelId: row.modelId,
        userId: row.userId,
      }, target ? [target] : []);
    });
    rows.files.forEach((row: any) => add('file', row, {
      filename: row.filename,
      mimetype: row.mimetype,
      size: row.size,
      type: row.type,
      dataBase64: Buffer.from(row.data).toString('base64'),
      metadata: row.metadata,
      userId: row.userId,
    }));

    const artifacts = inputs.map(input => ({ ...input, contentHash: contentHash(input) }));
    return assembleManifest(projectId, {
      name: project.name, ...(project.description ? { description: project.description } : {}),
    }, artifacts);
  }

  async create(
    projectId: string,
    createdById: string,
    input: { tag?: string; message?: string } = {},
    client?: Prisma.TransactionClient
  ): Promise<ProjectCheckpoint> {
    if (!client) {
      try {
        return await prisma.$transaction(
          tx => this.create(projectId, createdById, input, tx),
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 45000 }
        );
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
          throw new ApiError(409, 'Project history changed while saving the checkpoint. Try again.');
        }
        throw error;
      }
    }
    const manifest = await this.buildManifest(projectId, client);
    return checkpointFromRow(await this.captureWorkspace(client, manifest, createdById, input), true);
  }

  async workspaceLineage(client: Prisma.TransactionClient, projectId: string): Promise<Set<string>> {
    const workspace = await client.projectWorkspace.findUnique({ where: { projectId }, select: { checkpointId: true } });
    if (!workspace) return new Set();
    const edges = await client.projectCheckpointParent.findMany({
      where: { projectId }, select: { checkpointId: true, parentCheckpointId: true },
    });
    return checkpointAncestors(edges, workspace.checkpointId);
  }

  private async captureWorkspace(
    client: Prisma.TransactionClient,
    manifest: ProjectArtifactManifest,
    createdById: string,
    input: { tag?: string; message?: string }
  ) {
    const { projectId } = manifest;
    const workspace = await client.projectWorkspace.findUnique({ where: { projectId }, select: { checkpointId: true } });
    const row = await this.saveCheckpoint(client, manifest, createdById, input, workspace ? [workspace.checkpointId] : []);
    await this.setWorkspaceCheckpoint(client, projectId, row.id);
    return row;
  }

  private async setWorkspaceCheckpoint(client: Prisma.TransactionClient, projectId: string, checkpointId: string) {
    await client.projectWorkspace.upsert({
      where: { projectId }, create: { projectId, checkpointId }, update: { checkpointId },
    });
  }

  async saveCheckpoint(
    client: Prisma.TransactionClient,
    manifest: ProjectArtifactManifest,
    createdById: string,
    input: { tag?: string; message?: string },
    parentIds: string[] = []
  ) {
    const { projectId } = manifest;
    const latest = await client.projectCheckpoint.findFirst({
      where: { projectId },
      orderBy: { sequence: 'desc' },
      select: { sequence: true },
    });
    const row = await client.projectCheckpoint.create({
      data: {
        projectId,
        sequence: (latest?.sequence || 0) + 1,
        tag: input.tag?.trim() || null,
        message: input.message?.trim() || null,
        manifest: manifest as any,
        contentHash: manifest.contentHash,
        createdById,
      },
    });
    if (parentIds.length) {
      await client.projectCheckpointParent.createMany({
        data: parentIds.map(parentCheckpointId => ({ projectId, checkpointId: row.id, parentCheckpointId })),
      });
    }
    return row;
  }

  async list(projectId: string): Promise<ProjectCheckpoint[]> {
    const rows = await prisma.projectCheckpoint.findMany({
      where: { projectId },
      orderBy: { sequence: 'desc' },
      select: {
        id: true, projectId: true, sequence: true, tag: true, message: true,
        contentHash: true, createdById: true, createdAt: true,
      },
    });
    return rows.map(row => checkpointFromRow(row));
  }

  async get(projectId: string, checkpointId: string, client: Prisma.TransactionClient = prisma): Promise<ProjectCheckpoint> {
    const row = await client.projectCheckpoint.findFirst({
      where: { id: checkpointId, projectId },
    });
    if (!row) throw new ApiError(404, 'Checkpoint not found');
    return checkpointFromRow(row, true);
  }

  diffManifests(
    from: ProjectArtifactManifest,
    to: ProjectArtifactManifest
  ): ProjectCheckpointDiff {
    const fromArtifacts = new Map(from.artifacts.map(item => [artifactKey(item), item]));
    const toArtifacts = new Map(to.artifacts.map(item => [artifactKey(item), item]));
    const added: ProjectCheckpointDiff['added'] = [];
    const removed: ProjectCheckpointDiff['removed'] = [];
    const changed: ProjectCheckpointDiff['changed'] = [];
    let unchanged = 0;

    toArtifacts.forEach((artifact, key) => {
      const previous = fromArtifacts.get(key);
      if (!previous) added.push({ type: artifact.type, id: artifact.id, name: artifact.name });
      else if (previous.contentHash !== artifact.contentHash) {
        changed.push({ type: artifact.type, id: artifact.id, name: artifact.name });
      } else unchanged += 1;
    });
    fromArtifacts.forEach((artifact, key) => {
      if (!toArtifacts.has(key)) removed.push({ type: artifact.type, id: artifact.id, name: artifact.name });
    });

    return {
      fromHash: from.contentHash,
      toHash: to.contentHash,
      added: sortRefs(added),
      removed: sortRefs(removed),
      changed: sortRefs(changed),
      unchanged,
    };
  }

  async diff(
    projectId: string,
    checkpointId: string,
    against?: string
  ): Promise<ProjectCheckpointDiff> {
    const from = (await this.get(projectId, checkpointId)).manifest!;
    const to = against && against !== 'current'
      ? (await this.get(projectId, against)).manifest!
      : await this.buildManifest(projectId);
    return this.diffManifests(from, to);
  }

  private verifyManifest(manifest: ProjectArtifactManifest, expectedHash: string): void {
    const artifacts = manifest.artifacts.map(({ contentHash: storedHash, ...input }) => {
      const actualHash = contentHash(input);
      if (actualHash !== storedHash) throw new ApiError(409, `Checkpoint artifact ${artifactKey(input)} failed integrity verification`);
      return { ...input, contentHash: storedHash };
    });
    const { contentHash: _storedRoot, ...base } = manifest;
    const actualRoot = contentHash({ ...base, artifacts });
    if (actualRoot !== expectedHash || manifest.contentHash !== expectedHash) {
      throw new ApiError(409, 'Checkpoint manifest failed integrity verification');
    }
  }

  private async getVerifiedCheckpoint(
    projectId: string, checkpointId: string, confirmContentHash?: string, client: Prisma.TransactionClient = prisma
  ) {
    const checkpoint = await this.get(projectId, checkpointId, client);
    if (confirmContentHash !== undefined && confirmContentHash !== checkpoint.contentHash) {
      throw new ApiError(400, 'confirmContentHash must match the checkpoint content hash');
    }
    const manifest = checkpoint.manifest!;
    if (manifest.projectId !== projectId) throw new ApiError(409, 'Checkpoint belongs to a different project');
    this.verifyManifest(manifest, checkpoint.contentHash);
    return { checkpoint, manifest };
  }

  async previewMerge(projectId: string, baseId: string, sourceId: string, targetId: string): Promise<CheckpointMergePreview> {
    return (await this.prepareMerge(prisma, projectId, baseId, sourceId, targetId)).preview;
  }

  async prepareMerge(
    client: Prisma.TransactionClient, projectId: string, baseId: string, sourceId: string, targetId: string
  ): Promise<{ preview: CheckpointMergePreview; manifest?: ProjectArtifactManifest }> {
    const verified = new Map(Array.from(new Set([baseId, sourceId, targetId])).map(id => [
      id, this.getVerifiedCheckpoint(projectId, id, undefined, client),
    ]));
    const [base, source, target] = await Promise.all([verified.get(baseId)!, verified.get(sourceId)!, verified.get(targetId)!]);
    if (base.checkpoint.sequence > Math.min(source.checkpoint.sequence, target.checkpoint.sequence)) {
      throw new ApiError(400, 'The base checkpoint must be at or before both branch heads.');
    }
    const ref = ({ id, sequence, tag }: ProjectCheckpoint) => ({ id, sequence, tag });
    const { artifacts, ...report } = compareCheckpointManifests(base.manifest, source.manifest, target.manifest);
    const preview: CheckpointMergePreview = {
      base: ref(base.checkpoint),
      source: ref(source.checkpoint),
      target: ref(target.checkpoint),
      ...report,
    };
    const edges = await client.projectCheckpointParent.findMany({
      where: { projectId }, select: { checkpointId: true, parentCheckpointId: true },
    });
    const commonBase = findMergeBase(edges, sourceId, targetId);
    if (!commonBase) {
      preview.merge = { blocker: 'The recorded checkpoint history does not establish one common base for these heads.' };
      return { preview };
    }
    if (commonBase === sourceId) {
      preview.merge = { blocker: 'The target branch already includes the source checkpoint.' };
      return { preview };
    }
    if (commonBase !== baseId) {
      const recommended = await client.projectCheckpoint.findFirst({
        where: { projectId, id: commonBase }, select: { id: true, sequence: true },
      });
      preview.merge = { blocker: 'Preview using the common checkpoint recorded for these heads.', recommendedBase: recommended ?? undefined };
      return { preview };
    }
    const conflict = [...report.changes, ...report.projectChanges].some(change => change.disposition === 'conflict');
    const blocker = conflict ? 'Conflicting edits prevent saving this merge.'
      : report.missingDependencies.length ? 'Missing dependencies prevent saving this merge.'
        : mergeArtifactCollision(artifacts);
    if (blocker) {
      preview.merge = { blocker };
      return { preview };
    }

    const project = { ...target.manifest.project };
    for (const change of report.projectChanges.filter(item => item.disposition === 'source')) {
      if (change.source !== null) project[change.field] = change.source;
      else if (change.field === 'description') delete project.description;
    }
    const manifest = assembleManifest(projectId, project, artifacts);
    preview.merge = { contentHash: manifest.contentHash };
    return { preview, manifest };
  }

  async previewRestore(projectId: string, checkpointId: string): Promise<ProjectCheckpointRestorePreview> {
    const { manifest } = await this.getVerifiedCheckpoint(projectId, checkpointId);
    const current = await prisma.$transaction(
      tx => this.buildManifest(projectId, tx),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30000 }
    );
    return {
      diff: this.diffManifests(current, manifest),
      currentProject: current.project,
      targetProject: manifest.project,
    };
  }

  async fork(
    projectId: string,
    checkpointId: string,
    name: string,
    confirmContentHash: string,
    userId: string
  ): Promise<ProjectCheckpointForkResult> {
    const targetName = name.trim();
    if (!targetName) throw new ApiError(400, 'Project name is required');
    const { checkpoint, manifest } = await this.getVerifiedCheckpoint(projectId, checkpointId, confirmContentHash);
    const artifacts = groupArtifacts(artifactsForFork(manifest.artifacts, userId));

    return prisma.$transaction(async tx => {
      const project = await tx.studioProject.create({
        data: { name: targetName, description: manifest.project.description ?? null, ownerId: userId },
        select: { id: true },
      });
      await tx.projectMembership.create({
        data: { projectId: project.id, userId, role: 'OWNER' },
      });
      await this.writeArtifacts(tx, project.id, artifacts);
      const initial = await this.buildManifest(project.id, tx);
      const baseline = await this.captureWorkspace(tx, initial, userId, {
        tag: 'fork-base',
        message: `Forked from checkpoint #${checkpoint.sequence} of ${manifest.project.name}.`,
      });
      return { checkpointId: baseline.id, projectId: project.id };
    }, { timeout: 45000 });
  }

  async restore(
    projectId: string,
    checkpointId: string,
    confirmContentHash: string
  ): Promise<ProjectArtifactManifest> {
    const { manifest } = await this.applyRestore(projectId, checkpointId, confirmContentHash);
    return manifest;
  }

  async restoreWithRecovery(
    projectId: string,
    checkpointId: string,
    confirmContentHash: string,
    expectedCurrentHash: string,
    userId: string
  ): Promise<ProjectCheckpointRestoreResult> {
    const { manifest, recoveryCheckpoint } = await this.applyRestore(
      projectId, checkpointId, confirmContentHash, { expectedCurrentHash, userId }
    );
    return { contentHash: manifest.contentHash, recoveryCheckpoint: recoveryCheckpoint! };
  }

  private async applyRestore(
    projectId: string,
    checkpointId: string,
    confirmContentHash: string,
    recovery?: { expectedCurrentHash: string; userId: string }
  ): Promise<{ manifest: ProjectArtifactManifest; recoveryCheckpoint?: ProjectCheckpoint }> {
    const { checkpoint, manifest } = await this.getVerifiedCheckpoint(projectId, checkpointId, confirmContentHash);

    try {
      return await prisma.$transaction(async tx => {
        let recoveryCheckpoint: ProjectCheckpoint | undefined;
        if (recovery) {
          const current = await this.buildManifest(projectId, tx);
          if (current.contentHash !== recovery.expectedCurrentHash) {
            throw new ApiError(409, 'The project changed after the preview. Review the restore again.');
          }
          if (current.contentHash === manifest.contentHash) {
            throw new ApiError(409, 'The project already matches this checkpoint.');
          }
          const saved = await this.captureWorkspace(tx, current, recovery.userId, {
            message: `Recovery before restoring checkpoint #${checkpoint.sequence}`,
          });
          recoveryCheckpoint = checkpointFromRow(saved);
        }

        await this.writeRestoredGraph(tx, manifest);
        const restored = await this.buildManifest(projectId, tx);
        if (restored.contentHash !== checkpoint.contentHash) {
          throw new ApiError(409, 'The restored graph did not match the checkpoint. The restore was rolled back.');
        }
        await this.setWorkspaceCheckpoint(tx, projectId, checkpoint.id);
        return { manifest: restored, recoveryCheckpoint };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 45000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2034') {
          throw new ApiError(409, 'A concurrent change interrupted the restore. Review the restore again.');
        }
        if (error.code === 'P2002' || error.code === 'P2025') {
          throw new ApiError(409, 'An existing record conflicts with this restore. The restore was rolled back.');
        }
      }
      throw error;
    }
  }

  private async writeRestoredGraph(tx: Prisma.TransactionClient, manifest: ProjectArtifactManifest): Promise<void> {
    const { projectId } = manifest;
    const byType = groupArtifacts(manifest.artifacts);
    const missingFilter = (type: ProjectArtifactType): Record<string, any> => {
      const ids = (byType.get(type) || []).map(item => item.id);
      return ids.length > 0 ? { projectId, id: { notIn: ids } } : { projectId };
    };

    await tx.studioProject.update({
      where: { id: projectId, status: 'ACTIVE' },
      data: {
        name: manifest.project.name,
        description: manifest.project.description ?? null,
      },
    });

    await tx.diagram.deleteMany({ where: missingFilter('view') });
    await tx.testCase.deleteMany({ where: missingFilter('test') });
    await tx.transformationRule.deleteMany({ where: missingFilter('transformation') });
    await tx.codeGenerationProject.deleteMany({ where: missingFilter('generator') });
    await tx.viewpoint.deleteMany({ where: missingFilter('viewpoint') });
    await tx.model.deleteMany({ where: missingFilter('model') });
    await tx.metamodel.deleteMany({ where: missingFilter('metamodel') });
    await tx.ePackage.deleteMany({ where: missingFilter('epackage') });
    await tx.storedFile.deleteMany({ where: missingFilter('file') });
    await this.writeArtifacts(tx, projectId, byType);
  }

  private async writeArtifacts(
    tx: Prisma.TransactionClient,
    projectId: string,
    byType: Map<ProjectArtifactType, ArtifactWrite[]>
  ): Promise<void> {
    for (const artifact of byType.get('epackage') || []) {
      const data = artifact.data;
      const write = {
        name: data.name,
        nsURI: data.nsURI,
        nsPrefix: data.nsPrefix,
        classes: data.classes as any,
        userId: data.userId,
        projectId,
      };
      await tx.ePackage.upsert({
        where: { id: artifact.id, projectId },
        create: { id: artifact.id, ...write },
        update: write,
      });
    }
    for (const artifact of byType.get('metamodel') || []) {
      const data = artifact.data;
      const write = {
        name: data.name,
        description: data.description ?? null,
        uri: data.uri,
        prefix: data.prefix,
        eClass: data.eClass ?? null,
        classes: data.classes as any,
        enums: data.enums as any,
        constraints: data.constraints as any,
        spatialRules: (data.spatialRules ?? []) as any,
        conformsToId: data.conformsToId,
        userId: data.userId,
        projectId,
      };
      await tx.metamodel.upsert({ where: { id: artifact.id, projectId }, create: { id: artifact.id, ...write }, update: write });
    }
    for (const artifact of byType.get('viewpoint') || []) {
      const data = artifact.data;
      const write = {
        name: data.name,
        description: data.description ?? null,
        metamodelId: data.metamodelId,
        representationDescriptions: data.representationDescriptions as any,
        sharedConcreteSyntax: data.sharedConcreteSyntax as any,
        isDefault: data.isDefault,
        userId: data.userId,
        projectId,
      };
      await tx.viewpoint.upsert({ where: { id: artifact.id, projectId }, create: { id: artifact.id, ...write }, update: write });
    }
    for (const artifact of byType.get('model') || []) {
      const data = artifact.data;
      const write = {
        name: data.name,
        description: data.description ?? null,
        metamodelId: data.metamodelId,
        elements: data.elements as any,
        connections: data.connections as any,
        conformsToId: data.conformsToId,
        userId: data.userId,
        projectId,
      };
      await tx.model.upsert({ where: { id: artifact.id, projectId }, create: { id: artifact.id, ...write }, update: write });
    }
    for (const artifact of byType.get('view') || []) {
      const data = artifact.data;
      const write = {
        name: data.name,
        description: data.description ?? null,
        modelId: data.modelId,
        elements: data.elements as any,
        viewpointId: data.viewpointId ?? null,
        representationDescriptionId: data.representationDescriptionId ?? null,
        includedElementIds: data.includedElementIds as any,
        schemaVersion: data.schemaVersion,
        migrationWarnings: data.migrationWarnings as any,
        gridSettings: data.gridSettings as any,
        userId: data.userId,
        projectId,
      };
      await tx.diagram.upsert({ where: { id: artifact.id, projectId }, create: { id: artifact.id, ...write }, update: write });
    }
    for (const artifact of byType.get('transformation') || []) {
      const data = artifact.data;
      const write = {
        name: data.name,
        description: data.description ?? null,
        priority: data.priority,
        enabled: data.enabled,
        lhs: data.lhs as any,
        rhs: data.rhs as any,
        nacs: data.nacs as any,
        conditions: data.conditions as any,
        diagramId: data.diagramId ?? null,
        userId: data.userId,
        projectId,
      };
      await tx.transformationRule.upsert({ where: { id: artifact.id, projectId }, create: { id: artifact.id, ...write }, update: write });
    }
    for (const artifact of byType.get('generator') || []) {
      const data = artifact.data;
      const write = {
        name: data.name,
        description: data.description ?? null,
        isExample: data.isExample,
        targetMetamodelId: data.targetMetamodelId ?? null,
        templates: data.templates as any,
        userId: data.userId,
        projectId,
      };
      await tx.codeGenerationProject.upsert({ where: { id: artifact.id, projectId }, create: { id: artifact.id, ...write }, update: write });
    }
    for (const artifact of byType.get('test') || []) {
      const data = artifact.data;
      const write = {
        name: data.name,
        description: data.description ?? null,
        type: data.type,
        targetMetaClassId: data.targetMetaClassId,
        targetMetaClassName: data.targetMetaClassName,
        targetProperty: data.targetProperty ?? null,
        status: data.status,
        errorMessage: data.errorMessage ?? null,
        constraintId: data.constraintId ?? null,
        constraintType: data.constraintType ?? null,
        originalInput: nullableJson(data.originalInput),
        expectedOutput: nullableJson(data.expectedOutput),
        actualOutput: nullableJson(data.actualOutput),
        testValues: data.testValues as any,
        modelId: data.modelId ?? null,
        userId: data.userId,
        projectId,
      };
      await tx.testCase.upsert({ where: { id: artifact.id, projectId }, create: { id: artifact.id, ...write }, update: write });
    }
    for (const artifact of byType.get('file') || []) {
      const data = artifact.data;
      const write = {
        filename: data.filename,
        mimetype: data.mimetype,
        size: data.size,
        type: data.type,
        data: Buffer.from(data.dataBase64, 'base64'),
        metadata: data.metadata as any,
        userId: data.userId,
        projectId,
      };
      await tx.storedFile.upsert({ where: { id: artifact.id, projectId }, create: { id: artifact.id, ...write }, update: write });
    }
  }
}

export const projectCheckpointService = new ProjectCheckpointService();
