import fs from 'fs';
import path from 'path';
import {
  PLACEMENT_FIELDS,
  elementPlacement,
  inferPlacement,
  isLegacyView,
  legacyElementPlacement,
  migrateElementPlacement,
  migrateLegacyViews,
  migrateMetamodelPlacement,
  migrateModelPlacement,
  resolvePlacement,
  validateMetaClassPlacement,
} from '../../../../shared/placement';
import { evaluateSpatialRules, validateSpatialRule } from '../../../../shared/spatial-rules';
import { Diagram, MetaClass, Metamodel, Model, ModelElement, SpatialRule, Viewpoint } from '../../../../shared/types';

// Example files are read at run time: the backend image has no frontend/ folder.
const repoRoot = path.resolve(__dirname, '../../../..');
const readExample = <T>(name: string): T => JSON.parse(
  fs.readFileSync(path.join(repoRoot, 'frontend/src/examples/data', name), 'utf8')
);

const metaClass = (id: string, extra: Partial<MetaClass> = {}): MetaClass => ({
  id, name: id, eClass: 'EClass', abstract: false, superTypes: [], attributes: [], references: [], ...extra,
});

const metamodelOf = (classes: MetaClass[], spatialRules: SpatialRule[] = []): Metamodel => ({
  id: 'mm', name: 'Test', eClass: 'EPackage', uri: 'urn:test', prefix: 't', conformsTo: 'ecore', classes, spatialRules,
});

const element = (id: string, classId: string, x: number, y: number, z = 0, size = { extentXMm: 1000, extentYMm: 1000, extentZMm: 1000 }): ModelElement => ({
  id, modelElementId: classId, style: { name: id }, references: {},
  placement: { position: { x, y, z }, size },
});

/** The example element as it was stored before placement had its own field. */
const legacyElement = (element: ModelElement): Record<string, unknown> => {
  const { placement, ...rest } = element;
  if (!placement) return rest;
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
  };
};

const modelOf = (elements: ModelElement[]): Model => ({ id: 'model', name: 'Model', metamodelId: 'mm', conformsTo: 'mm', elements });

