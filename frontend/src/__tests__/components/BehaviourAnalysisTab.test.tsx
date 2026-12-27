import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import homeMetamodel from '../../examples/data/smart-home-metamodel.json';
import homeModel from '../../examples/data/smart-home-model.json';
import warehouseMetamodel from '../../examples/data/smart-warehouse-metamodel.json';
import warehouseModel from '../../examples/data/smart-warehouse-model.json';
import { AnalysisTab } from '../../components/behaviours/AnalysisTab';
import { downloadFile } from '../../components/codegeneration/utils/fileDownload';
import { Diagram, Metamodel, Model } from '../../models/types';
import { diagramService } from '../../services/diagram';
import { withImports } from '../../services/libraries';
import { copyOfModel } from '../../services/model/model-copy.service';

jest.mock('react-router-dom');
jest.mock('../../components/codegeneration/utils/fileDownload', () => ({ downloadFile: jest.fn() }));
jest.mock('../../services/diagram', () => ({
  diagramService: { getDiagramsByModelId: jest.fn() },
  viewValidationService: {
    findElementForIssue: (view: Diagram, issue: { elementId: string }) => (
      view.elements.find(element => element.style.linkedModelElementId === issue.elementId)
    ),
  },
}));
jest.mock('../../services/viewpoint.service', () => ({
  __esModule: true,
  default: { resolveRepresentationDescription: () => ({}), resolveDefaultForMetamodel: () => ({}) },
}));

const mockWorker = { hold: false, started: 0, cancelled: 0 };
jest.mock('../../services/behaviour-report/analysis-client', () => ({
  startJob: (job: unknown) => {
    const { runJob } = jest.requireActual('../../services/behaviour-report/analysis-jobs');
    mockWorker.started += 1;
    const reply = mockWorker.hold ? undefined : runJob(job);
    return {
      result: !reply ? new Promise(() => undefined) : 'error' in reply ? Promise.reject(new Error(reply.error)) : Promise.resolve(reply.result),
      cancel: () => { mockWorker.cancelled += 1; },
    };
  },
}));

const home = withImports(homeMetamodel as unknown as Metamodel);
const warehouse = withImports(warehouseMetamodel as unknown as Metamodel);
const onOpenTab = jest.fn();
const tab = (metamodel: Metamodel, model?: Model, models?: Model[]) => (
  <AnalysisTab projectId="p1" metamodel={metamodel} model={model} models={models} canEditLanguage canEditModel onChanged={jest.fn()} onOpenTab={onOpenTab} />
);
const copy = <T,>(value: unknown): T => JSON.parse(JSON.stringify(value)) as T;
const check = () => fireEvent.click(screen.getByRole('button', { name: 'Check all behaviours together' }));
const run = () => fireEvent.click(screen.getByRole('button', { name: 'Run' }));

beforeEach(() => {
  mockWorker.hold = false;
  mockWorker.started = 0;
  mockWorker.cancelled = 0;
  jest.mocked(diagramService.getDiagramsByModelId).mockReturnValue([]);
});

/** The warehouse with robots that are too wide to pass each other on a walkway. */
const wideRobots = {
  ...warehouseModel,
  elements: warehouseModel.elements.map(element => (element.modelElementId === '10000000-0000-4000-8000-000000000102'
    ? { ...element, placement: { ...element.placement, size: { extentXMm: 3000, extentYMm: 3000, extentZMm: 310 } } } : element)),
};

it('explains the blockage of robots that are too wide and links its elements to a view', async () => {
  const model = wideRobots as unknown as Model;
  const robot = model.elements.find(element => element.id === '20000000-0000-4000-8000-000000000002')!;
  jest.mocked(diagramService.getDiagramsByModelId).mockReturnValue([{
    id: 'view-1', name: 'V', modelId: model.id, elements: [{ id: 'node', type: 'node', style: { linkedModelElementId: robot.id } }],
  } as unknown as Diagram]);
  render(tab(warehouse, model));
  check();

  const result = await screen.findByRole('region', { name: 'Nobody counts on an outside event' });
  expect(within(result).getByText('Problem')).toBeInTheDocument();
  expect(within(result).getAllByText(/is there\./)).toHaveLength(2);
  expect(within(result).getByRole('list', { name: /^Steps/ }).children.length).toBeGreaterThan(3);
  expect(within(result).getAllByRole('link', { name: String(robot.style.name) })[0])
    .toHaveAttribute('href', `/projects/p1/views/view-1?element=${robot.id}`);
  expect(document.body.textContent).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
});

