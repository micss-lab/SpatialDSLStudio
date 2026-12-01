import { prismaMock } from '../helpers/prisma.mock';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mockReset } from 'jest-mock-extended';
import { projectService } from '../../services/project.service';

const projectCheckpointServiceMock = {
  buildManifest: jest.fn(),
  list: jest.fn(),
  create: jest.fn(),
  get: jest.fn(),
  diff: jest.fn(),
  previewMerge: jest.fn(),
  previewRestore: jest.fn(),
  restoreWithRecovery: jest.fn(),
  fork: jest.fn(),
  restore: jest.fn(),
};
const projectCheckpointBranchServiceMock = { list: jest.fn(), create: jest.fn(), save: jest.fn(), applyMerge: jest.fn() };
jest.mock('../../services', () => ({
  projectCheckpointService: projectCheckpointServiceMock,
  projectCheckpointBranchService: projectCheckpointBranchServiceMock,
}));

import lifecycleRouter from '../../routes/lifecycle.routes';
import { errorHandler } from '../../middleware/errorHandler';

const JWT_SECRET = process.env.JWT_SECRET!;
const projectId = 'ba1c2d3e-4f56-4789-8abc-def012345678';
const checkpointId = 'c1d2e3f4-5678-49ab-8cde-f01234567890';

const makeToken = (): string => jwt.sign(
  { userId: 'user-uuid-1', email: 'designer@example.com', role: 'DSL_DESIGNER' },
  JWT_SECRET,
  { expiresIn: '1h' }
);

/**
 * Mounts the router with a fixed project context so the tests exercise the
 * route contract and its capability guards rather than membership lookup,
 * which `projectScope.test.ts` already covers.
 */
const buildApp = (role: 'OWNER' | 'DSL_DESIGNER' | 'MODELER' | 'VIEWER' = 'OWNER') => {
  const app = express();
  app.use(express.json());
  app.use((req: any, res: any, next: any) => {
    const header = req.headers.authorization;
    if (!header) return res.status(401).json({ error: 'Authorization header required' });
    try {
      req.user = jwt.verify(header.split(' ')[1], JWT_SECRET);
    } catch {
      return res.status(401).json({ error: 'Invalid token' });
    }
    req.projectContext = {
      projectId,
      role,
      capabilities: projectService.getCapabilities(role),
      isOwner: role === 'OWNER',
      isPlatformAdmin: false,
      status: 'ACTIVE',
    };
    next();
  });
  app.use('/api/projects/:projectId/lifecycle', lifecycleRouter);
  app.use(errorHandler);
  return app;
};

const manifest = {
  schemaVersion: 1 as const,
  projectId,
  project: { name: 'Warehouse' },
  artifacts: [],
  contentHash: 'sha256:abc',
};

beforeEach(() => {
  mockReset(prismaMock);
  jest.clearAllMocks();
});

