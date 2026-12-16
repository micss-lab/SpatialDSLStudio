import { DiagramElement, Model } from '../../models/types';

jest.mock('../../services/diagram/diagram-crud.service', () => ({
  diagramCrudService: {
    getDiagramById: jest.fn(),
    getDiagramsRef: jest.fn(() => [])
  }
}));

jest.mock('../../services/diagram/view-projection.service', () => ({
  viewProjectionService: {
    getIncludedElementIds: jest.fn(() => []),
    materializeDiagram: jest.fn()
  }
}));

jest.mock('../../services/viewpoint.service', () => ({
  viewpointService: {
    resolveRepresentationDescription: jest.fn(() => ({}))
  }
}));

jest.mock('../../services/model', () => ({
  modelService: {
    getModelById: jest.fn(),
    updateModelElementPresentation: jest.fn(() => true),
    updateModelElementPlacement: jest.fn(() => true),
    updateModelElementProperties: jest.fn(() => true)
  }
}));

jest.mock('../../services/diagram/diagram-api-sync.service', () => ({
  diagramApiSyncService: {
    updateModelElementPresentation: jest.fn(() =>
      Promise.resolve({ id: 'diagram-1', elements: [] })
    )
  }
}));

import { diagramService } from '../../services/diagram/diagram.service';
import { diagramCrudService } from '../../services/diagram/diagram-crud.service';
import { viewProjectionService } from '../../services/diagram/view-projection.service';
import { viewpointService } from '../../services/viewpoint.service';
import { modelService } from '../../services/model';
import { diagramApiSyncService } from '../../services/diagram/diagram-api-sync.service';

const diagram = { id: 'diagram-1', modelId: 'model-1', elements: [] };

const model = {
  id: 'model-1',
  name: 'Warehouse',
  conformsTo: 'mm-1',
  elements: [
    {
      id: 'el-1',
      modelElementId: 'class-rack',
      style: { name: 'Rack A' },
      references: {},
      presentation: { position2D: { x: 1, y: 2 } },
      placement: { position: { x: 1000, y: 2000, z: 4500 } }
    }
  ]
} as unknown as Model;

const node = (placed: boolean): DiagramElement => ({
  id: 'el-1',
  type: 'node',
  modelElementId: 'class-rack',
  x: 40,
  y: -110,
  width: 20,
  height: 20,
  style: { linkedModelElementId: 'el-1' },
  ...(placed && { placement: { position: { x: 1000, y: 2000, z: 4500 } } })
});

const useView = (positions: 'layout' | 'floorPlan', placed = true) => {
  (viewpointService.resolveRepresentationDescription as jest.Mock).mockReturnValue({
    representationDescription: { id: 'rep-1', kind: 'diagram', positions }
  });
  (viewProjectionService.materializeDiagram as jest.Mock).mockReturnValue({ ...diagram, elements: [node(placed)] });
};

beforeEach(() => {
  (diagramCrudService.getDiagramById as jest.Mock).mockReturnValue(diagram);
  (diagramCrudService.getDiagramsRef as jest.Mock).mockReturnValue([]);
  (modelService.updateModelElementPresentation as jest.Mock).mockReturnValue(true);
  (modelService.updateModelElementPlacement as jest.Mock).mockReturnValue(true);
  (diagramApiSyncService.updateModelElementPresentation as jest.Mock).mockResolvedValue({ id: 'diagram-1', elements: [] });
  (viewProjectionService.getIncludedElementIds as jest.Mock).mockReturnValue(['el-1']);
  (modelService.getModelById as jest.Mock).mockReturnValue(model);
  useView('layout');
});

describe('layout and placement updates from views', () => {
  it('saves a 3D move as the placement and leaves the layout alone', () => {
    diagramService.updateElement('diagram-1', 'el-1', { placement: { position: { x: 500, y: 700, z: 300 } } });

    expect(modelService.updateModelElementPlacement).toHaveBeenCalledWith(
      'model-1', 'el-1', { position: { x: 500, y: 700, z: 300 } }
    );
    expect(modelService.updateModelElementPresentation).not.toHaveBeenCalled();
  });

  it('saves a 2D move as the layout and leaves the placement alone', () => {
    diagramService.updateElement('diagram-1', 'el-1', { x: 30, y: 40 });

    expect(modelService.updateModelElementPresentation).toHaveBeenCalledWith(
      'model-1', 'el-1', { position2D: { x: 30, y: 40 } }
    );
    expect(modelService.updateModelElementPlacement).not.toHaveBeenCalled();
  });

  it('saves a drag in a layout view as the layout', async () => {
    await diagramService.updateModelElementPresentationInView('diagram-1', 'el-1', { position2D: { x: 10, y: 20 } });

    expect(modelService.updateModelElementPresentation).toHaveBeenCalledWith(
      'model-1', 'el-1', { position2D: { x: 10, y: 20 } }
    );
    expect(diagramApiSyncService.updateModelElementPresentation).toHaveBeenCalledWith(
      'diagram-1', 'el-1', { position2D: { x: 10, y: 20 } }
    );
    expect(modelService.updateModelElementPlacement).not.toHaveBeenCalled();
  });

  it('saves a drag of a placed element on a floor plan as its placement position', async () => {
    useView('floorPlan');

    await diagramService.updateModelElementPresentationInView('diagram-1', 'el-1', {
      position2D: { x: 90, y: -160 },
      size2D: { width: 300, height: 300 }
    });

    // The box centre (100, -150) at 20 mm per pixel, with Y up in the world.
    expect(modelService.updateModelElementPlacement).toHaveBeenCalledWith(
      'model-1', 'el-1', { position: { x: 2000, y: 3000, z: 4500 } }
    );
    expect(modelService.updateModelElementPresentation).not.toHaveBeenCalled();
    expect(diagramApiSyncService.updateModelElementPresentation).not.toHaveBeenCalled();
  });

  it('keeps the layout for an element without a placement on a floor plan', async () => {
    useView('floorPlan', false);

    await diagramService.updateModelElementPresentationInView('diagram-1', 'el-1', { position2D: { x: 10, y: 20 } });

    expect(modelService.updateModelElementPresentation).toHaveBeenCalledWith(
      'model-1', 'el-1', { position2D: { x: 10, y: 20 } }
    );
    expect(modelService.updateModelElementPlacement).not.toHaveBeenCalled();
  });
});
