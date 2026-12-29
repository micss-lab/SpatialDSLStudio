import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RunDialog } from '../../components/codegeneration/components/RunDialog';
import { NotificationBell } from '../../components/layout/NotificationBell';
import { CloudRuns } from '../../components/projects/CloudRuns';
import { RunPlayer } from '../../components/projects/RunPlayer';
import { Metamodel, Model } from '../../models/types';
import { CloudRun, cloudRunService } from '../../services/cloud-run/cloud-run.service';
import { notificationService, UserNotification } from '../../services/notification.service';
import * as fileDownload from '../../components/codegeneration/utils/fileDownload';
import { SimulationReport } from '../../services/simulation-results.service';

jest.mock('react-router-dom');
jest.mock('three/examples/jsm/loaders/GLTFLoader', () => ({ GLTFLoader: jest.fn() }));

const notebook = JSON.stringify({
  cells: [{ cell_type: 'code', metadata: { tags: ['parameters'] }, source: '' }],
  metadata: {
    spatialdsl: {
      settings: [
        { name: 'LICENSE', type: 'consent', label: 'I accept the license', url: 'https://example.org' },
        { name: 'SECONDS', type: 'number', label: 'Seconds', default: 10, max: 60 },
        { name: 'MODES', type: 'choices', label: 'Modes', default: ['a'], options: [{ value: 'a', label: 'Mode A' }, { value: 'b', label: 'Mode B' }] },
      ],
    },
  },
});
const code = { filename: 'main.rs', content: 'fn main() {}' };
const dialog = (props: Partial<React.ComponentProps<typeof RunDialog>> = {}) => (
  <RunDialog projectId="p" modelId="m" title="Rust code" files={[code, { filename: 'run.ipynb', content: notebook }]}
    canAddNotebook onAddNotebook={jest.fn()} onClose={jest.fn()} {...props} />
);
const run = (status: CloudRun['status'], more: Partial<CloudRun> = {}): CloudRun => ({
  id: 'r', provider: 'kaggle', status, modelId: 'm', title: 'Rust code', url: 'https://kaggle/run', message: null, reportFileIds: [],
  createdAt: '2026-12-27T10:00:00Z', finishedAt: null, createdBy: { id: 'u', email: 'ada@example.com' }, ...more,
});

afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

