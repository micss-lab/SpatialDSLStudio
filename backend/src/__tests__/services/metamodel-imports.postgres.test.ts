import { randomUUID } from 'node:crypto';
import fs from 'fs';
import path from 'path';
import prisma from '../../config/database';
import { MetaClass } from '../../../../shared/types';
import { metamodelService } from '../../services/metamodel.service';
import { projectCheckpointService } from '../../services/lifecycle/project-checkpoint.service';

// The regular Jest configuration maps database imports to a mock. This suite
// uses the migrated PostgreSQL test database explicitly supplied by CI.
jest.mock('../../config/database', () => {
  const { PrismaClient } = jest.requireActual('@prisma/client');
  return { __esModule: true, default: new PrismaClient({ datasourceUrl: process.env.LIFECYCLE_TEST_DATABASE_URL }) };
});

const describeWithDatabase = process.env.LIFECYCLE_TEST_DATABASE_URL ? describe : describe.skip;

const migrationSql = fs.readFileSync(
  path.resolve(__dirname, '../../../prisma/migrations/20261221000000_add_metamodel_imports/migration.sql'),
  'utf8'
);

const BEHAVIOUR = { library: 'spatialdsl.behaviour', version: 1 };
const robot: MetaClass = {
  id: 'robot', name: 'Robot', eClass: 'EClass', abstract: false, superTypes: ['b0000000-0000-4000-8000-000000000001'],
  attributes: [{ id: 'robot-name', name: 'name', eClass: 'EAttribute', type: 'string', required: true, many: false }],
  references: [],
};

describeWithDatabase('Metamodel imports on PostgreSQL', () => {
  const owner = randomUUID();
  let projectId: string;
  let packageId: string;

  beforeAll(async () => {
    await prisma.user.create({ data: { id: owner, email: `${owner}@imports.test`, password: 'unused-fixture-password' } });
    projectId = (await prisma.studioProject.create({ data: { name: 'Imports', ownerId: owner } })).id;
    packageId = (await prisma.ePackage.create({
      data: { name: 'Core package', nsPrefix: 'fixture', nsURI: `urn:fixture:${randomUUID()}`, userId: owner, projectId },
    })).id;
  });

  afterAll(async () => {
    try {
      await prisma.metamodel.deleteMany({ where: { projectId } });
      await prisma.studioProject.deleteMany({ where: { id: projectId } });
      await prisma.user.deleteMany({ where: { id: owner } });
    } finally {
      await prisma.$disconnect();
    }
  });

  it('gives each existing metamodel an empty list of imports', async () => {
    // A temporary table with the same name shadows the real table in this session, so no stored row changes.
    const rows = await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe(`CREATE TEMP TABLE metamodels (
        id TEXT PRIMARY KEY, classes JSONB NOT NULL DEFAULT '[]'
      ) ON COMMIT DROP`);
      await tx.$executeRawUnsafe(`INSERT INTO metamodels (id) VALUES ('before-imports')`);
      await tx.$executeRawUnsafe(migrationSql);
      return tx.$queryRaw<Array<{ id: string; imports: unknown }>>`SELECT id, imports FROM metamodels`;
    });

    expect(rows).toEqual([{ id: 'before-imports', imports: [] }]);
  });

  it('declares the column as the Prisma schema does', async () => {
    const columns = await prisma.$queryRaw<Array<Record<string, string>>>`
      SELECT data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'metamodels' AND column_name = 'imports'`;

    expect(columns).toEqual([{ data_type: 'jsonb', is_nullable: 'NO', column_default: "'[]'::jsonb" }]);
  });

  it('stores the own classes and the imports, reads the merged metamodel and checkpoints the imports', async () => {
    const created = await metamodelService.create({
      name: 'Fleet DSL', uri: 'urn:fleet', prefix: 'fleet', conformsTo: packageId, classes: [robot], imports: [BEHAVIOUR],
    }, owner, 'DSL_DESIGNER', projectId);
    const read = await metamodelService.getById(created.id, owner, projectId);
    await metamodelService.update(created.id, { classes: read!.classes }, owner, 'DSL_DESIGNER');

    const row = await prisma.metamodel.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.classes).toEqual([robot]);
    expect(row.imports).toEqual([BEHAVIOUR]);
    expect(read!.classes.map(metaClass => metaClass.name)).toEqual([
      'Robot', 'BehaviourOwner', 'Behaviour', 'StateMachine', 'State', 'Transition', 'PetriNet', 'Place', 'NetTransition', 'Arc',
    ]);

    const manifest = await projectCheckpointService.buildManifest(projectId);
    const snapshot = manifest.artifacts.find(artifact => artifact.id === created.id)!;
    expect(snapshot.data.imports).toEqual([BEHAVIOUR]);
    expect(snapshot.data.classes).toEqual([robot]);
  });
});
