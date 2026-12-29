import express from 'express';
import request from 'supertest';
import modelLibraryRouter from '../../routes/model-library.routes';
import { errorHandler } from '../../middleware/errorHandler';

const buildApp = () => {
  const app = express();
  app.use('/api/model-library', modelLibraryRouter);
  app.use(errorHandler);
  return app;
};

describe('model library routes', () => {
  it('serves a kit model as text with a cache header', async () => {
    const response = await request(buildApp()).get('/api/model-library/nvidia-f1tenth-amr/layers/visual.usda');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(response.headers['cache-control']).toBe('private, max-age=3600');
    expect(response.text).toContain('def Xform "F1TenthAMR"');
  });

  it('serves a warehouse simulation program as text', async () => {
    const response = await request(buildApp()).get('/api/model-library/warehouse_sim/warehouse_brain.py');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('text/x-python; charset=utf-8');
    expect(response.text).toContain('class WarehouseMAS');
  });

  it('lists the readable files of a folder', async () => {
    const response = await request(buildApp()).get('/api/model-library/warehouse_sim/');

    expect(response.status).toBe(200);
    expect(response.body.files).toEqual(expect.arrayContaining(['README.md', 'brain_link.py', 'warehouse_brain.py']));
    expect(response.body.files).not.toContain('warehouse_layout.json');
  });

  it.each(['prisma/', 'warehouse-kit/%2e%2e/%2e%2e/backend/', 'warehouse_sim/missing/'])('lists nothing for %s', async folder => {
    const response = await request(buildApp()).get(`/api/model-library/${folder}`);
    expect(response.body.files).toEqual([]);
  });

  it.each([
    '/api/model-library/warehouse_sim/warehouse_layout.json',
    '/api/model-library/warehouse-kit/%2e%2e/%2e%2e/backend/package.json',
    '/api/model-library/warehouse-kit/missing.usda',
  ])('answers 404 for %s', async url => {
    const response = await request(buildApp()).get(url);
    expect(response.status).toBe(404);
  });
});
