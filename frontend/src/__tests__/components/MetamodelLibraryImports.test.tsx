import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import VisualMetamodelEditor from '../../components/metamodel/VisualMetamodelEditor';
import { ClassDialog } from '../../components/metamodel/components/dialogs';
import { ErrorSnackbar } from '../../components/common/ErrorSnackbar';
import { MetaClass, MetaEnum, Metamodel } from '../../models/types';
import { getLibrary, withImports } from '../../services/libraries';
import { metamodelService } from '../../services/metamodel';
import { modelService } from '../../services/model';

jest.mock('react-konva', () => {
  const ReactModule = require('react');
  const Stage = ReactModule.forwardRef((stageProps: any, ref: any) => {
    ReactModule.useImperativeHandle(ref, () => ({
      width: jest.fn(), height: jest.fn(), batchDraw: jest.fn(), destroyChildren: jest.fn(), destroy: jest.fn(),
    }));
    return ReactModule.createElement('div', { 'data-testid': 'konva-stage' }, stageProps.children);
  });
  const Group = (groupProps: any) => ReactModule.createElement(
    'div',
    {
      ...(groupProps.onClick ? { role: 'button', tabIndex: 0, 'data-konva-group': true } : {}),
      onClick: groupProps.onClick ? (event: any) => { event.stopPropagation(); groupProps.onClick({ evt: event }); } : undefined,
    },
    groupProps.children
  );
  const Text = (textProps: any) => ReactModule.createElement('span', null, textProps.text);
  const Primitive = (primitiveProps: any) => ReactModule.createElement('div', null, primitiveProps.children);
  return { Stage, Layer: Primitive, Rect: Primitive, Text, Group, Line: Primitive, Circle: Primitive, Arrow: Primitive };
});

jest.mock('../../services/metamodel/metamodel-api-sync.service', () => ({
  syncMetamodelToAPI: jest.fn(),
  saveMetamodelToAPI: jest.fn(),
  deleteMetamodelFromAPI: jest.fn(),
}));

jest.mock('../../services/model', () => ({
  modelService: { getModelsByMetamodelId: jest.fn(() => []) },
}));

// The constraint editors pull in a syntax highlighter that Jest cannot load, and they are not under test here.
jest.mock('../../components/metamodel/ConstraintTypeSelector', () => () => null);

jest.mock('../../contexts/ProjectContext', () => ({
  useProject: () => ({ can: () => true, project: { id: 'project-1' } }),
}));

const BEHAVIOUR = { library: 'spatialdsl.behaviour', version: 1 };
const behaviour = getLibrary(BEHAVIOUR.library, BEHAVIOUR.version)!;
const libraryClassId = (name: string) => behaviour.classes.find(metaClass => metaClass.name === name)!.id;
const OWNER_ID = libraryClassId('BehaviourOwner');

const lampWords: MetaEnum = { id: 'lamp-words', name: 'LampWords', eClass: 'EEnum', literals: [{ name: 'Dark' }] };
const lampClass = (superTypes: string[] = []): MetaClass => ({
  id: 'lamp', name: 'Lamp', eClass: 'EClass', abstract: false, superTypes, position: { x: 50, y: 50 },
  attributes: [{ id: 'lamp-name', name: 'name', eClass: 'EAttribute', type: 'string', required: true, many: false }],
  references: [],
});
const homeMetamodel = (classes: MetaClass[], imports?: Metamodel['imports']): Metamodel => withImports({
  id: 'home', name: 'Home', description: '', eClass: 'EPackage', uri: 'urn:home', prefix: 'home', conformsTo: 'core',
  classes, enums: [lampWords], constraints: [], ...(imports && { imports }),
});

const stored = () => metamodelService.getMetamodelById('home')!;

const renderEditor = (metamodel: Metamodel) => {
  (metamodelService as any).metamodels = [metamodel];
  return render(
    <MemoryRouter>
      <ErrorSnackbar />
      <VisualMetamodelEditor metamodelId="home" />
    </MemoryRouter>
  );
};

const openImports = () => fireEvent.click(screen.getByRole('tab', { name: 'Imports' }));
// The canvas measures its size after a short delay, so wait for the class box. An abstract class name follows <<abstract>>.
const classButton = async (name: string) => (
  await screen.findAllByText(content => content.split(/\s+/).includes(name))
).map(node => node.closest('[data-konva-group]')).find(Boolean) as HTMLElement;

