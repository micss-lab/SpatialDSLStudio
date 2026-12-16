import { CodegenContextBuilderService } from '../../services/codegeneration/codegen-context-builder.service';
import { CodegenHandlebarsService } from '../../services/codegeneration/codegen-handlebars.service';
import { Metamodel, ModelElement } from '../../models/types';
import Handlebars from 'handlebars';
import { PlacementReadTracker } from '../../services/codegeneration/packaging/placement-reads';

function makeElement(id: string, name: string, modelElementId = 'Conveyor'): ModelElement {
  return {
    id,
    modelElementId,
    style: { name },
    references: {},
    placement: {
      position: { x: 0, y: 0, z: 0 },
      size: { extentXMm: 100, extentYMm: 200, extentZMm: 50 },
    },
  };
}

const metamodel: Metamodel = {
  id: 'metamodel-1',
  name: 'Warehouse',
  eClass: 'EPackage',
  uri: 'warehouse',
  prefix: 'warehouse',
  classes: [
    {
      id: 'Conveyor',
      name: 'Conveyor',
      eClass: 'EClass',
      abstract: false,
      placement: '3d',
      superTypes: [],
      attributes: [],
      references: [],
    },
  ],
  enums: [],
  constraints: [],
  conformsTo: 'ecore',
};

describe('CodegenContextBuilderService deterministic ordering', () => {
  it('sorts generated element arrays by stable name/id keys', () => {
    const service = new CodegenContextBuilderService();
    const elements = [
      makeElement('elem-3', 'Conveyor_C'),
      makeElement('elem-1', 'Conveyor_A'),
      makeElement('elem-2', 'Conveyor_B'),
    ];

    const context = service.prepareMultiElementContext(
      elements,
      { id: 'diagram-1', name: 'View', modelId: 'model-1', elements: [] },
      metamodel
    );

    expect(context.elementsByClassName.Conveyor.map((element: any) => element.name)).toEqual([
      'Conveyor_A',
      'Conveyor_B',
      'Conveyor_C',
    ]);
    expect(service.prepareElementsContext(elements).map((element: any) => element.id)).toEqual([
      'elem-1',
      'elem-2',
      'elem-3',
    ]);
  });

  it('uses id as a deterministic fallback when names are equal', () => {
    const service = new CodegenContextBuilderService();
    const elements = [
      makeElement('elem-b', 'Conveyor'),
      makeElement('elem-a', 'Conveyor'),
    ];

    expect(service.sortElementsForGeneration(elements).map(element => element.id)).toEqual([
      'elem-a',
      'elem-b',
    ]);
  });

  it('exposes stable OPC IDs and resolved reference target summaries', () => {
    const service = new CodegenContextBuilderService();
    const first = makeElement('elem-a', 'Conveyor A');
    const second = makeElement('elem-b', 'Conveyor B');
    first.references = { next: second.id };

    const context = service.prepareMultiElementContext(
      [second, first],
      { id: 'diagram-1', name: 'View', modelId: 'model-1', elements: [] },
      metamodel
    );

    expect(context.elementsByClassName.Conveyor[0]).toMatchObject({
      id: 'elem-a',
      opcNodeId: 'Conveyor1',
      generationIndex: 1,
      resolvedReferences: {
        next: {
          id: 'elem-b',
          name: 'Conveyor B',
          className: 'Conveyor',
          opcNodeId: 'Conveyor2',
        },
      },
    });
  });
});

const placementMetamodel = {
  id: 'placement-metamodel',
  classes: [
    { id: 'InspectionDrone', name: 'InspectionDrone', placement: '3d' },
    { id: 'Conveyor', name: 'Conveyor', placement: '3d' },
    { id: 'FloorMark', name: 'FloorMark', placement: '2d' },
    { id: 'Task', name: 'Task', placement: 'none' },
  ].map(cls => ({ eClass: 'EClass', abstract: false, superTypes: [], attributes: [], references: [], ...cls })),
} as unknown as Metamodel;

