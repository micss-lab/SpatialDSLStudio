import { ElementPlacement, Position3D, RepresentationDescription } from '../../models/types';

/** Millimetres in the world for one pixel of a floor plan. */
export const FLOOR_PLAN_MM_PER_PIXEL = 20;

export interface FloorPlanBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const isFloorPlan = (representationDescription?: RepresentationDescription): boolean => (
  representationDescription?.positions === 'floorPlan'
);

/**
 * The box of a placed element on a floor plan, seen from above. The canvas y
 * axis points down, so it is the world Y with the sign changed. The box holds
 * the footprint after its rotation about Z. An element without a size keeps
 * the size it has in the layout.
 */
export const floorPlanBox = (
  placement: ElementPlacement,
  layoutSize: { width: number; height: number }
): FloorPlanBox | undefined => {
  const position = placement.position;
  if (!position) return undefined;
  let { width, height } = layoutSize;
  if (placement.size) {
    const radians = ((placement.rotationZ ?? 0) * Math.PI) / 180;
    const cos = Math.abs(Math.cos(radians));
    const sin = Math.abs(Math.sin(radians));
    const { extentXMm, extentYMm } = placement.size;
    width = (extentXMm * cos + extentYMm * sin) / FLOOR_PLAN_MM_PER_PIXEL;
    height = (extentXMm * sin + extentYMm * cos) / FLOOR_PLAN_MM_PER_PIXEL;
  }
  return {
    x: position.x / FLOOR_PLAN_MM_PER_PIXEL - width / 2,
    y: -position.y / FLOOR_PLAN_MM_PER_PIXEL - height / 2,
    width,
    height,
  };
};

/**
 * The world position of a floor plan box that has its top left corner at x
 * and y, to the nearest millimetre. The base elevation does not change.
 */
export const floorPlanPosition = (
  box: FloorPlanBox,
  current?: Position3D
): Position3D => ({
  x: Math.round((box.x + box.width / 2) * FLOOR_PLAN_MM_PER_PIXEL),
  y: Math.round(-(box.y + box.height / 2) * FLOOR_PLAN_MM_PER_PIXEL),
  z: current?.z ?? 0,
});
