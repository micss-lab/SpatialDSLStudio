import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ProjectHistoryPage } from '../../components/projects/ProjectHistoryPage';
import { useProject } from '../../contexts/ProjectContext';
import { HeadlessPipelineDefinition, HeadlessPipelineRun } from '../../models/lifecycle.types';
import { apiClient } from '../../services/core';
import { lifecycleService } from '../../services/lifecycle.service';
import { modelApiSyncService, modelService } from '../../services/model';
import { base64Encode, utf8Encode } from '../../services/codegeneration/packaging/bytes';
import { writeUsdz } from '../../services/codegeneration/packaging/usdz';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('../../__mocks__/react-router-dom'),
  useSearchParams: () => {
    const [params, setParams] = jest.requireActual('react').useState(() => new URLSearchParams(mockInitialSearch));
    return [params, (search: string) => setParams(new URLSearchParams(search))];
  },
}));
jest.mock('../../contexts/ProjectContext', () => ({ useProject: jest.fn() }));
jest.mock('../../services/lifecycle.service', () => ({
  lifecycleService: {
    listCheckpoints: jest.fn(), createCheckpoint: jest.fn(), diffCheckpoint: jest.fn(), listPipelineRuns: jest.fn(),
    listPipelineInputs: jest.fn(), runPipeline: jest.fn(),
    previewCheckpointRestore: jest.fn(), restoreCheckpointWithRecovery: jest.fn(),
    forkCheckpoint: jest.fn(),
    listCheckpointBranches: jest.fn(), createCheckpointBranch: jest.fn(), saveBranchCheckpoint: jest.fn(),
    previewCheckpointMerge: jest.fn(),
    applyCheckpointMerge: jest.fn(),
  },
}));
jest.mock('../../services/model', () => ({
  modelApiSyncService: { waitForPendingSave: jest.fn() },
  modelService: { useSavedModelContents: jest.fn() },
}));

const projectId = 'project-1';
let mockInitialSearch = '';
const date = '2026-11-25T15:00:00Z';
const checkpoint = { id: 'checkpoint-1', projectId, sequence: 1, contentHash: 'hash-1', createdById: 'user-1', createdAt: date };
const inputs = {
  models: [{ id: 'warehouse', name: 'Warehouse', conformsToId: 'warehouse-dsl' }],
  generators: [
    { id: 'warehouse-usd', name: 'Warehouse USD', targetMetamodelId: 'warehouse-dsl' },
    { id: 'other-json', name: 'Other JSON', targetMetamodelId: 'other-dsl' },
  ],
  transformationRules: [{ id: 'assign-dock', name: 'Assign a dock' }],
};
const context: ReturnType<typeof useProject> = {
  project: { id: projectId, name: 'Warehouse' } as ReturnType<typeof useProject>['project'],
  can: () => true,
  refreshProject: jest.fn(),
  openProject: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  mockInitialSearch = '';
  jest.mocked(useProject).mockReturnValue(context);
  jest.mocked(lifecycleService.listCheckpoints).mockResolvedValue([checkpoint]);
  jest.mocked(lifecycleService.listPipelineRuns).mockResolvedValue([]);
  jest.mocked(lifecycleService.listPipelineInputs).mockResolvedValue(inputs);
  apiClient.setProjectId(projectId);
});
afterEach(() => apiClient.setProjectId(null));

async function renderReady() {
  await act(async () => {
    render(<ProjectHistoryPage />);
  });
}

async function openBuilder() {
  await renderReady();
  fireEvent.click(screen.getByRole('tab', { name: 'Pipeline runs' }));
  await screen.findByText('No pipeline runs yet.');
  fireEvent.click(screen.getByText('New pipeline run', { selector: 'button' }));
  const dialog = within(screen.getByRole('dialog', { name: 'New pipeline run' }));
  await dialog.findByRole('textbox', { name: 'Pipeline name' });
  return dialog;
}

const step = (index: number) => within(screen.getByLabelText(`Step ${index}`, { selector: 'section' }));
const builderInteractionTimeout = 15000;
async function pick(select: HTMLElement, option: string) {
  fireEvent.mouseDown(select);
  fireEvent.click(within(screen.getByRole('listbox')).getByText(option, { selector: '[role="option"]' }));
}

