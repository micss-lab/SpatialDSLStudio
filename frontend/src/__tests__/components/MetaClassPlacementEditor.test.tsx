import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';

import MetaClassPlacementEditor from '../../components/metamodel/MetaClassPlacementEditor';
import { MetaClass, Metamodel } from '../../models/types';

const metaClass = (id: string, extra: Partial<MetaClass> = {}): MetaClass => ({
  id, name: id, eClass: 'EClass', abstract: false, superTypes: [], attributes: [], references: [], ...extra,
});

const metamodel: Metamodel = {
  id: 'mm', name: 'Warehouse', eClass: 'EPackage', uri: 'urn:wh', prefix: 'wh', conformsTo: 'ecore',
  classes: [
    metaClass('Equipment', { abstract: true, placement: '3d' }),
    metaClass('Conveyor', { superTypes: ['Equipment'] }),
    metaClass('Task'),
    metaClass('Robot', { placement: '3d' }),
  ],
  spatialRules: [{ id: 'r', name: 'Robots apart', kind: 'noOverlap', sourceClassId: 'Robot', targetClassId: 'Robot', severity: 'error' }],
};

const renderFor = (classId: string, onChange = jest.fn(), readOnly = false) => render(
  <MetaClassPlacementEditor
    metamodel={metamodel}
    metaClass={metamodel.classes.find(cls => cls.id === classId)!}
    readOnly={readOnly}
    onChange={onChange}
  />
);

const choose = (option: string) => {
  fireEvent.mouseDown(screen.getByLabelText('Placement'));
  fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: option }));
};

describe('MetaClassPlacementEditor', () => {
  it('shows None and no built-in fields for a class without a setting', () => {
    renderFor('Task');

    expect(screen.getByLabelText('Placement')).toHaveTextContent('None');
    expect(screen.getByText(/show only in 2D mode/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Built-in placement fields')).not.toBeInTheDocument();
  });

  it('shows an inherited placement and its built-in fields', () => {
    renderFor('Conveyor');

    expect(screen.getByLabelText('Placement')).toHaveTextContent('3D');
    expect(screen.getByText(/Inherited from a supertype/)).toBeInTheDocument();
    const fields = within(screen.getByLabelText('Built-in placement fields'));
    expect(fields.getByText('Base elevation Z (mm)')).toBeInTheDocument();
    expect(fields.getByText('Height Z (mm)')).toBeInTheDocument();
    expect(fields.getAllByText('built in')).toHaveLength(7);
  });

  it('reports the chosen placement', () => {
    const onChange = jest.fn();
    renderFor('Task', onChange);

    choose('2D');

    expect(onChange).toHaveBeenCalledWith('2d');
  });

  it('refuses None for a class that a spatial rule names', () => {
    const onChange = jest.fn();
    renderFor('Robot', onChange);

    choose('None');

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('which has placement None');
  });

  it('cannot be changed when read-only', () => {
    renderFor('Robot', jest.fn(), true);

    expect(screen.getByLabelText('Placement')).toHaveAttribute('aria-disabled', 'true');
  });
});