describe('GET /api/projects/:projectId/lifecycle/graph', () => {
  it('returns the project artifact manifest', async () => {
    projectCheckpointServiceMock.buildManifest.mockResolvedValue(manifest);

    const res = await request(buildApp())
      .get(`/api/projects/${projectId}/lifecycle/graph`)
      .set('Authorization', `Bearer ${makeToken()}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: manifest });
    expect(projectCheckpointServiceMock.buildManifest).toHaveBeenCalledWith(projectId);
  });
});

describe('POST /api/projects/:projectId/lifecycle/checkpoints', () => {
  it('creates a checkpoint scoped to the request project and user', async () => {
    projectCheckpointServiceMock.create.mockResolvedValue({
      id: checkpointId,
      projectId,
      sequence: 1,
      tag: 'phase-11',
      contentHash: manifest.contentHash,
    });

    const res = await request(buildApp())
      .post(`/api/projects/${projectId}/lifecycle/checkpoints`)
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ tag: 'phase-11', message: 'Lifecycle checkpoint' });

    expect(res.status).toBe(201);
    expect(res.body.data.sequence).toBe(1);
    expect(projectCheckpointServiceMock.create).toHaveBeenCalledWith(
      projectId,
      'user-uuid-1',
      { tag: 'phase-11', message: 'Lifecycle checkpoint' }
    );
  });

  it('rejects a member without the checkpoint.create capability', async () => {
    const res = await request(buildApp('VIEWER'))
      .post(`/api/projects/${projectId}/lifecycle/checkpoints`)
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ tag: 'phase-11' });

    expect(res.status).toBe(403);
    expect(projectCheckpointServiceMock.create).not.toHaveBeenCalled();
  });

  it('rejects an over-long tag', async () => {
    const res = await request(buildApp())
      .post(`/api/projects/${projectId}/lifecycle/checkpoints`)
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ tag: 'x'.repeat(101) });

    expect(res.status).toBe(400);
    expect(projectCheckpointServiceMock.create).not.toHaveBeenCalled();
  });
});

describe('GET /api/projects/:projectId/lifecycle/checkpoints', () => {
  it('lists checkpoints for the project', async () => {
    projectCheckpointServiceMock.list.mockResolvedValue([{ id: checkpointId, sequence: 1 }]);

    const res = await request(buildApp('VIEWER'))
      .get(`/api/projects/${projectId}/lifecycle/checkpoints`)
      .set('Authorization', `Bearer ${makeToken()}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(projectCheckpointServiceMock.list).toHaveBeenCalledWith(projectId);
  });
});

describe('GET /api/projects/:projectId/lifecycle/checkpoints/:checkpointId/diff', () => {
  it('passes an explicit comparison target through', async () => {
    projectCheckpointServiceMock.diff.mockResolvedValue({
      fromHash: 'sha256:abc',
      toHash: 'sha256:def',
      added: [],
      removed: [],
      changed: [],
      unchanged: 3,
    });

    const res = await request(buildApp())
      .get(`/api/projects/${projectId}/lifecycle/checkpoints/${checkpointId}/diff`)
      .query({ against: 'current' })
      .set('Authorization', `Bearer ${makeToken()}`);

    expect(res.status).toBe(200);
    expect(res.body.data.unchanged).toBe(3);
    expect(projectCheckpointServiceMock.diff).toHaveBeenCalledWith(projectId, checkpointId, 'current');
  });

  it('rejects a non-UUID checkpoint ID', async () => {
    const res = await request(buildApp())
      .get(`/api/projects/${projectId}/lifecycle/checkpoints/not-a-uuid/diff`)
      .set('Authorization', `Bearer ${makeToken()}`);

    expect(res.status).toBe(400);
    expect(projectCheckpointServiceMock.diff).not.toHaveBeenCalled();
  });
});

describe('POST /api/projects/:projectId/lifecycle/checkpoints/:checkpointId/restore', () => {
  it('requires the caller to confirm the checkpoint content hash', async () => {
    const res = await request(buildApp())
      .post(`/api/projects/${projectId}/lifecycle/checkpoints/${checkpointId}/restore`)
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({});

    expect(res.status).toBe(400);
    expect(projectCheckpointServiceMock.restore).not.toHaveBeenCalled();
  });

  it('restores a confirmed checkpoint and returns the restored manifest', async () => {
    projectCheckpointServiceMock.restore.mockResolvedValue(manifest);

    const res = await request(buildApp())
      .post(`/api/projects/${projectId}/lifecycle/checkpoints/${checkpointId}/restore`)
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ confirmContentHash: manifest.contentHash });

    expect(res.status).toBe(200);
    expect(res.body.data.contentHash).toBe(manifest.contentHash);
    expect(projectCheckpointServiceMock.restore).toHaveBeenCalledWith(
      projectId,
      checkpointId,
      manifest.contentHash
    );
  });

  it('rejects a restore from a member without the checkpoint.restore capability', async () => {
    const res = await request(buildApp('MODELER'))
      .post(`/api/projects/${projectId}/lifecycle/checkpoints/${checkpointId}/restore`)
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ confirmContentHash: manifest.contentHash });

    expect(res.status).toBe(403);
    expect(projectCheckpointServiceMock.restore).not.toHaveBeenCalled();
  });

  it('surfaces a confirmation mismatch as a client error', async () => {
    const { ApiError } = jest.requireActual('../../middleware/errorHandler');
    projectCheckpointServiceMock.restore.mockRejectedValue(
      new ApiError(400, 'confirmContentHash must match the checkpoint content hash')
    );

    const res = await request(buildApp())
      .post(`/api/projects/${projectId}/lifecycle/checkpoints/${checkpointId}/restore`)
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ confirmContentHash: 'sha256:stale' });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('surfaces a failed manifest integrity check as a conflict', async () => {
    const { ApiError } = jest.requireActual('../../middleware/errorHandler');
    projectCheckpointServiceMock.restore.mockRejectedValue(
      new ApiError(409, 'Checkpoint manifest failed integrity verification')
    );

    const res = await request(buildApp())
      .post(`/api/projects/${projectId}/lifecycle/checkpoints/${checkpointId}/restore`)
      .set('Authorization', `Bearer ${makeToken()}`)
      .send({ confirmContentHash: manifest.contentHash });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
  });
});

