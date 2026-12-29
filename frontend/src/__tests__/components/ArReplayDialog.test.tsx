import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ArReplayDialog } from '../../components/projects/ArReplayDialog';
import warehouse from '../../examples/data/smart-warehouse-model.json';
import { exampleDataService } from '../../services/metamodel/exampleData.service';
import { codeGenerationService } from '../../services/codegeneration';
import { packReplay, RECORDING_SCHEMA } from '../../services/codegeneration/packaging/replay';
import { SimulationReport } from '../../services/simulation-results.service';

jest.mock('@google/model-viewer', () => ({}));
jest.mock('../../services/codegeneration', () => ({
  codeGenerationService: { getAllProjectsAsync: jest.fn(), generateProjectCodeFromModel: jest.fn() },
}));
jest.mock('../../services/codegeneration/packaging/replay', () => ({
  ...jest.requireActual('../../services/codegeneration/packaging/replay'),
  packReplay: jest.fn(),
}));

const projectId = 'project-1';
const starter = exampleDataService.getStarterBundle('smart-warehouse', projectId);
const [model] = starter.models;
const [metamodel] = starter.metamodels;
const robotClassId = metamodel.classes.find(metaClass => metaClass.name === 'MobileRobot')!.id;
const fixtureRobot = warehouse.elements.find(element => element.style.name === 'Mobile Robot Resource')!;
const projectRobot = model.elements.find(element => element.modelElementId === robotClassId && element.style.name === 'Mobile Robot Resource')!;
const report: SimulationReport = {
  provenance: { modelId: warehouse.id, modelHash: 'sha256:warehouse', observation: { source: 'standin', durationS: 1, samples: 3 } },
  ruleFindings: [],
  deviations: [],
  behaviour: [],
};
const arConfiguration = {
  id: 'ar-config', name: 'Smart Warehouse AR', targetMetamodelId: metamodel.id, createdAt: 0, updatedAt: 0,
  templates: [{ id: 't', name: 'Generate AR Scene', language: 'plaintext' as const, templateContent: '', targetMetamodelId: metamodel.id, outputPattern: 'warehouse_ar.usda', packages: ['usdz' as const, 'glb' as const] }],
};

const recordingFile = (times: number[]) => {
  const lines = [
    JSON.stringify({ schema: RECORDING_SCHEMA, source: 'standin', units: { length: 'm', angle: 'deg' } }),
    ...times.map(t => JSON.stringify({ t, elementId: fixtureRobot.id, x: t, y: 0, z: 0, yaw: 0 })),
  ].join('\n');
  const file = new File([lines], 'observations.jsonl');
  Object.defineProperty(file, 'text', { value: async () => lines });
  return file;
};

const open = () => render(
  <ArReplayDialog projectId={projectId} report={report} model={model} metamodel={metamodel} canShare onClose={jest.fn()} />
);
const choose = (file: File) => fireEvent.change(screen.getByLabelText('Choose a run recording'), { target: { files: [file] } });

beforeEach(() => {
  jest.mocked(codeGenerationService.getAllProjectsAsync).mockResolvedValue([arConfiguration]);
  jest.mocked(codeGenerationService.generateProjectCodeFromModel).mockResolvedValue({
    files: [{ filename: 'warehouse_ar.usda', content: '#usda 1.0' }],
    warnings: [],
    assets: [],
  });
});

it('replays the run recording over the project AR scene, with the starter robot matched to the recording', async () => {
  jest.mocked(packReplay).mockResolvedValue({
    replay: { text: '', durationS: 1, frames: 30, animated: [{ elementId: fixtureRobot.id, prim: '/World/MobileRobot/R_0' }], unmatched: [] },
    packed: [
      { filename: 'warehouse_replay.usdz', format: 'usdz', bytes: Uint8Array.of(1, 2), entries: ['warehouse_replay.usda'] },
      { filename: 'warehouse_replay.glb', format: 'glb', bytes: Uint8Array.of(3), entries: ['warehouse_replay.usda'] },
    ],
  });
  open();

  choose(recordingFile([0, 0.5, 1]));

  expect(await screen.findByText('1 moving elements replay their 1 s run.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'warehouse_replay.usdz' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'warehouse_replay.glb' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'View on phone' })).toBeInTheDocument();
  expect(codeGenerationService.generateProjectCodeFromModel).toHaveBeenCalledWith(model.id, 'ar-config');
  const options = jest.mocked(packReplay).mock.calls[0][0];
  expect(options.recording.samples).toHaveLength(3);
  expect(options.resolveElementId!(fixtureRobot.id)).toBe(projectRobot.id);
});

it('refuses a recording from another run', async () => {
  open();

  choose(recordingFile([0, 1]));

  expect(await screen.findByText(/is not the run this report was made from/)).toBeInTheDocument();
  expect(packReplay).not.toHaveBeenCalled();
});

it('asks for an AR generator configuration when the project has none', async () => {
  jest.mocked(codeGenerationService.getAllProjectsAsync).mockResolvedValue([]);
  open();

  choose(recordingFile([0, 0.5, 1]));

  expect(await screen.findByText(/no generator configuration that packs an AR scene/)).toBeInTheDocument();
});