it('creates a checkpoint and compares it with the current project', async () => {
  jest.mocked(lifecycleService.createCheckpoint).mockResolvedValue({ ...checkpoint, id: 'checkpoint-2', sequence: 2, tag: 'Before review' });
  jest.mocked(lifecycleService.diffCheckpoint).mockResolvedValue({
    fromHash: 'hash-2', toHash: 'hash-3', added: [], removed: [], changed: [{ type: 'model', id: 'warehouse' }], unchanged: 12,
  });
  await renderReady();
  await screen.findByLabelText('From checkpoint', { selector: '[role="combobox"]' });
  fireEvent.change(screen.getByLabelText('Tag'), { target: { value: 'Before review' } });
  await act(async () => {
    fireEvent.click(screen.getByText('Create checkpoint', { selector: 'button' }));
  });
  expect(screen.getByLabelText('From checkpoint', { selector: '[role="combobox"]' })).toHaveTextContent('Before review');
  expect(lifecycleService.createCheckpoint).toHaveBeenCalledWith(projectId, { tag: 'Before review', message: undefined });

  fireEvent.click(screen.getByText('Compare', { selector: 'button' }));
  expect(await screen.findByText('12 unchanged')).toBeInTheDocument();
  expect(lifecycleService.diffCheckpoint).toHaveBeenCalledWith(projectId, 'checkpoint-2', undefined);
});

it('lets a viewer review the recorded pipeline failure without a checkpoint write action', async () => {
  jest.mocked(useProject).mockReturnValue({ ...context, can: () => false });
  jest.mocked(lifecycleService.listPipelineRuns).mockResolvedValue([{
    id: 'run-1', projectId, name: 'Validate warehouse', status: 'FAILED',
    definition: { name: 'Validate warehouse', steps: [{ id: 'validation', kind: 'validate-model', modelId: 'warehouse' }] },
    results: [{ stepId: 'validation', kind: 'validate-model', status: 'FAILED', error: 'Rack clearance failed' }],
    createdById: 'user-1', createdAt: date, startedAt: date,
  }]);
  await renderReady();
  await waitFor(() => expect(lifecycleService.listCheckpoints).toHaveBeenCalledWith(projectId));
  expect(screen.queryByRole('button', { name: 'Create checkpoint' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Review restore' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Fork checkpoint' })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('tab', { name: 'Pipeline runs' }));
  fireEvent.click(await screen.findByRole('button', { name: /Validate warehouse/ }));
  expect(await screen.findByText('Rack clearance failed')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'New pipeline run' })).not.toBeInTheDocument();
  expect(lifecycleService.listPipelineInputs).not.toHaveBeenCalled();
  expect(lifecycleService.listPipelineRuns).toHaveBeenCalledWith(projectId);
});

