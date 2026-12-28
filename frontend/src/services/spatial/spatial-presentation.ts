import {
  ElementPlacement,
  Position3D,
  Size3D,
  VerticalPlacement3D,
} from '../../models/types';

export type LegacyPosition3D = Omit<Position3D, 'z'> & { z?: number };

export const isFiniteNumber = (value: unknown): value is number => (
  typeof value === 'number' && Number.isFinite(value)
);

const isRecord = (value: unknown): value is Record<string, unknown> => (
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
);

const VERTICAL_PLACEMENT_NUMBER_FIELDS = [
  'defaultBaseZMm',
  'minBaseZMm',
  'maxBaseZMm',
  'stepMm',
] as const;

/**
 * Validate a supplied vertical-placement policy. A missing policy is handled by
 * callers as the backwards-compatible grounded default; once a policy object is
 * supplied, its mode and all supplied numeric values must be internally valid.
 */
export function validateVerticalPlacement3D(
  value: unknown,
  path = 'verticalPlacement'
): string[] {
  if (!isRecord(value)) return [`${path} must be an object`];

  const errors: string[] = [];
  if (value.mode !== 'grounded' && value.mode !== 'adjustable') {
    errors.push(`${path}.mode must be grounded or adjustable`);
  }

  for (const field of VERTICAL_PLACEMENT_NUMBER_FIELDS) {
    if (value[field] !== undefined && !isFiniteNumber(value[field])) {
      errors.push(`${path}.${field} must be a finite number`);
    }
  }

  const policy = value as Partial<VerticalPlacement3D>;
  if (isFiniteNumber(policy.stepMm) && policy.stepMm <= 0) {
    errors.push(`${path}.stepMm must be greater than 0`);
  }
  if (
    isFiniteNumber(policy.minBaseZMm)
    && isFiniteNumber(policy.maxBaseZMm)
    && policy.minBaseZMm > policy.maxBaseZMm
  ) {
    errors.push(`${path}.minBaseZMm must be less than or equal to ${path}.maxBaseZMm`);
  }
  if (
    isFiniteNumber(policy.defaultBaseZMm)
    && isFiniteNumber(policy.minBaseZMm)
    && policy.defaultBaseZMm < policy.minBaseZMm
  ) {
    errors.push(`${path}.defaultBaseZMm must be greater than or equal to ${path}.minBaseZMm`);
  }
  if (
    isFiniteNumber(policy.defaultBaseZMm)
    && isFiniteNumber(policy.maxBaseZMm)
    && policy.defaultBaseZMm > policy.maxBaseZMm
  ) {
    errors.push(`${path}.defaultBaseZMm must be less than or equal to ${path}.maxBaseZMm`);
  }

  return errors;
}

/** Validate the vertical-placement policy nested in a supplied concrete syntax. */
export function validateConcreteSyntaxVerticalPlacement(
  value: unknown,
  path = 'concreteSyntax'
): string[] {
  if (!isRecord(value)) return [`${path} must be an object`];
  if (value.three_d === undefined) return [];
  if (!isRecord(value.three_d)) return [`${path}.three_d must be an object`];
  if (value.three_d.verticalPlacement === undefined) return [];
  return validateVerticalPlacement3D(
    value.three_d.verticalPlacement,
    `${path}.three_d.verticalPlacement`
  );
}

/** Validate every concrete syntax value in a metaclass-keyed notation map. */
export function validateConcreteSyntaxMapVerticalPlacements(
  value: unknown,
  path = 'concreteSyntaxByMetaClassId'
): string[] {
  if (!isRecord(value)) return [`${path} must be an object`];
  return Object.entries(value).flatMap(([key, syntax]) => (
    validateConcreteSyntaxVerticalPlacement(syntax, `${path}[${JSON.stringify(key)}]`)
  ));
}

/**
 * Normalize legacy `{x, y}` placement to the canonical base-elevation pose.
 * Malformed values return undefined; API boundaries should use the validation
 * helpers below when they need a diagnostic rather than permissive migration.
 */
export function normalizePosition3D(value: unknown): Position3D | undefined {
  if (!isRecord(value) || !isFiniteNumber(value.x) || !isFiniteNumber(value.y)) {
    return undefined;
  }
  if (value.z !== undefined && !isFiniteNumber(value.z)) return undefined;
  return { x: value.x, y: value.y, z: value.z ?? 0 };
}