describe('guided checkpoint restore', () => {
  const expectedCurrentHash = 'sha256:' + 'a'.repeat(64);
  const confirmContentHash = 'sha256:' + 'b'.repeat(64);
  const base = `/api/projects/${projectId}/lifecycle/checkpoints/${checkpointId}`;

  it('previews the restore for an owner and refuses it for a modeler', async () => {
    const preview = {
      diff: { fromHash: expectedCurrentHash, toHash: confirmContentHash, added: [], changed: [], removed: [], unchanged: 0 },
      currentProject: { name: 'Draft warehouse' },
      targetProject: { name: 'Warehouse baseline' },
    };
    projectCheckpointServiceMock.previewRestore.mockResolvedValue(preview);

    const unauthorized = await request(buildApp('MODELER'))
      .get(`${base}/restore-preview`).set('Authorization', `Bearer ${makeToken()}`);
    expect(unauthorized.status).toBe(403);
    expect(projectCheckpointServiceMock.previewRestore).not.toHaveBeenCalled();

    const response = await request(buildApp())
      .get(`${base}/restore-preview`).set('Authorization', `Bearer ${makeToken()}`);
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(preview);
    expect(projectCheckpointServiceMock.previewRestore).toHaveBeenCalledWith(projectId, checkpointId);
  });

  it('requires the reviewed live hash and owner access before restoring with recovery', async () => {
    const result = { contentHash: confirmContentHash, recoveryCheckpoint: { id: 'recovery-1' } };
    projectCheckpointServiceMock.restoreWithRecovery.mockResolvedValue(result);

    const missing = await request(buildApp()).post(`${base}/restore-with-recovery`)
      .set('Authorization', `Bearer ${makeToken()}`).send({ confirmContentHash });
    expect(missing.status).toBe(400);

    const unauthorized = await request(buildApp('MODELER')).post(`${base}/restore-with-recovery`)
      .set('Authorization', `Bearer ${makeToken()}`).send({ confirmContentHash, expectedCurrentHash });
    expect(unauthorized.status).toBe(403);
    expect(projectCheckpointServiceMock.restoreWithRecovery).not.toHaveBeenCalled();

    const response = await request(buildApp()).post(`${base}/restore-with-recovery`)
      .set('Authorization', `Bearer ${makeToken()}`).send({ confirmContentHash, expectedCurrentHash });
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(result);
    expect(projectCheckpointServiceMock.restoreWithRecovery).toHaveBeenCalledWith(
      projectId, checkpointId, confirmContentHash, expectedCurrentHash, 'user-uuid-1'
    );
  });
});

