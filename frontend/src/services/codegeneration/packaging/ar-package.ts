import { utf8Decode, utf8Encode } from './bytes';
import { stageToGlb } from './gltf';
import { basenameOf, dirnameOf, normalizePath, resolveAssetPath } from './paths';
import { composeStage } from './usd-stage';
import { isTextUsdLayer, usdAssetPaths } from './usda';
import { PackageEntry, writeUsdz } from './usdz';

// This folder is mirrored in shared/packaging/ (server pipelines) and
// frontend/src/services/codegeneration/packaging/ (the browser cannot import
// shared/). A backend parity test keeps the two copies identical.

export type PackedFormat = 'usdz' | 'glb';

export const PACKED_FORMATS: PackedFormat[] = ['usdz', 'glb'];

/** Generated layers refer to Studio's 3D model library under this folder name. */
export const MODEL_LIBRARY_PREFIX = 'omniverse-assets/';

export const PACKED_MEDIA_TYPES: Record<PackedFormat, string> = {
  usdz: 'model/vnd.usdz+zip',
  glb: 'model/gltf-binary',
};

export interface PackedFile {
  filename: string;
  format: PackedFormat;
  bytes: Uint8Array;
  /** The files the package was built from, root layer first. */
  entries: string[];
}

/** Reads a file of the 3D model library by its path below MODEL_LIBRARY_PREFIX. */
export type ReadModelLibraryFile = (path: string) => Promise<Uint8Array | undefined>;

export interface PackSceneOptions {
  rootFilename: string;
  rootText: string;
  formats: PackedFormat[];
  /** The other text files generated in the same run, by output filename. */
  generatedFiles: Record<string, string>;
  readModelLibraryFile: ReadModelLibraryFile;
  generator?: string;
}

export const packedFilename = (rootFilename: string, format: PackedFormat): string => (
  `${rootFilename.replace(/\.usda$/, '')}.${format}`
);

/**
 * Packs a root USD layer with every file it refers to, directly or through
 * other layers: files generated in the same run first, then Studio's 3D model
 * library. Writes a .usdz with those files and/or a .glb converted from them.
 */
export const packScene = async (options: PackSceneOptions): Promise<PackedFile[]> => {
  const { rootFilename, rootText, formats } = options;
  if (!rootFilename.endsWith('.usda')) {
    throw new Error(`${rootFilename}: a packed scene's root layer must be a .usda file`);
  }
  const unknown = formats.filter(format => !PACKED_FORMATS.includes(format));
  if (unknown.length > 0) throw new Error(`${rootFilename}: unknown packed format ${unknown.join(', ')}`);
  const rootDir = dirnameOf(normalizePath(rootFilename));
  const generated = new Map(Object.entries(options.generatedFiles).map(([name, text]) => [normalizePath(name), text]));
  const rootEntry = basenameOf(rootFilename);
  const files = new Map<string, Uint8Array>([[rootEntry, utf8Encode(rootText)]]);
  const queue = [rootEntry];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const bytes = files.get(current)!;
    if (!isTextUsdLayer(bytes)) continue;
    for (const assetPath of usdAssetPaths(utf8Decode(bytes), current)) {
      const entry = resolveAssetPath(current, assetPath);
      if (files.has(entry)) continue;
      const generatedText = generated.get(normalizePath(`${rootDir}/${entry}`));
      let data: Uint8Array | undefined;
      if (generatedText !== undefined) {
        data = utf8Encode(generatedText);
      } else if (entry.startsWith(MODEL_LIBRARY_PREFIX)) {
        data = await options.readModelLibraryFile(entry.slice(MODEL_LIBRARY_PREFIX.length));
        if (!data) throw new Error(`${rootFilename}: Studio's 3D model library has no ${entry} (named in ${current})`);
      } else {
        throw new Error(`${rootFilename}: ${current} refers to ${entry}, which this generator does not write`);
      }
      files.set(entry, data);
      queue.push(entry);
    }
  }

  const entries: PackageEntry[] = Array.from(files, ([path, data]) => ({ path, data }));
  const paths = entries.map(entry => entry.path);
  return formats.map(format => {
    const filename = packedFilename(rootFilename, format);
    if (format === 'usdz') return { filename, format, bytes: writeUsdz(entries), entries: paths };
    const stage = composeStage(rootEntry, path => {
      const data = files.get(path);
      if (!data) throw new Error(`${rootFilename}: ${path} is missing from the package`);
      if (!isTextUsdLayer(data)) throw new Error(`${path} is a binary USD file; the glTF export reads text layers only`);
      return utf8Decode(data);
    });
    return { filename, format, bytes: stageToGlb(stage, options.generator || 'SpatialDSL Studio', files), entries: paths };
  });
};
