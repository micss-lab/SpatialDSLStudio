import { reportSaveError } from '../common/error-notification.service';
import { Diagram, ElementPlacement, ModelElement, ModelElementPresentation } from '../../models/types';
import { apiClient, API_ENDPOINTS } from '../core';

/**
 * Service for API synchronization of diagrams
 */
export class DiagramApiSyncService {
  private syncedToDb: Set<string> = new Set();
  private pendingSaves: Map<string, Promise<void>> = new Map();

  /**
   * Load diagrams from API
   */
  async loadFromAPI(): Promise<Diagram[]> {
    const data = await apiClient.get<Diagram[]>(API_ENDPOINTS.DIAGRAMS);
    if (data && Array.isArray(data)) {
      // Mark all loaded diagrams as synced to DB
      data.forEach(d => this.syncedToDb.add(d.id));
      return data;
    }
    return [];
  }

  /**
   * Sync a diagram to API using upsert pattern (handles race conditions)
   */
  syncDiagramToAPI(diagram: Diagram): void {
    const saveData = {
      id: diagram.id,
      name: diagram.name,
      description: diagram.description,
      modelId: diagram.modelId,
      viewpointId: diagram.viewpointId,
      representationDescriptionId: diagram.representationDescriptionId,
      elements: diagram.elements,
      includedElementIds: diagram.includedElementIds || [],
      gridSettings: diagram.gridSettings,
    };

    // Check if there's a pending save for this diagram, wait for it first
    const pendingSave = this.pendingSaves.get(diagram.id);
    
    const doSave = async (): Promise<void> => {
      if (pendingSave) {
        await pendingSave.catch(() => {}); // Wait for previous save to complete
      }
      
      try {
        if (this.syncedToDb.has(diagram.id)) {
          // Diagram exists in DB, use PUT
          await apiClient.put<Diagram>(
            `${API_ENDPOINTS.DIAGRAMS}/${diagram.id}`,
            {
              name: diagram.name,
              description: diagram.description,
              viewpointId: diagram.viewpointId,
              representationDescriptionId: diagram.representationDescriptionId,
              elements: diagram.elements,
              includedElementIds: diagram.includedElementIds || [],
              gridSettings: diagram.gridSettings,
              schemaVersion: diagram.schemaVersion || 2,
              migrationWarnings: diagram.migrationWarnings || [],
            }
          );
        } else {
          // Diagram doesn't exist in DB, use POST
          await apiClient.post<Diagram>(API_ENDPOINTS.DIAGRAMS, saveData);
          this.syncedToDb.add(diagram.id);
        }
      } catch (error: any) {
        // If PUT fails with 404, try POST (diagram might have been deleted)
        if (error.message?.includes('not found') || error.message?.includes('404')) {
          try {
            await apiClient.post<Diagram>(API_ENDPOINTS.DIAGRAMS, saveData);
            this.syncedToDb.add(diagram.id);
          } catch (postError) {
            reportSaveError('the view', postError);
          }
        } else {
          reportSaveError('the view', error);
        }
      } finally {
        this.pendingSaves.delete(diagram.id);
      }
    };

    const savePromise = doSave();
    this.pendingSaves.set(diagram.id, savePromise);
  }

  /**
   * Create a diagram in the API. Rejects when the save fails.
   */
  async createDiagramInAPI(diagram: Diagram): Promise<void> {
    await apiClient.post<Diagram>(API_ENDPOINTS.DIAGRAMS, {
      id: diagram.id,
      name: diagram.name,
      description: diagram.description,
      modelId: diagram.modelId,
      viewpointId: diagram.viewpointId,
      representationDescriptionId: diagram.representationDescriptionId,
      elements: diagram.elements,
      includedElementIds: diagram.includedElementIds || [],
      gridSettings: diagram.gridSettings,
      schemaVersion: diagram.schemaVersion || 2,
      migrationWarnings: diagram.migrationWarnings || [],
    });
    this.syncedToDb.add(diagram.id);
  }

  /**
   * Save a single diagram to API (for initial creation)
   */
  saveDiagramToAPI(diagram: Diagram): void {
    const savePromise = (async () => {
      try {
        await this.createDiagramInAPI(diagram);
      } catch (err) {
        reportSaveError('the view', err);
      } finally {
        this.pendingSaves.delete(diagram.id);
      }
    })();
    
    this.pendingSaves.set(diagram.id, savePromise);
  }

  /**
   * Update a diagram in API (fire and forget) - now uses sync method
   */
  updateDiagramInAPI(diagram: Diagram): void {
    this.syncDiagramToAPI(diagram);
  }

  async createModelElementInView(
    diagramId: string,
    metaClassId: string,
    presentation?: ModelElementPresentation,
    style?: Record<string, any>,
    placement?: ElementPlacement
  ): Promise<{ diagram: Diagram; modelElement: ModelElement }> {
    const result = await apiClient.post<{ diagram: Diagram; modelElement: ModelElement }>(
      `${API_ENDPOINTS.DIAGRAMS}/${diagramId}/model-elements/create`,
      {
        metaClassId,
        ...(presentation ? { presentation } : {}),
        ...(style ? { style } : {}),
        ...(placement ? { placement } : {}),
      }
    );
    this.syncedToDb.add(result.diagram.id);
    return result;
  }

  async updateModelElementPresentation(
    diagramId: string,
    modelElementId: string,
    presentation: ModelElementPresentation
  ): Promise<Diagram> {
    const diagram = await apiClient.put<Diagram>(
      `${API_ENDPOINTS.DIAGRAMS}/${diagramId}/model-elements/${modelElementId}/presentation`,
      presentation
    );
    this.syncedToDb.add(diagram.id);
    return diagram;
  }

  /**
   * Delete a diagram from API.
   *
   * @returns A promise that rejects with the server's reason when deletion is refused
   */
  deleteDiagramFromAPI(id: string): Promise<void> {
    return apiClient.delete(`${API_ENDPOINTS.DIAGRAMS}/${id}`);
  }

  /**
   * Check if diagram is synced to database
   */
  isSyncedToDb(id: string): boolean {
    return this.syncedToDb.has(id);
  }

  /**
   * Wait for any in-flight save of this diagram to settle
   */
  async waitForPendingSave(id: string): Promise<void> {
    const pendingSave = this.pendingSaves.get(id);
    if (pendingSave) {
      await pendingSave.catch(() => {});
    }
  }

  /**
   * Remove diagram from synced tracking
   */
  removeSyncedDiagram(id: string): void {
    this.syncedToDb.delete(id);
  }

  /**
   * Clear sync state
   */
  clearSyncState(): void {
    this.syncedToDb.clear();
    this.pendingSaves.clear();
  }
}

export const diagramApiSyncService = new DiagramApiSyncService();
