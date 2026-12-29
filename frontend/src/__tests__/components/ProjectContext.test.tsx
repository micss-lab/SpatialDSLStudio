import React from 'react';
import { render, screen } from '@testing-library/react';
import { ProjectProvider } from '../../contexts/ProjectContext';
import { apiClient } from '../../services/core';

let mockProjectAtStart: string | null | undefined;

jest.mock('../../services/project.service', () => ({
  projectService: { get: async (id: string) => ({ id, name: 'Greenhouse', capabilities: [], status: 'ACTIVE' }) },
}));
jest.mock('../../services/project-session.service', () => ({
  initializeProjectSession: async () => { mockProjectAtStart = jest.requireActual('../../services/core').apiClient.getProjectId(); },
}));

it('loads the project with its ID set when React runs the effects two times', async () => {
  const { unmount } = render(<React.StrictMode><ProjectProvider projectId="p1">open</ProjectProvider></React.StrictMode>);
  await screen.findByText('open');
  expect(mockProjectAtStart).toBe('p1');
  expect(apiClient.getProjectId()).toBe('p1');

  unmount();
  expect(apiClient.getProjectId()).toBeNull();
});
