import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import DiagramPalette from '../../components/palette/DiagramPalette';
import { MetaClass, Metamodel, Model, RepresentationDescription } from '../../models/types';
import { getLibrary, withImports } from '../../services/libraries';
import { metamodelService } from '../../services/metamodel';
import { modelElementCrudService } from '../../services/model/model-element-crud.service';
import { modelInheritanceUtilsService } from '../../services/model/model-inheritance-utils.service';
import { viewpointService } from '../../services/viewpoint.service';

jest.mock('../../services/viewpoint.service', () => ({
  viewpointService: { resolveRepresentationDescription: jest.fn() },
}));

jest.mock('../../contexts/ProjectContext', () => ({
  useProject: () => ({ project: { id: 'project-1' } }),
}));

const behaviour = getLibrary('spatialdsl.behaviour', 1)!;
const libraryClassId = (name: string) => behaviour.classes.find(metaClass => metaClass.name === name)!.id;

const lamp: MetaClass = {
  id: 'lamp', name: 'Lamp', eClass: 'EClass', abstract: false, superTypes: [libraryClassId('BehaviourOwner')],
  attributes: [{ id: 'lamp-name', name: 'name', eClass: 'EAttribute', type: 'string', required: true, many: false }],
  references: [],
};
const home: Metamodel = withImports({
  id: 'home', name: 'Home', eClass: 'EPackage', uri: 'urn:home', prefix: 'home', conformsTo: 'core',
  classes: [lamp], enums: [], imports: [{ library: 'spatialdsl.behaviour', version: 1 }],
});
const model: Model = { id: 'kitchen', name: 'Kitchen', conformsTo: 'home', elements: [] } as any;

const renderPalette = () => render(
  <MemoryRouter>
    <DiagramPalette metamodel={home} model={model} diagram={{ id: 'd', elements: [] } as any} onDragStart={jest.fn()} onAddAll={jest.fn()} />
  </MemoryRouter>
);

describe('library classes in model editors', () => {
  it('offers the concrete library classes in the palette, beside the own classes', () => {
    (viewpointService.resolveRepresentationDescription as jest.Mock).mockReturnValue({ representationDescription: undefined });
    renderPalette();
    ['Lamp', 'StateMachine', 'State', 'Transition', 'PetriNet', 'Place', 'NetTransition', 'Arc']
      .forEach(name => expect(screen.getByText(name)).toBeInTheDocument());
    expect(screen.queryByText('BehaviourOwner')).not.toBeInTheDocument();
    expect(screen.queryByText('Behaviour')).not.toBeInTheDocument();
  });

  it('offers a library class that a representation description maps', () => {
    const description: Partial<RepresentationDescription> = {
      id: 'machines', name: 'Machines', kind: 'diagram',
      visibleMetaClassIds: ['lamp', libraryClassId('StateMachine'), libraryClassId('State')],
      creatableMetaClassIds: [libraryClassId('StateMachine'), libraryClassId('State')],
    };
    (viewpointService.resolveRepresentationDescription as jest.Mock).mockReturnValue({ representationDescription: description });
    render(
      <MemoryRouter>
        <DiagramPalette
          metamodel={home}
          model={model}
          diagram={{ id: 'd', elements: [], viewpointId: 'vp', representationDescriptionId: 'machines' } as any}
          onDragStart={jest.fn()}
          onAddAll={jest.fn()}
        />
      </MemoryRouter>
    );
    expect(screen.getByText('StateMachine')).toBeInTheDocument();
    expect(screen.getByText('State')).toBeInTheDocument();
    expect(screen.queryByText('Lamp')).not.toBeInTheDocument();
  });

  it('gives an own class the references of the library class that it extends, for the property panel', () => {
    expect(modelInheritanceUtilsService.getAllReferences(lamp, home).map(reference => reference.name)).toEqual(['behaviour']);
    expect(modelInheritanceUtilsService.isSubtypeOf('lamp', libraryClassId('BehaviourOwner'), home)).toBe(true);
  });

  it('creates an element of a library class in a model', () => {
    jest.spyOn(metamodelService, 'getMetamodelById').mockReturnValue(home);
    const kitchen = { ...model, elements: [] };
    const machine = modelElementCrudService.addModelElement(kitchen, libraryClassId('StateMachine'), jest.fn(), { name: 'Blink' });
    expect(machine).toMatchObject({ modelElementId: libraryClassId('StateMachine') });
    expect(machine!.style).toMatchObject({ name: 'Blink', Default: false });
    expect(modelElementCrudService.addModelElement(kitchen, libraryClassId('BehaviourOwner'), jest.fn())).toBeNull();
  });
});
