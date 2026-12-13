import { ConcreteSyntax, MetaClass, MetaClassPlacement, Metamodel, ModelElement, Position3D, RepresentationDescription, Size3D, SpatialRule } from '../../models/types';
import { isFiniteNumber, normalizePosition3D } from './spatial-presentation';
import { isValidSize3D } from './spatial-geometry';

// Mirrored by shared/placement.ts (backend) and
// frontend/src/services/spatial/placement.ts. Keep both copies identical
// below the import block; a parity test enforces it.

/**
 * The Placement setting of a metaclass: whether its elements have a place in
 * the world. Classes with placement none have no placement fields. A 2D class
 * has a plan position, a rotation about Z and plan extents, and lies flat at
 * z = 0. A 3D class also has a base elevation and a vertical extent. All
 * values are in millimetres and degrees, with Z up.
 */

export const METACLASS_PLACEMENTS: MetaClassPlacement[] = ['none', '2d', '3d'];

export const PLACEMENT_LABELS: Record<MetaClassPlacement, string> = { none: 'None', '2d': '2D', '3d': '3D' };

export interface PlacementField {
  label: string;
  /** The name a code generation template reads. */
  templateName: string;
  unit: 'mm' | 'degrees';
}

const PLAN_FIELDS: PlacementField[] = [
  { label: 'Position X', templateName: 'X', unit: 'mm' },
  { label: 'Position Y', templateName: 'Y', unit: 'mm' },
  { label: 'Rotation about Z', templateName: 'RZ', unit: 'degrees' },
  { label: 'Length X', templateName: 'Length', unit: 'mm' },
  { label: 'Width Y', templateName: 'Width', unit: 'mm' },
];

/** The built-in fields that each placement gives a class. */
export const PLACEMENT_FIELDS: Record<MetaClassPlacement, PlacementField[]> = {
  none: [],
  '2d': PLAN_FIELDS,
  '3d': [
    ...PLAN_FIELDS.slice(0, 2),
    { label: 'Base elevation Z', templateName: 'Z', unit: 'mm' },
    ...PLAN_FIELDS.slice(2),
    { label: 'Height Z', templateName: 'Height', unit: 'mm' },
  ],
};

export const isMetaClassPlacement = (value: unknown): value is MetaClassPlacement => (
  METACLASS_PLACEMENTS.indexOf(value as MetaClassPlacement) >= 0
);

export const isPlaced = (placement: MetaClassPlacement): boolean => placement !== 'none';

export function validateMetaClassPlacement(value: unknown, path = 'placement'): string[] {
  return value === undefined || isMetaClassPlacement(value) ? [] : [`${path} must be none, 2d or 3d`];
}

const declaredPlacement = (
  metamodel: Pick<Metamodel, 'classes'>,
  classId: string,
  visited: Record<string, boolean>
): MetaClassPlacement | undefined => {
  if (visited[classId]) return undefined;
  visited[classId] = true;
  const metaClass = metamodel.classes.find(candidate => candidate.id === classId);
  if (!metaClass) return undefined;
  if (isMetaClassPlacement(metaClass.placement)) return metaClass.placement;
  for (let index = 0; index < (metaClass.superTypes || []).length; index += 1) {
    const inherited = declaredPlacement(metamodel, metaClass.superTypes[index], visited);
    if (inherited) return inherited;
  }
  return undefined;
};

/**
 * The placement of a class: its own setting, otherwise the setting of the
 * first supertype that has one (declared order, searched depth first),
 * otherwise none.
 */
export function resolvePlacement(metamodel: Pick<Metamodel, 'classes'>, classId: string): MetaClassPlacement {
  return declaredPlacement(metamodel, classId, {}) || 'none';
}

/** `resolvePlacement` with a cache, for callers that look up many elements. */
export function placementLookup(metamodel: Pick<Metamodel, 'classes'> | undefined): (classId: string) => MetaClassPlacement {
  const cache: Record<string, MetaClassPlacement> = {};
  return classId => {
    if (!metamodel) return 'none';
    if (!(classId in cache)) cache[classId] = resolvePlacement(metamodel, classId);
    return cache[classId];
  };
}

export interface ElementPlacement {
  position3D?: Position3D;
  size3D?: Size3D;
  rotationZ?: number;
}

/**
 * The placement fields of an element under its class's placement. None gives
 * no fields. 2D keeps the plan values and sets the base elevation and the
 * vertical extent to 0.
 */
