import express from 'express';
import request from 'supertest';
import { projectService } from '../../services/project.service';

const cloudRunServiceMock = { account: jest.fn(), connect: jest.fn(), disconnect: jest.fn(), list: jest.fn(), start: jest.fn(), stop: jest.fn() };
jest.mock('../../services', () => ({ cloudRunService: cloudRunServiceMock }));

import cloudRunRouter, { cloudAccountRouter } from '../../routes/cloud-run.routes';
import { errorHandler } from '../../middleware/errorHandler';

const buildApp = (role: 'MODELER' | 'VIEWER') => {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.user = { userId: 'user-1', email: 'modeler@example.com', role: 'MODELER' };
    req.projectContext = { projectId: 'p', role, capabilities: projectService.getCapabilities(role), isOwner: false, isPlatformAdmin: false, status: 'ACTIVE' };
    next();
  });
  app.use('/runs', cloudRunRouter);
  app.use('/accounts', cloudAccountRouter);
  app.use(errorHandler);
  return app;
};

beforeEach(() => jest.clearAllMocks());

it('lets a member who can generate code start and stop a run', async () => {
  cloudRunServiceMock.start.mockResolvedValue({ id: 'r' });
  cloudRunServiceMock.stop.mockResolvedValue({ id: 'r' });

  expect((await request(buildApp('MODELER')).post('/runs/kaggle').send({ title: 't' })).status).toBe(201);
  expect((await request(buildApp('MODELER')).post('/runs/r/stop')).status).toBe(200);
  expect(cloudRunServiceMock.start).toHaveBeenCalledWith('p', 'user-1', 'kaggle', { title: 't' });
  expect(cloudRunServiceMock.stop).toHaveBeenCalledWith('p', 'user-1', 'r');
});

it('lets a viewer only see the runs', async () => {
  cloudRunServiceMock.list.mockResolvedValue([]);

  expect((await request(buildApp('VIEWER')).get('/runs')).status).toBe(200);
  expect((await request(buildApp('VIEWER')).post('/runs/kaggle').send({})).status).toBe(403);
  expect((await request(buildApp('VIEWER')).post('/runs/r/stop')).status).toBe(403);
});

it('uses the account of the signed-in user', async () => {
  cloudRunServiceMock.connect.mockResolvedValue({ connected: true, username: 'ada' });

  const response = await request(buildApp('VIEWER')).put('/accounts/kaggle').send({ token: 'secret' });

  expect(cloudRunServiceMock.connect).toHaveBeenCalledWith('user-1', 'kaggle', 'secret');
  expect(JSON.stringify(response.body)).not.toContain('secret');
});
