import React from 'react';
import { render, screen } from '@testing-library/react';
import ElementPlacementSection from '../../components/model/components/panels/ElementPlacementSection';
import { Metamodel, ModelElement } from '../../models/types';

const metamodel = {
  id: 'mm-1',
  classes: [
    { id: 'class-drone', name: 'Drone', placement: '3d' },
    { id: 'class-mark', name: 'FloorMark', placement: '2d' },
    { id: 'class-task', name: 'Task', placement: 'none' },
  ].map(cls => ({ eClass: 'EClass', abstract: false, superTypes: [], attributes: [], references: [], ...cls })),
} as unknown as Metamodel;

const element = (modelElementId: string): ModelElement => ({
  id: 'element-1',
  modelElementId,
  style: { name: 'Element' },
  references: {},
  placement: {
    position: { x: 1200, y: 800, z: 4500 },
    size: { extentXMm: 600, extentYMm: 400, extentZMm: 300 },
    rotationZ: 90,
  },
});

describe('ElementPlacementSection', () => {
  it('shows every placement field of a 3D class with its unit, without inputs', () => {
    render(<ElementPlacementSection element={element('class-drone')} metamodel={metamodel} />);

    expect(screen.getByText('Placement (3D)')).toBeInTheDocument();
    [
      ['Position X', '1200 mm'],
      ['Position Y', '800 mm'],
      ['Base elevation Z', '4500 mm'],
      ['Rotation about Z', '90°'],
      ['Length X', '600 mm'],
      ['Width Y', '400 mm'],
      ['Height Z', '300 mm'],
    ].forEach(([label, value]) => {
      expect(screen.getByText(label).nextSibling).toHaveTextContent(value);
    });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
  });

  it('shows only the plan fields of a 2D class', () => {
    render(<ElementPlacementSection element={element('class-mark')} metamodel={metamodel} />);

    expect(screen.getByText('Placement (2D)')).toBeInTheDocument();
    expect(screen.queryByText('Base elevation Z')).not.toBeInTheDocument();
    expect(screen.queryByText('Height Z')).not.toBeInTheDocument();
  });

  it('shows nothing for a class with placement None', () => {
    const { container } = render(<ElementPlacementSection element={element('class-task')} metamodel={metamodel} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('marks missing fields as not set', () => {
    render(<ElementPlacementSection element={{ ...element('class-drone'), placement: undefined }} metamodel={metamodel} />);

    expect(screen.getAllByText('Not set')).toHaveLength(7);
  });
});
