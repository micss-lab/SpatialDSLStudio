import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LanguageTab } from '../../components/behaviours/LanguageTab';
import { MetaClass, Metamodel, Model } from '../../models/types';
import { behaviourLanguage } from '../../services/behaviour/behaviour-net';
import { BehaviourRules, emptyRules, rulesOf } from '../../services/behaviour/rules';
import { BEHAVIOUR_PATTERNS, addWords, applyPattern, ownerClasses, setUpLanguage, withRules } from '../../services/behaviour-setup';
import { subscribeToErrors } from '../../services/common/error-notification.service';
import { apiClient } from '../../services/core';
import { importsOf } from '../../services/libraries';
import { metamodelService } from '../../services/metamodel';
import { modelCrudService } from '../../services/model/model-crud.service';
import { viewpointService } from '../../services/viewpoint.service';

jest.mock('../../services/core', () => ({
  ...jest.requireActual('../../services/core'),
  apiClient: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn(), getProjectId: () => 'project-1' },
}));

const api = apiClient as jest.Mocked<typeof apiClient>;
let nextId = 0;

const classOf = (id: string, name: string): MetaClass => ({
  id, name, eClass: 'EClass', abstract: false, superTypes: [], position: { x: 0, y: 0 }, references: [],
  attributes: [
    { id: `${id}-name`, name: 'name', eClass: 'EAttribute', type: 'string', many: false },
    { id: `${id}-limit`, name: 'limit', eClass: 'EAttribute', type: 'number', many: false },
  ],
});

// Unsaved rules stay for each metamodel, so each test has its own.
const plant = (): Metamodel => {
  nextId += 1;
  return {
    id: `plant-${nextId}`, name: 'Water plant', description: '', eClass: 'EPackage', uri: 'urn:plant', prefix: 'plant', conformsTo: 'core',
    classes: [classOf('pump', 'Pump'), classOf('meter', 'Meter')], enums: [], constraints: [],
  };
};
const ready = (rules: BehaviourRules = emptyRules(), guards: string[] = [], actions: string[] = []) => withRules(setUpLanguage(plant(), {
  ownerClassIds: ['pump'], stateMachines: true, petriNets: true, guardWords: guards, actionWords: actions,
}), rules);

const viewpointOf = (metamodel: Metamodel): any => ({
  id: 'main', name: 'Main', metamodelId: metamodel.id, isDefault: true, sharedConcreteSyntaxByMetaClassId: {}, representationDescriptions: [],
});

const stored = (id: string) => metamodelService.getMetamodelById(id)!;
const onOpenTab = jest.fn();

const Page: React.FC<{ id: string; canEdit: boolean }> = ({ id, canEdit }) => {
  const [, setVersion] = useState(0);
  return (
    <LanguageTab projectId="project-1" metamodel={stored(id)} canEditLanguage={canEdit} canEditModel={canEdit}
      onChanged={() => setVersion(version => version + 1)} onOpenTab={onOpenTab} />
  );
};

const show = (metamodel: Metamodel, { canEdit = true, models = [] as Model[] } = {}) => {
  (metamodelService as any).metamodels = [metamodel];
  (metamodelService as any).syncedToDb = new Set([metamodel.id]);
  (viewpointService as any).viewpoints = [];
  modelCrudService.setModels(models);
  api.get.mockResolvedValue([viewpointOf(metamodel)]);
  api.put.mockImplementation(async (url: string, body: any) => ({ ...(url.startsWith('/viewpoints') && viewpointOf(metamodel)), ...body }));
  return render(<Page id={metamodel.id} canEdit={canEdit} />);
};

