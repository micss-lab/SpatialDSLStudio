import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import smartWarehouseMetamodelData from '../../examples/data/smart-warehouse-metamodel.json';
import smartWarehouseModelData from '../../examples/data/smart-warehouse-model.json';
import smartWarehouseViewsData from '../../examples/data/smart-warehouse-views.json';
import smartWarehouseViewpointsData from '../../examples/data/smart-warehouse-viewpoints.json';
import { Diagram, DiagramElement, Metamodel, Model } from '../../models/types';

jest.mock('react-konva', () => {
  const ReactModule = require('react');
  const Stage = ReactModule.forwardRef((stageProps: any, ref: any) => {
    const { children, ...props } = stageProps;
    ReactModule.useImperativeHandle(ref, () => ({
      container: () => ({
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 800 }),
      }),
      width: jest.fn(),
      height: jest.fn(),
      batchDraw: jest.fn(),
    }));
    return ReactModule.createElement('div', { 'data-testid': 'konva-stage', ...props }, children);
  });
  const Group = (groupProps: any) => ReactModule.createElement(
    'div',
    {
      ...(groupProps.onClick ? { role: 'button', tabIndex: 0 } : {}),
      'data-testid': groupProps.name,
      onClick: groupProps.onClick ? () => groupProps.onClick({ cancelBubble: false }) : undefined,
    },
    groupProps.children
  );
  const Text = (textProps: any) => ReactModule.createElement('span', null, textProps.text);
  const Primitive = (primitiveProps: any) => ReactModule.createElement('div', null, primitiveProps.children);
  return {
    Stage,
    Layer: Primitive,
    Rect: Primitive,
    Text,
    Group,
    Line: Primitive,
    Circle: Primitive,
    Image: Primitive,
    Label: Primitive,
    Tag: Primitive,
    Arrow: Primitive,
  };
});

jest.mock('../../components/diagram/shared/hooks', () => {
  const ReactModule = require('react');
  return {
    useDiagramData: jest.fn(),
    useElementSelection: () => {
      const [selectedElement, setSelectedElement] = ReactModule.useState(null);
      return {
        selectedElement,
        setSelectedElement,
        clearSelection: () => setSelectedElement(null),
        isSelected: (id: string) => selectedElement && selectedElement.id === id,
      };
    },
  };
});

jest.mock('../../components/diagram/DiagramElementProperties', () => () => null);
jest.mock('../../components/diagram/RuleVisualizationPanel', () => () => null);
jest.mock('../../components/diagram/ViewValidationPanel', () => () => null);

jest.mock('../../contexts/ProjectContext', () => ({
  useProject: () => ({ project: { id: 'project-1' } }),
}));

jest.mock('../../services/diagram', () => ({
  ...jest.requireActual('../../services/diagram/floor-plan'),
  concreteSyntaxResolver: {
    resolve2D: jest.fn(() => ({ defaultSize: { width: 120, height: 80 } })),
    resolveEdge: jest.fn(() => ({})),
  },
  diagramService: {
    getDiagramById: jest.fn(),
    getPinAttachmentDetails: jest.fn(() => ({ isPin: false })),
    isPinElementInView: jest.fn(() => false),
    addAllModelElementsToView: jest.fn(),
    addElement: jest.fn(),
    updateElement: jest.fn(),
    updateModelElementPresentationInView: jest.fn(),
    deleteElement: jest.fn(),
    removeElementsForModelElement: jest.fn(),
    getCompatiblePinCreationOptions: jest.fn(() => []),
    createPinForOwnerInView: jest.fn(),
  },
  diagramToolExecutionService: {
    executeCreateNodeTool: jest.fn(),
    executeCreateEdgeTool: jest.fn(),
    executeDeleteTool: jest.fn(),
    executeReconnectTool: jest.fn(),
  },
  getExecutableToolType: (tool: any) => (
    tool.type === 'node' ? 'create-node' : tool.type === 'edge' ? 'create-edge' : tool.type
  ),
  viewValidationService: {
    validateDiagram: () => ({ valid: true, issues: [] }),
    findElementForIssue: () => undefined,
    getElementSeverity: () => undefined,
  },
}));

jest.mock('../../services/model', () => ({
  modelService: {
    getModelById: jest.fn(),
    setModelElementReference: jest.fn(),
    updateModelElementProperties: jest.fn(),
    deleteModelElement: jest.fn(),
  },
}));

