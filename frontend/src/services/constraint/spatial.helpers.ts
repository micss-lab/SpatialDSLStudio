import { MetaClassPlacement, ModelElement } from '../../models/types';
import {
  elementBox,
  elementPlacement,
  planEnvelope,
  planGap,
  planOverlap,
  volumeGap,
  volumeOverlap,
} from '../spatial';

const PLACEMENT_FIELD_NAMES = ['position3D', 'size3D', 'rotationZ'];

/**
 * Spatial presentation fields exposed to constraint evaluation contexts.
 *
 * Placement is persisted on element.presentation, not element.style
 * (diagram.service strips spatial keys from style updates), so without
 * this, JS/OCL constraints could never read position, size, or rotation.
 * The layout fields (position2D, size2D) are there for every element. The
 * placement fields (position3D, size3D, rotationZ) are there only when the
 * element's class has placement 2D or 3D. Constraint contexts spread these
 * fields after `withoutPlacementFields` of the semantic style data, so an
 * unmigrated legacy `style.position3D` value never shows.
 */
export function spatialContextFields(element: ModelElement, placement: MetaClassPlacement): Record<string, any> {
  const presentation = element.presentation;
  const fields: Record<string, any> = {};
  if (presentation?.position2D) fields.position2D = presentation.position2D;
  if (presentation?.size2D) fields.size2D = presentation.size2D;
  return { ...fields, ...elementPlacement(element, placement) };
}

/** A copy of `values` without the placement fields. */
export function withoutPlacementFields(values: Record<string, any> = {}): Record<string, any> {
  const copy = { ...values };
  PLACEMENT_FIELD_NAMES.forEach(name => delete copy[name]);
  return copy;
}

/**
 * Axis-aligned bounding box in millimeters, in the same coordinate space as position3D.
 */
export interface SpatialBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Axis-aligned 3D bounds in domain coordinates and millimeters.
 * Z is a base elevation, so the vertical interval is [z, z + depthMm].
 */
export interface SpatialBounds3D extends SpatialBounds {
  minZ: number;
  maxZ: number;
}

// The predicates below honour rotationZ: each element is the oriented
// rectangle widthMm x heightMm centred on position3D and turned by its yaw
// (counter-clockwise seen from above), extruded over [z, z + depthMm].
// boundsOf and bounds3DOf return the axis-aligned envelope of that rotated
// footprint, which is useful as an envelope but not for exact tests.

/**
 * Axis-aligned envelope of the element's rotated footprint.
 * Returns undefined if position3D or size3D is missing.
 */
export function boundsOf(element: ModelElement): SpatialBounds | undefined {
  const box = elementBox(element);
  return box ? planEnvelope(box) : undefined;
}

/**
 * Axis-aligned envelope of the element's rotated volume. The persisted
 * elevation is the object's base, so the vertical interval is [z, z + depthMm].
 */
export function bounds3DOf(element: ModelElement): SpatialBounds3D | undefined {
  const box = elementBox(element);
  return box ? { ...planEnvelope(box), minZ: box.minZ, maxZ: box.maxZ } : undefined;
}

/**
 * True if the two elements' rotated footprints intersect in plan view.
 * Touching edges do not count as overlapping.
 */
export function overlaps(a: ModelElement, b: ModelElement): boolean {
  const boxA = elementBox(a);
  const boxB = elementBox(b);
  return Boolean(boxA && boxB && planOverlap(boxA, boxB));
}

/** True when the two rotated volumes overlap. Touching faces do not overlap. */
export function overlaps3D(a: ModelElement, b: ModelElement): boolean {
  const boxA = elementBox(a);
  const boxB = elementBox(b);
  return Boolean(boxA && boxB && volumeOverlap(boxA, boxB));
}

/**
 * Plan-view gap between the two rotated footprints. Zero when they overlap or touch.
 * Returns Infinity if either element is missing bounds data.
 */
export function clearance(a: ModelElement, b: ModelElement): number {
  const boxA = elementBox(a);
  const boxB = elementBox(b);
  return boxA && boxB ? planGap(boxA, boxB) : Infinity;
}

/**
 * Euclidean gap between two rotated volumes: sqrt(planGap^2 + verticalGap^2).
 * Returns zero for overlap/touching and Infinity when either element has no
 * spatial volume.
 */
export function clearance3D(a: ModelElement, b: ModelElement): number {
  const boxA = elementBox(a);
  const boxB = elementBox(b);
  return boxA && boxB ? volumeGap(boxA, boxB) : Infinity;
}
