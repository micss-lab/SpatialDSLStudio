import { apiClient } from '../core';
import { MODEL_LIBRARY_PREFIX, ReadModelLibraryFile } from './packaging/ar-package';

/** Reads a file of Studio's 3D model library through the signed-in API. */
export const readModelLibraryFile: ReadModelLibraryFile = async path => {
  try {
    const blob = await apiClient.downloadFile(`/model-library/${path.split('/').map(encodeURIComponent).join('/')}`);
    return new Uint8Array(await blob.arrayBuffer());
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not load ${MODEL_LIBRARY_PREFIX}${path} from Studio's 3D model library: ${reason}`);
  }
};