it('checks and runs a language without a layout, and gives the results as files', async () => {
  render(tab(home, homeModel as unknown as Model));
  check();
  expect(await screen.findAllByText('OK')).toHaveLength(2);
  expect(screen.getByText('Every transition can fire.')).toBeInTheDocument();

  run();
  await screen.findByText(/The run went on for all of its 1 h/);
  expect(screen.getAllByRole('img', { name: /^Timeline of/ })).toHaveLength(2);
  expect(screen.getAllByTestId('blocked-marks')).toHaveLength(1);
  const tables = screen.getAllByRole('table', { name: /^Seconds in each state/ });
  expect(tables.some(table => within(table).queryAllByText('900').length > 0)).toBe(true);
  expect(screen.getByText('50%')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Download timeline (CSV)' }));
  expect(downloadFile).toHaveBeenLastCalledWith(expect.stringContaining('behaviour,owner,kind'), expect.stringMatching(/-timeline\.csv$/));
  fireEvent.click(screen.getByRole('button', { name: 'Download net (JSON)' }));
  const [text] = jest.mocked(downloadFile).mock.calls[1];
  expect(JSON.parse(text).transitions.length).toBeGreaterThan(0);
});

it('shows the state and the times under the pointer', async () => {
  render(tab(home, homeModel as unknown as Model));
  run();
  await screen.findByText(/The run went on/);
  fireEvent.mouseMove(screen.getAllByTestId('timeline-rows')[0], { clientX: 200, clientY: 10 });
  expect(screen.getByRole('tooltip')).toHaveTextContent(/0 s to .+/);
});

it('drops a result when a setting or the model changes', async () => {
  const model = copy<Model>(homeModel);
  const { rerender } = render(tab(home, model));
  run();
  await screen.findByText(/The run went on/);
  fireEvent.change(screen.getByLabelText('Run for (seconds)'), { target: { value: '60' } });
  expect(screen.queryByText(/The run went on/)).not.toBeInTheDocument();
  expect(screen.getByText(/out of date/)).toBeInTheDocument();

  check();
  await screen.findAllByText('OK');
  model.elements[0].style.name = 'Changed in place';
  rerender(tab(home, model));
  expect(screen.queryByText('OK')).not.toBeInTheDocument();
});

it('cancels a check, and stops one that reads an old model', async () => {
  mockWorker.hold = true;
  const model = copy<Model>(homeModel);
  const { rerender } = render(tab(home, model));
  check();
  await waitFor(() => expect(mockWorker.started).toBe(2));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByText(/You stopped it/)).toBeInTheDocument();
  expect(mockWorker.cancelled).toBe(2);

  check();
  await waitFor(() => expect(mockWorker.started).toBe(4));
  model.elements[0].style.name = 'Changed';
  rerender(tab(home, model));
  await waitFor(() => expect(mockWorker.cancelled).toBe(4));
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
});

it('refuses a wrong number of seconds', () => {
  render(tab(home, homeModel as unknown as Model));
  fireEvent.change(screen.getByLabelText('Run for (seconds)'), { target: { value: '0' } });
  expect(screen.getByText('Give a number of 1 or more.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled();
});

it('sends the user to the tab that repairs a problem', () => {
  const plain = { ...copy<Metamodel>(homeMetamodel), imports: [] };
  const { rerender } = render(tab(plain, homeModel as unknown as Model));
  fireEvent.click(screen.getByRole('button', { name: 'Open the Language tab' }));
  expect(onOpenTab).toHaveBeenLastCalledWith('language');

  rerender(tab(home, { ...copy<Model>(homeModel), elements: [] }));
  fireEvent.click(screen.getByRole('button', { name: 'Open the Behaviours tab' }));
  expect(onOpenTab).toHaveBeenLastCalledWith('behaviours');

  rerender(tab(home));
  expect(screen.getByText(/There is no model/)).toBeInTheDocument();
});

it('compares models of one language in one table and gives it as a file', async () => {
  const model = warehouseModel as unknown as Model;
  const wide = copyOfModel(wideRobots as unknown as Model, [], 'Wide robots').model;
  const empty = { ...copyOfModel(model, [], 'Empty').model, elements: [] };
  render(tab(warehouse, model, [model, wide, empty]));
  fireEvent.change(screen.getByLabelText('Run for (seconds)'), { target: { value: '600' } });
  const section = within(screen.getByRole('region', { name: 'Compare models' }));
  expect(section.getByRole('button', { name: 'Compare' })).toBeDisabled();
  fireEvent.click(section.getByLabelText('Wide robots'));
  fireEvent.click(section.getByLabelText('Empty'));
  fireEvent.click(section.getByRole('button', { name: 'Compare' }));

  const table = await section.findByRole('table', { name: 'Comparison of models' });
  const cellsOf = (label: string) => within(within(table).getByRole('rowheader', { name: label }).closest('tr')!)
    .getAllByRole('cell').map(cell => cell.textContent);
  expect(cellsOf('Check')).toEqual(['OK', 'An owner can get stuck', 'No element of this model follows a behaviour.']);
  expect(cellsOf('Timed run')).toEqual(['Went on for 10 min', expect.stringMatching(/^Stopped after/), '-']);
  expect(Number(cellsOf('Times fired, Default robot cycle: Dropped off')[0])).toBeGreaterThan(5);

  fireEvent.click(section.getByRole('button', { name: 'Download comparison (CSV)' }));
  expect(jest.mocked(downloadFile).mock.calls.at(-1)![0]).toContain('Check,OK,An owner can get stuck,');
});
