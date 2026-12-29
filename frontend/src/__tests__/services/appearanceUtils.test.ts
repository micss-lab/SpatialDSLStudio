import {
  defaultAppearance,
  getAppearanceSettings,
  getElementDisplayName,
  getFillColor,
  getStrokeColor,
  getStrokeWidth,
  getEdgeEndpointPair,
  formatLabel,
  getArrowhead,
  getPolylineMidpoint,
  getShapeBoundaryPoint,
  getShapeGeometry,
  getNearestAttachmentOnBoundary,
  getSelfReferencePath,
  AppearanceSettings,
} from '../../components/diagram/2d/utils/appearanceUtils';

function makeDiagramElement(styleOverrides: any = {}): any {
  return {
    id: 'elem-1',
    modelElementId: 'cls-1',
    position: { x: 0, y: 0, z: 0 },
    size: { width: 100, height: 60 },
    style: {
      name: 'MyElement',
      ...styleOverrides,
    },
  };
}

describe('defaultAppearance', () => {
  it('has expected default values', () => {
    expect(defaultAppearance.type).toBe('rectangle');
    expect(defaultAppearance.color).toBe('#4287f5');
    expect(defaultAppearance.strokeColor).toBe('black');
    expect(defaultAppearance.strokeWidth).toBe(1);
  });
});

describe('getAppearanceSettings', () => {
  it('returns default appearance when no style set', () => {
    const element = makeDiagramElement();
    const result = getAppearanceSettings(element);
    expect(result).toEqual(defaultAppearance);
  });

  it('parses appearance from element style JSON', () => {
    const element = makeDiagramElement({
      appearance: JSON.stringify({ type: 'ellipse', color: '#ff0000', fillColor: '#ff0000', strokeColor: 'red', strokeWidth: 2 }),
    });
    const result = getAppearanceSettings(element);
    expect(result.type).toBe('ellipse');
    expect(result.color).toBe('#ff0000');
  });

  it('sets shape to type when shape is missing from parsed appearance', () => {
    const element = makeDiagramElement({
      appearance: JSON.stringify({ type: 'diamond', color: '#ff0000', fillColor: '#ff0000', strokeColor: 'black', strokeWidth: 1 }),
    });
    const result = getAppearanceSettings(element);
    expect(result.shape).toBe('diamond');
  });

  it('falls back to defaults on malformed appearance JSON', () => {
    const element = makeDiagramElement({ appearance: 'not-json{{}' });
    const result = getAppearanceSettings(element);
    expect(result).toEqual(defaultAppearance);
  });

  it('checks linked model element appearance when element has no appearance', () => {
    const element = makeDiagramElement({ linkedModelElementId: 'model-elem-1' });
    const model = {
      id: 'model-1',
      name: 'Test',
      metamodelId: 'mm-1',
      conformsTo: 'mm-1',
      elements: [
        {
          id: 'model-elem-1',
          modelElementId: 'cls-1',
          attributes: {},
          style: {
            name: 'LinkedElem',
            appearance: JSON.stringify({ type: 'triangle', color: '#00ff00', fillColor: '#00ff00', strokeColor: 'green', strokeWidth: 3 }),
          },
        },
      ],
      connections: [],
    } as any;

    const result = getAppearanceSettings(element, model);
    expect(result.type).toBe('triangle');
    expect(result.color).toBe('#00ff00');
  });
});

describe('getElementDisplayName', () => {
  it('returns element own name when not linked', () => {
    const element = makeDiagramElement({ name: 'MyElement' });
    expect(getElementDisplayName(element)).toBe('MyElement');
  });

  it('returns Unnamed when no name set', () => {
    const element = makeDiagramElement({ name: '' });
    expect(getElementDisplayName(element)).toBe('Unnamed');
  });

  it('returns linked element name when linked', () => {
    const element = makeDiagramElement({ linkedModelElementId: 'model-elem-1', name: 'ElementName' });
    const model = {
      elements: [
        {
          id: 'model-elem-1',
          style: { name: 'LinkedName' },
        },
      ],
    } as any;

    expect(getElementDisplayName(element, model)).toBe('LinkedName');
  });

  it('falls back to element name when linked element not found', () => {
    const element = makeDiagramElement({ linkedModelElementId: 'nonexistent', name: 'FallbackName' });
    const model = { elements: [] } as any;

    expect(getElementDisplayName(element, model)).toBe('FallbackName');
  });
});