/** Gives a placement position its base elevation when an old value has none. */
export function normalizePlacement<T extends ElementPlacement | undefined>(placement: T): T {
  if (!placement?.position) return placement;
  const position = normalizePosition3D(placement.position);
  if (!position) return placement;
  return { ...placement, position } as T;
}

/** A 2D element has no height. The 3D view draws it as a thin plate at z = 0 so that it can be seen and picked. */
export const FLAT_RENDER_DEPTH_MM = 20;

/** Domain `(x,y,z)` maps to Three.js `(x,z,-y)`, with Three Y vertical. */
export function domainToRenderPosition(position: Position3D): [number, number, number] {
  return [position.x, position.z, -position.y];
}

export function renderToDomainPosition(
  position: { x: number; y: number; z: number }
): Position3D {
  return { x: position.x, y: -position.z, z: position.y };
}

export function axisExtents(size: Size3D): { x: number; y: number; z: number } {
  return { x: size.extentXMm, y: size.extentYMm, z: size.extentZMm };
}

export function domainExtentsToRender(size: Size3D): [number, number, number] {
  const extents = axisExtents(size);
  return [extents.x, extents.z, extents.y];
}

export function baseCenterMeters(baseZMm: number, verticalExtentMm: number): number {
  return (baseZMm + verticalExtentMm / 2) / 1000;
}

export function validatePosition3D(value: unknown, path = 'position'): string[] {
  if (!isRecord(value)) return [`${path} must be an object`];
  const errors: string[] = [];
  if (!isFiniteNumber(value.x)) errors.push(`${path}.x must be a finite number`);
  if (!isFiniteNumber(value.y)) errors.push(`${path}.y must be a finite number`);
  // Missing Z is the one accepted legacy shape and normalizes to zero.
  if (value.z !== undefined && !isFiniteNumber(value.z)) {
    errors.push(`${path}.z must be a finite number`);
  }
  return errors;
}

function validatePoint(
  value: unknown,
  fields: string[],
  path: string
): string[] {
  if (!isRecord(value)) return [`${path} must be an object`];
  return fields
    .filter(field => !isFiniteNumber(value[field]))
    .map(field => `${path}.${field} must be a finite number`);
}

export const SIZE_3D_FIELDS = ['extentXMm', 'extentYMm', 'extentZMm'] as const;

/**
 * Presentation fields that held the placement before it became its own part
 * of a model element. A request that still sends them is refused, so that a
 * placement never lands in the layout.
 */
const PLACEMENT_FIELDS_IN_PRESENTATION = ['position3D', 'size3D', 'rotationZ'];

/** Validate only presentation fields present in a patch. */
export function validatePresentation(value: unknown, path = 'presentation'): string[] {
  if (!isRecord(value)) return [`${path} must be an object`];
  const errors: string[] = [];
  if (value.position2D !== undefined) {
    errors.push(...validatePoint(value.position2D, ['x', 'y'], `${path}.position2D`));
  }
  if (value.size2D !== undefined) {
    errors.push(...validatePoint(value.size2D, ['width', 'height'], `${path}.size2D`));
  }
  PLACEMENT_FIELDS_IN_PRESENTATION
    .filter(field => value[field] !== undefined)
    .forEach(field => errors.push(`${path}.${field} is not a layout field. Send the placement as placement.position, placement.size and placement.rotationZ`));
  if (isRecord(value.appearance) && value.appearance.verticalPlacement !== undefined) {
    errors.push(...validateVerticalPlacement3D(
      value.appearance.verticalPlacement,
      `${path}.appearance.verticalPlacement`
    ));
  }
  return errors;
}

/** Validate only placement fields present in a patch. */
export function validatePlacement(value: unknown, path = 'placement'): string[] {
  if (!isRecord(value)) return [`${path} must be an object`];
  const errors: string[] = [];
  if (value.position !== undefined) {
    errors.push(...validatePosition3D(value.position, `${path}.position`));
  }
  if (value.size !== undefined) {
    errors.push(...validatePoint(value.size, [...SIZE_3D_FIELDS], `${path}.size`));
  }
  if (value.rotationZ !== undefined && !isFiniteNumber(value.rotationZ)) {
    errors.push(`${path}.rotationZ must be a finite number`);
  }
  return errors;
}
