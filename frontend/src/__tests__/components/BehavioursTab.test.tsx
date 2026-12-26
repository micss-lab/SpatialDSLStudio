import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BehavioursTab } from '../../components/behaviours/BehavioursTab';
import { MetaClass, Metamodel, Model } from '../../models/types';
import { emptyRules } from '../../services/behaviour/rules';
import {
  BEHAVIOUR_PATTERNS, addPatternToLanguage, addWords, applyPattern, setUpLanguage, viewpointChanges, withRules,
} from '../../services/behaviour-setup';
import { apiClient } from '../../services/core';
import { diagramService } from '../../services/diagram/diagram.service';
import { diagramCrudService } from '../../services/diagram/diagram-crud.service';
import { metamodelService } from '../../services/metamodel';
import { modelService } from '../../services/model';
import { modelCrudService } from '../../services/model/model-crud.service';
import { viewpointService } from '../../services/viewpoint.service';

jest.mock('../../services/core', () => ({
  ...jest.requireActual('../../services/core'),
  apiClient: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn(), getProjectId: () => 'project-1' },
}));

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('../../__mocks__/react-router-dom'),
  useNavigate: () => mockNavigate,
}));

const api = apiClient as jest.Mocked<typeof apiClient>;
const shared = BEHAVIOUR_PATTERNS.find(({ id }) => id === 'shared-resource')!;

const pump: MetaClass = {
  id: 'pump', name: 'Pump', eClass: 'EClass', abstract: false, superTypes: [], position: { x: 0, y: 0 }, references: [],
  attributes: [{ id: 'pump-name', name: 'name', eClass: 'EAttribute', type: 'string', many: false }],
};
const plant: Metamodel = {
  id: 'plant', name: 'Water plant', description: '', eClass: 'EPackage', uri: 'urn:plant', prefix: 'plant', conformsTo: 'core',
  classes: [pump], enums: [], constraints: [],
};
const language = setUpLanguage(plant, { ownerClassIds: ['pump'], stateMachines: true, petriNets: true, guardWords: [], actionWords: [] });
const site: Model = {
  id: 'site', name: 'Site', conformsTo: 'plant', metamodelId: 'plant',
  elements: ['P1', 'P2'].map(name => ({ id: name, modelElementId: 'pump', style: { name }, references: {} })),
};

const onOpenTab = jest.fn();
const stored = () => modelService.getModelById('site')!;
const Page: React.FC<{ canEditLanguage: boolean; canEditModel: boolean }> = rights => {
  const [, setVersion] = useState(0);
  return (
    <BehavioursTab {...rights} projectId="project-1" metamodel={metamodelService.getMetamodelById('plant')!} model={modelService.getModelById('site')}
      onChanged={() => setVersion(version => version + 1)} onOpenTab={onOpenTab} />
  );
};

const show = (metamodel: Metamodel, model?: Model, rights = { canEditLanguage: true, canEditModel: true }) => {
  const main: any = {
    id: 'main', name: 'Main', metamodelId: 'plant', isDefault: true, sharedConcreteSyntaxByMetaClassId: {}, representationDescriptions: [],
  };
  (metamodelService as any).metamodels = [metamodel];
  (metamodelService as any).syncedToDb = new Set(['plant']);
  const [change] = metamodel.imports ? viewpointChanges(metamodel, [main], { stateMachines: true, petriNets: true }) : [];
  (viewpointService as any).viewpoints = [{ ...main, ...change }];
  modelCrudService.setModels(model ? [model] : []);
  diagramCrudService.getDiagramsRef().splice(0);
  return render(<Page {...rights} />);
};

const pickOwner = (label: string, name: string) => {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
  fireEvent.click(within(screen.getByRole('listbox')).getByText(new RegExp(`^${name} `)));
};
const choosePattern = async (name: string) => {
  fireEvent.mouseDown(screen.getByLabelText('Pattern'));
  fireEvent.click(within(screen.getByRole('listbox')).getByText(name));
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
};

