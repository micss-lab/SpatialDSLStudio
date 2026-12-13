import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ErrorSnackbar } from '../../components/common/ErrorSnackbar';
import { showError } from '../../services/common/error-notification.service';
import { ModelApiSyncService } from '../../services/model/model-api-sync.service';
import { apiClient } from '../../services/core';
import { Model } from '../../models/types';

jest.mock('../../services/core', () => ({
  apiClient: { get: jest.fn(), put: jest.fn(), post: jest.fn() },
  API_ENDPOINTS: { MODELS: '/models' },
}));

const model = { id: 'm', name: 'Warehouse' } as Model;

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('shows one error at a time, skips duplicates and closes the next message automatically', () => {
  jest.useFakeTimers();
  render(<ErrorSnackbar />);
  act(() => {
    showError('Check the file.');
    showError('Check the file.');
    showError('Check the model.');
  });
  expect(screen.getByRole('alert')).toHaveTextContent('Check the file.');
  fireEvent.click(screen.getByLabelText('Close'));
  expect(screen.getByRole('alert')).toHaveTextContent('Check the model.');
  act(() => { jest.advanceTimersByTime(8000); });
  expect(screen.queryByRole('alert')).toBeNull();
});

it('shows the failed save and keeps technical details in the console', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  const error = new Error('Request failed with status 503');
  (apiClient.post as jest.Mock).mockRejectedValueOnce(error);
  const service = new ModelApiSyncService();
  render(<ErrorSnackbar />);
  await act(async () => {
    service.saveModelToAPI(model);
    await service.waitForPendingSave(model.id);
  });
  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent('Studio could not save the model.');
  expect(alert).not.toHaveTextContent('503');
  expect(log).toHaveBeenCalledWith(expect.any(String), error);
});

it('only reports a failed update if the second save also fails', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  (apiClient.get as jest.Mock).mockResolvedValueOnce([model]);
  (apiClient.put as jest.Mock).mockRejectedValue(new Error('404'));
  (apiClient.post as jest.Mock).mockResolvedValueOnce(model).mockRejectedValueOnce(new Error('offline'));
  const service = new ModelApiSyncService();
  await service.loadFromAPI();
  render(<ErrorSnackbar />);
  const save = () => act(async () => {
    service.syncModelToAPI(model);
    await service.waitForPendingSave(model.id);
  });
  await save();
  expect(screen.queryByRole('alert')).toBeNull();
  await save();
  expect(screen.getByRole('alert')).toHaveTextContent('Studio could not save the model.');
});
