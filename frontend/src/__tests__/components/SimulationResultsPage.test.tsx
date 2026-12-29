import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { SimulationResultsPage } from '../../components/projects/SimulationResultsPage';
import { useProject } from '../../contexts/ProjectContext';
import warehouse from '../../examples/data/smart-warehouse-model.json';
import { Diagram, Model } from '../../models/types';
import { diagramService, viewValidationService } from '../../services/diagram';
import { exampleDataService } from '../../services/metamodel/exampleData.service';
import { metamodelService } from '../../services/metamodel';
import { modelService } from '../../services/model';
import { SimulationReport, simulationResultsService } from '../../services/simulation-results.service';

jest.mock('react-router-dom');
jest.mock('../../contexts/ProjectContext', () => ({ useProject: jest.fn() }));
jest.mock('../../services/diagram', () => ({
  diagramService: { getDiagramsByModelId: jest.fn() },
  viewValidationService: {
    findElementForIssue: (view: Diagram, issue: { elementId: string }) => view.elements.find(element => element.id === issue.elementId),
  },
}));
jest.mock('../../services/metamodel', () => ({ metamodelService: { getMetamodelById: jest.fn(), getAllMetamodels: jest.fn() } }));
jest.mock('../../services/model', () => ({ modelService: { getModelById: jest.fn(), getAllModels: jest.fn() } }));
jest.mock('../../services/behaviour-report/analysis-client', () => ({
  startJob: (job: unknown) => ({
    result: Promise.resolve(jest.requireActual('../../services/behaviour-report/analysis-jobs').runJob(job).result), cancel: jest.fn(),
  }),
}));
jest.mock('../../services/viewpoint.service', () => ({
  __esModule: true,
  default: { resolveRepresentationDescription: () => ({}), resolveDefaultForMetamodel: () => ({}) },
}));

it('imports a warehouse report, displays its sampled poses, and links to the remapped rack', async () => {
  const projectId = 'project-1';
  const starter = exampleDataService.getStarterBundle('smart-warehouse', projectId);
  const [model] = starter.models;
  const [metamodel] = starter.metamodels;
  const rack = model.elements.find(element => element.style.name === 'Storage Rack #2')!;
  const sourceRack = warehouse.elements.find(element => element.style.name === 'Storage Rack #2')!;
  const view = { id: 'view-1', elements: [{ id: rack.id, type: 'node' }] } as Diagram;
  const designPose = { x: 14000, y: 12000, z: 0, rotationZ: 0 };
  const observedPose = { ...designPose, x: 12800 };
  const report: SimulationReport = {
    provenance: { modelId: warehouse.id, modelHash: 'sha256:warehouse', observation: { source: 'stand-in', durationS: 60, samples: 121 } },
    ruleFindings: [{
      kind: 'runtime-rule-violation', ruleId: 'rack-clearance', ruleName: 'Storage rack aisle width',
      message: 'The aisle narrowed to below 1500 mm.', severity: 'error', firstT: 20, lastT: 60, samples: 81,
      elements: [{ elementId: sourceRack.id, elementName: 'Storage Rack #2', className: 'StorageRack', prim: '/World/Storage_Rack_2' }],
      poses: [{ elementId: sourceRack.id, designPose, observedPose }],
    }],
    deviations: [],
    behaviour: [],
  };
  jest.mocked(useProject).mockReturnValue({
    project: { id: projectId } as ReturnType<typeof useProject>['project'],
    can: () => true,
    refreshProject: jest.fn(),
    openProject: jest.fn(),
  });
  jest.mocked(modelService.getModelById).mockReturnValue(model);
  jest.mocked(modelService.getAllModels).mockReturnValue([model]);
  jest.mocked(metamodelService.getMetamodelById).mockReturnValue(metamodel);
  jest.mocked(metamodelService.getAllMetamodels).mockReturnValue([metamodel]);
  jest.mocked(diagramService.getDiagramsByModelId).mockReturnValue([view]);
  const list = jest.spyOn(simulationResultsService, 'list').mockResolvedValue([]);
  const read = jest.spyOn(simulationResultsService, 'get').mockResolvedValue(report);
  const store = jest.spyOn(simulationResultsService, 'store').mockImplementation(async (
    _projectId: string, file: File, _report: SimulationReport, selectedModel: Model
  ) => ({ id: 'saved-report', filename: file.name, metadata: { kind: 'spatialdsl.twin-report', modelId: selectedModel.id } }));

  const { container } = render(<SimulationResultsPage />);
  await screen.findByText('This project has no simulation reports. Generate code and run it on Kaggle, or import a report or a recording.');
  const file = new File([JSON.stringify(report)], 'report.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: async () => JSON.stringify(report) });
  fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [file] } });
  fireEvent.click(await screen.findByRole('button', { name: 'Save report' }));

  expect(await screen.findByText('Storage rack aisle width')).toBeInTheDocument();
  expect(screen.getByText('Observed at 20 s')).toBeInTheDocument();
  expect(screen.getByText(/X 12800 mm/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Locate in 3D' })).toHaveAttribute('href', `/projects/${projectId}/views/${view.id}?mode=3d&element=${rack.id}`);
  expect(screen.getByRole('button', { name: 'Download AR replay' })).toBeInTheDocument();
  expect(list).toHaveBeenCalledWith(projectId);
  expect(store).toHaveBeenCalledWith(projectId, file, report, model, metamodel);
  expect(read).toHaveBeenCalledWith(projectId, 'saved-report');
});

