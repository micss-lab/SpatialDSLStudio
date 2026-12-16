import {
  validatePlacement,
  validatePresentation,
  validateVerticalPlacement3D,
} from '../../../shared/spatial';

const isRecord = (value: unknown): value is Record<string, any> => (
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
);

export function spatialElementErrors(value: unknown, path = 'element'): string[] {
  if (!isRecord(value)) return [`${path} must be an object`];
  const errors: string[] = [];
  if (value.presentation !== undefined) {
    errors.push(...validatePresentation(value.presentation, `${path}.presentation`));
  }
  if (value.placement !== undefined) {
    errors.push(...validatePlacement(value.placement, `${path}.placement`));
  }
  if (
    isRecord(value.style?.appearance)
    && value.style.appearance.verticalPlacement !== undefined
  ) {
    errors.push(...validateVerticalPlacement3D(
      value.style.appearance.verticalPlacement,
      `${path}.style.appearance.verticalPlacement`
    ));
  }
  return errors;
}

export function requireNoSpatialErrors(errors: string[]): true {
  if (errors.length > 0) throw new Error(errors[0]);
  return true;
}