export function elementPlacement(
  element: Pick<ModelElement, 'presentation'>,
  placement: MetaClassPlacement
): ElementPlacement {
  if (placement === 'none') return {};
  const presentation = element.presentation || {};
  const position = normalizePosition3D(presentation.position3D);
  const fields: ElementPlacement = {};
  if (position) fields.position3D = placement === '2d' ? { ...position, z: 0 } : position;
  if (isValidSize3D(presentation.size3D)) {
    fields.size3D = placement === '2d' ? { ...presentation.size3D, depthMm: 0 } : presentation.size3D;
  }
  if (isFiniteNumber(presentation.rotationZ)) fields.rotationZ = presentation.rotationZ;
  return fields;
}

export interface PlacementEvidence {
  models?: Array<{ elements?: ModelElement[] }>;
  viewpoints?: Array<{
    sharedConcreteSyntaxByMetaClassId?: Record<string, ConcreteSyntax>;
    representationDescriptions?: Array<Pick<RepresentationDescription, 'concreteSyntaxByMetaClassId'>>;
  }>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
);

const hasThreeDNotation = (syntax: unknown): boolean => (
  isRecord(syntax) && isRecord(syntax.three_d) && Object.keys(syntax.three_d).length > 0
);

const ruleClassIds = (rule: SpatialRule): string[] => [
  rule.sourceClassId,
  rule.targetClassId,
  ...(rule.kind === 'walkwayReachability' && isRecord(rule.walkwayClasses)
    ? Object.values(rule.walkwayClasses).flatMap(ids => (Array.isArray(ids) ? ids : []))
    : []),
].filter((id): id is string => typeof id === 'string');

/**
 * The placement that the stored data gives a class with no setting:
 * 1. 3D if an element of the class or of a subclass, in any model, has a 3D position.
 * 2. Otherwise 3D if a spatial rule of the metamodel names the class.
 * 3. Otherwise 3D if no model has an element of the class or of a subclass,
 *    and the class or a subclass has 3D notation in the metamodel or in a
 *    viewpoint or representation of it.
 * 4. Otherwise none.
 * The database migration `add_metaclass_placement` applies the same rule.
 */
export function inferPlacement(
  metamodel: Pick<Metamodel, 'classes' | 'spatialRules'>,
  classId: string,
  evidence: PlacementEvidence = {}
): MetaClassPlacement {
  const family = new Set<string>([classId]);
  for (let grown = true; grown;) {
    grown = false;
    metamodel.classes.forEach(candidate => {
      if (!family.has(candidate.id) && (candidate.superTypes || []).some(id => family.has(id))) {
        family.add(candidate.id);
        grown = true;
      }
    });
  }

  const elements = (evidence.models || [])
    .flatMap(model => (Array.isArray(model.elements) ? model.elements : []))
    .filter(element => isRecord(element) && family.has(element.modelElementId));
  if (elements.some(element => isRecord(element.presentation?.position3D) || isRecord(element.style?.position3D))) {
    return '3d';
  }
  if ((metamodel.spatialRules || []).some(rule => isRecord(rule) && ruleClassIds(rule).indexOf(classId) >= 0)) {
    return '3d';
  }
  if (elements.length > 0) return 'none';

  const notations: unknown[] = [];
  metamodel.classes.forEach(candidate => {
    if (family.has(candidate.id)) notations.push(candidate.concreteSyntax);
  });
  (evidence.viewpoints || []).forEach(viewpoint => {
    const maps = [
      viewpoint.sharedConcreteSyntaxByMetaClassId,
      ...(viewpoint.representationDescriptions || []).map(representation => representation?.concreteSyntaxByMetaClassId),
    ];
    maps.forEach(map => {
      if (isRecord(map)) family.forEach(id => notations.push(map[id]));
    });
  });
  return notations.some(hasThreeDNotation) ? '3d' : 'none';
}

/** Gives every class without a placement setting the placement that `inferPlacement` finds. */
export function migrateMetamodelPlacement<T extends Pick<Metamodel, 'classes' | 'spatialRules'>>(
  metamodel: T,
  evidence: PlacementEvidence = {}
): T {
  const unset = (metaClass: MetaClass): boolean => metaClass.placement === undefined || metaClass.placement === null;
  if (!metamodel.classes.some(unset)) return metamodel;
  return {
    ...metamodel,
    classes: metamodel.classes.map(metaClass => (
      unset(metaClass) ? { ...metaClass, placement: inferPlacement(metamodel, metaClass.id, evidence) } : metaClass
    )),
  };
}