describe('POST /api/projects/:projectId/lifecycle/checkpoints/:checkpointId/fork', () => {
  const path = `/api/projects/${projectId}/lifecycle/checkpoints/${checkpointId}/fork`;
  const confirmContentHash = 'sha256:' + 'c'.repeat(64);
  const body = { name: 'Forked warehouse', confirmContentHash };

  it('creates a fork using the scoped source and authenticated owner', async () => {
    const result = { projectId: 'fork-project', checkpointId: 'fork-base' };
    projectCheckpointServiceMock.fork.mockResolvedValue(result);

    const response = await request(buildApp()).post(path)
      .set('Authorization', `Bearer ${makeToken()}`).send(body);

    expect(response.status).toBe(201);
    expect(response.body.data).toEqual(result);
    expect(projectCheckpointServiceMock.fork).toHaveBeenCalledWith(
      projectId, checkpointId, body.name, confirmContentHash, 'user-uuid-1'
    );
  });

  it('rejects non-owners and incomplete confirmation without creating a project', async () => {
    const unauthorized = await request(buildApp('MODELER')).post(path)
      .set('Authorization', `Bearer ${makeToken()}`).send(body);
    const invalid = await request(buildApp()).post(path)
      .set('Authorization', `Bearer ${makeToken()}`).send({ name: body.name });

    expect(unauthorized.status).toBe(403);
    expect(invalid.status).toBe(400);
    expect(projectCheckpointServiceMock.fork).not.toHaveBeenCalled();
  });
});

