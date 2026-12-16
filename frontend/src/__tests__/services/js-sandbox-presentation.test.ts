import {
  prepareContextForJS,
  createJSSandbox,
  evaluateInSandbox
} from '../../services/constraint/js/js.sandbox';
import { Model, ModelElement, Metamodel } from '../../models/types';

const metamodel = {
  id: 'mm-1',
  name: 'WarehouseMM',
  classes: [
    { id: 'class-rack', name: 'Rack', placement: '3d', attributes: [], references: [], constraints: [] }
  ],
  constraints: []
} as unknown as Metamodel;

const placedElement: ModelElement = {
  id: 'el-1',
  modelElementId: 'class-rack',
  style: { name: 'Rack A' },
  references: {},
  presentation: {
    position2D: { x: 120, y: 80 }
  },
  placement: {
    position: { x: 1200, y: 800, z: 4500 },
    size: { extentXMm: 1000, extentYMm: 400, extentZMm: 2000 },
    rotationZ: 90
  }
};

const unplacedElement: ModelElement = {
  id: 'el-2',
  modelElementId: 'class-rack',
  style: { name: 'Rack B' },
  references: {}
};

const makeModel = (elements: ModelElement[]): Model =>
  ({
    id: 'model-1',
    name: 'Warehouse',
    metamodelId: 'mm-1',
    conformsTo: 'mm-1',
    elements
  } as Model);

describe('prepareContextForJS placement exposure', () => {
  it('leaves spatial fields undefined for elements without a layout or placement', () => {
    const context = prepareContextForJS(unplacedElement, makeModel([unplacedElement]), metamodel);

    expect(context.self.placement).toEqual({});
    expect(context.self.position2D).toBeUndefined();
    expect(context.self.name).toBe('Rack B');
  });

  it('exposes the layout and the placement on self', () => {
    const context = prepareContextForJS(placedElement, makeModel([placedElement]), metamodel);

    expect(context.self.position2D).toEqual({ x: 120, y: 80 });
    expect(context.self.placement).toEqual({
      position: { x: 1200, y: 800, z: 4500 },
      size: { extentXMm: 1000, extentYMm: 400, extentZMm: 2000 },
      rotationZ: 90
    });
  });

  it('keeps the placement field over an attribute value with the same name', () => {
    const overridden: ModelElement = {
      ...placedElement,
      style: { name: 'Rack A', placement: 'north wall' }
    };
    const context = prepareContextForJS(overridden, makeModel([overridden]), metamodel);

    expect(context.self.placement.position).toEqual({ x: 1200, y: 800, z: 4500 });
  });

  it('exposes placement on peer elements via model.elements', () => {
    const context = prepareContextForJS(
      unplacedElement,
      makeModel([unplacedElement, placedElement]),
      metamodel
    );

    const peer = context.model.elements.find((e: any) => e.id === 'el-1');
    expect(peer.placement.position).toEqual({ x: 1200, y: 800, z: 4500 });
    expect(peer.name).toBe('Rack A');
  });

  it('exposes placement on referenced elements', () => {
    const referencing: ModelElement = {
      id: 'el-3',
      modelElementId: 'class-rack',
      style: { name: 'Rack C' },
      references: { neighbor: 'el-1', shelves: ['el-1'] }
    };
    const context = prepareContextForJS(
      referencing,
      makeModel([referencing, placedElement]),
      metamodel
    );

    expect(context.self.neighbor.placement.position).toEqual({ x: 1200, y: 800, z: 4500 });
    expect(context.self.shelves[0].placement.position).toEqual({ x: 1200, y: 800, z: 4500 });
  });

  it('evaluates a spatial constraint against real placement values end-to-end', () => {
    const context = prepareContextForJS(placedElement, makeModel([placedElement]), metamodel);
    const sandbox = createJSSandbox(context, makeModel([placedElement]));

    const result = evaluateInSandbox(
      'self.placement.position && self.placement.position.x >= 0 && self.placement.position.y >= 0',
      sandbox
    );

    expect(result).toBe(true);
  });

  it('fails a spatial constraint for out-of-bounds placement', () => {
    const outOfBounds: ModelElement = {
      ...placedElement,
      id: 'el-4',
      placement: { position: { x: -50, y: 800, z: 0 } }
    };
    const context = prepareContextForJS(outOfBounds, makeModel([outOfBounds]), metamodel);
    const sandbox = createJSSandbox(context, makeModel([outOfBounds]));

    const result = evaluateInSandbox(
      '!self.placement.position || (self.placement.position.x >= 0 && self.placement.position.y >= 0)',
      sandbox
    );

    expect(result).not.toBe(true);
  });
});

describe('evaluateInSandbox', () => {
  const sandboxFor = (style: Record<string, unknown>) => {
    const element: ModelElement = { id: 'el-5', modelElementId: 'class-rack', style, references: {} };
    return createJSSandbox(prepareContextForJS(element, makeModel([element]), metamodel), makeModel([element]));
  };

  it('evaluates an expression whose strings or names contain statement words', () => {
    const expression = "['fifo', 'for each', 'return'].includes(self.Policy) && self.platform !== 'lift'";

    expect(evaluateInSandbox(expression, sandboxFor({ Policy: 'fifo', platform: 'dock' }))).toBe(true);
    expect(evaluateInSandbox(expression, sandboxFor({ Policy: 'round-robin', platform: 'dock' }))).not.toBe(true);
    expect(evaluateInSandbox(expression, sandboxFor({ Policy: 'fifo', platform: 'lift' }))).not.toBe(true);
  });

  it('runs a body with if and return statements', () => {
    const body = "if (self.Policy === 'fifo') { return true; } return false;";

    expect(evaluateInSandbox(body, sandboxFor({ Policy: 'fifo' }))).toBe(true);
    expect(evaluateInSandbox(body, sandboxFor({ Policy: 'lifo' }))).not.toBe(true);
  });
});
