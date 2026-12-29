import JSZip from 'jszip';
import { MAX_OWN_FILE_BYTES, MAX_OWN_FILES, OwnFile } from './own-files';
import { utf8Decode, utf8Encode } from './packaging/bytes';

export interface OwnFileUpload {
  files: OwnFile[];
  /** The names of the files that are not text. */
  notText: string[];
}

const bytesOf = (file: Blob): Promise<Uint8Array> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
  reader.onerror = () => reject(new Error('Studio could not read the file.'));
  reader.readAsArrayBuffer(file);
});

/** The text of a UTF-8 file, or undefined when the bytes are something else. */
const textOf = (bytes: Uint8Array): string | undefined => {
  if (bytes.indexOf(0) >= 0) return undefined;
  const text = utf8Decode(bytes);
  const again = utf8Encode(text);
  return again.length === bytes.length && again.every((byte, index) => byte === bytes[index]) ? text : undefined;
};

/** Files that an operating system puts in a ZIP file or a folder. */
const isSystemFile = (path: string): boolean => /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$)/.test(path);

/** Reads the files that a user chose. A ZIP file gives the files in it, with their folders. */
export async function readOwnFiles(chosen: File[]): Promise<OwnFileUpload> {
  const upload: OwnFileUpload = { files: [], notText: [] };
  const add = (path: string, bytes: Uint8Array) => {
    // Before the slow step, because a large file is not kept anyway.
    if (bytes.length > MAX_OWN_FILE_BYTES) throw new Error(`"${path}" is larger than ${MAX_OWN_FILE_BYTES / 1024 / 1024} MB.`);
    const content = textOf(bytes);
    if (content === undefined) upload.notText.push(path);
    else upload.files.push({ path, content });
  };
  for (const file of chosen) {
    if (!/\.zip$/i.test(file.name)) {
      add(file.name, await bytesOf(file));
      continue;
    }
    const zip = await JSZip.loadAsync(await bytesOf(file)).catch(() => { throw new Error(`Studio cannot open "${file.name}". Is it a ZIP file?`); });
    const entries = Object.values(zip.files).filter(entry => !entry.dir && !isSystemFile(entry.name));
    if (entries.length > MAX_OWN_FILES) throw new Error(`"${file.name}" has ${entries.length} files. A configuration can have ${MAX_OWN_FILES}.`);
    for (const entry of entries) add(entry.name, await entry.async('uint8array'));
  }
  return upload;
}