describe('getFillColor', () => {
  const appearance: AppearanceSettings = {
    type: 'rectangle',
    shape: 'rectangle',
    color: '#4287f5',
    fillColor: '#ff0000',
    strokeColor: 'black',
    strokeWidth: 1,
  };

  it('returns highlight color when highlighted', () => {
    const result = getFillColor(appearance, true);
    expect(result).toBe('rgba(255, 165, 0, 0.2)');
  });

  it('returns fillColor when not highlighted', () => {
    const result = getFillColor(appearance, false);
    expect(result).toBe('#ff0000');
  });

  it('falls back to color when fillColor not set', () => {
    const appWithoutFill = { ...appearance, fillColor: undefined } as any;
    const result = getFillColor(appWithoutFill, false);
    expect(result).toBe('#4287f5');
  });

  it('falls back to default when neither color nor fillColor set', () => {
    const appWithoutColors = { ...appearance, fillColor: undefined, color: undefined } as any;
    const result = getFillColor(appWithoutColors, false);
    expect(result).toBe('#4287f5');
  });
});

describe('getStrokeColor', () => {
  const appearance: AppearanceSettings = {
    type: 'rectangle',
    shape: 'rectangle',
    color: '#4287f5',
    fillColor: '#4287f5',
    strokeColor: '#333333',
    strokeWidth: 1,
  };

  it('returns highlight orange when highlighted', () => {
    const result = getStrokeColor(appearance, false, true);
    expect(result).toBe('#FFA500');
  });

  it('returns selection blue when selected and not highlighted', () => {
    const result = getStrokeColor(appearance, true, false);
    expect(result).toBe('#3f51b5');
  });

  it('returns appearance stroke color when not selected or highlighted', () => {
    const result = getStrokeColor(appearance, false, false);
    expect(result).toBe('#333333');
  });

  it('falls back to black when no strokeColor', () => {
    const appWithoutStroke = { ...appearance, strokeColor: undefined } as any;
    const result = getStrokeColor(appWithoutStroke, false, false);
    expect(result).toBe('black');
  });
});

describe('getStrokeWidth', () => {
  const appearance: AppearanceSettings = {
    type: 'rectangle',
    shape: 'rectangle',
    color: '#4287f5',
    fillColor: '#4287f5',
    strokeColor: 'black',
    strokeWidth: 2,
  };

  it('increases stroke width when selected', () => {
    const result = getStrokeWidth(appearance, true, false);
    expect(result).toBe(3);
  });

  it('increases stroke width when highlighted', () => {
    const result = getStrokeWidth(appearance, false, true);
    expect(result).toBe(3);
  });

  it('returns base width when neither selected nor highlighted', () => {
    const result = getStrokeWidth(appearance, false, false);
    expect(result).toBe(2);
  });

  it('defaults to 1 when strokeWidth not set', () => {
    const appWithoutWidth = { ...appearance, strokeWidth: undefined } as any;
    const result = getStrokeWidth(appWithoutWidth, false, false);
    expect(result).toBe(1);
  });
});

describe('getNearestAttachmentOnBoundary', () => {
  const ownerBounds = { x: 100, y: 100, width: 200, height: 80 };

  it('returns the nearest side and clamped offset ratio', () => {
    const result = getNearestAttachmentOnBoundary(ownerBounds, { x: 305, y: 130 });

    expect(result.side).toBe('right');
    expect(result.attachmentOffsetRatio).toBe(0.375);
  });

  it('respects allowed sides', () => {
    const result = getNearestAttachmentOnBoundary(ownerBounds, { x: 305, y: 130 }, ['top', 'bottom']);

    expect(result.side).toBe('top');
    expect(result.attachmentOffsetRatio).toBe(1);
  });
});

