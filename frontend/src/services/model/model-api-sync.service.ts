import { reportSaveError } from '../common/error-notification.service';
import { Model } from '../../models/types';
import { apiClient, API_ENDPOINTS } from '../core';
import { SavedChange, queueSave, saveChange } from '../metamodel/save-queue';
import { modelCrudService } from './model-crud.service';

/**
 * Service for API synchronization of models
 */
export class ModelApiSyncService {
  private syncedToDb: Set<string> = new Set();
  private pendingSaves: Map<string, Promise<void>> = new Map();

  private buildSaveData(model: Model) {
    return {
      id: model.id,
      name: model.name,
      description: model.description,
      metamodelId: model.metamodelId,
      conformsTo: model.conformsTo,
      elements: model.elements,
      connections: model.connections,
    };
  }

  /**
   * Load models from API
   */
  async loadFromAPI(): Promise<Model[]> {
    const data = await apiClient.get<Model[]>(API_ENDPOINTS.MODELS);
    if (data && Array.isArray(data)) {
      // Mark all loaded models as synced to DB
      data.forEach(m => this.syncedToDb.add(m.id));
      return data;
    }
    return [];
  }

  /**
   * Sync a model to API using upsert pattern (handles race conditions).
   * It sends the model as it is when its turn comes, because an earlier save can have changed it.
   */
  syncModelToAPI(model: Model): void {
    queueSave(this.pendingSaves, model.id, () => this.sendModel(modelCrudService.getModelById(model.id) || model))
      .catch(error => reportSaveError('the model', error));
  }

  /**
   * Save a single model to API (for initial creation)
   */
  saveModelToAPI(model: Model): void {
    const saveData = this.buildSaveData(model);

    const savePromise = (async () => {
      try {
        await apiClient.post<Model>(API_ENDPOINTS.MODELS, saveData);
        this.syncedToDb.add(model.id);
      } catch (err) {
        reportSaveError('the model', err);
      }
    })().finally(() => {
      if (this.pendingSaves.get(model.id) === savePromise) this.pendingSaves.delete(model.id);
    });
    
    this.pendingSaves.set(model.id, savePromise);
  }

  /**
   * Save a model after its pending saves. Rejects when the save fails.
   */
  upsertModelToAPI(model: Model): Promise<Model> {
    return queueSave(this.pendingSaves, model.id, () => this.sendModel(model));
  }

  /**
   * Save a change of a model after its pending saves. Rejects when the save
   * fails, and the model in memory stays as it was.
   */
  saveModelChange(id: string, change: (current: Model) => Model): Promise<SavedChange<Model>> {
    return queueSave(this.pendingSaves, id, () => saveChange({
      read: () => modelCrudService.getModelById(id),
      write: next => modelCrudService.setModels(modelCrudService.getAllModels().map(model => (model.id === id ? next : model))),
      send: model => this.sendModel(model),
      change,
    }));
  }

  private async sendModel(model: Model): Promise<Model> {
    const saveData = this.buildSaveData(model);

    try {
      const savedModel = this.syncedToDb.has(model.id)
        ? await apiClient.put<Model>(
            `${API_ENDPOINTS.MODELS}/${model.id}`,
            {
             name: model.name,
              description: model.description,
             elements: model.elements,
              connections: model.connections,
            }
          )
        : await apiClient.post<Model>(API_ENDPOINTS.MODELS, saveData);

      this.syncedToDb.add(model.id);
      return savedModel;
    } catch (error: any) {
      const message = error?.message || '';
      if (message.includes('not found') || message.includes('404')) {
        const savedModel = await apiClient.post<Model>(API_ENDPOINTS.MODELS, saveData);
        this.syncedToDb.add(model.id);
        return savedModel;
      }

      if (message.includes('Unique constraint') || message.includes('already exists')) {
        const savedModel = await apiClient.put<Model>(
          `${API_ENDPOINTS.MODELS}/${model.id}`,
          {
            name: model.name,
            description: model.description,
            elements: model.elements,
            connections: model.connections,
          }
        );
        this.syncedToDb.add(model.id);
        return savedModel;
      }

      throw error;
    }
  }

  /**
   * Update a model in API (fire and forget) - now uses sync method
   */
  updateModelInAPI(model: Model): void {
    this.syncModelToAPI(model);
  }

  /**
   * Delete a model from API.
   *
   * @returns A promise that rejects with the server's reason when deletion is refused
   */
  deleteModelFromAPI(id: string): Promise<void> {
    return apiClient.delete(`${API_ENDPOINTS.MODELS}/${id}`);
  }

  /**
   * Wait for any in-flight save of this model to settle
   */
  async waitForPendingSave(id: string): Promise<void> {
    const pendingSave = this.pendingSaves.get(id);
    if (pendingSave) {
      await pendingSave.catch(() => {});
    }
  }

  /**
   * Remove model from synced tracking
   */
  removeSyncedModel(id: string): void {
    this.syncedToDb.delete(id);
  }

  /**
   * Clear sync state
   */
  clearSyncState(): void {
    this.syncedToDb.clear();
    this.pendingSaves.clear();
  }

  /**
   * Check if model is synced to database
   */
  isSyncedToDb(id: string): boolean {
    return this.syncedToDb.has(id);
  }
}

export const modelApiSyncService = new ModelApiSyncService();