const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const openWord = (word: string) => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${word}`) }));
const choose = (label: string, option: string) => {
  fireEvent.mouseDown(screen.getByLabelText(label));
  fireEvent.click(within(screen.getByRole('listbox')).getByText(option));
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the setup form', () => {
  it('sets up behaviours with one button', async () => {
    const metamodel = plant();
    show(metamodel);
    const button = screen.getByRole('button', { name: 'Set up behaviours' });
    expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pump' }));
    type('Guard words', 'TooHigh, TooLow');
    type('Action words', 'Open');
    fireEvent.click(button);

    expect(await screen.findByText(/Behaviours are set up/)).toBeInTheDocument();
    const after = stored(metamodel.id);
    expect(ownerClasses(after).map(({ name }) => name)).toEqual(['Pump']);
    expect(behaviourLanguage(after).guards.words).toEqual(['TooHigh', 'TooLow']);
    expect(viewpointService.getCachedViewpoints(metamodel.id)[0].representationDescriptions.map(({ name }) => name))
      .toEqual(['State Machine', 'Petri Net']);
    fireEvent.click(screen.getByRole('button', { name: 'Add a behaviour' }));
    expect(onOpenTab).toHaveBeenCalledWith('behaviours');
  });

  it('says why a save failed, and keeps the form and the language', async () => {
    const metamodel = plant();
    show(metamodel);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pump' }));
    type('Guard words', 'too high');
    fireEvent.click(screen.getByRole('button', { name: 'Set up behaviours' }));
    expect(await screen.findByText(/"too high" is not a word/)).toBeInTheDocument();

    type('Guard words', 'TooHigh');
    api.put.mockRejectedValue(new Error('The server is offline'));
    fireEvent.click(screen.getByRole('button', { name: 'Set up behaviours' }));
    expect(await screen.findByText('The server is offline')).toBeInTheDocument();
    expect(screen.getByLabelText('Guard words')).toHaveValue('TooHigh');
    expect(stored(metamodel.id)).toBe(metamodel);
  });

  it('is not there for a user who cannot change the language', () => {
    show(plant(), { canEdit: false });
    expect(screen.getByText('This language has no behaviours yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set up behaviours' })).not.toBeInTheDocument();
  });
});

describe('the rules', () => {
  it('are edited in forms, checked while the user types, and saved together', async () => {
    const metamodel = ready(emptyRules(), ['TooHigh'], ['Open']);
    show(metamodel);
    expect(screen.getByText('Event from outside')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save rules' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Add variable' }));
    type('Name', 'height');
    choose('Where the value comes from', 'A sensor measures it');
    openWord('TooHigh');
    type('Condition', 'hight > 5');
    expect(screen.getByLabelText('Condition')).toBeInvalid();
    expect(screen.getByText(/^Guard word "TooHigh", condition:/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save rules' })).toBeDisabled();
    type('Condition', 'height > 5');
    openWord('Open');
    type('Time in seconds', '4');
    expect(rulesOf(stored(metamodel.id))).toEqual(emptyRules());

    fireEvent.click(screen.getByRole('button', { name: 'Save rules' }));
    expect(await screen.findByText('All rules are saved.')).toBeInTheDocument();
    expect(rulesOf(stored(metamodel.id))).toEqual({
      variables: [{ name: 'height', default: 0, source: 'sensor' }],
      guards: { TooHigh: { condition: 'height > 5' } }, actions: { Open: { seconds: '4' } },
    });
  });

  it('take the type of a start value from the attribute, and refuse text that is not a number', () => {
    show(ready({ ...emptyRules(), variables: [{ name: 'mode', default: 'off' }] }));
    choose('Start value from attribute', 'limit');
    expect(screen.getByLabelText('If it is empty')).toHaveValue('0');
    type('If it is empty', '1x');
    expect(screen.getByText('Write a number.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save rules' })).toBeDisabled();
    type('If it is empty', '1.5');
    expect(screen.getByRole('button', { name: 'Save rules' })).toBeEnabled();
  });

  it('stay unsaved when the user leaves the page and comes back, until they are discarded', () => {
    const metamodel = ready();
    const first = show(metamodel);
    fireEvent.click(screen.getByRole('button', { name: 'Add variable' }));
    first.unmount();
    render(<Page id={metamodel.id} canEdit />);
    expect(screen.getByLabelText('Name')).toHaveValue('value1');
    expect(screen.getByText('You have changes that are not saved.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
  });

  it('keep the changes when the save fails', async () => {
    const metamodel = ready();
    show(metamodel);
    fireEvent.click(screen.getByRole('button', { name: 'Add variable' }));
    api.put.mockRejectedValue(new Error('The server is offline'));
    fireEvent.click(screen.getByRole('button', { name: 'Save rules' }));
    expect(await screen.findByText('The server is offline')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveValue('value1');
    expect(rulesOf(stored(metamodel.id))).toEqual(emptyRules());
  });

  it('can say how elements move, and drop the moves of actions when movement is off', () => {
    show(ready({
      ...emptyRules(), actions: { Go: { goTo: { link: '', classes: ['Meter'] } } }, movement: { areas: [], sites: [], start: 'Go' },
    }, [], ['Go']));
    openWord('Go');
    expect(screen.getByLabelText('Movement')).toHaveTextContent('Go to an element');
    fireEvent.click(screen.getByRole('button', { name: /^Movement \(optional\): on/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add area' }));
    expect(within(screen.getByRole('group', { name: 'Area 1' })).getByLabelText('Class')).toBeInvalid();
    fireEvent.click(screen.getByLabelText(/move through a space/));
    expect(screen.queryByLabelText('Movement')).not.toBeInTheDocument();
    expect(screen.getByText('Changes nothing in the model')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save rules' })).toBeEnabled();
  });

  it('show a message at each field of movement and jobs that is wrong', () => {
    show(ready({
      variables: [{ name: 'level', default: 1 }], guards: {},
      actions: { Go: { goTo: { link: 'nowhere', classes: ['Meter'] } } },
      movement: { areas: [], sites: [{ class: 'Pump', capacity: 1 }], onMove: { level: 'level + pump.limit' } },
      jobs: { class: 'Meter', owner: 'nobody', done: 'Go' },
    }, [], ['Go']));
    openWord('Go');
    fireEvent.click(screen.getByRole('button', { name: /^Movement \(optional\): on\s*Needs a fix/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Jobs \(optional\): on\s*Needs a fix/ }));
    const helpOf = (label: string) => screen.getByLabelText(label).closest('.MuiFormControl-root')!.querySelector('.Mui-error.MuiFormHelperText-root');
    expect(helpOf('Link that names the element')).toHaveTextContent('has the link "nowhere"');
    expect(helpOf('Else the nearest of')).toHaveTextContent('"Meter" is not a class of the sites');
    expect(helpOf('New value of level')).toHaveTextContent(/link/);
    expect(helpOf('Reference to who does the job')).toHaveTextContent('Meter has no reference "nobody"');
  });

  it('show the choice of a job, and forget the attribute when its class changes', () => {
    show(ready({
      variables: [], guards: {}, actions: { Go: {} },
      jobs: { class: 'Meter', owner: 'nobody', done: 'Go', policy: 'priority-first', policyClass: 'Pump', policyAttribute: 'mode' },
    }, [], ['Go']));
    fireEvent.click(screen.getByRole('button', { name: /^Jobs \(optional\): on/ }));
    expect(screen.getByLabelText('A free element takes')).toHaveTextContent('The job with the lowest priority number');
    expect(screen.getByLabelText('Attribute with the choice')).toHaveTextContent('mode');
    fireEvent.mouseDown(screen.getByLabelText('Class with the choice'));
    fireEvent.click(screen.getByRole('option', { name: 'The choice is here' }));
    expect(screen.queryByLabelText('Attribute with the choice')).not.toBeInTheDocument();
  });

  it('can only be read without the right to change the language', () => {
    show(ready({ ...emptyRules(), variables: [{ name: 'height', default: 1 }] }, ['TooHigh']), { canEdit: false });
    expect(screen.getByLabelText('Name')).toBeDisabled();
    ['Save rules', 'Add variable', 'Add guard word', 'Add class', 'Add link'].forEach(name => (
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    ));
  });

  it('start again only after a confirmation when the stored text is broken', async () => {
    const metamodel = ready();
    const broken = {
      ...metamodel, imports: importsOf(metamodel).map(entry => ({ ...entry, settings: { ...entry.settings, rules: '{broken' } })),
    };
    show(broken);
    expect(screen.queryByRole('button', { name: 'Save rules' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    expect(api.put).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete the rules' }));
    expect(await screen.findByRole('button', { name: 'Save rules' })).toBeInTheDocument();
    expect(rulesOf(stored(metamodel.id))).toEqual(emptyRules());
  });
});

describe('unsaved rules and a removed word', () => {
  const rules = (): BehaviourRules => ({
    ...emptyRules(), variables: [{ name: 'level', default: 1 }, { name: 'spare', default: 2 }],
    guards: { TooHigh: { expected: '5' }, TooLow: { expected: '6' } },
  });
  const removeTooHigh = async (id: string) => {
    openWord('TooHigh');
    fireEvent.click(screen.getByRole('button', { name: 'Remove word TooHigh' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove word' }));
    await waitFor(() => expect(rulesOf(stored(id)).guards.TooHigh).toBeUndefined());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  };
  const variables = () => screen.getAllByRole('button', { name: /^Remove variable/ }).map(button => button.getAttribute('aria-label'));

  it('keeps a deleted and a renamed variable', async () => {
    const metamodel = ready({ ...rules(), variables: [...rules().variables, { name: 'old', default: 3 }] }, ['TooHigh', 'TooLow']);
    show(metamodel);
    fireEvent.click(screen.getByRole('button', { name: 'Remove variable old' }));
    fireEvent.change(screen.getAllByLabelText('Name')[1], { target: { value: 'reserve' } });
    await removeTooHigh(metamodel.id);
    expect(variables()).toEqual(['Remove variable level', 'Remove variable reserve']);
    expect(screen.getByText('You have changes that are not saved.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save rules' }));
    expect(await screen.findByText('All rules are saved.')).toBeInTheDocument();
    expect(rulesOf(stored(metamodel.id)).variables.map(({ name }) => name)).toEqual(['level', 'reserve']);
  });

  it('does not bring the word back after a change that the user took back', async () => {
    const metamodel = ready(rules(), ['TooHigh', 'TooLow']);
    show(metamodel);
    ['x', 'spare'].forEach(value => fireEvent.change(screen.getAllByLabelText('Name')[1], { target: { value } }));
    await removeTooHigh(metamodel.id);
    expect(screen.queryByRole('button', { name: /^TooHigh/ })).not.toBeInTheDocument();
    expect(screen.getByText('All rules are saved.')).toBeInTheDocument();
  });
});

it('tells about a failed save after the user left the page', async () => {
  const heard = jest.fn();
  const stop = subscribeToErrors(heard);
  const { unmount } = show(ready());
  let fail: (error: Error) => void = () => {};
  api.put.mockImplementation(() => new Promise((_, reject) => { fail = reject; }));
  fireEvent.click(screen.getByRole('button', { name: 'Add variable' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save rules' }));
  await waitFor(() => expect(api.put).toHaveBeenCalled());
  unmount();
  fail(new Error('Offline'));
  await waitFor(() => expect(heard).toHaveBeenCalledWith(expect.stringContaining('could not save the behaviours')));
  stop();
});

describe('words, classes and links', () => {
  it('adds a word to a language with a step whose word cannot be in a list, and names the step', async () => {
    const base = ready();
    const metamodel: Metamodel = { ...base, enums: [], imports: [{ library: 'spatialdsl.behaviour', version: 1 }] };
    const step = base.classes.find(({ name }) => name === 'Transition')!.id;
    show(metamodel, { models: [{
      id: 'm', name: 'Site', conformsTo: metamodel.id, metamodelId: metamodel.id,
      elements: [{ id: 't', modelElementId: step, style: { name: 'Open it', Guard: 'level high' }, references: {} }],
    }] });
    expect(screen.getByText('Open it (model Site): "level high"')).toBeInTheDocument();
    type('New guard word', 'TooHigh');
    fireEvent.click(screen.getByRole('button', { name: 'Add guard word' }));
    await waitFor(() => expect(behaviourLanguage(stored(metamodel.id)).guards.words).toEqual(['TooHigh']));
  });

  it('adds a word at once, and refuses the same word again', async () => {
    const metamodel = ready();
    show(metamodel);
    type('New guard word', 'TooHigh');
    fireEvent.click(screen.getByRole('button', { name: 'Add guard word' }));
    expect(await screen.findByRole('button', { name: /^TooHigh/ })).toBeInTheDocument();
    expect(behaviourLanguage(stored(metamodel.id)).guards.words).toEqual(['TooHigh']);
    await waitFor(() => expect(screen.getByLabelText('New guard word')).toHaveValue(''));
    type('New guard word', 'TooHigh');
    fireEvent.click(screen.getByRole('button', { name: 'Add guard word' }));
    expect(await screen.findByText('The language already has the word "TooHigh".')).toBeInTheDocument();
  });

  it('removes a word that is in use only after it shows where', async () => {
    const pattern = BEHAVIOUR_PATTERNS.find(({ id }) => id === 'timed-job')!;
    const start = ready();
    const { metamodel, model } = applyPattern(start, {
      id: 'site', name: 'Site', conformsTo: start.id, metamodelId: start.id,
      elements: [{ id: 'p1', modelElementId: 'pump', style: { name: 'P1' }, references: {} }],
    }, pattern, { name: 'Job', owners: { owners: ['p1'] } });
    show(metamodel, { models: [model] });
    openWord('JobTimeOver');
    fireEvent.click(screen.getByRole('button', { name: 'Remove word JobTimeOver' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Finish the job (model Site)')).toBeInTheDocument();
    expect(dialog.getByText('Its rule goes away too.')).toBeInTheDocument();
    expect(api.put).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Remove word' }));
    await waitFor(() => expect(behaviourLanguage(stored(start.id)).guards.words).toEqual(['JobRequested']));
    expect(rulesOf(stored(start.id)).guards.JobTimeOver).toBeUndefined();
  });

  it('adds an owner class, a diagram and a link', async () => {
    const metamodel = addWords(ready(), 'guardWords', ['TooHigh']);
    show(metamodel);
    choose('Another class', 'Meter');
    fireEvent.click(screen.getByRole('button', { name: 'Add class' }));
    await waitFor(() => expect(ownerClasses(stored(metamodel.id))).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add Petri net diagram' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Add Petri net diagram' }));
    expect(await screen.findByText('Petri net diagram: "Petri Net" in the viewpoint "Main"')).toBeInTheDocument();
    type('Link name', 'meter');
    choose('Link to class', 'Meter');
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    expect(await screen.findByText('meter (Meter)')).toBeInTheDocument();
  });
});