let offsetWidth: PropertyDescriptor | undefined;
beforeAll(() => {
  offsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 1000 });
});
afterAll(() => {
  if (offsetWidth) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', offsetWidth);
});
beforeEach(() => {
  jest.clearAllMocks();
  (modelService.getModelsByMetamodelId as jest.Mock).mockReturnValue([]);
});

describe('metamodel imports in the editor', () => {
  it('adds an import picked from the library registry', async () => {
    renderEditor(homeMetamodel([lampClass()]));
    openImports();
    expect(screen.getByText('This metamodel imports no library.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add import' }));
    const picker = await screen.findByRole('dialog');
    expect(within(picker).getByText(behaviour.description)).toBeInTheDocument();
    fireEvent.click(within(picker).getByText('Behaviour v1'));

    expect(stored().imports).toEqual([BEHAVIOUR]);
    expect(stored().classes.filter(metaClass => metaClass.importedFrom)).toHaveLength(behaviour.classes.length);
    expect(await screen.findByText('Behaviour v1 (library, read-only)')).toBeInTheDocument();
    expect(screen.getByText(`Show all classes (${behaviour.classes.length} hidden)`)).toBeInTheDocument();
    expect(screen.getByTestId('import-spatialdsl.behaviour')).toHaveTextContent('Library classes (9), read-only');
  });

  it('shows library classes read-only, marked with the library, and grouped out of the way', async () => {
    renderEditor(homeMetamodel([lampClass([OWNER_ID])], [BEHAVIOUR]));

    // A collapsed frame shows only the library classes that own classes use.
    expect(await classButton('BehaviourOwner')).toHaveTextContent('Behaviour v1');
    expect(screen.queryByText('StateMachine')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Show all classes (8 hidden)'));
    expect(await classButton('StateMachine')).toBeInTheDocument();
    expect(screen.getByText('Hide unused classes')).toBeInTheDocument();

    fireEvent.click(await classButton('StateMachine'));
    // Role queries on the whole editor take hundreds of milliseconds each, so they look only in the properties panel.
    const panel = screen.getByText(/Library class, read-only/).closest('[role="tabpanel"]') as HTMLElement;
    const properties = within(panel);
    expect(properties.getByText('Behaviour v1')).toBeInTheDocument();
    expect(properties.getByText('states')).toBeInTheDocument();
    expect(properties.getByText('contains State')).toBeInTheDocument();
    expect(properties.queryByRole('button', { name: /delete class/i })).not.toBeInTheDocument();
    expect(properties.queryByRole('button', { name: /^add$/i })).not.toBeInTheDocument();

    // An own class keeps its editing controls.
    fireEvent.click(await classButton('Lamp'));
    expect(within(panel).getByRole('button', { name: /delete class/i })).toBeEnabled();
  });

  it('refuses a reference that starts at a library class', async () => {
    renderEditor(homeMetamodel([lampClass([OWNER_ID])], [BEHAVIOUR]));
    fireEvent.click(screen.getByText(/^add reference$/i));
    fireEvent.click(await classButton('BehaviourOwner'));
    expect(await screen.findByText(/BehaviourOwner comes from the library Behaviour v1, which is read-only/)).toBeInTheDocument();
  });

  it('lets an own class extend a library class', async () => {
    renderEditor(homeMetamodel([lampClass()], [BEHAVIOUR]));
    fireEvent.click(await classButton('Lamp'));

    fireEvent.mouseDown(screen.getByLabelText('Supertypes'));
    const options = await screen.findByRole('listbox');
    expect(within(options).getByText('Behaviour v1 (library)')).toBeInTheDocument();
    fireEvent.click(within(options).getByText('BehaviourOwner (abstract)'));

    expect(stored().classes.find(metaClass => metaClass.id === 'lamp')!.superTypes).toEqual([OWNER_ID]);
    expect(screen.getByText('BehaviourOwner (Behaviour v1)')).toBeInTheDocument();
  });

  it('refuses to remove an import while an own class or a model uses it', () => {
    renderEditor(homeMetamodel([lampClass([OWNER_ID])], [BEHAVIOUR]));
    openImports();
    fireEvent.click(screen.getByRole('button', { name: 'Remove import' }));

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Studio cannot remove the import of Behaviour v1, because it is in use: Lamp extends BehaviourOwner.'
    );
    expect(stored().imports).toEqual([BEHAVIOUR]);
  });

  it('refuses to remove an import while a model has elements of library classes, and removes it when unused', () => {
    (modelService.getModelsByMetamodelId as jest.Mock).mockReturnValue([
      { name: 'Kitchen', elements: [{ id: 'e1', modelElementId: libraryClassId('StateMachine') }] },
    ]);
    renderEditor(homeMetamodel([lampClass()], [BEHAVIOUR]));
    openImports();
    fireEvent.click(screen.getByRole('button', { name: 'Remove import' }));
    expect(screen.getByRole('alert')).toHaveTextContent('The model Kitchen has 1 element(s) of StateMachine');
    expect(stored().imports).toEqual([BEHAVIOUR]);

    (modelService.getModelsByMetamodelId as jest.Mock).mockReturnValue([]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove import' }));
    expect(stored().imports).toEqual([]);
    expect(stored().classes.map(metaClass => metaClass.name)).toEqual(['Lamp']);
    expect(screen.queryByText('Behaviour v1 (library, read-only)')).not.toBeInTheDocument();
  });

  it('edits the declared settings with their descriptions and other settings as key and value pairs', async () => {
    renderEditor(homeMetamodel([lampClass()], [BEHAVIOUR]));
    openImports();
    expect(screen.getByText('The enumeration that lists the guard words of this language')).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByLabelText('Guard words'));
    fireEvent.click(within(await screen.findByRole('listbox')).getByText('LampWords'));
    expect(stored().imports).toEqual([{ ...BEHAVIOUR, settings: { guardWords: 'lamp-words' } }]);

    fireEvent.click(screen.getByRole('button', { name: 'Add setting' }));
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'tick' } });
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: '100' } });
    fireEvent.blur(screen.getByLabelText('Value'));
    await waitFor(() => expect(stored().imports).toEqual([
      { ...BEHAVIOUR, settings: { guardWords: 'lamp-words', tick: '100' } },
    ]));
  });
});