jest.mock('../../services/viewpoint.service', () => ({
  viewpointService: {
    resolveRepresentationDescription: jest.fn(),
  },
}));

import DiagramEditor from '../../components/diagram/DiagramEditor';
import { useDiagramData } from '../../components/diagram/shared/hooks';
import { diagramService, diagramToolExecutionService, viewValidationService } from '../../services/diagram';
import { viewpointService } from '../../services/viewpoint.service';

const mockedUseDiagramData = useDiagramData as jest.Mock;
const mockedDiagramService = diagramService as any;
const mockedToolService = diagramToolExecutionService as any;
const mockedViewpointService = viewpointService as any;

const warehouseMetamodel = JSON.parse(JSON.stringify(smartWarehouseMetamodelData)) as Metamodel;
const warehouseModel = JSON.parse(JSON.stringify(smartWarehouseModelData)) as Model;
const warehouseViewpoint = smartWarehouseViewpointsData[0];
const floorPlan = warehouseViewpoint.representationDescriptions[0];
const rawView = JSON.parse(JSON.stringify(smartWarehouseViewsData[0])) as Diagram;
const robot = warehouseModel.elements.find(element => (
  element.modelElementId === '10000000-0000-4000-8000-000000000102'
))!;
const robotNode: DiagramElement = {
  id: robot.id,
  type: 'node',
  modelElementId: robot.modelElementId,
  x: robot.presentation?.position2D?.x || 100,
  y: robot.presentation?.position2D?.y || 100,
  width: robot.presentation?.size2D?.width || 120,
  height: robot.presentation?.size2D?.height || 80,
  style: { ...robot.style, linkedModelElementId: robot.id },
};
const diagram: Diagram = { ...rawView, elements: [robotNode] };

beforeEach(() => {
  jest.clearAllMocks();
  mockedUseDiagramData.mockReturnValue({
    diagram,
    setDiagram: jest.fn(),
    metamodel: warehouseMetamodel,
    model: warehouseModel,
    isLoading: false,
  });
  mockedDiagramService.getDiagramById.mockReturnValue(diagram);
  mockedViewpointService.resolveRepresentationDescription.mockReturnValue({
    viewpoint: warehouseViewpoint,
    representationDescription: floorPlan,
  });
  mockedToolService.executeCreateNodeTool.mockResolvedValue({
    ok: true,
    message: 'Mobile Robot created an element.',
    value: {
      id: 'created-robot',
      type: 'node',
      modelElementId: '10000000-0000-4000-8000-000000000102',
      style: {},
    },
  });
  mockedToolService.executeDeleteTool.mockReturnValue({
    ok: true,
    message: 'Delete from Warehouse removed the model element.',
  });
  jest.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  jest.restoreAllMocks();
});

const renderEditor = () => render(
  <MemoryRouter>
    <DiagramEditor diagramId={diagram.id} />
  </MemoryRouter>
);

describe('DiagramEditor authored tool interactions', () => {
  it('runs the Smart Warehouse create-node tool when its palette entry is dropped', async () => {
    renderEditor();

    const toolEntry = screen.getByText('Mobile Robot').closest('[draggable="true"]');
    expect(toolEntry).not.toBeNull();
    fireEvent.dragStart(toolEntry!, {
      dataTransfer: { setData: jest.fn(), effectAllowed: '' },
    });
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'clientX', { value: 240 });
    Object.defineProperty(dropEvent, 'clientY', { value: 180 });
    fireEvent(screen.getByTestId('diagram-canvas-drop-zone'), dropEvent);

    await waitFor(() => {
      expect(mockedToolService.executeCreateNodeTool).toHaveBeenCalledWith(
        diagram.id,
        expect.objectContaining({ id: 'tool-floor-mobile-robot' }),
        expect.objectContaining({ position2D: { x: 240, y: 180 } }),
        // The floor plan places the new robot where it was dropped: the box centre (300, 220) at 20 mm per pixel.
        expect.objectContaining({ position: { x: 6000, y: -4400, z: 0 } })
      );
    });
  });

  it('runs the Smart Warehouse delete tool against the selected diagram node', () => {
    renderEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Delete from Warehouse' }));
    const robotShape = screen.getByText('Mobile Robot Resource').closest('[role="button"]');
    expect(robotShape).not.toBeNull();
    fireEvent.click(robotShape!);

    expect(mockedToolService.executeDeleteTool).toHaveBeenCalledWith(
      diagram.id,
      expect.objectContaining({ id: 'tool-floor-delete' }),
      expect.objectContaining({ id: robot.id, type: 'node' })
    );
  });
});

