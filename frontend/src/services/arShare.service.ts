import { API_BASE_URL, apiClient } from './core';

export type ArShareFormat = 'glb' | 'usdz';

export interface ArShareSummary {
  title: string;
  expiresAt: string;
  formats: ArShareFormat[];
}

export interface CreatedArShare extends ArShareSummary {
  token: string;
}

const sharePath = (token: string) => `${API_BASE_URL}/ar-shares/${encodeURIComponent(token)}`;

export const arShareService = {
  create(projectId: string, title: string, files: Array<{ filename: string; content: string }>): Promise<CreatedArShare> {
    return apiClient.post<CreatedArShare>(`/projects/${projectId}/ar-shares`, { title, files });
  },

  /** Reads a shared scene's summary; phones call this without signing in. */
  async describe(token: string): Promise<ArShareSummary> {
    const response = await fetch(sharePath(token));
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.success) {
      throw new Error(body.error || `This scene link could not be opened (${response.status})`);
    }
    return body.data;
  },

  sceneUrl(token: string, format: ArShareFormat): string {
    return new URL(`${sharePath(token)}/scene.${format}`, window.location.href).href;
  },

  phoneViewerUrl(token: string): string {
    return `${window.location.origin}/ar/${encodeURIComponent(token)}`;
  },
};