it('downloads the packed AR file a pipeline run generated', async () => {
  const usdz = writeUsdz([{ path: 'warehouse_ar.usda', data: utf8Encode('#usda 1.0\n') }]);
  jest.mocked(lifecycleService.listPipelineRuns).mockResolvedValue([{
    id: 'run-2', projectId, name: 'Warehouse AR', status: 'SUCCEEDED',
    definition: { name: 'Warehouse AR', steps: [{ id: 'ar', kind: 'generate', modelId: 'warehouse', codegenProjectId: 'warehouse-ar' }] },
    results: [{
      stepId: 'ar', kind: 'generate', status: 'SUCCEEDED', output: {
        files: [
          { filename: 'warehouse_ar.usda', content: '#usda 1.0\n', contentHash: 'sha256:root' },
          { filename: 'warehouse_ar.usdz', content: base64Encode(usdz), kind: 'packed', entries: ['warehouse_ar.usda'], contentHash: 'sha256:usdz' },
        ],
      },
    }],
    createdById: 'user-1', createdAt: date, startedAt: date, completedAt: date,
  }]);
  const saved: Blob[] = [];
  jest.mocked(URL.createObjectURL).mockImplementation(blob => {
    saved.push(blob as Blob);
    return 'blob:warehouse-ar';
  });
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

  await renderReady();
  fireEvent.click(screen.getByRole('tab', { name: 'Pipeline runs' }));
  fireEvent.click(await screen.findByRole('button', { name: /Warehouse AR/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Download warehouse_ar.usdz' }));

  expect(click).toHaveBeenCalledTimes(1);
  expect(saved).toHaveLength(1);
  expect(saved[0].type).toBe('model/vnd.usdz+zip');
  expect(saved[0].size).toBe(usdz.length);
  expect(new Uint8Array(await new Response(saved[0]).arrayBuffer())).toEqual(usdz);
  click.mockRestore();
});

it('forks the selected checkpoint and opens the new project at its baseline', async () => {
  jest.mocked(lifecycleService.forkCheckpoint).mockResolvedValue({
    projectId: 'fork-project', checkpointId: 'fork-base',
  });

  await renderReady();
  fireEvent.click(await screen.findByText('Fork checkpoint', { selector: 'button' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Fork checkpoint' }));
  expect(dialog.getByText(/artifacts from Checkpoint #1/)).toBeInTheDocument();
  const name = dialog.getByRole('textbox', { name: 'New project name' });
  expect(name).toHaveValue('Warehouse (fork)');
  fireEvent.change(name, { target: { value: '  Alternate layout  ' } });
  fireEvent.click(dialog.getByText('Create fork', { selector: 'button' }));

  await waitFor(() => expect(context.openProject).toHaveBeenCalledWith('fork-project', 'history?checkpoint=fork-base'));
  expect(lifecycleService.forkCheckpoint).toHaveBeenCalledWith(
    projectId, checkpoint.id, 'Alternate layout', checkpoint.contentHash
  );
});

it('runs ordered validation, test, and generation steps and opens their retained evidence', async () => {
  const definition: HeadlessPipelineDefinition = {
    name: 'Warehouse gate', checkpointTag: 'browser-ci',
    steps: [
      { id: 'step-1', kind: 'validate-model', modelId: 'warehouse' },
      { id: 'step-3', kind: 'run-tests', modelId: 'warehouse' },
      { id: 'step-2', kind: 'generate', modelId: 'warehouse', codegenProjectId: 'warehouse-usd' },
    ],
  };
  let finishRun: (run: HeadlessPipelineRun) => void = () => {};
  jest.mocked(lifecycleService.runPipeline).mockImplementation(() => new Promise(resolve => { finishRun = resolve; }));

  const dialog = await openBuilder();
  fireEvent.change(dialog.getByRole('textbox', { name: 'Pipeline name' }), { target: { value: ' Warehouse gate ' } });
  fireEvent.change(dialog.getByRole('textbox', { name: /Checkpoint tag/ }), { target: { value: 'browser-ci' } });
  await pick(step(1).getByLabelText('Model', { selector: '[role=\"combobox\"]' }), 'Warehouse');
  fireEvent.click(dialog.getByText('Add step', { selector: 'button' }));
  await pick(step(2).getByLabelText('Step type', { selector: '[role=\"combobox\"]' }), 'Generate code');
  await pick(step(2).getByLabelText('Model', { selector: '[role=\"combobox\"]' }), 'Warehouse');
  fireEvent.mouseDown(step(2).getByLabelText('Code generation project', { selector: '[role=\"combobox\"]' }));
  const options = within(screen.getByRole('listbox'));
  expect(options.queryByText('Other JSON')).not.toBeInTheDocument();
  fireEvent.click(options.getByText('Warehouse USD', { selector: '[role="option"]' }));
  fireEvent.click(dialog.getByText('Add step', { selector: 'button' }));
  await pick(step(3).getByLabelText('Step type', { selector: '[role=\"combobox\"]' }), 'Run model tests');
  await pick(step(3).getByLabelText('Model', { selector: '[role=\"combobox\"]' }), 'Warehouse');
  fireEvent.click(step(3).getByText('Move up', { selector: 'button' }));
  fireEvent.click(dialog.getByText('Add step', { selector: 'button' }));
  fireEvent.click(step(4).getByText('Remove', { selector: 'button' }));
  fireEvent.click(dialog.getByText('Run pipeline', { selector: 'button' }));

  await waitFor(() => expect(lifecycleService.runPipeline).toHaveBeenCalledWith(projectId, definition));
  expect(modelApiSyncService.waitForPendingSave).toHaveBeenCalledTimes(1);
  expect(modelApiSyncService.waitForPendingSave).toHaveBeenCalledWith('warehouse');
  expect(dialog.getByText('Running…', { selector: 'button' })).toBeDisabled();
  finishRun({
    id: 'run-2', projectId, name: definition.name, definition, status: 'SUCCEEDED', sourceCheckpointId: checkpoint.id,
    results: [{ stepId: 'step-1', kind: 'validate-model', status: 'SUCCEEDED', output: { valid: true } }],
    createdById: 'user-1', createdAt: date, startedAt: date,
  });
  expect(await screen.findByText('step-1 · Validate model · SUCCEEDED')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'View source checkpoint' })).toHaveAttribute('href', '?checkpoint=checkpoint-1');
}, builderInteractionTimeout);

it('reviews the restore impact and requires confirmation before using both reviewed hashes', async () => {
  jest.mocked(lifecycleService.previewCheckpointRestore).mockResolvedValue({
    currentProject: { name: 'Warehouse draft' },
    targetProject: { name: 'Warehouse approved' },
    diff: {
      fromHash: 'current-hash', toHash: checkpoint.contentHash, unchanged: 3, added: [], changed: [],
      removed: [{ type: 'model', id: 'scratch', name: 'Scratch model' }],
    },
  });
  jest.mocked(lifecycleService.restoreCheckpointWithRecovery).mockResolvedValue({
    contentHash: checkpoint.contentHash,
    recoveryCheckpoint: { ...checkpoint, id: 'recovery-2', sequence: 2, contentHash: 'current-hash' },
  });

  await renderReady();
  fireEvent.click(await screen.findByText('Review restore', { selector: 'button' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Restore Checkpoint #1' }));
  expect(await dialog.findByText('Warehouse approved')).toBeInTheDocument();
  expect(dialog.getByText('Warehouse draft')).toBeInTheDocument();
  fireEvent.click(dialog.getByRole('button', { name: '1 will be removed' }));
  expect(dialog.getByText('Scratch model · model')).toBeInTheDocument();
  const restore = dialog.getByText('Restore checkpoint', { selector: 'button' });
  expect(restore).toBeDisabled();
  expect(lifecycleService.restoreCheckpointWithRecovery).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Replace the current project with this checkpoint' }));
  fireEvent.click(restore);

  await waitFor(() => expect(context.openProject).toHaveBeenCalledWith(
    projectId, 'history?checkpoint=checkpoint-1&recovery=recovery-2'
  ));
  expect(lifecycleService.previewCheckpointRestore).toHaveBeenCalledWith(projectId, checkpoint.id);
  expect(lifecycleService.restoreCheckpointWithRecovery).toHaveBeenCalledWith(
    projectId, checkpoint.id, checkpoint.contentHash, 'current-hash'
  );
});

it('requires a fresh review after a stale restore and prevents a restore when the hashes match', async () => {
  const preview = {
    currentProject: { name: 'Warehouse' },
    targetProject: { name: 'Warehouse' },
    diff: { fromHash: 'old-live', toHash: checkpoint.contentHash, unchanged: 3, added: [], changed: [], removed: [] },
  };
  jest.mocked(lifecycleService.previewCheckpointRestore).mockResolvedValueOnce(preview).mockResolvedValueOnce({
    ...preview, diff: { ...preview.diff, fromHash: checkpoint.contentHash },
  });
  jest.mocked(lifecycleService.restoreCheckpointWithRecovery).mockRejectedValueOnce(new Error('The project changed after the preview.'));

  await renderReady();
  fireEvent.click(await screen.findByText('Review restore', { selector: 'button' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.click(await dialog.findByRole('checkbox'));
  fireEvent.click(dialog.getByText('Restore checkpoint', { selector: 'button' }));
  expect(await dialog.findByText('The project changed after the preview.')).toBeInTheDocument();
  expect(dialog.getByText('Restore checkpoint', { selector: 'button' })).toBeDisabled();
  fireEvent.click(dialog.getByText('Refresh preview', { selector: 'button' }));
  expect(await dialog.findByText('The current project already matches this checkpoint.')).toBeInTheDocument();
  expect(dialog.queryByRole('checkbox')).not.toBeInTheDocument();
  expect(dialog.getByText('Restore checkpoint', { selector: 'button' })).toBeDisabled();
  expect(lifecycleService.restoreCheckpointWithRecovery).toHaveBeenCalledTimes(1);
  expect(context.openProject).not.toHaveBeenCalled();
});

it('requires transformation confirmation and updates the editor for saved steps in a failed run', async () => {
  const savedModel = { id: 'warehouse', elements: [], connections: [] };
  jest.mocked(lifecycleService.runPipeline).mockImplementation(async (_, definition) => ({
    id: 'run-3', projectId, name: definition.name, definition, status: 'FAILED',
    failureMessage: 'Model validation failed',
    results: [
      { stepId: 'step-1', kind: 'apply-transformation', status: 'SUCCEEDED', output: { model: savedModel, appliedIterations: 1 } },
      { stepId: 'step-2', kind: 'validate-model', status: 'FAILED' },
    ],
    createdById: 'user-1', createdAt: date, startedAt: date,
  }));

  const dialog = await openBuilder();
  fireEvent.change(dialog.getByRole('textbox', { name: 'Pipeline name' }), { target: { value: 'Assign and validate' } });
  await pick(step(1).getByLabelText('Step type', { selector: '[role=\"combobox\"]' }), 'Apply transformation');
  await pick(step(1).getByLabelText('Model', { selector: '[role=\"combobox\"]' }), 'Warehouse');
  await pick(step(1).getByLabelText('Transformation rule', { selector: '[role=\"combobox\"]' }), 'Assign a dock');
  fireEvent.click(dialog.getByText('Add step', { selector: 'button' }));
  await pick(step(2).getByLabelText('Model', { selector: '[role=\"combobox\"]' }), 'Warehouse');
  const run = dialog.getByText('Run pipeline', { selector: 'button' });
  const confirm = dialog.getByRole('checkbox', { name: /save model changes/ });
  expect(run).toBeDisabled();
  fireEvent.click(confirm);
  expect(run).toBeEnabled();
  fireEvent.change(step(1).getByLabelText('Maximum iterations'), { target: { value: '3' } });
  expect(run).toBeDisabled();
  fireEvent.click(confirm);
  fireEvent.click(run);

  expect(await screen.findByText('Model validation failed')).toBeInTheDocument();
  expect(lifecycleService.runPipeline).toHaveBeenCalledWith(projectId, {
    name: 'Assign and validate',
    steps: [
      { id: 'step-1', kind: 'apply-transformation', modelId: 'warehouse', ruleId: 'assign-dock', maxIterations: 3 },
      { id: 'step-2', kind: 'validate-model', modelId: 'warehouse' },
    ],
  });
  expect(modelService.useSavedModelContents).toHaveBeenCalledWith(savedModel);
}, builderInteractionTimeout);

it('creates a named branch, saves the current project to it, and links both comparison points', async () => {
  const head = { id: 'checkpoint-2', sequence: 2 };
  const branch = {
    id: 'branch-1', name: 'Alternate layout', revision: 1, baseCheckpoint: checkpoint, headCheckpoint: checkpoint,
  };
  jest.mocked(lifecycleService.listCheckpointBranches).mockResolvedValue([]);
  jest.mocked(lifecycleService.createCheckpointBranch).mockResolvedValue(branch);
  jest.mocked(lifecycleService.saveBranchCheckpoint).mockResolvedValue({ ...branch, revision: 2, headCheckpoint: head });

  await renderReady();
  fireEvent.click(screen.getByRole('tab', { name: 'Branches' }));
  await screen.findByText('No checkpoint branches yet.');
  fireEvent.click(screen.getByText('New branch', { selector: 'button' }));
  const create = within(screen.getByRole('dialog', { name: 'New branch' }));
  fireEvent.change(create.getByRole('textbox', { name: 'Branch name' }), { target: { value: ' Alternate layout ' } });
  expect(await create.findByLabelText('Starting checkpoint', { selector: '[role="combobox"]' })).toHaveTextContent('Checkpoint #1');
  fireEvent.click(create.getByText('Create branch', { selector: 'button' }));

  const card = within(await screen.findByLabelText('Alternate layout', { selector: 'section' }));
  expect(lifecycleService.createCheckpointBranch).toHaveBeenCalledWith(projectId, 'Alternate layout', checkpoint.id);
  expect(card.getByRole('link', { name: 'View head' })).toHaveAttribute('href', '?checkpoint=checkpoint-1');

  fireEvent.click(card.getByText('Save checkpoint', { selector: 'button' }));
  const save = within(screen.getByRole('dialog', { name: 'Save to Alternate layout' }));
  fireEvent.change(save.getByRole('textbox', { name: 'Checkpoint message (optional)' }), { target: { value: 'Adjust racks' } });
  fireEvent.click(save.getByRole('button', { name: 'Save checkpoint' }));
  expect(await card.findByText('Head · Checkpoint #2')).toBeInTheDocument();
  expect(lifecycleService.saveBranchCheckpoint).toHaveBeenCalledWith(projectId, branch.id, 1, 'Adjust racks');
  expect(card.getByRole('link', { name: 'View head' })).toHaveAttribute('href', '?checkpoint=checkpoint-2');
  expect(card.getByRole('link', { name: 'Compare with base' })).toHaveAttribute(
    'href', '?checkpoint=checkpoint-1&against=checkpoint-2'
  );
}, builderInteractionTimeout);

it('opens a branch comparison directly and gives viewers read-only branch access', async () => {
  mockInitialSearch = '?checkpoint=checkpoint-1&against=checkpoint-2';
  const head = { ...checkpoint, id: 'checkpoint-2', sequence: 2 };
  jest.mocked(useProject).mockReturnValue({ ...context, can: capability => capability === 'project.read' });
  jest.mocked(lifecycleService.listCheckpoints).mockResolvedValue([head, checkpoint]);
  jest.mocked(lifecycleService.diffCheckpoint).mockResolvedValue({
    fromHash: 'base', toHash: 'head', added: [], changed: [], removed: [], unchanged: 8,
  });
  jest.mocked(lifecycleService.listCheckpointBranches).mockResolvedValue([{
    id: 'branch-1', name: 'Branch evidence', revision: 2, baseCheckpoint: checkpoint, headCheckpoint: head,
  }]);

  await renderReady();
  expect(await screen.findByText('8 unchanged')).toBeInTheDocument();
  expect(lifecycleService.diffCheckpoint).toHaveBeenCalledWith(projectId, checkpoint.id, head.id);
  fireEvent.click(screen.getByRole('tab', { name: 'Branches' }));
  expect(await screen.findByText('Branch evidence')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'New branch' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Save checkpoint' })).not.toBeInTheDocument();
});

it('previews conflicting branch edits against their common starting checkpoint', async () => {
  const sourceHead = { ...checkpoint, id: 'checkpoint-2', sequence: 2 };
  const targetHead = { ...checkpoint, id: 'checkpoint-3', sequence: 3 };
  mockInitialSearch = '?tab=branches';
  jest.mocked(useProject).mockReturnValue({ ...context, can: capability => capability === 'project.read' });
  jest.mocked(lifecycleService.listCheckpoints).mockResolvedValue([targetHead, sourceHead, checkpoint]);
  jest.mocked(lifecycleService.listCheckpointBranches).mockResolvedValue([
    { id: 'source', name: 'Experiment', revision: 2, baseCheckpoint: checkpoint, headCheckpoint: sourceHead },
    { id: 'target', name: 'Review', revision: 2, baseCheckpoint: checkpoint, headCheckpoint: targetHead },
  ]);
  jest.mocked(lifecycleService.previewCheckpointMerge).mockResolvedValue({
    base: checkpoint, source: sourceHead, target: targetHead,
    changes: [{
      id: 'rack', name: 'Adjusted rack', type: 'model', disposition: 'conflict',
      source: { kind: 'removed', name: 'Rack' }, target: { kind: 'changed', name: 'Adjusted rack' },
    }],
    projectChanges: [],
    missingDependencies: [{
      artifact: { id: 'view', name: 'Floor plan', type: 'view' },
      dependency: { id: 'model', name: 'Warehouse model', type: 'model' },
    }],
  });

  await renderReady();
  fireEvent.click(await screen.findByText('Preview merge', { selector: 'button' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Preview branch merge' }));
  expect(await dialog.findByLabelText('Base checkpoint', { selector: '[role="combobox"]' })).toHaveTextContent('Checkpoint #1');
  fireEvent.click(dialog.getByText('Preview merge', { selector: 'button' }));

  expect(await dialog.findByText('Conflicts · 1')).toBeInTheDocument();
  expect(dialog.getByText('Source · removed · Rack')).toBeInTheDocument();
  expect(dialog.getByText('Target · changed')).toBeInTheDocument();
  expect(dialog.getByText('Floor plan (view) depends on Warehouse model (model).')).toBeInTheDocument();
  expect(dialog.getByRole('link', { name: 'Target · Checkpoint #3' })).toHaveAttribute('href', '?checkpoint=checkpoint-3');
  expect(lifecycleService.previewCheckpointMerge).toHaveBeenCalledWith(projectId, {
    baseCheckpointId: checkpoint.id, sourceCheckpointId: sourceHead.id, targetCheckpointId: targetHead.id,
    resolutions: { artifacts: [], project: [] },
  });
});

it('requires an explicit common checkpoint when the selected branches have different starting points', async () => {
  const head = { ...checkpoint, id: 'checkpoint-2', sequence: 2 };
  const later = { ...checkpoint, id: 'checkpoint-3', sequence: 3 };
  mockInitialSearch = '?tab=branches';
  jest.mocked(lifecycleService.listCheckpoints).mockResolvedValue([later, head, checkpoint]);
  jest.mocked(lifecycleService.listCheckpointBranches).mockResolvedValue([
    { id: 'source', name: 'Original line', revision: 1, baseCheckpoint: checkpoint, headCheckpoint: checkpoint },
    { id: 'target', name: 'Later line', revision: 1, baseCheckpoint: head, headCheckpoint: head },
  ]);

  await renderReady();
  fireEvent.click(await screen.findByText('Preview merge', { selector: 'button' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Preview branch merge' }));
  const base = await dialog.findByLabelText('Base checkpoint', { selector: '[role="combobox"]' });
  const preview = dialog.getByText('Preview merge', { selector: 'button' });
  expect(preview).toBeDisabled();
  fireEvent.mouseDown(base);
  expect(screen.queryByRole('option', { name: 'Checkpoint #2' })).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole('option', { name: 'Checkpoint #1' }));
  expect(preview).toBeEnabled();
});

it('saves a reviewed clean merge as the new target branch head', async () => {
  const sourceHead = { ...checkpoint, id: 'checkpoint-2', sequence: 2 };
  const targetHead = { ...checkpoint, id: 'checkpoint-3', sequence: 3 };
  const mergedHead = { ...checkpoint, id: 'checkpoint-4', sequence: 4 };
  const source = { id: 'source', name: 'Experiment', revision: 2, baseCheckpoint: checkpoint, headCheckpoint: sourceHead };
  const target = { id: 'target', name: 'Review', revision: 2, baseCheckpoint: checkpoint, headCheckpoint: targetHead };
  mockInitialSearch = '?tab=branches';
  jest.mocked(lifecycleService.listCheckpoints).mockResolvedValue([targetHead, sourceHead, checkpoint]);
  jest.mocked(lifecycleService.listCheckpointBranches).mockResolvedValue([source, target]);
  jest.mocked(lifecycleService.previewCheckpointMerge).mockResolvedValue({
    base: checkpoint, source: sourceHead, target: targetHead,
    changes: [], projectChanges: [], missingDependencies: [], merge: { contentHash: 'combined' },
  });
  jest.mocked(lifecycleService.applyCheckpointMerge).mockResolvedValue({ ...target, revision: 3, headCheckpoint: mergedHead });

  await renderReady();
  fireEvent.click(await screen.findByText('Preview merge', { selector: 'button' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Preview branch merge' }));
  await dialog.findByLabelText('Base checkpoint', { selector: '[role="combobox"]' });
  expect(dialog.queryByRole('button', { name: 'Save merge checkpoint' })).not.toBeInTheDocument();
  fireEvent.click(dialog.getByText('Preview merge', { selector: 'button' }));
  fireEvent.click(await dialog.findByText('Save merge checkpoint', { selector: 'button' }));

  const branch = within(await screen.findByLabelText('Review', { selector: 'section' }));
  expect(await branch.findByText('Head · Checkpoint #4')).toBeInTheDocument();
  expect(lifecycleService.applyCheckpointMerge).toHaveBeenCalledWith(projectId, target.id, {
    sourceBranchId: source.id, baseCheckpointId: checkpoint.id, sourceCheckpointId: sourceHead.id,
    targetCheckpointId: targetHead.id, confirmContentHash: 'combined', resolutions: { artifacts: [], project: [] },
  });
});

it('saves a merge only after a previewed version is chosen for each conflict', async () => {
  const sourceHead = { ...checkpoint, id: 'checkpoint-2', sequence: 2 };
  const targetHead = { ...checkpoint, id: 'checkpoint-3', sequence: 3 };
  const source = { id: 'source', name: 'Cleanup', revision: 2, baseCheckpoint: checkpoint, headCheckpoint: sourceHead };
  const target = { id: 'target', name: 'Layout', revision: 2, baseCheckpoint: checkpoint, headCheckpoint: targetHead };
  const floor = {
    id: 'floor', name: 'Revised floor', type: 'model' as const, disposition: 'conflict' as const,
    source: { kind: 'removed' as const, name: 'Floor' }, target: { kind: 'changed' as const, name: 'Revised floor' },
  };
  const projectName = { field: 'name' as const, disposition: 'conflict' as const, base: 'Warehouse', source: 'Cleanup name', target: 'Layout name' };
  const report = { base: checkpoint, source: sourceHead, target: targetHead, missingDependencies: [] };
  mockInitialSearch = '?tab=branches';
  jest.mocked(lifecycleService.listCheckpoints).mockResolvedValue([targetHead, sourceHead, checkpoint]);
  jest.mocked(lifecycleService.listCheckpointBranches).mockResolvedValue([source, target]);
  jest.mocked(lifecycleService.previewCheckpointMerge)
    .mockResolvedValueOnce({
      ...report, changes: [floor], projectChanges: [projectName],
      merge: { blocker: 'Choose the source or target version for each conflict, then preview again.' },
    })
    .mockResolvedValueOnce({
      ...report, changes: [{ ...floor, resolution: 'source' }], projectChanges: [{ ...projectName, resolution: 'target' }],
      missingDependencies: [{
        artifact: { id: 'plan', name: 'Floor plan', type: 'view' }, dependency: { id: 'floor', name: 'Floor', type: 'model' },
      }],
      merge: { blocker: 'Missing dependencies prevent saving this merge.' },
    })
    .mockResolvedValueOnce({
      ...report, changes: [{ ...floor, resolution: 'target' }], projectChanges: [{ ...projectName, resolution: 'target' }],
      merge: { contentHash: 'resolved' },
    });
  jest.mocked(lifecycleService.applyCheckpointMerge).mockResolvedValue({ ...target, revision: 3 });

  await renderReady();
  fireEvent.click(await screen.findByText('Preview merge', { selector: 'button' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Preview branch merge' }));
  await dialog.findByLabelText('Base checkpoint', { selector: '[role="combobox"]' });
  fireEvent.click(dialog.getByText('Preview merge', { selector: 'button' }));

  expect(await dialog.findByText(/Choose the source or target version/)).toBeInTheDocument();
  const floorChoice = within(dialog.getByRole('group', { name: 'Version of Revised floor to keep' }));
  const nameChoice = within(dialog.getByRole('group', { name: 'Project name to keep' }));
  fireEvent.click(floorChoice.getByRole('button', { name: 'Keep source' }));
  fireEvent.click(nameChoice.getByRole('button', { name: 'Keep target' }));
  expect(dialog.getByText('Preview the merge again to check the chosen versions.')).toBeInTheDocument();
  fireEvent.click(dialog.getByText('Preview merge', { selector: 'button' }));

  expect(await dialog.findByText('Floor plan (view) depends on Floor (model).')).toBeInTheDocument();
  expect(dialog.getByText('Missing dependencies prevent saving this merge.')).toBeInTheDocument();
  expect(dialog.queryByRole('button', { name: 'Save merge checkpoint' })).not.toBeInTheDocument();
  expect(lifecycleService.previewCheckpointMerge).toHaveBeenLastCalledWith(projectId, expect.objectContaining({
    resolutions: { artifacts: [{ type: 'model', id: 'floor', keep: 'source' }], project: [{ field: 'name', keep: 'target' }] },
  }));

  fireEvent.click(within(dialog.getByRole('group', { name: 'Version of Revised floor to keep' }))
    .getByRole('button', { name: 'Keep target' }));
  fireEvent.click(dialog.getByText('Preview merge', { selector: 'button' }));
  fireEvent.click(await dialog.findByText('Save merge checkpoint', { selector: 'button' }));

  await waitFor(() => expect(lifecycleService.applyCheckpointMerge).toHaveBeenCalledWith(projectId, target.id, {
    sourceBranchId: source.id, baseCheckpointId: checkpoint.id, sourceCheckpointId: sourceHead.id,
    targetCheckpointId: targetHead.id, confirmContentHash: 'resolved',
    resolutions: { artifacts: [{ type: 'model', id: 'floor', keep: 'target' }], project: [{ field: 'name', keep: 'target' }] },
  }));
});
