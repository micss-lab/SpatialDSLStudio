import fs from 'fs';
import path from 'path';
import prisma from '../../config/database';
import { migrateLegacyViews, migrateModelPlacement } from '../../../../shared/placement';
import { Diagram, MetaClass, Metamodel, Model, ModelElement } from '../../../../shared/types';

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
const example = <T>(name: string): T => readJson<T>(`frontend/src/examples/data/${name}`);

// Prisma sends one statement at a time. No line inside a statement of this file ends with a semicolon.
const migrationStatements = fs.readFileSync(
  path.join(repoRoot, 'backend/prisma/migrations/20261213000000_move_element_placement/migration.sql'),
  'utf8'
)
  .split('\n')
  .filter(line => !line.trimStart().startsWith('--'))
  .join('\n')
  .split(/;\s*$/m)
  .map(statement => statement.trim())
  .filter(statement => statement.length > 0);

type StoredView = Pick<Diagram, 'id' | 'elements' | 'includedElementIds' | 'schemaVersion' | 'migrationWarnings'>;

interface Fixture {
  name: string;
  metamodel: Metamodel;
  /** The model as the database holds it before the migration. */
  model: Model;
  views: StoredView[];
}

/** The element as it was stored before placement had its own field. */
const legacyElement = (element: ModelElement): ModelElement => {
  const { placement, ...rest } = element;
  if (!placement) return element;
  return {
    ...rest,
    presentation: {
      ...element.presentation,
      ...(placement.position && { position3D: placement.position }),
      ...(placement.size && {
        size3D: { widthMm: placement.size.extentXMm, heightMm: placement.size.extentYMm, depthMm: placement.size.extentZMm },
      }),
      ...(placement.rotationZ !== undefined && { rotationZ: placement.rotationZ }),
    },
  } as unknown as ModelElement;
};

const withoutLayoutAndPlacement = ({ placement, presentation, ...element }: ModelElement): ModelElement => {
  const { position2D, size2D, ...rest } = presentation || {};
  return { ...element, presentation: rest };
};

/**
 * A view of schema version 1 that draws every element of the example, and a
 * model that kept the layout and placement of every second element only in
 * that view.
 */
const exampleFixture = (prefix: string, viewsFile?: string): Fixture => {
  const metamodel = example<Metamodel>(`${prefix}-metamodel.json`);
  const model = example<Model>(`${prefix}-model.json`);
  const nodes = model.elements.map(element => ({
    id: `node-${element.id}`,
    type: 'node',
    modelElementId: element.modelElementId,
    x: element.presentation?.position2D?.x ?? 0,
    y: element.presentation?.position2D?.y ?? 0,
    width: element.presentation?.size2D?.width ?? 120,
    height: element.presentation?.size2D?.height ?? 80,
    style: {
      linkedModelElementId: element.id,
      ...(element.placement?.position && { position3D: element.placement.position }),
      ...(element.placement?.size && {
        widthMm: element.placement.size.extentXMm,
        heightMm: element.placement.size.extentYMm,
        depthMm: element.placement.size.extentZMm,
      }),
      ...(element.placement?.rotationZ !== undefined && { rotationZ: element.placement.rotationZ }),
    },
  }));
  const legacyView = {
    id: `${prefix}-legacy-view`,
    elements: [
      ...nodes,
      { id: 'node-missing', type: 'node', modelElementId: 'none', x: 0, y: 0, style: { linkedModelElementId: 'missing' } },
      { id: 'edge-1', type: 'edge', sourceId: nodes[0].id, targetId: nodes[1].id, style: {} },
    ],
    includedElementIds: [],
    schemaVersion: 1,
    migrationWarnings: [],
  } as unknown as StoredView;
  const currentViews: StoredView[] = (viewsFile ? example<Diagram[]>(viewsFile) : [])
    .filter(view => view.modelId === model.id)
    .map(({ id, elements, includedElementIds, schemaVersion, migrationWarnings }) => ({
      id, elements, includedElementIds, schemaVersion: schemaVersion ?? 2, migrationWarnings: migrationWarnings ?? [],
    }));
  return {
    name: prefix,
    metamodel,
    model: {
      ...model,
      elements: model.elements.map((element, index) => (
        index % 2 === 0 ? withoutLayoutAndPlacement(element) : legacyElement(element)
      )).map(element => JSON.parse(JSON.stringify(element))),
    },
    views: [legacyView, ...currentViews],
  };
};

const metaClass = (id: string, extra: Partial<MetaClass> = {}): MetaClass => ({
  id, name: id, eClass: 'EClass', abstract: false, superTypes: [], attributes: [], references: [], ...extra,
});

