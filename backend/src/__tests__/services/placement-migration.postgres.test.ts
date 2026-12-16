import fs from 'fs';
import path from 'path';
import prisma from '../../config/database';
import { PlacementEvidence, migrateMetamodelPlacement } from '../../../../shared/placement';
import { MetaClass, Metamodel, Model, ModelElement, Viewpoint } from '../../../../shared/types';

// The regular Jest configuration maps database imports to a mock. This suite
// uses the migrated PostgreSQL test database explicitly supplied by CI.
jest.mock('../../config/database', () => {
  const { PrismaClient } = jest.requireActual('@prisma/client');
  return { __esModule: true, default: new PrismaClient({ datasourceUrl: process.env.LIFECYCLE_TEST_DATABASE_URL }) };
});

const describeWithDatabase = process.env.LIFECYCLE_TEST_DATABASE_URL ? describe : describe.skip;

// Example files are read at run time: the backend image has no frontend/ folder.
const repoRoot = path.resolve(__dirname, '../../../..');
const readJson = <T>(relativePath: string): T => JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));
const example = (name: string) => `frontend/src/examples/data/${name}`;
const migrationSql = fs.readFileSync(
  path.join(repoRoot, 'backend/prisma/migrations/20261212000000_add_metaclass_placement/migration.sql'),
  'utf8'
);

interface Fixture {
  name: string;
  /** The metamodel as the database holds it before the migration. */
  metamodel: Metamodel;
  /** The placement each class should get, by class name. */
  expected: Record<string, string>;
  models: Model[];
  viewpoints: Viewpoint[];
}

const withoutPlacement = (metamodel: Metamodel): Metamodel => ({
  ...metamodel,
  classes: metamodel.classes.map(({ placement, ...metaClass }) => metaClass),
});

/** The element as it was stored before this migration, which runs before placement had its own field. */
const legacyElement = (element: ModelElement): ModelElement => {
  const { placement, ...rest } = element;
  if (!placement?.position) return element;
  return { ...rest, presentation: { ...element.presentation, position3D: placement.position } } as unknown as ModelElement;
};

// The examples declare their placement. Without it, the migration must give it back.
const exampleFixture = (prefix: string, hasViewpoints = true): Fixture => {
  const declared = readJson<Metamodel>(example(`${prefix}-metamodel.json`));
  const model = readJson<Model>(example(`${prefix}-model.json`));
  return {
    name: prefix,
    metamodel: withoutPlacement(declared),
    expected: Object.fromEntries(declared.classes.map(cls => [cls.name, cls.placement ?? 'none'])),
    models: [{ ...model, elements: model.elements.map(legacyElement) }],
    viewpoints: hasViewpoints ? readJson<Viewpoint[]>(example(`${prefix}-viewpoints.json`)) : [],
  };
};

const metaClass = (id: string, extra: Partial<MetaClass> = {}): MetaClass => ({
  id, name: id, eClass: 'EClass', abstract: false, superTypes: [], attributes: [], references: [], ...extra,
});

const syntheticFixture: Fixture = {
  name: 'synthetic',
  metamodel: {
    id: 'synthetic-mm', name: 'Synthetic', eClass: 'EPackage', uri: 'urn:synthetic', prefix: 's', conformsTo: 'ecore',
    classes: [
      metaClass('Sensor', { abstract: true }),
      metaClass('Lidar', { superTypes: ['Sensor'] }),
      metaClass('Zone'),
      metaClass('Robot'),
      metaClass('FloorMark', { placement: '2d' }),
      metaClass('Note', { concreteSyntax: { three_d: { fallbackShape: 'box' } } }),
      metaClass('Ledger'),
      metaClass('Equipment', { abstract: true, concreteSyntax: { three_d: {} } }),
      metaClass('Pump', { superTypes: ['Equipment'] }),
    ],
    spatialRules: [{
      id: 'rule', name: 'Robots stay apart', kind: 'minClearance', sourceClassId: 'Robot', targetClassId: 'Robot',
      distanceMm: 500, severity: 'error',
    }],
  },
  expected: {
    Sensor: '3d', Lidar: '3d', Zone: '3d', Robot: '3d', FloorMark: '2d', Note: 'none', Ledger: 'none', Equipment: '3d', Pump: '3d',
  },
  models: [{
    id: 'synthetic-model', name: 'Synthetic model', metamodelId: 'synthetic-mm', conformsTo: 'synthetic-mm',
    elements: [
      { id: 'l1', modelElementId: 'Lidar', style: { position3D: { x: 1, y: 2 } }, references: {} },
      { id: 'n1', modelElementId: 'Note', style: {}, references: {}, presentation: { position2D: { x: 3, y: 4 } } },
      { id: 'f1', modelElementId: 'FloorMark', style: {}, references: {}, presentation: { position3D: { x: 0, y: 0, z: 0 } } } as unknown as ModelElement,
    ],
  }],
  viewpoints: [{
    id: 'synthetic-vp', name: 'Plant', metamodelId: 'synthetic-mm',
    representationDescriptions: [{
      id: 'rep', name: 'Plant 3D', viewpointId: 'synthetic-vp', kind: 'diagram', visibleMetaClassIds: [], creatableMetaClassIds: [],
      concreteSyntaxByMetaClassId: { Zone: { three_d: { fallbackColor: '#00ff00' } } },
    }],
    sharedConcreteSyntaxByMetaClassId: { Pump: { three_d: { fallbackShape: 'cylinder' } } },
  }],
};

