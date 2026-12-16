import {
  axisExtents,
  baseCenterMeters,
  domainExtentsToRender,
  domainToRenderPosition,
  normalizePlacement,
  normalizePosition3D,
  renderToDomainPosition,
  validateConcreteSyntaxMapVerticalPlacements,
  validatePlacement,
  validatePresentation,
  validateVerticalPlacement3D,
} from '../../services/spatial';

describe('canonical spatial presentation', () => {
  it('normalizes a legacy X/Y pose to base elevation zero', () => {
    expect(normalizePosition3D({ x: 1200, y: 800 }))
      .toEqual({ x: 1200, y: 800, z: 0 });
  });

  it('preserves finite zero, positive, and negative elevations', () => {
    expect(normalizePosition3D({ x: 1, y: 2, z: 0 })?.z).toBe(0);
    expect(normalizePosition3D({ x: 1, y: 2, z: 4500 })?.z).toBe(4500);
    expect(normalizePosition3D({ x: 1, y: 2, z: -250 })?.z).toBe(-250);
  });

  it.each([
    null,
    { x: 1 },
    { x: '1', y: 2 },
    { x: 1, y: 2, z: Number.NaN },
    { x: 1, y: 2, z: Number.POSITIVE_INFINITY },
  ])('does not normalize malformed input: %j', value => {
    expect(normalizePosition3D(value)).toBeUndefined();
  });

  it('normalizes a placement position without Z to base elevation zero', () => {
    expect(normalizePlacement({ position: { x: 10, y: 20 } as any, rotationZ: 90 }))
      .toEqual({ position: { x: 10, y: 20, z: 0 }, rotationZ: 90 });
    expect(normalizePlacement(undefined)).toBeUndefined();
  });

  it('reports malformed placement fields without treating them as ground placement', () => {
    expect(validatePlacement({
      position: { x: 1, y: 2, z: '0' },
      size: { extentXMm: 10, extentYMm: 20, extentZMm: null },
      rotationZ: Number.POSITIVE_INFINITY,
    })).toEqual([
      'placement.position.z must be a finite number',
      'placement.size.extentZMm must be a finite number',
      'placement.rotationZ must be a finite number',
    ]);
  });

  it('refuses placement fields in the layout', () => {
    expect(validatePresentation({ position3D: { x: 1, y: 2, z: 0 } })).toEqual([
      'presentation.position3D is not a layout field. Send the placement as placement.position, placement.size and placement.rotationZ',
    ]);
  });

  it('accepts consistent grounded and adjustable placement policies', () => {
    expect(validateVerticalPlacement3D({ mode: 'grounded' })).toEqual([]);
    expect(validateVerticalPlacement3D({
      mode: 'adjustable',
      defaultBaseZMm: 3000,
      minBaseZMm: 0,
      maxBaseZMm: 10000,
      stepMm: 100,
    })).toEqual([]);
  });

  it('reports malformed and internally inconsistent placement policies', () => {
    expect(validateVerticalPlacement3D({
      mode: 'flight',
      defaultBaseZMm: 12000,
      minBaseZMm: 10000,
      maxBaseZMm: 5000,
      stepMm: 0,
    })).toEqual([
      'verticalPlacement.mode must be grounded or adjustable',
      'verticalPlacement.stepMm must be greater than 0',
      'verticalPlacement.minBaseZMm must be less than or equal to verticalPlacement.maxBaseZMm',
      'verticalPlacement.defaultBaseZMm must be less than or equal to verticalPlacement.maxBaseZMm',
    ]);

    expect(validateVerticalPlacement3D({
      mode: 'adjustable',
      defaultBaseZMm: '3000',
      stepMm: Number.POSITIVE_INFINITY,
    })).toEqual([
      'verticalPlacement.defaultBaseZMm must be a finite number',
      'verticalPlacement.stepMm must be a finite number',
    ]);
  });

  it('identifies the metaclass path for invalid policies in notation maps', () => {
    expect(validateConcreteSyntaxMapVerticalPlacements({
      Drone: {
        three_d: {
          verticalPlacement: {
            mode: 'adjustable',
            defaultBaseZMm: -1,
            minBaseZMm: 0,
          },
        },
      },
    })).toEqual([
      'concreteSyntaxByMetaClassId["Drone"].three_d.verticalPlacement.defaultBaseZMm must be greater than or equal to concreteSyntaxByMetaClassId["Drone"].three_d.verticalPlacement.minBaseZMm',
    ]);
  });

  it('validates instance-level placement overrides in presentation appearance', () => {
    expect(validatePresentation({
      appearance: {
        verticalPlacement: { mode: 'adjustable', stepMm: -50 },
      },
    })).toEqual([
      'presentation.appearance.verticalPlacement.stepMm must be greater than 0',
    ]);
  });

  it('uses the shared axis and base-center formulas', () => {
    expect(domainToRenderPosition({ x: 1200, y: 800, z: 4500 }))
      .toEqual([1200, 4500, -800]);
    expect(renderToDomainPosition({ x: 1200, y: 4500, z: -800 }))
      .toEqual({ x: 1200, y: 800, z: 4500 });
    expect(axisExtents({ extentXMm: 1200, extentYMm: 800, extentZMm: 400 }))
      .toEqual({ x: 1200, y: 800, z: 400 });
    expect(domainExtentsToRender({ extentXMm: 1200, extentYMm: 800, extentZMm: 400 }))
      .toEqual([1200, 400, 800]);
    expect(baseCenterMeters(4500, 400)).toBe(4.7);
  });
});
