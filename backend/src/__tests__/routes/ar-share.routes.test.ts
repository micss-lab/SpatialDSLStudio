import express from 'express';
import request from 'supertest';
import { projectService } from '../../services/project.service';
import { ApiError } from '../../middleware/errorHandler';

const arShareServiceMock = {
  create: jest.fn(),
  describe: jest.fn(),
  readFile: jest.fn(),
};
jest.mock('../../services', () => ({ arShareService: arShareServiceMock }));

import arShareRouter, { projectArShareRouter } from '../../routes/ar-share.routes';
import { errorHandler } from '../../middleware/errorHandler';

const projectId = 'ba1c2d3e-4f56-4789-8abc-def012345678';
const token = 'Abcdefghijklmnopqrstuvwxyz012345';

const buildApp = (role: 'MODELER' | 'VIEWER') => {
  const app = express();
  app.use(express.json());
  app.use('/api/projects/:projectId/ar-shares', (req: any, res, next) => {
    req.user = { userId: 'user-1', email: 'modeler@example.com', role: 'MODELER' };
    req.projectContext = {
      projectId, role, capabilities: projectService.getCapabilities(role), isOwner: false, isPlatformAdmin: false, status: 'ACTIVE',
    };
    next();
  }, projectArShareRouter);
  app.use('/api/ar-shares', arShareRouter);
  app.use(errorHandler);
  return app;
};

beforeEach(() => jest.clearAllMocks());

describe('AR share routes', () => {
  const body = { title: 'Warehouse', files: [{ filename: 'warehouse_ar.glb', content: 'Z2xURg==' }] };

  it('lets a project member who can generate code create a link', async () => {
    arShareServiceMock.create.mockResolvedValue({ token, title: 'Warehouse', expiresAt: '2026-12-01T13:00:00.000Z', formats: ['glb'] });

    const response = await request(buildApp('MODELER')).post(`/api/projects/${projectId}/ar-shares`).send(body);

    expect(response.status).toBe(201);
    expect(response.body.data.token).toBe(token);
    expect(arShareServiceMock.create).toHaveBeenCalledWith(projectId, 'user-1', body);
  });

  it('refuses project viewers, who cannot generate code', async () => {
    const response = await request(buildApp('VIEWER')).post(`/api/projects/${projectId}/ar-shares`).send(body);

    expect(response.status).toBe(403);
    expect(arShareServiceMock.create).not.toHaveBeenCalled();
  });

  it('describes and serves a shared scene without sign-in', async () => {
    arShareServiceMock.describe.mockResolvedValue({ title: 'Warehouse', expiresAt: '2026-12-01T13:00:00.000Z', formats: ['glb', 'usdz'] });
    arShareServiceMock.readFile.mockResolvedValue({ data: Buffer.from('usdz-bytes'), mediaType: 'model/vnd.usdz+zip', filename: 'warehouse ar.usdz' });

    const summary = await request(buildApp('VIEWER')).get(`/api/ar-shares/${token}`);
    const scene = await request(buildApp('VIEWER')).get(`/api/ar-shares/${token}/scene.usdz`);

    expect(summary.status).toBe(200);
    expect(summary.headers['cache-control']).toBe('no-store');
    expect(summary.body.data.formats).toEqual(['glb', 'usdz']);
    expect(scene.status).toBe(200);
    expect(scene.headers['content-type']).toBe('model/vnd.usdz+zip');
    expect(scene.headers['content-disposition']).toBe('inline; filename="warehouse_ar.usdz"');
    expect(arShareServiceMock.readFile).toHaveBeenCalledWith(token, 'usdz');
  });

  it('answers 410 for an expired link', async () => {
    arShareServiceMock.describe.mockRejectedValue(new ApiError(410, 'This scene link has expired. Make a new QR code in Studio.'));

    const response = await request(buildApp('VIEWER')).get(`/api/ar-shares/${token}`);

    expect(response.status).toBe(410);
    expect(response.body.error).toContain('expired');
  });
});
