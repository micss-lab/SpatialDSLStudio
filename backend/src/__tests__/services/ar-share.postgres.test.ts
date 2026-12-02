import { randomUUID } from 'node:crypto';
import prisma from '../../config/database';
import { utf8Encode } from '../../../../shared/packaging/bytes';
import { writeUsdz } from '../../../../shared/packaging/usdz';
import { AR_SHARE_LIFETIME_MS, arShareService } from '../../services/ar-share.service';
import { projectCheckpointService } from '../../services/lifecycle/project-checkpoint.service';

// The regular Jest configuration maps database imports to a mock. This suite
// uses the migrated PostgreSQL test database explicitly supplied by CI.
jest.mock('../../config/database', () => {
  const { PrismaClient } = jest.requireActual('@prisma/client');
  return { __esModule: true, default: new PrismaClient({ datasourceUrl: process.env.LIFECYCLE_TEST_DATABASE_URL }) };
});

const describeWithDatabase = process.env.LIFECYCLE_TEST_DATABASE_URL ? describe : describe.skip;

const glb = (): Buffer => {
  const bytes = Buffer.alloc(28);
  bytes.writeUInt32LE(0x46546c67, 0);
  bytes.writeUInt32LE(2, 4);
  bytes.writeUInt32LE(28, 8);
  bytes.writeUInt32LE(8, 12);
  bytes.writeUInt32LE(0x4e4f534a, 16);
  bytes.write('{}      ', 20);
  return bytes;
};
const usdz = (): Buffer => Buffer.from(writeUsdz([{ path: 'warehouse_ar.usda', data: utf8Encode('#usda 1.0\n') }]));
const files = () => [
  { filename: 'warehouse_ar.glb', content: glb().toString('base64') },
  { filename: 'warehouse_ar.usdz', content: usdz().toString('base64') },
];

describeWithDatabase('AR share links on PostgreSQL', () => {
  const userId = randomUUID();
  const projects: string[] = [];
  const now = new Date('2026-12-01T12:00:00Z');
  const afterExpiry = new Date(now.getTime() + AR_SHARE_LIFETIME_MS + 1);

  beforeAll(async () => {
    await prisma.user.create({ data: { id: userId, email: `${userId}@ar-share.test`, password: 'unused-fixture-password' } });
  });

  afterAll(async () => {
    try {
      await prisma.studioProject.deleteMany({ where: { id: { in: projects } } });
      await prisma.user.deleteMany({ where: { id: userId } });
    } finally {
      await prisma.$disconnect();
    }
  });

  async function makeProject(): Promise<string> {
    const project = await prisma.studioProject.create({ data: { name: 'AR warehouse', ownerId: userId } });
    projects.push(project.id);
    return project.id;
  }

  it('opens only its own scene until it expires, outside the project checkpoints', async () => {
    const projectId = await makeProject();
    const first = await arShareService.create(projectId, userId, { title: 'Warehouse', files: files() }, now);
    const second = await arShareService.create(projectId, userId, {
      title: 'Second scene',
      files: [{ filename: 'other.glb', content: glb().toString('base64') }],
    }, now);

    expect(first.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(first.expiresAt).toBe('2026-12-01T13:00:00.000Z');
    expect(await arShareService.describe(first.token, now)).toEqual({
      title: 'Warehouse', expiresAt: first.expiresAt, formats: ['glb', 'usdz'],
    });
    expect((await arShareService.readFile(first.token, 'usdz', now)).data).toEqual(usdz());
    expect((await arShareService.readFile(second.token, 'glb', now)).filename).toBe('other.glb');
    await expect(arShareService.readFile(second.token, 'usdz', now)).rejects.toMatchObject({ statusCode: 404 });
    const otherToken = `${first.token.slice(0, 31)}${first.token.endsWith('x') ? 'y' : 'x'}`;
    await expect(arShareService.describe(otherToken, now)).rejects.toMatchObject({ statusCode: 404 });
    expect(await prisma.arShare.count({ where: { tokenHash: first.token } })).toBe(0);

    const checkpoint = await projectCheckpointService.create(projectId, userId);
    const snapshot = await prisma.projectCheckpoint.findUnique({ where: { id: checkpoint.id } });
    expect(JSON.stringify(snapshot)).not.toContain('warehouse_ar.glb');
    expect(await prisma.storedFile.count({ where: { projectId } })).toBe(0);

    await expect(arShareService.describe(first.token, afterExpiry)).rejects.toMatchObject({
      statusCode: 410, message: expect.stringContaining('expired'),
    });
    await arShareService.removeExpired(afterExpiry);
    expect(await prisma.arShare.count({ where: { projectId } })).toBe(0);
    expect(await prisma.storedFile.count({ where: { userId, metadata: { path: ['purpose'], equals: 'ar-share' } } })).toBe(0);
  });

  it('removes the scene files of links whose project was deleted', async () => {
    const projectId = await makeProject();
    await arShareService.create(projectId, userId, { title: 'Warehouse', files: files() }, now);
    await prisma.studioProject.delete({ where: { id: projectId } });
    expect(await prisma.storedFile.count({ where: { userId, metadata: { path: ['purpose'], equals: 'ar-share' } } })).toBe(2);

    await arShareService.removeExpired(now);

    expect(await prisma.storedFile.count({ where: { userId, metadata: { path: ['purpose'], equals: 'ar-share' } } })).toBe(0);
  });

  it('accepts only real .glb and .usdz files, at most one of each', async () => {
    const projectId = await makeProject();
    const create = (input: Record<string, unknown>) => arShareService.create(projectId, userId, input, now);

    await expect(create({ title: 'Warehouse', files: [{ filename: 'scene.glb', content: usdz().toString('base64') }] }))
      .rejects.toMatchObject({ statusCode: 400, message: 'scene.glb is not a binary glTF 2.0 file' });
    await expect(create({ title: 'Warehouse', files: [{ filename: 'scene.usdz', content: glb().toString('base64') }] }))
      .rejects.toMatchObject({ statusCode: 400, message: 'scene.usdz is not an uncompressed .usdz package' });
    await expect(create({ title: 'Warehouse', files: [{ filename: 'notes.txt', content: 'aGk=' }] }))
      .rejects.toMatchObject({ statusCode: 400 });
    await expect(create({ title: 'Warehouse', files: [files()[0], files()[0]] }))
      .rejects.toMatchObject({ statusCode: 400, message: 'Send at most one file of each format' });
    await expect(create({ title: ' ', files: files() })).rejects.toMatchObject({ statusCode: 400 });
    expect(await prisma.arShare.count({ where: { projectId } })).toBe(0);
  });
});
