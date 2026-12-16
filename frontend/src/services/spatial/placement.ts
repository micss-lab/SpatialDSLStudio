import { ConcreteSyntax, Diagram, DiagramElement, ElementPlacement, MetaClass, MetaClassPlacement, Metamodel, Model, ModelElement, RepresentationDescription, SpatialRule } from '../../models/types';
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

const isRecord = (value: unknown): value is Record<string, unknown> => (
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
);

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

/**
 * The placement fields of an element under its class's placement. None gives
 * no fields. 2D keeps the plan values and sets the base elevation and the
 * vertical extent to 0.
 */
export function elementPlacement(
  element: Pick<ModelElement, 'placement'>,
  placement: MetaClassPlacement
): ElementPlacement {
  if (placement === 'none') return {};
  const stored = element.placement || {};
  const position = normalizePosition3D(stored.position);
  const fields: ElementPlacement = {};
  if (position) fields.position = placement === '2d' ? { ...position, z: 0 } : position;
  if (isValidSize3D(stored.size)) {
    fields.size = placement === '2d' ? { ...stored.size, extentZMm: 0 } : stored.size;
  }
  if (isFiniteNumber(stored.rotationZ)) fields.rotationZ = stored.rotationZ;
  return fields;
}

const LEGACY_PRESENTATION_FIELDS = ['position3D', 'size3D', 'rotationZ'];

/**
 * The placement that an element kept in its presentation (`position3D`,
 * `size3D` with widthMm for X, heightMm for Y and depthMm for Z, and
 * `rotationZ`) or in its style (`position3D`) before placement had its own
 * field. Invalid values are left out.
 */
export function legacyElementPlacement(element: unknown): ElementPlacement {
  if (!isRecord(element)) return {};
  const presentation = isRecord(element.presentation) ? element.presentation : {};
  const style = isRecord(element.style) ? element.style : {};
  const fields: ElementPlacement = {};
  const position = normalizePosition3D(presentation.position3D) || normalizePosition3D(style.position3D);
  if (position) fields.position = position;
  if (isRecord(presentation.size3D)) {
    const size = {
      extentXMm: presentation.size3D.widthMm,
      extentYMm: presentation.size3D.heightMm,
      extentZMm: presentation.size3D.depthMm,
    };
    if (isValidSize3D(size)) fields.size = size;
  }
  if (isFiniteNumber(presentation.rotationZ)) fields.rotationZ = presentation.rotationZ;
  return fields;
}

const hasLegacyPlacementFields = (element: ModelElement): boolean => (
  (isRecord(element.presentation) && LEGACY_PRESENTATION_FIELDS.some(field => field in element.presentation!))
  || (isRecord(element.style) && 'position3D' in element.style)
);

/**
 * Moves the placement fields that an element kept in its presentation or
 * style (see `legacyElementPlacement`) out of them. An element of a placed
 * class without a placement gets them as its placement; an element of a class
 * with placement none loses them. The database migration
 * `move_element_placement` applies the same rule.
 */
export function migrateElementPlacement<T extends ModelElement>(element: T, placement: MetaClassPlacement): T {
  if (!isRecord(element) || !hasLegacyPlacementFields(element)) return element;
  const migrated: T = { ...element };
  const legacy = legacyElementPlacement(element);
  if (isRecord(element.presentation)) {
    const presentation: Record<string, unknown> = { ...element.presentation };
    LEGACY_PRESENTATION_FIELDS.forEach(field => { delete presentation[field]; });
    migrated.presentation = presentation;
  }
  if (isRecord(element.style) && 'position3D' in element.style) {
    const { position3D: _legacy, ...style } = element.style;
    migrated.style = style;
  }
  if (isPlaced(placement) && !isRecord(element.placement) && Object.keys(legacy).length > 0) {
    migrated.placement = legacy;
  }
  return migrated;
}

/** `migrateElementPlacement` for each element of a model, with the placement of its class. */
export function migrateModelPlacement<T extends Pick<Model, 'elements'>>(
  model: T,
  metamodel: Pick<Metamodel, 'classes'> | undefined
): T {
  if (!Array.isArray(model.elements)) return model;
  const placementOf = placementLookup(metamodel);
  let changed = false;
  const elements = model.elements.map(element => {
    const migrated = migrateElementPlacement(element, placementOf(element?.modelElementId));
    if (migrated !== element) changed = true;
    return migrated;
  });
  return changed ? { ...model, elements } : model;
}