beforeEach(() => {
  jest.resetAllMocks();
  api.put.mockImplementation(async (_url: string, body: any) => body);
  api.post.mockImplementation(async (_url: string, body: any) => body);
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

it('sends the user to the setup, or to the models, when one is missing', () => {
  const first = show(plant, site);
  fireEvent.click(screen.getByRole('button', { name: 'Open the Language tab' }));
  expect(onOpenTab).toHaveBeenCalledWith('language');
  first.unmount();
  show(language);
  expect(screen.getByRole('link', { name: 'Open Models' })).toHaveAttribute('href', '/projects/project-1/models');
});

it('adds a behaviour from a pattern with its owners and units', async () => {
  show(language, site);
  fireEvent.click(screen.getByRole('button', { name: 'Add from a pattern' }));
  await choosePattern('Shared resource');
  expect(screen.getByText(/This also adds to the language: words:/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Add behaviour' }));
  expect(screen.getByText(/Choose at least one element/)).toBeInTheDocument();
  expect(api.post).not.toHaveBeenCalled();

  pickOwner(shared.groups[0].label, 'P1');
  fireEvent.change(screen.getByLabelText(shared.options[0].label), { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add behaviour' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  const table = within(screen.getByRole('table', { name: 'Behaviours' }));
  expect(table.getByText('Shared resource')).toBeInTheDocument();
  expect(table.getByText('Petri net')).toBeInTheDocument();
  expect(table.getByText('1 element')).toBeInTheDocument();
  expect(stored().elements.some(element => element.style.InitialTokens === 3)).toBe(true);
});

it('keeps the dialog open with the reason when the save fails', async () => {
  show(language, site);
  fireEvent.click(screen.getByRole('button', { name: 'Add from a pattern' }));
  await choosePattern('Shared resource');
  pickOwner(shared.groups[0].label, 'P1');
  api.put.mockRejectedValue(new Error('The server is offline'));
  fireEvent.click(screen.getByRole('button', { name: 'Add behaviour' }));
  expect(await within(screen.getByRole('dialog')).findByText('The server is offline')).toBeInTheDocument();
  expect(stored()).toBe(site);
});

it('lets a modeller use a pattern only when the language has its words', () => {
  const modeller = { canEditLanguage: false, canEditModel: true };
  const first = show(language, site, modeller);
  fireEvent.click(screen.getByRole('button', { name: 'Add from a pattern' }));
  expect(screen.getByText(/Ask a person who can change the language/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Add behaviour' })).toBeDisabled();
  first.unmount();
  show(addPatternToLanguage(language, BEHAVIOUR_PATTERNS[0]), site, modeller);
  fireEvent.click(screen.getByRole('button', { name: 'Add from a pattern' }));
  expect(screen.getByRole('button', { name: 'Add behaviour' })).toBeEnabled();
});

it('warns when the pattern and the language do not mean the same', async () => {
  const job = BEHAVIOUR_PATTERNS.find(({ id }) => id === 'timed-job')!;
  const own = withRules(addWords(addWords(language, 'guardWords', ['JobRequested']), 'actionWords', ['StartJob']), {
    ...emptyRules(), actions: { StartJob: { seconds: '600' } },
  });
  show(own, site);
  fireEvent.click(screen.getByRole('button', { name: 'Add from a pattern' }));
  await choosePattern(job.name);
  expect(screen.getByText(/already gives another meaning to StartJob/)).toBeInTheDocument();
  expect(screen.getByText('JobRequested')).toBeInTheDocument();
});

describe('a model with a behaviour', () => {
  const applied = applyPattern(language, site, shared, { name: 'Tap', owners: { [shared.groups[0].key]: ['P1'] } });

  it('changes who follows it', async () => {
    show(applied.metamodel, applied.model);
    fireEvent.mouseDown(screen.getByLabelText('Behaviour of P2'));
    fireEvent.click(within(screen.getByRole('listbox')).getByText('Tap'));
    expect(await screen.findByText('2 elements')).toBeInTheDocument();
    expect(stored().elements.find(({ id }) => id === 'P2')!.references.behaviour).toBe(applied.behaviourIds[0]);
  });

  it('makes a view with a layout, and opens it', async () => {
    show(applied.metamodel, applied.model);
    fireEvent.click(screen.getByRole('button', { name: 'Open diagram of Tap' }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    const [view] = diagramService.getDiagramsByModelId('site');
    expect(mockNavigate).toHaveBeenCalledWith(`/projects/project-1/views/${view.id}`);
    expect(view.elements.length).toBeGreaterThan(4);
  });

  it('can only be read without the right to change the model', () => {
    show(applied.metamodel, applied.model, { canEditLanguage: false, canEditModel: false });
    expect(screen.queryByRole('button', { name: 'Add from a pattern' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open diagram of Tap' })).toBeDisabled();
    expect(screen.getByLabelText('Behaviour of P1')).toHaveAttribute('aria-disabled', 'true');
  });

  it('shows what is wrong with a behaviour', () => {
    const broken = {
      ...applied.model, elements: applied.model.elements.map(element => (
        element.style.Guard ? { ...element, style: { ...element.style, Guard: 'NoSuchWord' } } : element
      )),
    };
    show(applied.metamodel, broken);
    expect(screen.getAllByText(/NoSuchWord/).length).toBeGreaterThan(0);
  });
});