describe('checkpoint branch routes', () => {
  const base = `/api/projects/${projectId}/lifecycle/branches`;
  const branchId = '78e063f2-be74-47fc-9895-efb50c1f4fed';
  const checkpoint = { id: checkpointId, sequence: 1 };
  const branch = { id: branchId, name: 'Layout experiment', revision: 1, baseCheckpoint: checkpoint, headCheckpoint: checkpoint };

  it('lets a viewer list branch heads in the addressed project', async () => {
    projectCheckpointBranchServiceMock.list.mockResolvedValue([branch]);
    const res = await request(buildApp('VIEWER')).get(base).set('Authorization', `Bearer ${makeToken()}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([branch]);
    expect(projectCheckpointBranchServiceMock.list).toHaveBeenCalledWith(projectId);
  });

  it('lets a DSL designer start a branch from an addressed checkpoint', async () => {
    projectCheckpointBranchServiceMock.create.mockResolvedValue(branch);
    const res = await request(buildApp('DSL_DESIGNER')).post(base).set('Authorization', `Bearer ${makeToken()}`)
      .send({ name: ' Layout experiment ', baseCheckpointId: checkpointId });

    expect(res.status).toBe(201);
    expect(res.body.data).toEqual(branch);
    expect(projectCheckpointBranchServiceMock.create).toHaveBeenCalledWith(
      projectId, checkpointId, 'Layout experiment', 'user-uuid-1'
    );
  });

  it('requires checkpoint creation rights and a revision before saving a branch head', async () => {
    const unauthorized = await request(buildApp('VIEWER')).post(`${base}/${branchId}/checkpoints`)
      .set('Authorization', `Bearer ${makeToken()}`).send({ expectedRevision: 1 });
    const invalid = await request(buildApp()).post(`${base}/${branchId}/checkpoints`)
      .set('Authorization', `Bearer ${makeToken()}`).send({ message: 'Layout update' });
    expect(unauthorized.status).toBe(403);
    expect(invalid.status).toBe(400);
    expect(projectCheckpointBranchServiceMock.save).not.toHaveBeenCalled();

    const updated = { ...branch, revision: 2, headCheckpoint: { id: 'head-id', sequence: 2 } };
    projectCheckpointBranchServiceMock.save.mockResolvedValue(updated);
    const res = await request(buildApp()).post(`${base}/${branchId}/checkpoints`)
      .set('Authorization', `Bearer ${makeToken()}`).send({ expectedRevision: 1, message: 'Layout update' });

    expect(res.status).toBe(201);
    expect(res.body.data).toEqual(updated);
    expect(projectCheckpointBranchServiceMock.save).toHaveBeenCalledWith(
      projectId, branchId, 1, 'user-uuid-1', 'Layout update'
    );
  });
});

describe('POST /api/projects/:projectId/lifecycle/checkpoints/merge-preview', () => {
  const path = `/api/projects/${projectId}/lifecycle/checkpoints/merge-preview`;
  const source = '6df42649-db72-4e03-8cfb-4418b7b391e6';
  const target = '7b260fc4-1f63-430f-bf95-34da097418f8';
  const review = { baseCheckpointId: checkpointId, sourceCheckpointId: source, targetCheckpointId: target };
  const resolutions = {
    artifacts: [{ type: 'model', id: 'model-1', keep: 'source' }],
    project: [{ field: 'name', keep: 'target' }],
  };

  it('lets a project viewer preview the three scoped checkpoints with chosen conflict versions', async () => {
    const preview = { base: { id: checkpointId }, source: { id: source }, target: { id: target }, changes: [] };
    projectCheckpointServiceMock.previewMerge.mockResolvedValue(preview);
    const res = await request(buildApp('VIEWER')).post(path)
      .set('Authorization', `Bearer ${makeToken()}`).send({ ...review, resolutions });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(preview);
    expect(projectCheckpointServiceMock.previewMerge).toHaveBeenCalledWith(projectId, checkpointId, source, target, resolutions);
  });

  it('rejects a missing checkpoint or a choice other than source or target', async () => {
    const app = buildApp('VIEWER');
    const token = `Bearer ${makeToken()}`;
    const missing = await request(app).post(path).set('Authorization', token).send({ ...review, baseCheckpointId: undefined });
    const repeated = await request(app).post(path).set('Authorization', token).send({ ...review, sourceCheckpointId: [source, target] });
    const both = await request(app).post(path).set('Authorization', token).send({
      ...review, resolutions: { project: [{ field: 'name', keep: 'both' }] },
    });

    expect([missing.status, repeated.status, both.status]).toEqual([400, 400, 400]);
    expect(projectCheckpointServiceMock.previewMerge).not.toHaveBeenCalled();
  });
});

it('requires checkpoint creation access and submits the reviewed checkpoints, choices, and hash to the branch service', async () => {
  const targetId = '78e063f2-be74-47fc-9895-efb50c1f4fed';
  const path = `/api/projects/${projectId}/lifecycle/branches/${targetId}/merge`;
  const body = {
    sourceBranchId: '7b260fc4-1f63-430f-bf95-34da097418f8',
    baseCheckpointId: checkpointId,
    sourceCheckpointId: '6df42649-db72-4e03-8cfb-4418b7b391e6',
    targetCheckpointId: 'cf5bd3af-8bf4-4969-9da9-19292cf6dd13',
    confirmContentHash: 'sha256:' + 'a'.repeat(64),
    resolutions: { artifacts: [{ type: 'view', id: 'view-1', keep: 'target' }] },
  };
  const token = `Bearer ${makeToken()}`;
  const denied = await request(buildApp('VIEWER')).post(path).set('Authorization', token).send(body);
  expect(denied.status).toBe(403);
  expect(projectCheckpointBranchServiceMock.applyMerge).not.toHaveBeenCalled();

  projectCheckpointBranchServiceMock.applyMerge.mockResolvedValue({ id: targetId, revision: 2 });
  const saved = await request(buildApp('DSL_DESIGNER')).post(path).set('Authorization', token).send(body);
  expect(saved.status).toBe(201);
  expect(projectCheckpointBranchServiceMock.applyMerge).toHaveBeenCalledWith(projectId, targetId, body, 'user-uuid-1');
});
