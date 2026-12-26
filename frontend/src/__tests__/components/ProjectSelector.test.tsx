import React from 'react';
import { act, render, screen, fireEvent } from '@testing-library/react';

import { getLibrary } from '../../services/libraries';
import { ProjectSelector } from '../../components/codegeneration/components/ProjectSelector';

const metamodels = [{ id: 'mm-1', name: 'Smart Warehouse', classes: [] }] as any;
const projects = [
  { id: 'p-1', name: 'SmartWarehouseProject', targetMetamodelId: 'mm-1', templates: [] },
] as any;

const renderSelector = (overrides: Record<string, unknown> = {}) => {
  const onGenerate = jest.fn();
  const onNewProject = jest.fn();
  const onAddBehaviourController = jest.fn();
  render(
    <ProjectSelector
      selectedProject="p-1"
      projects={projects}
      exampleProjects={[]}
      metamodels={metamodels}
      onProjectChange={jest.fn()}
      onNewProject={onNewProject}
      onAddBehaviourController={onAddBehaviourController}
      onGenerate={onGenerate}
      canCreate
      canGenerate
      {...overrides}
    />
  );
  return { onGenerate, onNewProject, onAddBehaviourController };
};

describe('ProjectSelector', () => {
  it('groups Generate Code with the configuration select, before New Configuration', () => {
    renderSelector();

    const generate = screen.getByRole('button', { name: /generate code/i });
    const newProject = screen.getByRole('button', { name: /new configuration/i });
    const select = screen.getByLabelText(/generator configuration/i);

    // The select and Generate Code share a parent group; New Project sits outside it
    expect(generate.parentElement).toBe(select.closest('.MuiFormControl-root')?.parentElement);
    expect(newProject.parentElement).not.toBe(generate.parentElement);
  });

  it('disables Generate Code when no project is selected', () => {
    renderSelector({ selectedProject: '' });

    expect(screen.getByRole('button', { name: /generate code/i })).toBeDisabled();
  });

  it('fires the callbacks', () => {
    const { onGenerate, onNewProject } = renderSelector();

    fireEvent.click(screen.getByRole('button', { name: /generate code/i }));
    fireEvent.click(screen.getByRole('button', { name: /new configuration/i }));

    expect(onGenerate).toHaveBeenCalled();
    expect(onNewProject).toHaveBeenCalled();
  });

  describe('Add behaviour controller', () => {
    const behaviourOwner = getLibrary('spatialdsl.behaviour', 1)!.classes.find(cls => cls.name === 'BehaviourOwner')!.id;
    const pump = {
      id: 'mm-2', name: 'Pumps', classes: [{ id: 'pump', name: 'Pump', superTypes: [behaviourOwner] }],
      imports: [{ library: 'spatialdsl.behaviour', version: 1 }],
    } as any;
    const button = () => screen.queryByRole('button', { name: /add behaviour controller/i });

    it('is disabled with the reason when no metamodel has behaviours', () => {
      renderSelector();
      expect(button()).toBeDisabled();
      expect(screen.getByLabelText(/no metamodel has behaviours/i)).toBeInTheDocument();
    });

    it('is hidden from a role that cannot change configurations', () => {
      renderSelector({ canCreate: false });
      expect(button()).toBeNull();
    });

    it('lets the user choose a metamodel that has behaviours, and waits for the save', async () => {
      let saved = () => {};
      const onAddBehaviourController = jest.fn(() => new Promise<void>(resolve => { saved = resolve; }));
      renderSelector({ metamodels: [...metamodels, pump], onAddBehaviourController });
      fireEvent.click(button()!);
      const items = screen.getAllByRole('menuitem');
      expect(items.map(item => item.getAttribute('aria-disabled'))).toEqual([null, 'true']);
      fireEvent.click(items[0]);
      expect(onAddBehaviourController).toHaveBeenCalledWith(pump);
      expect(screen.getByRole('button', { name: /adding/i, hidden: true })).toBeDisabled();
      await act(async () => saved());
      expect(screen.getByRole('button', { name: /add behaviour controller/i, hidden: true })).toBeEnabled();
    });
  });
});
