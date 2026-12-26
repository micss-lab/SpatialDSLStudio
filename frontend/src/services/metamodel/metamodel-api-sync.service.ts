import { reportSaveError } from '../common/error-notification.service';
import { Metamodel } from '../../models/types';
import { apiClient, API_ENDPOINTS } from '../core';
import { withoutImports } from '../libraries';
import { ChangeToSave, SavedChange, queueSave, saveChange } from './save-queue';

/** The request body for a metamodel: library classes stay out, because Studio adds them on load. */
function saveDataOf(metamodel: Metamodel) {
  const own = withoutImports(metamodel);
  return {
    id: metamodel.id,
    name: metamodel.name,
    description: metamodel.description,
    uri: metamodel.uri,
    prefix: metamodel.prefix,
    eClass: metamodel.eClass,
    conformsTo: metamodel.conformsTo,
    classes: own.classes,
    enums: own.enums || [],
    constraints: metamodel.constraints,
    spatialRules: metamodel.spatialRules || [],
    imports: metamodel.imports || [],
  };
}

/** Saves a metamodel with PUT, or with POST when the database does not have it. Rejects when the save fails. */
async function putOrPost(metamodel: Metamodel, syncedToDb: Set<string>): Promise<void> {
  const saveData = saveDataOf(metamodel);
  if (syncedToDb.has(metamodel.id)) {
    try {
      await apiClient.put<Metamodel>(`${API_ENDPOINTS.METAMODELS}/${metamodel.id}`, saveData);
      return;
    } catch (error: any) {
      // The metamodel might have been deleted
      if (!error.message?.includes('not found') && !error.message?.includes('404')) throw error;
    }
  }
  await apiClient.post<Metamodel>(API_ENDPOINTS.METAMODELS, saveData);
  syncedToDb.add(metamodel.id);
}

/**
 * Saves a change of a metamodel after its pending saves. Rejects when the
 * save fails, and the metamodel in memory stays as it was.
 *
 * @param id The ID of the metamodel
 * @param change How to read, change and replace the metamodel in memory
 * @param syncedToDb Set tracking which metamodels have been synced
 * @param pendingSaves Map of pending save operations
 */
export function saveMetamodelChangeToAPI(
  id: string,
  change: Omit<ChangeToSave<Metamodel>, 'send'>,
  syncedToDb: Set<string>,
  pendingSaves: Map<string, Promise<void>>
): Promise<SavedChange<Metamodel>> {
  return queueSave(pendingSaves, id, () => saveChange({ ...change, send: metamodel => putOrPost(metamodel, syncedToDb) }));
}

/**
 * Synchronizes a metamodel to the API using an upsert pattern.
 * Handles race conditions with pending saves, and reports a failed save to the user.
 * 
 * @param metamodel The metamodel to sync
 * @param syncedToDb Set tracking which metamodels have been synced
 * @param pendingSaves Map of pending save operations
 * @param current Gives the metamodel in memory when the turn of this save comes: an earlier save can have changed it
 */
export function syncMetamodelToAPI(
  metamodel: Metamodel,
  syncedToDb: Set<string>,
  pendingSaves: Map<string, Promise<void>>,
  current: () => Metamodel | undefined
): void {
  queueSave(pendingSaves, metamodel.id, () => putOrPost(current() || metamodel, syncedToDb))
    .catch(error => reportSaveError('the metamodel', error));
}

/**
 * Saves a new metamodel to the API.
 * 
 * @param metamodel The metamodel to save
 * @param syncedToDb Set tracking which metamodels have been synced
 * @param pendingSaves Map of pending save operations
 */
export function saveMetamodelToAPI(
  metamodel: Metamodel,
  syncedToDb: Set<string>,
  pendingSaves: Map<string, Promise<void>>
): void {
  const saveData = saveDataOf(metamodel);

  const savePromise = (async () => {
    try {
      await apiClient.post<Metamodel>(API_ENDPOINTS.METAMODELS, saveData);
      syncedToDb.add(metamodel.id);
    } catch (err) {
      reportSaveError('the metamodel', err);
    }
  })().finally(() => {
    if (pendingSaves.get(metamodel.id) === savePromise) pendingSaves.delete(metamodel.id);
  });
  
  pendingSaves.set(metamodel.id, savePromise);
}

/**
 * Deletes a metamodel from the API.
 *
 * @param id The ID of the metamodel to delete
 * @returns A promise that rejects with the server's reason when deletion is refused
 */
export function deleteMetamodelFromAPI(id: string): Promise<void> {
  return apiClient.delete(`${API_ENDPOINTS.METAMODELS}/${id}`);
}
