/**
 * The files that a user adds to a generator configuration. Studio copies them
 * as they are beside the generated files, and never changes them.
 */
export interface OwnFile {
  /** The path in the generated output, with "/" between folders. */
  path: string;
  content: string;
}

export const MAX_OWN_FILES = 200;
export const MAX_OWN_FILE_BYTES = 1024 * 1024;
export const MAX_OWN_FILES_BYTES = 5 * 1024 * 1024;

const megabytes = (bytes: number): string => `${bytes / 1024 / 1024} MB`;

export function textBytes(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    // Each half of a surrogate pair counts for two of its four bytes.
    bytes += code < 0x80 ? 1 : code < 0x800 || (code >= 0xd800 && code <= 0xdfff) ? 2 : 3;
  }
  return bytes;
}

/** Why a path is not possible, or undefined when it is. */
export function ownPathProblem(path: string): string | undefined {
  if (!path.trim()) return 'Give the file a name.';
  const parts = path.split('/');
  // eslint-disable-next-line no-control-regex
  if (path.length > 200 || /[\\:*?"<>|\u0000-\u001f]/.test(path) || parts.some(part => part.trim() !== part || !part || part === '.' || part === '..')) {
    return `"${path}" is not a possible file name. Use a name such as brain.py or lib/brain.py.`;
  }
  return undefined;
}

/** The first path of `others` that cannot be beside `path`. Windows and macOS see "A.py" and "a.py" as one file. */
export function pathClash(path: string, others: string[]): string | undefined {
  const own = path.toLowerCase();
  return others.find(other => {
    const name = other.toLowerCase();
    return name === own || name.indexOf(`${own}/`) === 0 || own.indexOf(`${name}/`) === 0;
  });
}

/** Why Studio cannot keep these files, or undefined when it can. */
export function ownFilesProblem(files: unknown): string | undefined {
  if (!Array.isArray(files)) return 'The files must be a list.';
  if (files.length > MAX_OWN_FILES) return `A configuration can have ${MAX_OWN_FILES} files of your own, not ${files.length}.`;
  let total = 0;
  const paths: string[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    if (!file || typeof file.path !== 'string' || typeof file.content !== 'string') return 'Each file needs a path and content.';
    const problem = ownPathProblem(file.path);
    if (problem) return problem;
    const other = pathClash(file.path, paths);
    if (other) return `"${file.path}" and "${other}" cannot be in the same folder.`;
    paths.push(file.path);
    // PostgreSQL cannot store this character in JSON.
    if (file.content.indexOf('\u0000') >= 0) return `"${file.path}" is not a text file.`;
    const bytes = textBytes(file.content);
    if (bytes > MAX_OWN_FILE_BYTES) return `"${file.path}" is larger than ${megabytes(MAX_OWN_FILE_BYTES)}.`;
    total += bytes;
  }
  return total > MAX_OWN_FILES_BYTES ? `Your files are larger than ${megabytes(MAX_OWN_FILES_BYTES)} together.` : undefined;
}

/** Why your files cannot be beside the generated ones, or undefined when they can. */
export function outputClash(files: OwnFile[], generated: string[]): string | undefined {
  for (let i = 0; i < files.length; i += 1) {
    const other = pathClash(files[i].path, generated);
    if (other) return `My files has "${files[i].path}", but Studio also generates "${other}". Rename one of them.`;
  }
  return undefined;
}