export interface PlacementEvidence {
  models?: Array<{ elements?: ModelElement[] }>;
  viewpoints?: Array<{
    sharedConcreteSyntaxByMetaClassId?: Record<string, ConcreteSyntax>;
    representationDescriptions?: Array<Pick<RepresentationDescription, 'concreteSyntaxByMetaClassId'>>;
  }>;
}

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
 * 1. 3D if an element of the class or of a subclass, in any model, has a
 *    placement position, or a 3D position from before placement had its own field.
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
  if (elements.some(element => (
    isRecord(element.placement?.position)
    || isRecord((element.presentation as Record<string, unknown> | undefined)?.position3D)
    || isRecord(element.style?.position3D)
  ))) {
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

const viewNodePlacement = (style: unknown): ElementPlacement => {
  if (!isRecord(style)) return {};
  const fields: ElementPlacement = {};
  const position = normalizePosition3D(style.position3D);
  if (position) fields.position = position;
  const size = { extentXMm: style.widthMm, extentYMm: style.heightMm, extentZMm: style.depthMm };
  if (isValidSize3D(size)) fields.size = size;
  if (isFiniteNumber(style.rotationZ)) fields.rotationZ = style.rotationZ;
  return fields;
};

const viewNodeElementId = (node: Record<string, unknown>): string | undefined => {
  const style = isRecord(node.style) ? node.style : {};
  return [style.linkedModelElementId, style.modelElementRefId, node.id]
    .find((id): id is string => typeof id === 'string' && id.length > 0);
};

type StoredView = Pick<Diagram, 'elements' | 'includedElementIds' | 'schemaVersion' | 'migrationWarnings'>;

/**
 * A stored view of schema version 1: it lists no elements in
 * `includedElementIds` and keeps its own nodes, with their own positions.
 */
export const isLegacyView = (view: Partial<StoredView>): boolean => (
  !(Array.isArray(view.includedElementIds) && view.includedElementIds.length > 0)
  && Array.isArray(view.elements)
  && view.elements.some(element => isRecord(element) && element.type === 'node')
);

/**
 * Turns the views of schema version 1 of one model into views of schema
 * version 2, which store only the elements they show:
 * - Each node that shows a model element adds that element to the view.
 * - A model element without a layout position or size gets the one of its
 *   node. An element of a placed class without a placement gets the placement
 *   of its node. The first view in ID order, then the first node, wins.
 * - The view keeps no nodes and no edges. Edges come from the model. The
 *   migration warnings of the view count what was left out.
 * Run `migrateModelPlacement` on the model first. The database migration
 * `move_element_placement` applies the same rule.
 */
export function migrateLegacyViews<M extends Pick<Model, 'elements'>, V extends StoredView & { id: string }>(
  model: M,
  metamodel: Pick<Metamodel, 'classes'> | undefined,
  views: V[]
): { model: M; views: V[] } {
  const legacyViews = views.filter(isLegacyView).sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  if (legacyViews.length === 0 || !Array.isArray(model.elements)) return { model, views };

  const placementOf = placementLookup(metamodel);
  const elements = model.elements.map(element => (isRecord(element) ? { ...element } : element));
  const elementsById = new Map<string, ModelElement>();
  elements.forEach(element => {
    if (isRecord(element) && typeof element.id === 'string' && !elementsById.has(element.id)) elementsById.set(element.id, element);
  });
  const migratedViews = new Map<V, V>();

  legacyViews.forEach(view => {
    const included: string[] = [];
    let unresolvedNodes = 0;
    let edges = 0;
    (view.elements as unknown[]).forEach(item => {
      if (!isRecord(item)) return;
      if (item.type === 'edge') {
        edges += 1;
        return;
      }
      if (item.type !== 'node') return;
      const elementId = viewNodeElementId(item);
      const element = elementId === undefined ? undefined : elementsById.get(elementId);
      if (!element) {
        unresolvedNodes += 1;
        return;
      }
      if (included.indexOf(element.id) < 0) included.push(element.id);
      const presentation = isRecord(element.presentation) ? element.presentation : {};
      if (!isRecord(presentation.position2D) && isFiniteNumber(item.x) && isFiniteNumber(item.y)) {
        element.presentation = { ...presentation, position2D: { x: item.x, y: item.y } };
      }
      const current = isRecord(element.presentation) ? element.presentation : {};
      if (!isRecord(current.size2D) && isFiniteNumber(item.width) && isFiniteNumber(item.height)) {
        element.presentation = { ...current, size2D: { width: item.width, height: item.height } };
      }
      if (isPlaced(placementOf(element.modelElementId)) && !isRecord(element.placement)) {
        const placement = viewNodePlacement(item.style);
        if (Object.keys(placement).length > 0) element.placement = placement;
      }
    });

    const warnings = Array.isArray(view.migrationWarnings) ? [...view.migrationWarnings] : [];
    if (unresolvedNodes > 0) warnings.push(`Nodes left out: ${unresolvedNodes}. They showed no element of the model.`);
    if (edges > 0) warnings.push(`Edges left out: ${edges}. The view now shows the links of the model.`);
    migratedViews.set(view, {
      ...view,
      elements: [] as DiagramElement[],
      includedElementIds: included,
      schemaVersion: 2,
      migrationWarnings: warnings,
    });
  });

  return {
    model: { ...model, elements },
    views: views.map(view => migratedViews.get(view) || view),
  };
}