it('makes a report from a recording file of the model', async () => {
  const projectId = 'project-1';
  const [model] = exampleDataService.getStarterBundle('smart-warehouse', projectId).models;
  jest.mocked(useProject).mockReturnValue({
    project: { id: projectId } as ReturnType<typeof useProject>['project'], can: () => true, refreshProject: jest.fn(), openProject: jest.fn(),
  });
  jest.mocked(modelService.getAllModels).mockReturnValue([{ ...model, id: 'other', elements: [] }, model]);
  jest.mocked(modelService.getModelById).mockReturnValue(model);
  jest.spyOn(simulationResultsService, 'list').mockResolvedValue([]);
  jest.spyOn(simulationResultsService, 'get').mockReturnValue(new Promise(() => undefined));
  const save = jest.spyOn(simulationResultsService, 'importRecording').mockResolvedValue({
    id: 'r', filename: 'mine.json', metadata: { kind: 'spatialdsl.twin-report', modelId: model.id },
  });
  const recording = JSON.stringify({ t: 0, elementId: model.elements[0].id });
  const file = new File([recording], 'mine.jsonl');
  Object.defineProperty(file, 'text', { value: async () => recording });

  const { container } = render(<SimulationResultsPage />);
  await screen.findByText(/This project has no simulation reports/);
  fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [file] } });
  fireEvent.click(await screen.findByRole('button', { name: 'Save report' }));

  await screen.findByRole('combobox', { name: /Saved report/ });
  expect(save).toHaveBeenCalledWith(projectId, model.id, 'mine', recording);
});

it('shows the behaviour steps of each robot on a timeline and opens each transition in its view', async () => {
  const projectId = 'project-1';
  const starter = exampleDataService.getStarterBundle('smart-warehouse', projectId);
  const [model] = starter.models;
  const [metamodel] = starter.metamodels;
  const source = (name: string) => warehouse.elements.find(element => element.style.name === name)!;
  const remapped = (name: string) => model.elements.find(element => element.style.name === name)!;
  const ref = (name: string, className: string) => ({ elementId: source(name).id, elementName: name, className });
  const machine = ref('Default robot cycle', 'StateMachine');
  const robot = { ...ref('Mobile Robot Resource', 'MobileRobot'), prim: '/World/MobileRobot/Mobile_Robot_Resource' };
  const view = { id: 'cycle-view', elements: [{ id: remapped('Picked up').id, type: 'edge' }] } as Diagram;
  const report: SimulationReport = {
    provenance: { modelId: warehouse.id, modelHash: 'sha256:warehouse', observation: { source: 'standin', durationS: 60, samples: 121 } },
    ruleFindings: [],
    deviations: [],
    behaviour: [{
      robot,
      steps: [
        { t: 35.7, transition: ref('Picked up', 'RobotTransition'), behaviour: machine,
          from: ref('to_pickup', 'State'), to: ref('to_dropoff', 'State') },
        { t: 52, transition: ref('Dropped off', 'RobotTransition'), behaviour: machine,
          from: ref('to_dropoff', 'State'), to: ref('to_pickup', 'State') },
      ],
    }],
  };
  jest.mocked(useProject).mockReturnValue({
    project: { id: projectId } as ReturnType<typeof useProject>['project'],
    can: () => false,
    refreshProject: jest.fn(),
    openProject: jest.fn(),
  });
  jest.mocked(modelService.getModelById).mockReturnValue(model);
  jest.mocked(metamodelService.getMetamodelById).mockReturnValue(metamodel);
  jest.mocked(diagramService.getDiagramsByModelId).mockReturnValue([view]);
  jest.spyOn(simulationResultsService, 'list').mockResolvedValue([{
    id: 'saved-report', filename: 'report.json', metadata: { kind: 'spatialdsl.twin-report', modelId: model.id },
  }]);
  jest.spyOn(simulationResultsService, 'get').mockResolvedValue(report);

  render(<SimulationResultsPage />);

  expect(await screen.findByRole('heading', { name: 'Behaviour steps' })).toBeInTheDocument();
  expect(screen.getByText('2 behaviour steps')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Mobile Robot Resource' })).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'Timeline of Mobile Robot Resource: 2 steps in 60 s' })).toBeInTheDocument();
  expect(screen.getByText('35.7 s · Picked up')).toBeInTheDocument();
  expect(screen.getByText('to_pickup to to_dropoff · Default robot cycle')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open transition' }))
    .toHaveAttribute('href', `/projects/${projectId}/views/${view.id}?element=${remapped('Picked up').id}`);
  expect(screen.getByText('Transition unavailable in current views.')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Compare with the estimate' }));
  const table = await screen.findByRole('table', { name: 'Estimate and simulation of Mobile Robot Resource' });
  const cells = within(within(table).getByRole('link', { name: 'Picked up' }).closest('tr')!).getAllByRole('cell').map(cell => cell.textContent);
  expect(cells.slice(0, 4)).toEqual(['Picked up', '1', '1', '35.7 s']);
  expect(cells[5]).toMatch(/^[+-]?[\d.]+ s$/);
});
