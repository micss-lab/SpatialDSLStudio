import fs from 'fs';
import path from 'path';
import {
  PLACEMENT_FIELDS,
  elementPlacement,
  inferPlacement,
  migrateMetamodelPlacement,
  resolvePlacement,
  validateMetaClassPlacement,
} from '../../../../shared/placement';
import { evaluateSpatialRules, validateSpatialRule } from '../../../../shared/spatial-rules';
import { MetaClass, Metamodel, Model, ModelElement, SpatialRule, Viewpoint } from '../../../../shared/types';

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

const element = (id: string, classId: string, x: number, y: number, z = 0, size = { widthMm: 1000, heightMm: 1000, depthMm: 1000 }): ModelElement => ({
  id, modelElementId: classId, style: { name: id }, references: {},
  presentation: { position3D: { x, y, z }, size3D: size },
});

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
    const placed = { presentation: { position3D: { x: 1, y: 2, z: 300 }, size3D: { widthMm: 10, heightMm: 20, depthMm: 30 }, rotationZ: 45 } };
    expect(elementPlacement(placed, 'none')).toEqual({});
    expect(elementPlacement(placed, '2d')).toEqual({
      position3D: { x: 1, y: 2, z: 0 }, size3D: { widthMm: 10, heightMm: 20, depthMm: 0 }, rotationZ: 45,
    });
    expect(elementPlacement(placed, '3d')).toEqual(placed.presentation);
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