describe('DiagramEditor focus from a link', () => {
  it('selects the model element that the link names when the view opens', async () => {
    jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1000);
    const find = jest.spyOn(viewValidationService, 'findElementForIssue').mockReturnValue(robotNode);
    render(
      <MemoryRouter>
        <DiagramEditor diagramId={diagram.id} focusElementId={robot.id} />
      </MemoryRouter>
    );

    expect(await screen.findByRole('button', { name: 'Remove from view' })).toBeInTheDocument();
    expect(find).toHaveBeenCalledWith(diagram, expect.objectContaining({ elementId: robot.id }));
  });
});

describe('DiagramEditor behaviour run', () => {
  const behaviourViewpoint = smartWarehouseViewpointsData.find(viewpoint => viewpoint.name === 'Robot Behaviour')!;
  const cycleView = JSON.parse(JSON.stringify(smartWarehouseViewsData.find(view => view.name === 'Default Robot Cycle View'))) as Diagram;
  const named = (name: string) => warehouseModel.elements.find(element => element.style.name === name)!;
  const cycleDiagram: Diagram = {
    ...cycleView,
    elements: cycleView.includedElementIds!.map(id => {
      const element = warehouseModel.elements.find(candidate => candidate.id === id)!;
      return {
        id,
        type: 'node' as const,
        modelElementId: element.modelElementId,
        x: element.presentation?.position2D?.x || 0,
        y: element.presentation?.position2D?.y || 0,
        width: 120,
        height: 60,
        style: { ...element.style, linkedModelElementId: id },
      };
    }),
  };
  const badge = (name: string) => screen.queryByTestId(`behaviour-tokens-${named(name).id}`)?.textContent;
  const node = (name: string) => within(screen.getByTestId('konva-stage')).getByRole('button', { name });

  beforeEach(() => {
    mockedUseDiagramData.mockReturnValue({
      diagram: cycleDiagram,
      setDiagram: jest.fn(),
      metamodel: warehouseMetamodel,
      model: warehouseModel,
      isLoading: false,
    });
    mockedDiagramService.getDiagramById.mockReturnValue(cycleDiagram);
    mockedViewpointService.resolveRepresentationDescription.mockReturnValue({
      viewpoint: behaviourViewpoint,
      representationDescription: behaviourViewpoint.representationDescriptions[0],
    });
  });

  it('offers no run on a view without a state machine or a Petri net', () => {
    mockedUseDiagramData.mockReturnValue({
      diagram,
      setDiagram: jest.fn(),
      metamodel: warehouseMetamodel,
      model: warehouseModel,
      isLoading: false,
    });
    renderEditor();

    expect(screen.queryByRole('button', { name: 'Run behaviour' })).toBeNull();
  });

  it('opens the panel, shows the tokens on the states, and fires a transition that is clicked on the view', () => {
    renderEditor();
    expect(badge('to_pickup')).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Run behaviour' }));
    expect(screen.getByTestId('behaviour-run-panel')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run behaviour' })).toHaveAttribute('aria-pressed', 'true');
    expect(badge('to_pickup')).toBe('2');
    expect(badge('to_dropoff')).toBe('0');
    expect(badge('Picked up')).toBeUndefined();

    fireEvent.click(node('Picked up'));
    expect(badge('to_pickup')).toBe('1');
    expect(badge('to_dropoff')).toBe('1');
    expect(within(screen.getByRole('list', { name: 'Steps fired' })).getAllByRole('listitem').map(item => item.textContent))
      .toEqual(['Picked up: to_pickup → to_dropoff']);

    fireEvent.click(node('At the charger'));
    expect(screen.getByRole('button', { name: 'Remove from view' })).toBeInTheDocument();
    expect(badge('charging')).toBe('0');

    fireEvent.click(screen.getByRole('button', { name: 'Close the behaviour run' }));
    expect(screen.queryByTestId('behaviour-run-panel')).toBeNull();
    expect(badge('to_pickup')).toBeUndefined();
  });
});