describe('Run on Kaggle', () => {
  it('saves the key, asks the questions of the notebook and starts the run', async () => {
    jest.spyOn(cloudRunService, 'account').mockResolvedValue({ connected: false });
    const connect = jest.spyOn(cloudRunService, 'connect').mockResolvedValue({ connected: true, username: 'ada', gpuSecondsLeft: 7200 });
    const start = jest.spyOn(cloudRunService, 'start').mockResolvedValue(run('PREPARING'));
    render(dialog());

    fireEvent.change(await screen.findByLabelText('Kaggle API token'), { target: { value: ' test-token ' } });
    expect(screen.getByLabelText('Kaggle API token')).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Save key' }));
    expect(await screen.findByText(/Connected to Kaggle as ada. 2.0 GPU hours left/)).toBeInTheDocument();
    expect(connect).toHaveBeenCalledWith('test-token');

    expect(screen.getByRole('button', { name: 'Start run' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /I accept the license/ }));
    fireEvent.change(screen.getByLabelText('Seconds'), { target: { value: '61' } });
    expect(screen.getByRole('button', { name: 'Start run' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Seconds'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mode B' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start run' }));

    expect(await screen.findByText(/Studio sends you a notification/)).toBeInTheDocument();
    expect(start).toHaveBeenCalledWith('p', expect.objectContaining({
      modelId: 'm', title: 'Rust code', settings: { LICENSE: true, SECONDS: 30, MODES: ['a', 'b'] },
    }));
  });

  it('lets the user run their own code with a command', async () => {
    jest.spyOn(cloudRunService, 'account').mockResolvedValue({ connected: true, username: 'ada' });
    const onAddNotebook = jest.fn();
    render(dialog({ files: [code], onAddNotebook }));

    fireEvent.change(await screen.findByLabelText(/Command, in the folder/), { target: { value: 'cargo run' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use this command' }));

    expect(onAddNotebook).toHaveBeenCalledWith('studio_run.ipynb', expect.stringContaining('cargo run'));
    expect(screen.getByRole('button', { name: 'Start run' })).toBeDisabled();
  });

  it('gives the notebook with the answers to a user without a key', async () => {
    jest.spyOn(cloudRunService, 'account').mockResolvedValue({ connected: false });
    const download = jest.spyOn(fileDownload, 'downloadFile').mockImplementation(() => undefined);
    render(dialog());

    expect(await screen.findByRole('button', { name: 'Download the notebook' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /I accept the license/ }));
    fireEvent.change(screen.getByLabelText('Seconds'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Download the notebook' }));

    const [content, filename] = download.mock.calls[0];
    expect(filename).toBe('studio-run-by-hand.ipynb');
    expect(content).toContain('SECONDS = json.loads');
    expect(content).toContain('/kaggle/input');
  });

  it('names the files of the user that go to Kaggle', async () => {
    jest.spyOn(cloudRunService, 'account').mockResolvedValue({ connected: false });
    const { rerender } = render(dialog());
    expect(await screen.findByText(/There are no files of your own/)).toBeInTheDocument();
    rerender(dialog({ files: [code, { filename: 'run.ipynb', content: notebook }, { filename: 'brain.py', content: '', own: true }] }));
    expect(screen.getByText('Your own files: brain.py.')).toBeInTheDocument();
  });
});

describe('the runs of a project', () => {
  it('shows a waiting run, and tells the page when it is ready', async () => {
    jest.useFakeTimers();
    const list = jest.spyOn(cloudRunService, 'list').mockResolvedValue([run('QUEUED')]);
    const onFinished = jest.fn();
    render(<CloudRuns projectId="p" canStop onFinished={onFinished} />);

    expect(await screen.findByText('Waiting for a machine')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    list.mockResolvedValue([run('SUCCEEDED', { reportFileIds: ['f'] })]);
    await act(async () => { jest.advanceTimersByTime(15_000); });

    expect(await screen.findByRole('link', { name: 'Open report' })).toHaveAttribute('href', '/projects/p/simulation-results?report=f');
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it('shows why a run failed', async () => {
    jest.spyOn(cloudRunService, 'list').mockResolvedValue([run('FAILED', { message: 'Error.\ncargo: not found' })]);
    render(<CloudRuns projectId="p" canStop onFinished={jest.fn()} />);

    expect(await screen.findByText(/cargo: not found/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeInTheDocument();
  });
});

it('counts new notifications, shows the newest, and marks them as read', async () => {
  jest.useFakeTimers();
  const item: UserNotification = {
    id: 'n', severity: 'success', title: 'The run is ready', message: 'Open the report.', link: '/projects/p/simulation-results?report=f',
    createdAt: '2026-12-27T10:00:00Z', readAt: null,
  };
  const list = jest.spyOn(notificationService, 'list').mockResolvedValue({ items: [], unread: 0 });
  const read = jest.spyOn(notificationService, 'markAllRead').mockResolvedValue(null);
  render(<NotificationBell />);
  await act(async () => undefined);
  list.mockResolvedValue({ items: [item], unread: 1 });
  await act(async () => { jest.advanceTimersByTime(30_000); });

  expect(screen.getByRole('alert')).toHaveTextContent('The run is ready');
  fireEvent.click(screen.getByRole('button', { name: 'Notifications: 1 new' }));
  expect(screen.getByRole('link', { name: /The run is ready/, hidden: true })).toHaveAttribute('href', item.link);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
});

it('plays a run without positions, with the state at each time', () => {
  jest.useFakeTimers();
  const ref = (elementName: string) => ({ elementId: elementName, elementName, className: 'X' });
  const report: SimulationReport = {
    provenance: { modelId: 'm', modelHash: 'h', observation: { source: 'mine', durationS: 2, samples: 0 } },
    ruleFindings: [], deviations: [], tracks: [],
    behaviour: [{ robot: ref('Lamp'), steps: [{ t: 1, transition: ref('press'), behaviour: ref('cycle'), from: ref('off'), to: ref('on') }] }],
  };
  render(<RunPlayer report={report} model={{ id: 'm', elements: [] } as unknown as Model} metamodel={{ id: 'mm', classes: [] } as unknown as Metamodel} />);

  expect(screen.getByText('Lamp: off')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  act(() => { jest.advanceTimersByTime(2500); });
  expect(screen.getByText('Lamp: on')).toBeInTheDocument();
  expect(screen.getByText('2.0 / 2.0 s')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
});
