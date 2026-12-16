import { Metamodel, Model } from '../../models/types';
import { ModelElementCrudService } from '../../services/model/model-element-crud.service';
import { CodegenContextBuilderService } from '../../services/codegeneration/codegen-context-builder.service';

function makeModel(): Model {
  return {
    id: 'model-1',
    name: 'Warehouse',
    metamodelId: 'metamodel-1',
    conformsTo: 'metamodel-1',
    elements: [
      {
        id: 'conveyor-1',
        modelElementId: 'Conveyor',
        style: { name: 'Conveyor_A' },
        references: {},
        presentation: {
          position2D: { x: 100, y: 200 },
        },
        placement: {
          position: { x: 1000, y: -500, z: 4500 },
          size: { extentXMm: 3000, extentYMm: 800, extentZMm: 300 },
        },
      },
    ],
    connections: [],
  };
}

const metamodel = {
  id: 'metamodel-1',
  classes: [{ id: 'Conveyor', name: 'Conveyor', placement: '3d', superTypes: [], attributes: [], references: [] }],
} as unknown as Metamodel;

describe('ModelElementCrudService layout and placement updates', () => {
  it('changes only the layout when the 2D position changes', () => {
    const model = makeModel();
    const service = new ModelElementCrudService();
    const saveCallback = jest.fn();

    const updated = service.updateModelElementPresentation(
      model,
      'conveyor-1',
      { position2D: { x: 130, y: 175 } },
      saveCallback
    );

    expect(updated).toBe(true);
    expect(model.elements[0].presentation?.position2D).toEqual({ x: 130, y: 175 });
    expect(model.elements[0].placement?.position).toEqual({ x: 1000, y: -500, z: 4500 });
    expect(saveCallback).toHaveBeenCalledWith('model-1');
  });

  it('changes only the given placement fields and keeps the layout', () => {
    const model = makeModel();
    const service = new ModelElementCrudService();
    const saveCallback = jest.fn();

    const updated = service.updateModelElementPlacement(
      model,
      'conveyor-1',
      { position: { x: 2500, y: 3000, z: 3000 } },
      saveCallback
    );

    expect(updated).toBe(true);
    expect(model.elements[0].placement).toEqual({
      position: { x: 2500, y: 3000, z: 3000 },
      size: { extentXMm: 3000, extentYMm: 800, extentZMm: 300 },
    });
    expect(model.elements[0].presentation?.position2D).toEqual({ x: 100, y: 200 });
    expect(saveCallback).toHaveBeenCalledWith('model-1');
  });

  it('gives code generation the placement, not the layout', () => {
    const model = makeModel();
    const crudService = new ModelElementCrudService();
    const contextBuilder = new CodegenContextBuilderService();

    crudService.updateModelElementPresentation(model, 'conveyor-1', { position2D: { x: 75, y: 260 } }, jest.fn());
    const context = contextBuilder.prepareSingleElementContext(model.elements[0], metamodel);

    expect(context.X).toBe(1000);
    expect(context.Y).toBe(-500);
    expect(context.Z).toBe(4500);
    expect(context.BaseElevationMm).toBe(4500);
    expect(context.placement.size).toEqual({ extentXMm: 3000, extentYMm: 800, extentZMm: 300 });
  });
});