describe('getEdgeEndpointPair', () => {
  it('uses a pin center when requested', () => {
    const source = {
      id: 'pin-1',
      type: 'node',
      modelElementId: 'pin',
      x: 10,
      y: 20,
      width: 16,
      height: 16,
      style: {},
    } as any;
    const target = {
      id: 'node-1',
      type: 'node',
      modelElementId: 'action',
      x: 100,
      y: 20,
      width: 100,
      height: 60,
      style: {},
    } as any;

    const result = getEdgeEndpointPair(source, target, true, false);

    expect(result.source).toEqual({ x: 18, y: 28 });
    expect(result.target.x).toBeLessThan(150);
  });
});

describe('edge endpoint clipping', () => {
  const node = (id: string, x: number, y: number, width: number, height: number) => ({
    id, type: 'node', modelElementId: id, x, y, width, height, style: {},
  }) as any;
  // Centres: wide at (150, 50), far at (450, 50), below at (150, 250).
  const wide = node('wide', 50, 20, 200, 60);
  const far = node('far', 400, 20, 100, 60);
  const below = node('below', 100, 220, 100, 60);

  it('ends arrows on the rectangle border instead of a circle inside it', () => {
    const { source, target } = getEdgeEndpointPair(wide, far);
    expect(source).toEqual({ x: 250, y: 50 });
    expect(target).toEqual({ x: 400, y: 50 });
  });

  it('ends a self-reference or colocated nodes on opposite sides', () => {
    const { source, target } = getEdgeEndpointPair(wide, wide);
    expect(source).toEqual({ x: 250, y: 50 });
    expect(target).toEqual({ x: 50, y: 50 });
  });

  it('stores a self-reference path whose inner points are all bends', () => {
    const path = getSelfReferencePath(below);
    expect(path).toEqual([
      { x: 150, y: 250 },
      { x: 190, y: 220 },
      { x: 190, y: 320 },
      { x: 150, y: 320 },
      { x: 150, y: 250 },
    ]);
    const bends = path.slice(1, -1);
    const { source, target } = getEdgeEndpointPair(below, below, false, false, {
      sourceToward: bends[0],
      targetToward: bends[bends.length - 1],
    });
    expect(source).toEqual({ x: 190, y: 220 });
    expect(target).toEqual({ x: 150, y: 280 });
  });

  it('clips towards the first and last bend points when the edge has bends', () => {
    const { source, target } = getEdgeEndpointPair(wide, below, false, false, {
      sourceToward: { x: 400, y: 50 },
      targetToward: { x: 400, y: 250 },
    });
    expect(source).toEqual({ x: 250, y: 50 });
    expect(target).toEqual({ x: 200, y: 250 });
  });

  it.each([
    ['circle', { x: 180, y: 50 }],
    ['ellipse', { x: 250, y: 50 }],
    ['diamond', { x: 250, y: 50 }],
  ])('follows the %s outline', (shape, expected) => {
    const { source } = getEdgeEndpointPair(wide, far, false, false, { sourceShape: shape });
    expect(source.x).toBeCloseTo(expected.x, 9);
    expect(source.y).toBeCloseTo(expected.y, 9);
  });

  it('meets diagonal rays on the ellipse and rhombus outlines', () => {
    const geometry = (shape: string) => getShapeGeometry(node('n', 0, 0, 200, 100), shape);
    const toward = { x: 300, y: 150 }; // along the box diagonal from the centre (100, 50)
    const onEllipse = getShapeBoundaryPoint(geometry('ellipse'), toward);
    expect(((onEllipse.x - 100) / 100) ** 2 + ((onEllipse.y - 50) / 50) ** 2).toBeCloseTo(1, 9);
    const onDiamond = getShapeBoundaryPoint(geometry('diamond'), toward);
    expect(Math.abs(onDiamond.x - 100) / 100 + Math.abs(onDiamond.y - 50) / 50).toBeCloseTo(1, 9);
    const onBox = getShapeBoundaryPoint(geometry('rectangle'), toward);
    expect(onBox).toEqual({ x: 200, y: 100 });
  });

  it('uses the drawn square, which is width by width from the top-left corner', () => {
    expect(getShapeGeometry(node('pin', 10, 20, 16, 30), 'square')).toEqual({
      kind: 'box', center: { x: 18, y: 28 }, halfWidth: 8, halfHeight: 8,
    });
  });

  it('clips pins to their border instead of their centre', () => {
    const pin = node('pin', 92, 42, 16, 16); // centre (100, 50)
    const { source } = getEdgeEndpointPair(pin, far, false, false, { sourceShape: 'square' });
    expect(source).toEqual({ x: 108, y: 50 });
  });
});

