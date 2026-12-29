import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ProjectPickerPage } from '../../components/projects/ProjectPickerPage';
import { STARTERS } from '../../examples/starters';
import { projectService } from '../../services/project.service';
import { starterImportService } from '../../services/starter-import.service';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }), { virtual: true });
jest.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ isAdmin: false, logout: jest.fn() }) }));
jest.mock('../../contexts/ProjectContext', () => ({ LAST_PROJECT_KEY: 'last' }));
jest.mock('../../services/project.service', () => ({ projectService: { list: jest.fn(), create: jest.fn() } }));
jest.mock('../../services/starter-import.service', () => ({ starterImportService: { importInto: jest.fn() } }));

it('offers each starter, and imports the selected ones into the new project', async () => {
  (projectService.list as jest.Mock).mockResolvedValue([]);
  (projectService.create as jest.Mock).mockResolvedValue({ id: 'new' });
  render(<ProjectPickerPage />);
  fireEvent.click((await screen.findAllByRole('button', { name: 'New project' }))[0]);
  STARTERS.forEach(({ name, description }) => {
    expect(screen.getByLabelText(`Include ${name} starter`)).not.toBeChecked();
    expect(screen.getByText(description)).toBeInTheDocument();
  });

  fireEvent.change(screen.getByLabelText(/Project name/), { target: { value: 'Mine' } });
  ['Smart Warehouse', 'Smart Farm', 'Smart Home', 'Smart Warehouse'].forEach(name => fireEvent.click(screen.getByLabelText(`Include ${name} starter`)));
  fireEvent.click(screen.getByRole('button', { name: 'Create and open' }));

  await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/projects/new'));
  expect((starterImportService.importInto as jest.Mock).mock.calls).toEqual([['new', 'smart-farm'], ['new', 'smart-home']]);
});