describe('CodegenContextBuilderService elevation contract', () => {
  it.each([
    [4500, 4500],
    [0, 0],
    [-750, -750],
  ])('exposes z=%s as Z and BaseElevationMm', (z, expected) => {
    const element = makeElement('drone', 'Inspection Drone', 'InspectionDrone');
    element.placement!.position = { x: 1200, y: 800, z };

    const context = new CodegenContextBuilderService().prepareSingleElementContext(element, placementMetamodel);
    expect(context.placement.position).toEqual({ x: 1200, y: 800, z });
    expect(context.Z).toBe(expected);
    expect(context.BaseElevationMm).toBe(expected);
  });

  it('normalizes a two-coordinate position to z = 0', () => {
    const element = makeElement('legacy', 'Legacy');
    element.placement!.position = { x: 5, y: 6 } as any;

    expect(new CodegenContextBuilderService().prepareSingleElementContext(element, placementMetamodel)).toMatchObject({
      placement: { position: { x: 5, y: 6, z: 0 } },
      X: 5,
      Y: 6,
      Z: 0,
      BaseElevationMm: 0,
    });
  });

  it('reads the placement of a view node, including elevation', () => {
    const context = new CodegenContextBuilderService().prepareSingleElementContext({
      id: 'diagram-drone',
      type: 'node',
      modelElementId: 'InspectionDrone',
      style: { name: 'Drone view' },
      placement: { position: { x: 20, y: 30, z: 4700 } },
    }, placementMetamodel);

    expect(context.placement.position).toEqual({ x: 20, y: 30, z: 4700 });
    expect(context.Z).toBe(4700);
  });

  it('does not invent Z for non-spatial elements', () => {
    const context = new CodegenContextBuilderService().prepareSingleElementContext({
      id: 'logical', modelElementId: 'Task', style: { name: 'Pick task' }, references: {},
    }, placementMetamodel);
    expect(context.Z).toBeUndefined();
    expect(context.BaseElevationMm).toBeUndefined();
  });
});

describe('CodegenContextBuilderService placement', () => {
  const placed = (modelElementId: string): ModelElement => ({
    ...makeElement('e', 'Element', modelElementId),
    presentation: {
      position2D: { x: 7, y: 8 },
    },
    placement: {
      position: { x: 1200, y: 800, z: 300 },
      size: { extentXMm: 1000, extentYMm: 400, extentZMm: 2000 },
      rotationZ: 90,
    },
  });

  it('gives a 2D class plan fields and lays it flat at Z = 0', () => {
    expect(new CodegenContextBuilderService().prepareSingleElementContext(placed('FloorMark'), placementMetamodel)).toMatchObject({
      X: 1200, Y: 800, Z: 0, RZ: 90, Length: 1000, Width: 400, Height: 0,
    });
  });

  it('gives a class with placement None no placement fields, not even from its 2D layout', () => {
    const context = new CodegenContextBuilderService().prepareSingleElementContext(placed('Task'), placementMetamodel);
    ['X', 'Y', 'Z', 'RZ', 'Length', 'Width', 'Height', 'BaseElevationMm', 'placement']
      .forEach(field => expect(context).not.toHaveProperty(field));
    expect(context.position2D).toEqual({ x: 7, y: 8 });
    expect(context.name).toBe('Element');
  });

  it('records the placement fields that a template reads on an unplaced class', () => {
    const tracker = new PlacementReadTracker();
    const service = new CodegenContextBuilderService();
    const [task] = service.prepareElementsContext([placed('Task')], placementMetamodel, tracker);
    const { value, warnings } = tracker.track('Tasks', () => [
      Handlebars.compile('{{name}}:{{X}}{{Y}}{{X}}')(task),
      JSON.stringify({ ...task }),
    ]);

    expect(value).toEqual(['Element:', JSON.stringify(task)]);
    expect(value[1]).not.toContain('"X"');
    expect(warnings).toEqual(['Template Tasks reads X, Y of Task elements. Task has placement None, so these values are empty.']);
  });
});

describe('baseCenterMeters Handlebars helper', () => {
  beforeAll(() => new CodegenHandlebarsService().registerAllHelpers());

  it('converts base elevation plus half the vertical extent to metres', () => {
    expect(Handlebars.compile('{{baseCenterMeters Z Height}}')({ Z: 4500, Height: 400 })).toBe('4.7');
    expect(Handlebars.compile('{{baseCenterMeters Z Height}}')({ Z: -500, Height: 200 })).toBe('-0.4');
  });
});