const placementsOf = (metamodel: Pick<Metamodel, 'classes'>): Record<string, string | undefined> => (
  Object.fromEntries(metamodel.classes.map(cls => [cls.name, cls.placement]))
);

describeWithDatabase('Placement migration on PostgreSQL', () => {
  afterAll(() => prisma.$disconnect());

  // The migration runs on temporary tables with the same names, which shadow
  // the real tables in this session, so no stored row changes.
  const runMigration = async (fixtures: Fixture[]): Promise<Map<string, MetaClass[]>> => prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe(`CREATE TEMP TABLE metamodels (
      id TEXT PRIMARY KEY, classes JSONB NOT NULL DEFAULT '[]', "spatialRules" JSONB NOT NULL DEFAULT '[]'
    ) ON COMMIT DROP`);
    await tx.$executeRawUnsafe(`CREATE TEMP TABLE models (
      id TEXT PRIMARY KEY, "conformsToId" TEXT NOT NULL, elements JSONB NOT NULL DEFAULT '[]'
    ) ON COMMIT DROP`);
    await tx.$executeRawUnsafe(`CREATE TEMP TABLE viewpoints (
      id TEXT PRIMARY KEY, "metamodelId" TEXT NOT NULL,
      "representationDescriptions" JSONB NOT NULL DEFAULT '[]', "sharedConcreteSyntax" JSONB NOT NULL DEFAULT '{}'
    ) ON COMMIT DROP`);
    for (const { metamodel, models, viewpoints } of fixtures) {
      await tx.$executeRaw`INSERT INTO metamodels (id, classes, "spatialRules")
        VALUES (${metamodel.id}, ${JSON.stringify(metamodel.classes)}::jsonb, ${JSON.stringify(metamodel.spatialRules ?? [])}::jsonb)`;
      for (const model of models) {
        await tx.$executeRaw`INSERT INTO models (id, "conformsToId", elements)
          VALUES (${model.id}, ${metamodel.id}, ${JSON.stringify(model.elements)}::jsonb)`;
      }
      for (const viewpoint of viewpoints) {
        await tx.$executeRaw`INSERT INTO viewpoints (id, "metamodelId", "representationDescriptions", "sharedConcreteSyntax")
          VALUES (${viewpoint.id}, ${metamodel.id}, ${JSON.stringify(viewpoint.representationDescriptions ?? [])}::jsonb,
            ${JSON.stringify(viewpoint.sharedConcreteSyntaxByMetaClassId ?? {})}::jsonb)`;
      }
    }
    await tx.$executeRawUnsafe(migrationSql);
    const rows = await tx.$queryRaw<Array<{ id: string; classes: MetaClass[] }>>`SELECT id, classes FROM metamodels`;
    return new Map(rows.map(row => [row.id, row.classes]));
  });

  const fixtures = [
    exampleFixture('smart-warehouse'),
    exampleFixture('smart-home'),
    exampleFixture('activity-diagram'),
    exampleFixture('warehouse', false),
    syntheticFixture,
  ];
  let migrated: Map<string, MetaClass[]>;

  beforeAll(async () => {
    migrated = await runMigration(fixtures);
  });

  it.each(fixtures.map(fixture => [fixture.name, fixture] as const))(
    'gives %s the same classes as the import migration in TypeScript',
    (_name, { metamodel, models, viewpoints }) => {
      const evidence: PlacementEvidence = { models, viewpoints };
      expect(migrated.get(metamodel.id)).toEqual(migrateMetamodelPlacement(metamodel, evidence).classes);
    }
  );

  it.each(fixtures.map(fixture => [fixture.name, fixture] as const))(
    'gives each class of %s the expected placement',
    (_name, { metamodel, expected }) => {
      expect(placementsOf({ classes: migrated.get(metamodel.id)! })).toEqual(expected);
    }
  );

  it('changes nothing when it runs a second time', async () => {
    const again = await runMigration(fixtures.map(fixture => ({
      ...fixture,
      metamodel: { ...fixture.metamodel, classes: migrated.get(fixture.metamodel.id)! },
    })));
    fixtures.forEach(({ metamodel }) => expect(again.get(metamodel.id)).toEqual(migrated.get(metamodel.id)));
  });
});
