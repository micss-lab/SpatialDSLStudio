import { CodeGenerationResult } from '../../models/types';
import { apiClient } from '../core';
import { RunValues } from './run-notebook';

export type CloudRunStatus = 'PREPARING' | 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';

export interface CloudRun {
  id: string;
  provider: string;
  status: CloudRunStatus;
  modelId: string;
  title: string;
  url: string | null;
  message: string | null;
  reportFileIds: string[];
  createdAt: string;
  finishedAt: string | null;
  createdBy: { id: string; email: string };
}

export interface CloudAccount {
  connected: boolean;
  username?: string;
  gpuSecondsLeft?: number;
  /** Why a saved token does not work now. */
  problem?: string;
}

export interface StartCloudRun {
  modelId: string;
  title: string;
  files: CodeGenerationResult[];
  settings: RunValues;
}

const KAGGLE = 'kaggle';
const runs = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/cloud-runs`;

export const isActiveRun = (run: CloudRun): boolean => ['PREPARING', 'QUEUED', 'RUNNING'].includes(run.status);

export const cloudRunService = {
  account: () => apiClient.get<CloudAccount>(`/cloud-accounts/${KAGGLE}`),
  connect: (token: string) => apiClient.put<CloudAccount>(`/cloud-accounts/${KAGGLE}`, { token }),
  disconnect: () => apiClient.delete<CloudAccount>(`/cloud-accounts/${KAGGLE}`),
  list: (projectId: string) => apiClient.get<CloudRun[]>(runs(projectId)),
  start: (projectId: string, { files, ...run }: StartCloudRun) => apiClient.post<CloudRun>(`${runs(projectId)}/${KAGGLE}`, {
    ...run, files: files.map(({ filename, content, kind }) => ({ filename, content, kind })),
  }),
  stop: (projectId: string, runId: string) => apiClient.post<CloudRun>(`${runs(projectId)}/${encodeURIComponent(runId)}/stop`),
};
