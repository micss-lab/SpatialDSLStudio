import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { RunPlayer } from '../../components/projects/RunPlayer';
import { DiagramElement, Metamodel, Model, Viewpoint } from '../../models/types';
import { SimulationReport } from '../../services/simulation-results.service';
import viewpointService from '../../services/viewpoint.service';

let mockLabelsReady = true;
jest.mock('three/examples/jsm/loaders/GLTFLoader', () => ({ GLTFLoader: jest.fn() }));
// jsdom has no size for a canvas, so the real one never draws the scene.
jest.mock('@react-three/fiber', () => ({
  ...jest.requireActual('@react-three/fiber'),
  Canvas: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  useFrame: jest.fn(),
}));
jest.mock('@react-three/drei', () => ({ ...jest.requireActual('@react-three/drei'), Grid: () => null, OrbitControls: () => null }));
jest.mock('../../components/diagram/Node3D', () => ({
  __esModule: true,
  ...jest.requireActual('../../components/diagram/Node3D'),
  default: ({ element }: { element: DiagramElement }) => {
    if (!mockLabelsReady) throw new Promise(() => undefined);
    return <span>{`node ${element.id}`}</span>;
  },
}));

const report: SimulationReport = {
  provenance: { modelId: 'm', modelHash: 'h', observation: { source: 'mine', durationS: 1, samples: 2 } },
  ruleFindings: [], deviations: [], behaviour: [], tracks: [],
};
const metaClass = (id: string) => ({ id, name: id, superTypes: [], attributes: [], references: [], placement: '3d' });
const metamodel = { id: 'mm', classes: [metaClass('site'), metaClass('pump')] } as unknown as Metamodel;
const element = (id: string, modelElementId: string) => ({
  id, modelElementId, style: { name: id }, references: {}, placement: { position: { x: 0, y: 0, z: 0 } },
});
const model = { id: 'm', elements: [element('plant', 'site'), element('pump-1', 'pump')] } as unknown as Model;

it('keeps the page while the labels of the scene load', async () => {
  mockLabelsReady = false;
  jest.spyOn(viewpointService, 'loadViewpoints').mockResolvedValue([]);
  render(<RunPlayer report={report} model={model} metamodel={metamodel} />);

  await waitFor(() => expect(viewpointService.loadViewpoints).toHaveBeenCalledWith('mm'));
  expect(screen.getByRole('button', { name: 'Play' })).toBeVisible();
});

it('shows what the view of the language shows when the views arrive after the page', async () => {
  mockLabelsReady = true;
  jest.spyOn(viewpointService, 'loadViewpoints').mockResolvedValue([{
    id: 'v', metamodelId: 'mm', representationDescriptions: [{ id: 'r', name: 'Layout', kind: 'diagram', visibleMetaClassIds: ['pump'] }],
  }] as unknown as Viewpoint[]);
  render(<RunPlayer report={report} model={model} metamodel={metamodel} />);

  await waitFor(() => expect(screen.queryByText('node plant')).toBeNull());
  expect(screen.getByText('node pump-1')).toBeVisible();
});
