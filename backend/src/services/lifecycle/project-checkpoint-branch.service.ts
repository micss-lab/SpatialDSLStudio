import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { ApiError } from '../../middleware/errorHandler';
import { ApplyCheckpointMergeRequest, ProjectCheckpointBranch } from '../../../../shared/types';
import { projectCheckpointService } from './project-checkpoint.service';

const checkpointSelection = { id: true, sequence: true, tag: true } as const;
const branchSelection = {
  id: true,
  name: true,
  revision: true,
  baseCheckpoint: { select: checkpointSelection },
  headCheckpoint: { select: checkpointSelection },
} as const;

type BranchRow = Prisma.ProjectCheckpointBranchGetPayload<{ select: typeof branchSelection }>;

const summary = (row: BranchRow): ProjectCheckpointBranch => ({
  id: row.id,
  name: row.name,
  revision: row.revision,
  baseCheckpoint: { ...row.baseCheckpoint, tag: row.baseCheckpoint.tag ?? undefined },
  headCheckpoint: { ...row.headCheckpoint, tag: row.headCheckpoint.tag ?? undefined },
});

const transaction = {
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
  timeout: 45000,
} as const;

class ProjectCheckpointBranchService {
  async list(projectId: string): Promise<ProjectCheckpointBranch[]> {
    const rows = await prisma.projectCheckpointBranch.findMany({
      where: { projectId }, orderBy: { name: 'asc' }, select: branchSelection,
    });
    return rows.map(summary);
  }

  async create(projectId: string, baseCheckpointId: string, name: string, userId: string): Promise<ProjectCheckpointBranch> {
    const branchName = name.trim();
    if (!branchName) throw new ApiError(400, 'Branch name is required');
    try {
      const branch = await prisma.$transaction(async tx => {
        await this.requireActiveProject(tx, projectId);
        const base = await tx.projectCheckpoint.findUnique({
          where: { projectId_id: { projectId, id: baseCheckpointId } }, select: { id: true },
        });
        if (!base) throw new ApiError(404, 'Checkpoint not found');

        return tx.projectCheckpointBranch.create({
          data: { name: branchName, projectId, baseCheckpointId, headCheckpointId: baseCheckpointId, createdById: userId },
          select: branchSelection,
        });
      }, transaction);
      return summary(branch);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ApiError(409, 'A branch with this name already exists in this project.');
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        throw new ApiError(409, 'Project history changed while creating the branch. Refresh branches and try again.');
      }
      throw error;
    }
  }

  async save(
    projectId: string,
    branchId: string,
    expectedRevision: number,
    userId: string,
    message?: string
  ): Promise<ProjectCheckpointBranch> {
    try {
      const saved = await prisma.$transaction(async tx => {
        await this.requireActiveProject(tx, projectId);
        const branch = await tx.projectCheckpointBranch.findUnique({
          where: { id: branchId, projectId },
          select: { name: true, revision: true, headCheckpointId: true, headCheckpoint: { select: { sequence: true } } },
        });
        if (!branch) throw new ApiError(404, 'Branch not found');
        if (branch.revision !== expectedRevision) {
          throw new ApiError(409, 'The branch head changed. Refresh branches and review it before saving.');
        }
        if (!(await projectCheckpointService.workspaceLineage(tx, projectId)).has(branch.headCheckpointId)) {
          const head = `checkpoint #${branch.headCheckpoint.sequence}`;
          throw new ApiError(409, `The workspace does not include the ${branch.name} head (${head}), so saving would drop its changes. Restore ${head} before saving to this branch.`);
        }

        const checkpoint = await projectCheckpointService.create(projectId, userId, {
          message: message?.trim() || `Saved to branch ${branch.name}`,
        }, tx);
        return tx.projectCheckpointBranch.update({
          where: { id: branchId, projectId, revision: expectedRevision },
          data: { headCheckpointId: checkpoint.id, revision: { increment: 1 } },
          select: branchSelection,
        });
      }, transaction);
      return summary(saved);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2025', 'P2034'].includes(error.code)) {
        throw new ApiError(409, 'Project history changed while saving. Refresh branches and review the head before saving again.');
      }
      throw error;
    }
  }

  async applyMerge(
    projectId: string, targetBranchId: string, review: ApplyCheckpointMergeRequest, userId: string
  ): Promise<ProjectCheckpointBranch> {
    if (targetBranchId === review.sourceBranchId) throw new ApiError(400, 'Select two different branches.');
    try {
      const saved = await prisma.$transaction(async tx => {
        await this.requireActiveProject(tx, projectId);
        const branches = await tx.projectCheckpointBranch.findMany({
          where: { projectId, id: { in: [targetBranchId, review.sourceBranchId] } },
          select: { id: true, name: true, revision: true, headCheckpointId: true },
        });
        const source = branches.find(branch => branch.id === review.sourceBranchId);
        const target = branches.find(branch => branch.id === targetBranchId);
        if (!source || !target) throw new ApiError(404, 'Branch not found');
        if (source.headCheckpointId !== review.sourceCheckpointId || target.headCheckpointId !== review.targetCheckpointId) {
          throw new ApiError(409, 'A branch head changed. Refresh branches and preview the merge again.');
        }

        const { preview, manifest } = await projectCheckpointService.prepareMerge(
          tx, projectId, review.baseCheckpointId, source.headCheckpointId, target.headCheckpointId, review.resolutions
        );
        if (!manifest) throw new ApiError(409, preview.merge?.blocker || 'This merge could not be saved.');
        if (manifest.contentHash !== review.confirmContentHash) {
          throw new ApiError(409, 'The merge no longer matches the preview. Preview it again.');
        }

        const resolved = [...preview.changes, ...preview.projectChanges].filter(change => change.resolution);
        const fromSource = resolved.filter(change => change.resolution === 'source').length;
        const choices = resolved.length
          ? ` Kept ${fromSource} source and ${resolved.length - fromSource} target versions of conflicting edits.`
          : '';
        const merged = await projectCheckpointService.saveCheckpoint(tx, manifest, userId, {
          message: `Merged ${source.name} (#${preview.source.sequence}) into ${target.name} (#${preview.target.sequence}) using checkpoint #${preview.base.sequence}.${choices}`,
        }, [target.headCheckpointId, source.headCheckpointId]);
        return tx.projectCheckpointBranch.update({
          where: { id: target.id, projectId, revision: target.revision },
          data: { headCheckpointId: merged.id, revision: { increment: 1 } },
          select: branchSelection,
        });
      }, transaction);
      return summary(saved);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2025', 'P2034'].includes(error.code)) {
        throw new ApiError(409, 'Project history changed while saving the merge. Refresh branches and preview it again.');
      }
      throw error;
    }
  }

  private async requireActiveProject(tx: Prisma.TransactionClient, projectId: string): Promise<void> {
    const project = await tx.studioProject.findUnique({ where: { id: projectId }, select: { status: true } });
    if (!project) throw new ApiError(404, 'Project not found');
    if (project.status !== 'ACTIVE') throw new ApiError(409, 'This project is archived and is read-only');
  }
}

export const projectCheckpointBranchService = new ProjectCheckpointBranchService();
