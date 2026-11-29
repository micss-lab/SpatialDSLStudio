import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { ApiError } from '../../middleware/errorHandler';
import { ProjectCheckpointBranch } from '../../../../shared/types';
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
          select: { name: true, revision: true },
        });
        if (!branch) throw new ApiError(404, 'Branch not found');
        if (branch.revision !== expectedRevision) {
          throw new ApiError(409, 'The branch head changed. Refresh branches and review it before saving.');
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

  private async requireActiveProject(tx: Prisma.TransactionClient, projectId: string): Promise<void> {
    const project = await tx.studioProject.findUnique({ where: { id: projectId }, select: { status: true } });
    if (!project) throw new ApiError(404, 'Project not found');
    if (project.status !== 'ACTIVE') throw new ApiError(409, 'This project is archived and is read-only');
  }
}

export const projectCheckpointBranchService = new ProjectCheckpointBranchService();
