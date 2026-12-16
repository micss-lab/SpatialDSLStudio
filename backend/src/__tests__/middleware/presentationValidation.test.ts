import { spatialElementErrors } from '../../middleware/presentationValidation';

describe('spatial element validation', () => {
  it('accepts an X/Y placement position so it can normalize to ground elevation', () => {
    expect(spatialElementErrors({
      placement: { position: { x: 10, y: 20 } },
    })).toEqual([]);
  });

  it('rejects NaN and infinities in the placement before persistence', () => {
    expect(spatialElementErrors({
      placement: {
        position: { x: Number.NaN, y: 20, z: Number.POSITIVE_INFINITY },
        size: { extentXMm: Number.POSITIVE_INFINITY, extentYMm: 1, extentZMm: 1 },
        rotationZ: Number.NEGATIVE_INFINITY,
      },
    })).toEqual([
      'element.placement.position.x must be a finite number',
      'element.placement.position.z must be a finite number',
      'element.placement.size.extentXMm must be a finite number',
      'element.placement.rotationZ must be a finite number',
    ]);
  });

  it('rejects placement fields sent in the layout', () => {
    expect(spatialElementErrors({
      presentation: { position3D: { x: 10, y: 20, z: 0 }, rotationZ: 15 },
    })).toEqual([
      'element.presentation.position3D is not a layout field. Send the placement as placement.position, placement.size and placement.rotationZ',
      'element.presentation.rotationZ is not a layout field. Send the placement as placement.position, placement.size and placement.rotationZ',
    ]);
  });

  it('rejects inconsistent placement policies in presentation and legacy style appearance', () => {
    expect(spatialElementErrors({
      presentation: {
        appearance: {
          verticalPlacement: {
            mode: 'adjustable',
            defaultBaseZMm: 200,
            minBaseZMm: 500,
          },
        },
      },
      style: {
        appearance: {
          verticalPlacement: { mode: 'adjustable', stepMm: 0 },
        },
      },
    })).toEqual([
      'element.presentation.appearance.verticalPlacement.defaultBaseZMm must be greater than or equal to element.presentation.appearance.verticalPlacement.minBaseZMm',
      'element.style.appearance.verticalPlacement.stepMm must be greater than 0',
    ]);
  });
});
