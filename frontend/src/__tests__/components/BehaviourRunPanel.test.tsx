import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import metamodelData from '../../examples/data/smart-warehouse-metamodel.json';
import modelData from '../../examples/data/smart-warehouse-model.json';
import { Metamodel, Model } from '../../models/types';
import BehaviourRunPanel from '../../components/diagram/BehaviourRunPanel';
import { useBehaviourClickThrough } from '../../components/diagram/shared/hooks/useBehaviourClickThrough';

const metamodel = metamodelData as unknown as Metamodel;
const model = modelData as unknown as Model;
const named = (name: string, target: Model = model) => target.elements.find(element => element.style.name === name)!;
/** The states and transitions of a state machine, or the places and transitions of a Petri net. */
const partsOf = (name: string) => {
  const references = named(name).references;
  return [references.states, references.transitions, references.places].flatMap(ids => (Array.isArray(ids) ? ids : [])) as string[];
};

const Harness: React.FC<{ target?: Model; shown: string[]; onClose?: () => void }> = ({ target = model, shown, onClose = jest.fn() }) => {
  const clickThrough = useBehaviourClickThrough(target, metamodel, shown);
  return <BehaviourRunPanel clickThrough={clickThrough} onClose={onClose} />;
};

const tokensOf = (name: string, target: Model = model) => screen.getByTestId(`behaviour-run-tokens-${named(name, target).id}`).textContent;
const fireButton = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });
const steps = () => within(screen.getByRole('list', { name: 'Steps fired' })).getAllByRole('listitem').map(item => item.textContent);

describe('BehaviourRunPanel', () => {
  it('opens on the robot state machine with one token for each robot that uses it, and every guard counted as true', () => {
    const onClose = jest.fn();
    render(<Harness shown={partsOf('Default robot cycle')} onClose={onClose} />);

    expect(screen.getByText('Default robot cycle (state machine)')).toBeInTheDocument();
    expect(screen.getByLabelText('Tokens per owner start')).toHaveValue(2);
    expect(screen.getByText('Every guard counts as true in this run.')).toBeInTheDocument();
    expect(tokensOf('to_pickup')).toBe('to_pickup: 2');
    expect(fireButton('Picked up')).toHaveTextContent('Picked up [Arrived]to_pickup → to_dropoff');
    expect(fireButton('Low battery on the way to a pickup')).toHaveTextContent('[BatteryLow]');
    expect(screen.getByText('No step fired yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back one step' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Close the behaviour run' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('fires a transition, goes back one step, and resets to the start', () => {
    render(<Harness shown={partsOf('Default robot cycle')} />);

    fireEvent.click(fireButton('Picked up'));
    expect(tokensOf('to_pickup')).toBe('to_pickup: 1');
    expect(tokensOf('to_dropoff')).toBe('to_dropoff: 1');
    fireEvent.click(fireButton('Low battery on the way to a drop-off'));
    fireEvent.click(fireButton('At the charger'));
    expect(steps()).toEqual([
      'Picked up: to_pickup → to_dropoff',
      'Low battery on the way to a drop-off: to_dropoff → to_charge',
      'At the charger: to_charge → charging',
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Back one step' }));
    expect(steps()).toHaveLength(2);
    expect(tokensOf('to_charge')).toBe('to_charge: 1');
    expect(tokensOf('charging')).toBe('charging: 0');

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByText('No step fired yet.')).toBeInTheDocument();
    expect(tokensOf('to_pickup')).toBe('to_pickup: 2');
  });

  it('starts again with the token count that the user gives', () => {
    render(<Harness shown={partsOf('Default robot cycle')} />);
    fireEvent.click(fireButton('Picked up'));

    fireEvent.change(screen.getByLabelText('Tokens per owner start'), { target: { value: '5' } });
    expect(tokensOf('to_pickup')).toBe('to_pickup: 5');
    expect(screen.getByText('No step fired yet.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Tokens per owner start'), { target: { value: '0' } });
    expect(screen.getByLabelText('Tokens per owner start')).toHaveValue(5);
  });

  it('says so when no transition can fire', () => {
    const copy = JSON.parse(JSON.stringify(model)) as Model;
    named('Charging', copy).style.Capacity = 0;
    render(<Harness target={copy} shown={partsOf('Shared charger')} />);

    expect(screen.getByText('Shared charger (Petri net)')).toBeInTheDocument();
    expect(screen.getByLabelText('Tokens per owner start')).toHaveValue(1);
    fireEvent.click(fireButton('Claim the charger on the way to a pickup'));

    expect(screen.getByText('No transition can fire: this is a deadlock.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fire a random enabled transition' })).toBeDisabled();
    expect(tokensOf('To charger', copy)).toBe('To charger: 1');
    expect(tokensOf('Charger free', copy)).toBe('Charger free: 0');
  });

  it('lets the user pick the behaviour when the view shows parts of several', () => {
    render(<Harness shown={[...partsOf('Default robot cycle'), named('Charger free').id]} />);

    expect(screen.getByText('Default robot cycle')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('combobox'));
    fireEvent.click(screen.getByRole('option', { name: 'Shared charger' }));

    expect(tokensOf('Charger free')).toBe('Charger free: 1');
    expect(screen.getByLabelText('Tokens per owner start')).toHaveValue(1);
  });

  it('fires a random transition that can fire', () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    render(<Harness shown={partsOf('Default robot cycle')} />);

    fireEvent.click(screen.getByRole('button', { name: 'Fire a random enabled transition' }));
    expect(steps()).toEqual(['Picked up: to_pickup → to_dropoff']);
    jest.restoreAllMocks();
  });
});