describe('the behaviour rules of an import', () => {
  const rules = '{"variables":[],"guards":{},"actions":{}}';
  const withStoredRules = { ...BEHAVIOUR, settings: { rules } };

  it('are not a text field, link to the Behaviours page, and stay when other settings change', async () => {
    renderEditor(homeMetamodel([lampClass()], [withStoredRules]));
    openImports();
    expect(screen.queryByDisplayValue(rules)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Behaviours page' }))
      .toHaveAttribute('href', '/projects/project-1/behaviours?metamodel=home&tab=language');

    fireEvent.mouseDown(screen.getByLabelText('Guard words'));
    fireEvent.click(within(await screen.findByRole('listbox')).getByText('LampWords'));
    expect(stored().imports).toEqual([{ ...BEHAVIOUR, settings: { guardWords: 'lamp-words', rules } }]);
  });

  it('are lost with the import only after a confirmation', async () => {
    renderEditor(homeMetamodel([lampClass()], [withStoredRules]));
    openImports();
    fireEvent.click(screen.getByRole('button', { name: 'Remove import' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(stored().imports).toEqual([withStoredRules]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Remove import' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove import' }));
    expect(stored().imports).toEqual([]);
  });
});

describe('the class form', () => {
  it('offers library classes as supertypes under the library name', async () => {
    render(
      <ClassDialog
        open
        className="Lamp"
        isAbstract={false}
        superTypes={[]}
        metamodel={homeMetamodel([lampClass()], [BEHAVIOUR])}
        onClose={jest.fn()}
        onClassNameChange={jest.fn()}
        onAbstractChange={jest.fn()}
        onSuperTypesChange={jest.fn()}
        onAdd={jest.fn()}
      />
    );
    fireEvent.mouseDown(screen.getByLabelText('Supertypes'));
    const options = within(await screen.findByRole('listbox'));
    expect(options.getByText('Behaviour v1 (library)')).toBeInTheDocument();
    expect(options.getByText('StateMachine')).toBeInTheDocument();
    expect(options.getByText('Lamp')).toBeInTheDocument();
  });
});
