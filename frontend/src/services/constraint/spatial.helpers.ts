import { MetaClassPlacement, ModelElement } from '../../models/types';
import {
  elementBox,
  elementPlacement,
  isPlaced,
  planEnvelope,
  planGap,
  planOverlap,
  volumeGap,
  volumeOverlap,
} from '../spatial';

/**
 * Spatial fields exposed to constraint evaluation contexts.
 *
 * The layout fields (position2D, size2D) are there for every element.
 * `placement` (position, size, rotationZ) is there only when the element's
 * class has placement 2D or 3D. Constraint contexts spread these fields after
 * `withoutPlacementFields` of the attribute values, so `placement` always
 * means the placement.
 */
export function spatialContextFields(element: ModelElement, placement: MetaClassPlacement): Record<string, any> {
  const presentation = element.presentation;
  const fields: Record<string, any> = {};
  if (presentation?.position2D) fields.position2D = presentation.position2D;
  if (presentation?.size2D) fields.size2D = presentation.size2D;
  if (isPlaced(placement)) fields.placement = elementPlacement(element, placement);
  return fields;
}

/** A copy of `values` without a `placement` field. */
export function withoutPlacementFields(values: Record<string, any> = {}): Record<string, any> {
  const { placement, ...copy } = values;
  return copy;
}

/**
 * Axis-aligned bounding box in millimeters, in the same coordinate space as the placement position.
 */
export interface SpatialBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Axis-aligned 3D bounds in domain coordinates and millimeters.
 * Z is a base elevation, so the vertical interval is [z, z + extentZMm].
 */
export interface SpatialBounds3D extends SpatialBounds {
  minZ: number;
  maxZ: number;
}

// The predicates below honour rotationZ: each element is the oriented
// rectangle extentXMm x extentYMm centred on the placement position and turned
// by its yaw (counter-clockwise seen from above), extruded over [z, z + extentZMm].
// boundsOf and bounds3DOf return the axis-aligned envelope of that rotated
// footprint, which is useful as an envelope but not for exact tests.

/**
 * Axis-aligned envelope of the element's rotated footprint.
 * Returns undefined if the placement position or size is missing.
 */
export function boundsOf(element: ModelElement): SpatialBounds | undefined {
  const box = elementBox(element);
  return box ? planEnvelope(box) : undefined;
}

/**
 * Axis-aligned envelope of the element's rotated volume. The persisted
 * elevation is the object's base, so the vertical interval is [z, z + extentZMm].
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