const node = (id: string, elementId: string, x: unknown, style: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  id, type: 'node', modelElementId: 'any', x, y: 10, width: 50, height: 40, style: { linkedModelElementId: elementId, ...style }, ...extra,
});

const syntheticFixture: Fixture = {
  name: 'synthetic',
  metamodel: {
    id: 'synthetic-mm', name: 'Synthetic', eClass: 'EPackage', uri: 'urn:synthetic', prefix: 's', conformsTo: 'ecore',
    classes: [
      metaClass('Machine', { placement: '3d' }),
      metaClass('Pump', { superTypes: ['Machine'] }),
      metaClass('Mark', { placement: '2d' }),
      metaClass('Task', { placement: 'none' }),
      metaClass('Hidden', { superTypes: ['Machine'], placement: 'none' }),
      metaClass('Loose'),
    ],
  },
  model: {
    id: 'synthetic-model', name: 'Synthetic', metamodelId: 'synthetic-mm', conformsTo: 'synthetic-mm',
    elements: [
      { id: 'pump', modelElementId: 'Pump', style: { name: 'P', position3D: { x: 9, y: 9 } }, references: {},
        presentation: { position2D: { x: 1, y: 2 }, position3D: { x: 100, y: 200 }, size3D: { widthMm: 10, heightMm: 20, depthMm: 30 }, rotationZ: 45 } },
      { id: 'styled', modelElementId: 'Machine', style: { position3D: { x: 3, y: 4, z: 5 } }, references: {} },
      { id: 'bad', modelElementId: 'Machine', style: {}, references: {},
        presentation: { position3D: { x: '1', y: 2 }, size3D: { widthMm: -1, heightMm: 2, depthMm: 3 }, rotationZ: 'north' } },
      { id: 'mark', modelElementId: 'Mark', style: {}, references: {}, presentation: { position3D: { x: 7, y: 8, z: 0 } } },
      { id: 'task', modelElementId: 'Task', style: { position3D: { x: 1, y: 1 } }, references: {}, presentation: { position3D: { x: 1, y: 2, z: 3 } } },
      { id: 'hidden', modelElementId: 'Hidden', style: {}, references: {}, presentation: { rotationZ: 90 } },
      { id: 'loose', modelElementId: 'Loose', style: {}, references: {}, presentation: { position3D: { x: 1, y: 2 } } },
      { id: 'kept', modelElementId: 'Machine', style: {}, references: {},
        presentation: { position3D: { x: 1, y: 2, z: 3 } }, placement: { position: { x: 50, y: 60, z: 70 } } },
      { id: 'fresh', modelElementId: 'Machine', style: {}, references: {} },
      { id: 'flat', modelElementId: 'Task', style: {}, references: {} },
      { id: 'fresh', modelElementId: 'Pump', style: { name: 'duplicate id' }, references: {} },
    ] as unknown as ModelElement[],
  },
  views: [
    {
      id: 'view-b',
      elements: [
        node('b1', 'fresh', 500, { position3D: { x: 5000, y: 6000 }, widthMm: 1, heightMm: 2, depthMm: 3, rotationZ: 30 }),
        node('b2', 'flat', 600, { position3D: { x: 1, y: 2 } }),
      ],
      includedElementIds: [],
      schemaVersion: 1,
      migrationWarnings: ['Kept from before.'],
    },
    {
      id: 'view-a',
      elements: [
        node('a1', 'fresh', 'left', { position3D: { x: 1, y: 2, z: null } }),
        node('a2', 'fresh', 300, { widthMm: 4, heightMm: 5, depthMm: 6 }, { width: 'wide' }),
        { id: 'fresh', type: 'node', x: 900, y: 900, style: {} },
        node('a3', 'kept', 400, { position3D: { x: 0, y: 0 } }),
        node('a4', 'nowhere', 0),
        { id: 'e1', type: 'edge', sourceId: 'a1', targetId: 'a3' },
        { id: 'e2', type: 'edge', sourceId: 'a3', targetId: 'a1' },
      ],
      includedElementIds: null,
      schemaVersion: 1,
      migrationWarnings: null,
    },
    { id: 'view-c', elements: [{ id: 'e3', type: 'edge' }], includedElementIds: [], schemaVersion: 1, migrationWarnings: [] },
    { id: 'view-d', elements: [node('d1', 'flat', 0)], includedElementIds: ['flat'], schemaVersion: 2, migrationWarnings: [] },
  ] as unknown as StoredView[],
};

interface Migrated {
  models: Map<string, ModelElement[]>;
  views: Map<string, StoredView>;
}

