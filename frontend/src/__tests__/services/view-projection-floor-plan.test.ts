import { Diagram, Metamodel, Model, RepresentationDescription, Viewpoint } from '../../models/types';
import { metamodelService } from '../../services/metamodel';
import { modelService } from '../../services/model';
import { viewProjectionService } from '../../services/diagram/view-projection.service';
import viewpointService from '../../services/viewpoint.service';

const metamodel = {
  id: 'mm-plan',
  name: 'Plan',
  classes: [
    { id: 'class-rack', name: 'Rack', placement: '3d' },
    { id: 'class-task', name: 'Task', placement: 'none' },
  ].map(cls => ({ eClass: 'EClass', abstract: false, superTypes: [], attributes: [], references: [], ...cls })),
} as unknown as Metamodel;

const model: Model = {
  id: 'model-plan',
  name: 'Plan',
  metamodelId: metamodel.id,
  conformsTo: metamodel.id,
  elements: [
    {
      id: 'rack-1',
      modelElementId: 'class-rack',
      style: { name: 'Rack' },
      references: {},
      presentation: { position2D: { x: 5, y: 6 }, size2D: { width: 120, height: 80 } },
      placement: {
        position: { x: 2000, y: -1000, z: 300 },
        size: { extentXMm: 4000, extentYMm: 1000, extentZMm: 2000 },
        rotationZ: 90,
      },
    },
    {
      id: 'task-1',
      modelElementId: 'class-task',
      style: { name: 'Task' },
      references: {},
      presentation: { position2D: { x: 40, y: 50 }, size2D: { width: 100, height: 60 } },
    },
  ],
};

const representation = (positions?: 'layout' | 'floorPlan'): RepresentationDescription => ({
  id: 'representation-plan',
  name: 'Plan',
  viewpointId: 'viewpoint-plan',
  kind: 'diagram',
  visibleMetaClassIds: [],
  creatableMetaClassIds: [],
  ...(positions && { positions }),
});

const diagram: Diagram = {
  id: 'diagram-plan',
  name: 'Plan',
  modelId: model.id,
  includedElementIds: ['rack-1', 'task-1'],
  elements: [],
  schemaVersion: 2,
};

const project = (positions?: 'layout' | 'floorPlan') => {
  const description = representation(positions);
  const viewpoint: Viewpoint = { id: 'viewpoint-plan', name: 'Plan', metamodelId: metamodel.id, representationDescriptions: [description] };
  jest.spyOn(viewpointService, 'resolveRepresentationDescription').mockReturnValue({ viewpoint, representationDescription: description });
  const elements = viewProjectionService.materializeDiagram(diagram).elements;
  return { rack: elements.find(element => element.id === 'rack-1')!, task: elements.find(element => element.id === 'task-1')! };
};

describe('view projection positions', () => {
  beforeEach(() => {
    jest.spyOn(modelService, 'getModelById').mockReturnValue(model);
    jest.spyOn(metamodelService, 'getMetamodelById').mockReturnValue(metamodel);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('draws every element at its layout position by default and gives placed nodes their placement', () => {
    const { rack, task } = project();

    expect(rack).toEqual(expect.objectContaining({ x: 5, y: 6, width: 120, height: 80 }));
    expect(rack.placement).toEqual(model.elements[0].placement);
    expect(task).toEqual(expect.objectContaining({ x: 40, y: 50, width: 100, height: 60 }));
    expect(task.placement).toBeUndefined();
  });

  it('draws placed elements at their placement on a floor plan, seen from above', () => {
    const { rack, task } = project('floorPlan');

    // Turned by 90 degrees, the 4000 x 1000 mm footprint is 50 x 200 pixels, centred on (100, 50).
    expect(rack.x).toBeCloseTo(75);
    expect(rack.y).toBeCloseTo(-50);
    expect(rack.width).toBeCloseTo(50);
    expect(rack.height).toBeCloseTo(200);
    expect(task).toEqual(expect.objectContaining({ x: 40, y: 50, width: 100, height: 60 }));
  });

  it('shows the same layout in every layout view', () => {
    expect(project('layout')).toEqual(project());
  });
});
