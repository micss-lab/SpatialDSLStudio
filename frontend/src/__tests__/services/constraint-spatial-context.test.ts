import { prepareContextForJS } from '../../services/constraint/js/js.sandbox';
import { evaluateJSConstraint } from '../../services/constraint/js/js.validation';
import { prepareContextForOCL } from '../../services/constraint/ocl/ocl.context';
import { Model, ModelElement, Metamodel, JSConstraint, MetaClass } from '../../models/types';

// Spatial placement is stored on element.placement, not element.style.
// These tests pin down that JS/OCL constraint contexts expose it, which is
// what makes user-written spatial checks (overlap, bounds, clearance) possible.

const metaClass: MetaClass = {
  id: 'mc-conveyor',
  name: 'Conveyor',
  eClass: 'EClass',
  abstract: false,
  placement: '3d',
  superTypes: [],
  attributes: [],
  references: [],
};

const metamodel: Metamodel = {
  id: 'mm-warehouse',
  name: 'Warehouse',
  eClass: 'EPackage',
  uri: 'http://example.org/warehouse',
  prefix: 'wh',
  classes: [metaClass],
  conformsTo: 'ecore',
};

function makeElement(id: string, placement: ModelElement['placement']): ModelElement {
  return {
    id,
    modelElementId: metaClass.id,
    style: { name: id },
    references: {},
    placement,
  };
}

const conveyorA = makeElement('conveyor-a', {
  position: { x: 1200, y: 400, z: 250 },
  size: { extentXMm: 500, extentYMm: 800, extentZMm: 200 },
  rotationZ: 90,
});

const conveyorB = makeElement('conveyor-b', {
  // A position without Z is read as Z = 0 at the constraint boundary.
  position: { x: 3000, y: 400 } as any,
});

const model: Model = {
  id: 'model-1',
  name: 'Warehouse Model',
  metamodelId: metamodel.id,
  elements: [conveyorA, conveyorB],
  conformsTo: metamodel.id,
};

describe('placement data in constraint contexts', () => {
  it('exposes position, size, and rotation on self for JS constraints', () => {
    const context = prepareContextForJS(conveyorA, model, metamodel);

    expect(context.self.placement.position).toEqual({ x: 1200, y: 400, z: 250 });
    expect(context.self.placement.size).toEqual({ extentXMm: 500, extentYMm: 800, extentZMm: 200 });
    expect(context.self.placement.rotationZ).toBe(90);
  });

  it('exposes spatial fields on model.elements for pairwise checks', () => {
    const context = prepareContextForJS(conveyorA, model, metamodel);
    const other = context.model.elements.find((e: any) => e.id === 'conveyor-b');

    expect(other.placement.position).toEqual({ x: 3000, y: 400, z: 0 });
  });

  it('evaluates a JS constraint that reads spatial placement', () => {
    const constraint: JSConstraint = {
      id: 'c-1',
      name: 'within-hall-x',
      contextClassName: metaClass.name,
      contextClassId: metaClass.id,
      expression: 'self.placement.position !== undefined && self.placement.position.x < 10000',
      isValid: true,
      severity: 'error',
      type: 'javascript',
    };

    const result = evaluateJSConstraint(constraint, conveyorA, model, metamodel);
    expect(result.valid).toBe(true);
    expect(result.issues).toHaveLength(0);
  });

  it('fails a JS spatial constraint when placement violates it', () => {
    const constraint: JSConstraint = {
      id: 'c-2',
      name: 'within-hall-x-tight',
      contextClassName: metaClass.name,
      contextClassId: metaClass.id,
      expression: 'self.placement.position.x < 1000',
      isValid: true,
      severity: 'error',
      type: 'javascript',
    };

    const result = evaluateJSConstraint(constraint, conveyorA, model, metamodel);
    expect(result.valid).toBe(false);
    expect(result.issues).toHaveLength(1);
  });

  it('exposes spatial fields in the OCL evaluation context', () => {
    const context = prepareContextForOCL(conveyorA, model, metamodel);

    expect(context.placement.position).toEqual({ x: 1200, y: 400, z: 250 });
    expect(context.placement.size).toEqual({ extentXMm: 500, extentYMm: 800, extentZMm: 200 });
    expect(context.placement.rotationZ).toBe(90);
  });

  it('gives an empty placement to an element that has none', () => {
    const bare = makeElement('bare', undefined);
    const context = prepareContextForJS(bare, model, metamodel);

    expect(context.self.placement).toEqual({});
  });
});
