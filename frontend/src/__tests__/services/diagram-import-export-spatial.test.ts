import { metamodelService } from '../../services/metamodel';
import { modelService } from '../../services/model';
import { DiagramImportExportService } from '../../services/diagram/diagram-import-export.service';

jest.mock('../../services/model', () => ({
  modelService: { getModelById: jest.fn(), updateModel: jest.fn() },
}));

jest.mock('../../services/metamodel', () => ({
  metamodelService: { getMetamodelById: jest.fn() },
}));

const mockedModelService = modelService as jest.Mocked<typeof modelService>;
const mockedMetamodelService = metamodelService as jest.Mocked<typeof metamodelService>;

const legacyView = {
  id: 'diagram-1',
  name: 'Aerial',
  modelId: 'model-1',
  elements: [{
    id: 'drone-1',
    type: 'node',
    modelElementId: 'InspectionDrone',
    x: 10,
    y: 20,
    width: 70,
    height: 70,
    style: {
      position3D: { x: 1000, y: 2000 },
      widthMm: 1200,
      heightMm: 1200,
      depthMm: 400,
    },
  }],
};

describe('diagram JSON import and export', () => {
  beforeEach(() => {
    mockedModelService.getModelById.mockReturnValue({
      id: 'model-1',
      conformsTo: 'metamodel-1',
      elements: [{ id: 'drone-1', modelElementId: 'InspectionDrone', style: { name: 'Drone' }, references: {} }],
    } as any);
    mockedMetamodelService.getMetamodelById.mockReturnValue({
      id: 'metamodel-1',
      classes: [{ id: 'InspectionDrone', name: 'InspectionDrone', placement: '3d', superTypes: [] }],
    } as any);
  });

  it('turns a version 1 view file into a version 2 view and moves its node data into the model', () => {
    const service = new DiagramImportExportService();
    const save = jest.fn();
    const imported = service.importDiagramFromJSON(JSON.stringify(legacyView), save);

    expect(imported.diagram).toEqual(expect.objectContaining({
      elements: [],
      includedElementIds: ['drone-1'],
      schemaVersion: 2,
    }));
    expect(save).toHaveBeenCalledTimes(1);
    expect(mockedModelService.updateModel).toHaveBeenCalledWith('model-1', {
      elements: [expect.objectContaining({
        id: 'drone-1',
        presentation: { position2D: { x: 10, y: 20 }, size2D: { width: 70, height: 70 } },
        placement: {
          position: { x: 1000, y: 2000, z: 0 },
          size: { extentXMm: 1200, extentYMm: 1200, extentZMm: 400 },
        },
      })],
    });
  });

  it('imports a version 2 view file as it is', () => {
    const service = new DiagramImportExportService();
    const save = jest.fn();
    const view = { id: 'diagram-2', name: 'Plan', modelId: 'model-1', elements: [], includedElementIds: ['drone-1'], schemaVersion: 2 };
    const imported = service.importDiagramFromJSON(JSON.stringify(view), save);

    expect(imported.diagram).toEqual({ ...view, migrationWarnings: [] });
    expect(mockedModelService.updateModel).not.toHaveBeenCalled();
    expect(JSON.parse(service.exportDiagramToJSON(imported.diagram!)!)).toEqual(imported.diagram);
  });
});
