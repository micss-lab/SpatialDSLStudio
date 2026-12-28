import { randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import prisma from '../../config/database';
import { Metamodel, Model } from '../../../../shared/types';
import { CloudRunService } from '../../services/cloud-run/cloud-run.service';
import { CloudProvider, ProviderAccessError, ProviderRequestError, RemoteState } from '../../services/cloud-run/provider';
import { notificationService } from '../../services/notification.service';
import { headlessPipelineService } from '../../services/pipeline/headless-pipeline.service';

jest.mock('../../config/database', () => {
  const { PrismaClient } = jest.requireActual('@prisma/client');
  return { __esModule: true, default: new PrismaClient({ datasourceUrl: process.env.LIFECYCLE_TEST_DATABASE_URL }) };
});

const describeWithDatabase = process.env.LIFECYCLE_TEST_DATABASE_URL ? describe : describe.skip;

const metamodel = {
  id: 'garden', name: 'Garden', classes: [{ id: 'cart', name: 'Cart', superTypes: [], attributes: [], references: [], placement: '3d' }],
} as unknown as Metamodel;
const model = {
  id: 'garden-model', name: 'My garden', conformsTo: 'garden',
  elements: [{ id: 'cart-1', name: 'Cart 1', modelElementId: 'cart', style: {}, references: {}, placement: { position: { x: 0, y: 0, z: 0 } } }],
} as unknown as Model;
const recording = [
  { schema: 'spatialdsl.observations/1', source: 'garden program' },
  { t: 0, elementId: 'cart-1', x: 0, y: 0, z: 0, yaw: 0 }, { t: 1, elementId: 'cart-1', x: 2, y: 0, z: 0, yaw: 0 },
].map(record => JSON.stringify(record)).join('\n');
const notebook = JSON.stringify({
  cells: [{ cell_type: 'code', metadata: { tags: ['parameters'] }, source: 'SECONDS = 1' }],
  metadata: { spatialdsl: { settings: [{ name: 'SECONDS', type: 'number', max: 10 }] } },
});
const files = [
  { filename: 'garden/main.rb', content: 'puts 1' },
  { filename: 'scene.glb', content: Buffer.from([1, 2, 255]).toString('base64'), kind: 'packed' },
  { filename: 'run.ipynb', content: notebook },
];

/** A service in memory. */
const fake = () => {
  const remote = {
    input: { state: 'complete' } as RemoteState,
    run: { state: 'queued' } as RemoteState,
    results: [{ name: 'fast/observations.jsonl', data: Buffer.from(recording) }],
    calls: [] as string[],
    bundle: Buffer.alloc(0) as Buffer,
    content: '',
  };
  const provider: CloudProvider = {
    name: 'fake',
    folders: { input: '/in', results: '/out' },
    account: async token => {
      if (token !== 'good-token') throw new ProviderAccessError('Wrong token.');
      return { username: 'ada' };
    },
    upload: async (_token, _ref, bundle) => { remote.bundle = bundle; },
    inputState: async () => remote.input,
    start: async (_token, ref, _notebook, content) => { remote.calls.push('start'); remote.content = content; return `https://fake/${ref}`; },
    runState: async () => remote.run,
    results: async (_token, _ref, matches) => remote.results.filter(file => matches(file.name)),
    logTail: async () => 'line 1\nline 2',
    stop: async () => { remote.calls.push('stop'); },
    removeInput: async () => { remote.calls.push('removeInput'); },
  };
  return { remote, provider };
};

describeWithDatabase('Cloud runs on PostgreSQL', () => {
  const userId = randomUUID();
  const projectId = randomUUID();
  let remote: ReturnType<typeof fake>['remote'];
  let provider: CloudProvider;
  let service: CloudRunService;

  beforeAll(async () => {
    jest.spyOn(headlessPipelineService, 'loadModelContext').mockResolvedValue({ model, metamodel });
    await prisma.user.create({ data: { id: userId, email: `${userId}@cloud-run.test`, password: 'unused-fixture-password' } });
    await prisma.studioProject.create({ data: { id: projectId, name: 'Garden', ownerId: userId } });
  });
  beforeEach(async () => {
    ({ remote, provider } = fake());
    service = new CloudRunService([provider]);
    await prisma.cloudRun.deleteMany({ where: { projectId } });
    await prisma.notification.deleteMany({ where: { userId } });
    await service.connect(userId, 'fake', ' good-token\n');
  });
  afterAll(async () => {
    try {
      await prisma.studioProject.deleteMany({ where: { id: projectId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    } finally {
      await prisma.$disconnect();
    }
  });

  const start = (settings: unknown = { SECONDS: 5 }) => service.start(projectId, userId, 'fake', { modelId: model.id, title: 'Garden code', files, settings });
  const saved = (id: string) => prisma.cloudRun.findUniqueOrThrow({ where: { id } });

  it('keeps the token sealed and never gives it back', async () => {
    const account = await prisma.cloudAccount.findUniqueOrThrow({ where: { userId_provider: { userId, provider: 'fake' } } });

    expect(Buffer.from(account.tokenCipher, 'base64').toString('latin1')).not.toContain('good-token');
    expect(await service.account(userId, 'fake')).toEqual({ connected: true, username: 'ada' });
    await expect(service.connect(userId, 'fake', 'bad')).rejects.toMatchObject({ statusCode: 400, message: 'Wrong token.' });
  });

  it('runs the files of any language to a report and a notification', async () => {
    const run = await start();
    const bundle = await JSZip.loadAsync(remote.bundle);
    expect(await bundle.file('garden/main.rb')!.async('string')).toBe('puts 1');
    expect([...await bundle.file('scene.glb')!.async('uint8array')]).toEqual([1, 2, 255]);

    await service.poll();
    expect(await saved(run.id)).toMatchObject({ status: 'QUEUED', url: expect.stringContaining('https://fake/ada/studio-run-') });
    expect(remote.content).toContain('SECONDS = json.loads');
    remote.run = { state: 'running' };
    await service.poll();
    expect((await saved(run.id)).status).toBe('RUNNING');
    remote.run = { state: 'complete' };
    await Promise.all([service.poll(), new CloudRunService([provider]).poll()]);

    const done = await saved(run.id);
    expect(done).toMatchObject({ status: 'SUCCEEDED', input: null });
    const reports = await prisma.storedFile.findMany({ where: { projectId } });
    expect(reports.map(file => [file.id, file.filename])).toEqual([[done.reportFileIds[0], 'Garden code (fast).json']]);
    expect(JSON.parse(reports[0].data.toString()).tracks).toMatchObject([{ elementId: 'cart-1', x: [0, 2000] }]);
    const { items, unread } = await notificationService.list(userId);
    expect(unread).toBe(1);
    expect(items[0]).toMatchObject({ severity: 'success', link: `/projects/${projectId}/simulation-results?report=${done.reportFileIds[0]}` });
    await notificationService.markAllRead(userId);
    expect((await notificationService.list(userId)).unread).toBe(0);
  });

  it('shows the end of the log when the code fails', async () => {
    const run = await start();
    await service.poll();
    remote.run = { state: 'failed', message: 'Error.' };
    await service.poll();

    expect(await saved(run.id)).toMatchObject({ status: 'FAILED', message: 'Error.\nline 1\nline 2' });
    expect(remote.calls).toEqual(['start', 'removeInput']);
    expect((await notificationService.list(userId)).items[0]).toMatchObject({ severity: 'error', message: 'Error.' });
  });

  it('fails a run without a recording, and one with a recording of another model', async () => {
    const first = await start();
    const second = await start();
    await service.poll();
    remote.run = { state: 'complete' };
    remote.results = [];
    await service.poll();
    expect((await saved(first.id)).message).toContain('wrote no observations.jsonl');

    await prisma.cloudRun.update({ where: { id: second.id }, data: { status: 'RUNNING', input: (await saved(second.id)).input ?? { model, metamodel, generatedFiles: [] } as any } });
    remote.results = [{ name: 'observations.jsonl', data: Buffer.from(recording.replace(/cart-1/g, 'other')) }];
    await service.poll();
    expect((await saved(second.id)).message).toContain('Studio cannot read the recording');
  });

  it('waits when the service does not answer, and fails when it refuses', async () => {
    const run = await start();
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    provider.inputState = async () => { throw new Error('offline'); };
    await service.poll();
    expect((await saved(run.id)).status).toBe('PREPARING');

    provider.inputState = async () => ({ state: 'complete' });
    provider.start = async () => { throw new Error('offline'); };
    await service.poll();
    expect((await saved(run.id)).status).toBe('PREPARING');

    provider.start = async () => { throw new ProviderRequestError('Verify your phone number.'); };
    await service.poll();
    errors.mockRestore();
    expect(await saved(run.id)).toMatchObject({ status: 'FAILED', message: 'Verify your phone number.' });
    expect(remote.calls).toEqual(['removeInput']);
  });

  it('starts a run one time when two servers poll', async () => {
    const run = await start();
    await Promise.all([service.poll(), new CloudRunService([provider]).poll(), new CloudRunService([provider]).poll()]);

    expect(remote.calls).toEqual(['start']);
    expect(await saved(run.id)).toMatchObject({ status: 'QUEUED', url: expect.stringContaining('https://fake/') });
  });

  it('stops a run one time, only for its user, and keeps the token while a run is active', async () => {
    const run = await start();
    await service.poll();
    await expect(service.disconnect(userId, 'fake')).rejects.toMatchObject({ statusCode: 409 });
    await expect(service.stop(projectId, randomUUID(), run.id)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.stop(randomUUID(), userId, run.id)).rejects.toMatchObject({ statusCode: 404 });

    expect(await service.stop(projectId, userId, run.id)).toMatchObject({ status: 'CANCELLED' });
    expect(remote.calls).toEqual(['start', 'stop', 'removeInput']);
    await expect(service.stop(projectId, userId, run.id)).rejects.toMatchObject({ statusCode: 409 });
    await service.disconnect(userId, 'fake');
    await expect(start()).rejects.toMatchObject({ statusCode: 409 });
  });

  it('makes a report from a recording of another machine', async () => {
    const report = await service.importRecording(projectId, userId, { modelId: model.id, title: 'My laptop', recording });

    expect(report).toMatchObject({ filename: 'My laptop.json', metadata: { kind: 'spatialdsl.twin-report', modelId: model.id } });
    await expect(service.importRecording(projectId, userId, { modelId: model.id, title: 'x', recording: 'no' })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('refuses wrong settings, unsafe paths and too many runs', async () => {
    await expect(start({ SECONDS: 11 })).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.start(projectId, userId, 'fake', { modelId: model.id, title: 'x', files: [...files, { filename: '../x', content: '' }] })).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.start(projectId, userId, 'fake', { modelId: model.id, title: 'x', files: files.slice(0, 2) })).rejects.toThrow('no run notebook');
    await start();
    await start();
    await expect(start()).rejects.toThrow('2 active runs');
  });
});