describe('Placement setting', () => {
  describe('resolvePlacement', () => {
    const metamodel = metamodelOf([
      metaClass('Base', { placement: '3d' }),
      metaClass('Flat', { placement: '2d' }),
      metaClass('Child', { superTypes: ['Base'] }),
      metaClass('GrandChild', { superTypes: ['Child'] }),
      metaClass('Mixed', { superTypes: ['Plain', 'Flat', 'Base'] }),
      metaClass('Plain'),
      metaClass('Override', { superTypes: ['Base'], placement: 'none' }),
      metaClass('LoopA', { superTypes: ['LoopB'] }),
      metaClass('LoopB', { superTypes: ['LoopA'] }),
    ]);

    it.each([
      ['Base', '3d'],
      ['Child', '3d'],
      ['GrandChild', '3d'],
      ['Mixed', '2d'],
      ['Plain', 'none'],
      ['Override', 'none'],
      ['LoopA', 'none'],
      ['Unknown', 'none'],
    ])('gives %s the placement %s', (classId, expected) => {
      expect(resolvePlacement(metamodel, classId)).toBe(expected);
    });
  });

  it('accepts only none, 2d and 3d', () => {
    expect(validateMetaClassPlacement(undefined)).toEqual([]);
    expect(validateMetaClassPlacement('2d')).toEqual([]);
    expect(validateMetaClassPlacement('2D', 'classes[0].placement')).toEqual(['classes[0].placement must be none, 2d or 3d']);
  });

  it('lists the built-in fields of each placement', () => {
    expect(PLACEMENT_FIELDS.none).toEqual([]);
    expect(PLACEMENT_FIELDS['2d'].map(field => field.templateName)).toEqual(['X', 'Y', 'RZ', 'Length', 'Width']);
    expect(PLACEMENT_FIELDS['3d'].map(field => field.templateName)).toEqual(['X', 'Y', 'Z', 'RZ', 'Length', 'Width', 'Height']);
  });

  it('gives an element only the placement fields of its class', () => {
    const placed = { placement: { position: { x: 1, y: 2, z: 300 }, size: { extentXMm: 10, extentYMm: 20, extentZMm: 30 }, rotationZ: 45 } };
    expect(elementPlacement(placed, 'none')).toEqual({});
    expect(elementPlacement(placed, '2d')).toEqual({
      position: { x: 1, y: 2, z: 0 }, size: { extentXMm: 10, extentYMm: 20, extentZMm: 0 }, rotationZ: 45,
    });
    expect(elementPlacement(placed, '3d')).toEqual(placed.placement);
  });

  describe('migration of element placement', () => {
    it('moves the old presentation fields of a placed element into its placement', () => {
      const old = {
        id: 'rack', modelElementId: 'Rack', style: { name: 'Rack', position3D: { x: 9, y: 9 } }, references: {},
        presentation: {
          position2D: { x: 5, y: 6 },
          position3D: { x: 1, y: 2 },
          size3D: { widthMm: 10, heightMm: 20, depthMm: 30 },
          rotationZ: 45,
        },
      } as unknown as ModelElement;
      expect(migrateElementPlacement(old, '3d')).toEqual({
        id: 'rack', modelElementId: 'Rack', style: { name: 'Rack' }, references: {},
        presentation: { position2D: { x: 5, y: 6 } },
        placement: { position: { x: 1, y: 2, z: 0 }, size: { extentXMm: 10, extentYMm: 20, extentZMm: 30 }, rotationZ: 45 },
      });
    });

    it('drops the old fields of an element whose class has placement None', () => {
      const old = { id: 't', modelElementId: 'Task', style: {}, references: {}, presentation: { position3D: { x: 1, y: 2, z: 3 } } } as unknown as ModelElement;
      expect(migrateElementPlacement(old, 'none')).toEqual({ id: 't', modelElementId: 'Task', style: {}, references: {}, presentation: {} });
    });

    it('reads a style position when the presentation has none', () => {
      expect(legacyElementPlacement({ style: { position3D: { x: 3, y: 4, z: 5 } } })).toEqual({ position: { x: 3, y: 4, z: 5 } });
    });

    it('changes nothing in a model that has no old fields', () => {
      const metamodel = metamodelOf([metaClass('Rack', { placement: '3d' })]);
      const model = modelOf([element('rack', 'Rack', 1, 2)]);
      expect(migrateModelPlacement(model, metamodel)).toBe(model);
    });

    it.each(['smart-warehouse', 'smart-home', 'activity-diagram', 'warehouse'])(
      'turns the %s example, stored the old way, back into the example',
      prefix => {
        const metamodel = readExample<Metamodel>(`${prefix}-metamodel.json`);
        const model = readExample<Model>(`${prefix}-model.json`);
        const old = { ...model, elements: model.elements.map(legacyElement) } as unknown as Model;
        expect(migrateModelPlacement(old, metamodel)).toEqual(model);
      }
    );
  });

  describe('migration of version 1 views', () => {
    const metamodel = metamodelOf([metaClass('Rack', { placement: '3d' }), metaClass('Task')]);
    const node = (id: string, linked: string, x: number, style: Record<string, unknown> = {}) => ({
      id, type: 'node', modelElementId: 'Rack', x, y: 10, width: 50, height: 40, style: { linkedModelElementId: linked, ...style },
    });
    const view = (id: string, elements: unknown[]): Diagram => ({ id, name: id, modelId: 'model', elements } as unknown as Diagram);

    it('lists the shown elements, fills missing layout and placement, and counts what it leaves out', () => {
      const model = modelOf([
        { id: 'rack', modelElementId: 'Rack', style: {}, references: {} },
        { id: 'task', modelElementId: 'Task', style: {}, references: {}, presentation: { position2D: { x: 1, y: 1 } } },
      ]);
      const first = view('a', [
        node('n1', 'rack', 100, { position3D: { x: 7000, y: 8000 }, widthMm: 500, heightMm: 600, depthMm: 700, rotationZ: 90 }),
        node('n2', 'task', 200, { position3D: { x: 1, y: 2 } }),
        node('n3', 'missing', 300),
        { id: 'e1', type: 'edge', sourceId: 'n1', targetId: 'n2' },
      ]);
      const second = view('b', [node('m1', 'rack', 900, { position3D: { x: 1, y: 1 } })]);

      const migrated = migrateLegacyViews(model, metamodel, [second, first]);

      expect(migrated.model.elements).toEqual([
        {
          id: 'rack', modelElementId: 'Rack', style: {}, references: {},
          presentation: { position2D: { x: 100, y: 10 }, size2D: { width: 50, height: 40 } },
          placement: { position: { x: 7000, y: 8000, z: 0 }, size: { extentXMm: 500, extentYMm: 600, extentZMm: 700 }, rotationZ: 90 },
        },
        {
          id: 'task', modelElementId: 'Task', style: {}, references: {},
          presentation: { position2D: { x: 1, y: 1 }, size2D: { width: 50, height: 40 } },
        },
      ]);
      expect(migrated.views).toEqual([
        { ...second, elements: [], includedElementIds: ['rack'], schemaVersion: 2, migrationWarnings: [] },
        {
          ...first,
          elements: [],
          includedElementIds: ['rack', 'task'],
          schemaVersion: 2,
          migrationWarnings: [
            'Nodes left out: 1. They showed no element of the model.',
            'Edges left out: 1. The view now shows the links of the model.',
          ],
        },
      ]);
      expect(migrated.views.some(isLegacyView)).toBe(false);
    });

    it('changes nothing when there are no version 1 views', () => {
      const model = modelOf([element('rack', 'Rack', 0, 0)]);
      const views = [{ ...view('a', []), includedElementIds: ['rack'], schemaVersion: 2 }];
      const migrated = migrateLegacyViews(model, metamodel, views);
      expect(migrated.model).toBe(model);
      expect(migrated.views).toBe(views);
    });
  });

  describe('migration of data from before the setting', () => {
    it.each([
      ['smart-warehouse', true],
      ['smart-home', true],
      ['activity-diagram', true],
      ['warehouse', false],
    ])('gives back the placement that the %s example declares', (prefix, hasViewpoints) => {
      const declared = readExample<Metamodel>(`${prefix}-metamodel.json`);
      const stripped: Metamodel = { ...declared, classes: declared.classes.map(({ placement, ...rest }) => rest) };
      const migrated = migrateMetamodelPlacement(stripped, {
        models: [readExample<Model>(`${prefix}-model.json`)],
        viewpoints: hasViewpoints ? readExample<Viewpoint[]>(`${prefix}-viewpoints.json`) : [],
      });
      expect(migrated.classes.map(cls => [cls.name, cls.placement])).toEqual(
        declared.classes.map(cls => [cls.name, cls.placement ?? 'none'])
      );
    });

    it('reads subclass elements, legacy positions, rules and notation in that order', () => {
      const metamodel = metamodelOf([
        metaClass('Sensor', { abstract: true }),
        metaClass('Lidar', { superTypes: ['Sensor'] }),
        metaClass('Robot'),
        metaClass('Note', { concreteSyntax: { three_d: { fallbackShape: 'box' } } }),
        metaClass('Zone'),
        metaClass('Ledger'),
      ], [{ id: 'r', name: 'r', kind: 'noOverlap', sourceClassId: 'Robot', targetClassId: 'Robot', severity: 'error' }]);
      const evidence = {
        models: [{
          elements: [
            { id: 'l', modelElementId: 'Lidar', style: { position3D: { x: 0, y: 0 } }, references: {} },
            { id: 'n', modelElementId: 'Note', style: {}, references: {} },
          ],
        }],
        viewpoints: [{ representationDescriptions: [{ concreteSyntaxByMetaClassId: { Zone: { three_d: { fallbackColor: '#fff' } } } }] }],
      };
      expect(['Sensor', 'Lidar', 'Robot', 'Note', 'Zone', 'Ledger'].map(id => inferPlacement(metamodel, id, evidence)))
        .toEqual(['3d', '3d', '3d', 'none', '3d', 'none']);
    });

    it('keeps a setting that is already there', () => {
      const metamodel = metamodelOf([metaClass('Mark', { placement: '2d' })]);
      expect(migrateMetamodelPlacement(metamodel, { models: [modelOf([element('m', 'Mark', 0, 0)])] })).toBe(metamodel);
    });
  });

  describe('spatial rules', () => {
    const rule = (sourceClassId: string, targetClassId: string, mode: 'plan' | 'volume' = 'volume'): SpatialRule => ({
      id: 'rule', name: 'No overlap', kind: 'noOverlap', sourceClassId, targetClassId, mode, severity: 'error',
    });

    it('rejects a rule that names a class with placement None', () => {
      const metamodel = metamodelOf([metaClass('Robot', { placement: '3d' }), metaClass('Task')]);
      expect(validateSpatialRule(rule('Robot', 'Task'), metamodel)).toEqual(
        expect.arrayContaining([expect.stringContaining('references metaclass Task, which has placement None')])
      );
      expect(validateSpatialRule(rule('Robot', 'Robot'), metamodel)).toEqual([]);
    });

    it('skips elements of unplaced subclasses', () => {
      const metamodel = metamodelOf([
        metaClass('Thing', { placement: '3d' }),
        metaClass('Ghost', { superTypes: ['Thing'], placement: 'none' }),
      ], [rule('Thing', 'Thing')]);
      const model = modelOf([element('a', 'Thing', 0, 0), element('b', 'Ghost', 0, 0)]);
      expect(evaluateSpatialRules(metamodel, model)).toEqual([]);
    });

    it('compares a 2D element with a 3D element in plan view', () => {
      const metamodel = metamodelOf([
        metaClass('Mark', { placement: '2d' }),
        metaClass('Drone', { placement: '3d' }),
      ], [rule('Mark', 'Drone', 'volume')]);
      const model = modelOf([element('mark', 'Mark', 0, 0, 0), element('drone', 'Drone', 0, 0, 5000)]);
      expect(evaluateSpatialRules(metamodel, model)).toHaveLength(1);

      const bothThreeD = metamodelOf([
        metaClass('Mark', { placement: '3d' }),
        metaClass('Drone', { placement: '3d' }),
      ], [rule('Mark', 'Drone', 'volume')]);
      expect(evaluateSpatialRules(bothThreeD, model)).toEqual([]);
    });
  });
});
