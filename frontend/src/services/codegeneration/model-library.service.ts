import { apiClient, fileStorageService } from '../core';
import { MODEL_LIBRARY_PREFIX, ReadModelLibraryFile } from './packaging/ar-package';
import { base64Decode } from './packaging/bytes';
import { ListModelLibraryFolder, ReadUploadedModel } from './packaging/scene-assets';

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

export const listModelLibraryFolder: ListModelLibraryFolder = async folder => {
  try {
    return (await apiClient.get<{ files: string[] }>(`/model-library/${folder}`)).files;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not list ${MODEL_LIBRARY_PREFIX}${folder} in Studio's 3D model library: ${reason}`);
  }
};

/** Reads a 3D model uploaded to Studio as an element's or a class's appearance. */
export const readUploadedModel: ReadUploadedModel = async fileId => {
  const file = await fileStorageService.getFileData(fileId);
  return file ? { bytes: base64Decode(file.data), filename: file.filename } : undefined;
};