describeWithDatabase('Element placement migration on PostgreSQL', () => {
  afterAll(() => prisma.$disconnect());

  // The migration runs on temporary tables with the same names, which shadow
  // the real tables in this session, so no stored row changes.
  const runMigration = async (fixtures: Fixture[]): Promise<Migrated> => prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe(`CREATE TEMP TABLE metamodels (id TEXT PRIMARY KEY, classes JSONB NOT NULL DEFAULT '[]') ON COMMIT DROP`);
    await tx.$executeRawUnsafe(`CREATE TEMP TABLE models (
      id TEXT PRIMARY KEY, "conformsToId" TEXT NOT NULL, elements JSONB NOT NULL DEFAULT '[]'
    ) ON COMMIT DROP`);
    await tx.$executeRawUnsafe(`CREATE TEMP TABLE diagrams (
      id TEXT PRIMARY KEY, "modelId" TEXT NOT NULL, elements JSONB NOT NULL DEFAULT '[]',
      "includedElementIds" JSONB, "schemaVersion" INTEGER NOT NULL DEFAULT 2, "migrationWarnings" JSONB
    ) ON COMMIT DROP`);
    for (const { metamodel, model, views } of fixtures) {
      await tx.$executeRaw`INSERT INTO metamodels (id, classes) VALUES (${metamodel.id}, ${JSON.stringify(metamodel.classes)}::jsonb)`;
      await tx.$executeRaw`INSERT INTO models (id, "conformsToId", elements)
        VALUES (${model.id}, ${metamodel.id}, ${JSON.stringify(model.elements)}::jsonb)`;
      for (const view of views) {
        await tx.$executeRaw`INSERT INTO diagrams (id, "modelId", elements, "includedElementIds", "schemaVersion", "migrationWarnings")
          VALUES (${view.id}, ${model.id}, ${JSON.stringify(view.elements)}::jsonb, ${JSON.stringify(view.includedElementIds)}::jsonb,
            ${view.schemaVersion ?? 2}, ${JSON.stringify(view.migrationWarnings)}::jsonb)`;
      }
    }
    for (const statement of migrationStatements) {
      await tx.$executeRawUnsafe(statement);
    }
    const models = await tx.$queryRaw<Array<{ id: string; elements: ModelElement[] }>>`SELECT id, elements FROM models`;
    const views = await tx.$queryRaw<StoredView[]>`
      SELECT id, elements, "includedElementIds", "schemaVersion", "migrationWarnings" FROM diagrams`;
    return {
      models: new Map(models.map(row => [row.id, row.elements])),
      views: new Map(views.map(row => [row.id, row])),
    };
  });

  const fixtures = [
    exampleFixture('smart-warehouse', 'smart-warehouse-views.json'),
    exampleFixture('smart-home', 'smart-home-views.json'),
    exampleFixture('activity-diagram', 'activity-diagram-views.json'),
    exampleFixture('warehouse'),
    syntheticFixture,
  ];
  const expected = (fixture: Fixture) => migrateLegacyViews(
    migrateModelPlacement(fixture.model, fixture.metamodel),
    fixture.metamodel,
    fixture.views
  );
  let migrated: Migrated;

  beforeAll(async () => {
    expect(migrationStatements.length).toBeGreaterThan(10);
    migrated = await runMigration(fixtures);
  });

  it.each(fixtures.map(fixture => [fixture.name, fixture] as const))(
    'gives the model of %s the same elements as the import migration in TypeScript',
    (_name, fixture) => {
      expect(migrated.models.get(fixture.model.id)).toEqual(expected(fixture).model.elements);
    }
  );

  it.each(fixtures.map(fixture => [fixture.name, fixture] as const))(
    'gives the views of %s the same content as the import migration in TypeScript',
    (_name, fixture) => {
      expected(fixture).views.forEach(({ id, elements, includedElementIds, schemaVersion, migrationWarnings }) => (
        expect(migrated.views.get(id)).toEqual({ id, elements, includedElementIds, schemaVersion, migrationWarnings })
      ));
    }
  );

  it.each(['smart-warehouse', 'smart-home', 'activity-diagram', 'warehouse'])(
    'gives back the placement and layout that the %s example declares',
    prefix => {
      const fixture = fixtures.find(candidate => candidate.name === prefix)!;
      expect(migrated.models.get(fixture.model.id)).toEqual(
        example<Model>(`${prefix}-model.json`).elements.map(element => ({
          ...element,
          presentation: {
            size2D: { width: 120, height: 80 },
            position2D: { x: 0, y: 0 },
            ...element.presentation,
          },
        }))
      );
    }
  );

  it('changes nothing when it runs a second time', async () => {
    const again = await runMigration(fixtures.map(fixture => ({
      ...fixture,
      model: { ...fixture.model, elements: migrated.models.get(fixture.model.id)! },
      views: fixture.views.map(view => migrated.views.get(view.id)!),
    })));
    expect(again).toEqual(migrated);
  });
});
