/**
 * Utility functions for file downloads
 */

import JSZip from 'jszip';
import { CodeGenerationResult } from '../../../models/types';
import { base64Decode } from '../../../services/codegeneration/packaging/bytes';
import { PACKED_MEDIA_TYPES, PackedFormat } from '../../../services/codegeneration/packaging/ar-package';

const saveBlob = (blob: Blob, filename: string): void => {
  const url = URL.createObjectURL(blob);
  const element = document.createElement('a');
  element.href = url;
  element.download = filename;
  document.body.appendChild(element);
  element.click();
  document.body.removeChild(element);
  URL.revokeObjectURL(url);
};

/**
 * Download a single file to the user's computer
 * @param content The content of the file
 * @param filename The name of the file to download
 */
export const downloadFile = (content: string, filename: string): void => {
  saveBlob(new Blob([content], { type: 'text/plain' }), filename);
};

/** The bytes of a generated file: its text, or the decoded bytes of a packed file. */
export const generatedFileBlob = (file: CodeGenerationResult): Blob => {
  if (file.kind !== 'packed') return new Blob([file.content], { type: 'text/plain' });
  const format = file.filename.slice(file.filename.lastIndexOf('.') + 1) as PackedFormat;
  return new Blob([base64Decode(file.content)], { type: PACKED_MEDIA_TYPES[format] || 'application/octet-stream' });
};

export const downloadGeneratedFile = (file: CodeGenerationResult): void => {
  saveBlob(generatedFileBlob(file), file.filename);
};

/**
 * Download all generated files as a zip archive
 * @param files Array of generated code files
 * @param zipFilename Optional name for the zip file (default: 'generated-artifacts.zip')
 */
export const downloadAllFilesAsZip = async (
  files: CodeGenerationResult[],
  zipFilename: string = 'generated-artifacts.zip'
): Promise<void> => {
  if (!files || files.length === 0) return;

  const zip = new JSZip();
  files.forEach((file) => {
    if (file.kind === 'packed') {
      zip.file(file.filename, base64Decode(file.content));
    } else {
      zip.file(file.filename || 'file.txt', file.content || '');
    }
  });

  const blob = await zip.generateAsync({ type: 'blob' });
  saveBlob(blob, zipFilename);
};
