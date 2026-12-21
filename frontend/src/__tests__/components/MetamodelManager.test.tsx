import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { ErrorSnackbar } from '../../components/common/ErrorSnackbar';
import MetamodelManager from '../../components/metamodel/MetamodelManager';
import { ecoreService, metamodelService } from '../../services/metamodel';

jest.mock('../../services/metamodel', () => ({
  metamodelService: {
    getAllMetamodels: jest.fn(),
    deleteMetamodel: jest.fn(),
    createMetamodel: jest.fn(),
    importMetamodel: jest.fn(),
  },
  exportService: { exportMetamodel: jest.fn() },
  ecoreService: { importEcoreSetWithReport: jest.fn(), ecoreFilesFromZip: jest.fn() },
}));

jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { email: 'me@example.com' },
    canShare: true,
    canCreate: true,
    canDelete: true,
    canEditMetamodel: true,
  }),
}));

jest.mock('../../contexts/ProjectContext', () => ({
  useProject: () => ({
    can: () => true,
    project: { id: 'project-1' },
  }),
}));

jest.mock('../../contexts/OwnerFilterContext', () => ({
  useOwnerFilterMatcher: () => () => true,
}));

jest.mock('../../components/common', () => ({
  ShareDialog: () => null,
  resolveOwnerEmail: () => null,
}));

// The visual editor drags in the whole diagram stack and is irrelevant here
jest.mock('../../components/metamodel/VisualMetamodelEditor', () => () => null);

const mockGetAll = metamodelService.getAllMetamodels as jest.Mock;
const mockDelete = metamodelService.deleteMetamodel as jest.Mock;

const warehouse = { id: 'mm-1', name: 'Warehouse', classes: [] } as any;

const renderManager = () =>
  render(
    <MemoryRouter>
      <ErrorSnackbar />
      <MetamodelManager />
    </MemoryRouter>
  );

const openActionsAndDelete = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Actions for Warehouse' }));
  fireEvent.click(screen.getByRole('menuitem', { name: /delete/i }));
};

beforeEach(() => {
  jest.clearAllMocks();
  mockGetAll.mockReturnValue([warehouse]);
  jest.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  (window.confirm as jest.Mock).mockRestore();
});

describe('MetamodelManager delete', () => {
  it('shows the server reason and keeps the row when the delete is refused', async () => {
    mockDelete.mockRejectedValue(
      new Error('Cannot delete metamodel: 2 model(s) depend on it')
    );

    renderManager();
    openActionsAndDelete();

    expect(
      await screen.findByText('Cannot delete metamodel: 2 model(s) depend on it')
    ).toBeInTheDocument();
    expect(screen.getByText('Warehouse')).toBeInTheDocument();
  });

  it('removes the row when the server confirms the delete', async () => {
    mockDelete.mockResolvedValue(true);
    mockGetAll.mockReturnValueOnce([warehouse]).mockReturnValue([]);

    renderManager();
    openActionsAndDelete();

    await waitFor(() => {
      expect(screen.queryByText('Warehouse')).not.toBeInTheDocument();
    });
    expect(mockDelete).toHaveBeenCalledWith('mm-1');
  });

  it('does not call the service when the confirmation is declined', () => {
    (window.confirm as jest.Mock).mockReturnValue(false);

    renderManager();
    openActionsAndDelete();

    expect(mockDelete).not.toHaveBeenCalled();
  });
});

describe('MetamodelManager Ecore import', () => {
  it('imports several .ecore files as one Ecore set and shows what it could not map', async () => {
    const importSet = ecoreService.importEcoreSetWithReport as jest.Mock;
    importSet.mockReturnValue({ metamodelId: 'mm-2', warnings: [{ type: 'skipped-package', message: 'Skipped the package pumps.' }] });
    const { container } = renderManager();
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toHaveAttribute('accept', '.json,.ecore,.zip');
    expect(input.multiple).toBe(true);

    fireEvent.change(input, { target: { files: [
      new File(['<home/>'], 'Home.ecore', { type: 'application/xml' }),
      new File(['<behaviour/>'], 'behaviour-v1.ecore', { type: 'application/xml' }),
    ] } });
    expect(await screen.findByText(/Importing an Ecore set of 2 files/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));

    expect(importSet).toHaveBeenCalledWith([
      { filename: 'Home.ecore', xml: '<home/>' },
      { filename: 'behaviour-v1.ecore', xml: '<behaviour/>' },
    ]);
    expect(await screen.findByText(/could not map everything: Skipped the package pumps\./)).toBeInTheDocument();
  });
});