describe('formatLabel', () => {
  it('shows the edge name without a label format', () => {
    expect(formatLabel(undefined, 'flowsTo')).toBe('flowsTo');
    expect(formatLabel(undefined, '')).toBeUndefined();
  });

  it('fills name and attribute placeholders and hides labels whose placeholders are all empty', () => {
    expect(formatLabel('[{guard}]', 'flowsTo', { guard: 'in stock' })).toBe('[in stock]');
    expect(formatLabel('[{guard}]', 'flowsTo', {})).toBeUndefined();
    expect(formatLabel('{name}: {weight}', 'feeds', { weight: 3 })).toBe('feeds: 3');
    expect(formatLabel('invokes', 'invokes')).toBe('invokes');
  });

  it('takes away the brackets around an empty value only', () => {
    const format = '[{Guard}] {Action}';
    expect(formatLabel(format, 'step', { Guard: 'TooDry', Action: 'OpenValve' })).toBe('[TooDry] OpenValve');
    expect(formatLabel(format, 'step', { Action: 'OpenValve' })).toBe('OpenValve');
    expect(formatLabel(format, 'step', { Guard: 'TooDry' })).toBe('[TooDry]');
    expect(formatLabel('{name} ({Tokens})', 'Wet', {})).toBe('Wet');
    expect(formatLabel('{name} ({Tokens})', 'Wet', { Tokens: 0 })).toBe('Wet (0)');
  });
});

describe('getPolylineMidpoint', () => {
  it('returns the point halfway along the path length', () => {
    expect(getPolylineMidpoint([{ x: 0, y: 0 }, { x: 100, y: 0 }])).toEqual({ x: 50, y: 0 });
    expect(getPolylineMidpoint([{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 300, y: 100 }])).toEqual({ x: 100, y: 100 });
  });
});

describe('getArrowhead', () => {
  const [from, tip] = [{ x: 0, y: 50 }, { x: 100, y: 50 }];

  it('ends each kind of arrowhead at the tip, and fills only the closed ones', () => {
    const triangle = [{ x: 90, y: 55 }, tip, { x: 90, y: 45 }];
    expect(getArrowhead(from, tip)).toEqual({ points: triangle, closed: true });
    expect(getArrowhead(from, tip, 'filled')).toEqual({ points: triangle, closed: true });
    expect(getArrowhead(from, tip, 'open')).toEqual({ points: triangle, closed: false });
    expect(getArrowhead(from, tip, 'diamond')).toEqual({ points: [tip, { x: 92, y: 55 }, { x: 84, y: 50 }, { x: 92, y: 45 }], closed: true });
  });

  it('draws none when the notation says so, or when the line has no length', () => {
    expect(getArrowhead(from, tip, 'none')).toBeUndefined();
    expect(getArrowhead(tip, tip)).toBeUndefined();
  });
});
