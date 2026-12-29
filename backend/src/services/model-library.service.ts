import fs from 'fs/promises';
import path from 'path';
import config from '../config';

const KITS = ['warehouse-kit', 'nvidia-f1tenth-amr', 'cc0-mini-vehicle-kit', 'warehouse_sim'];

const MEDIA_TYPES: Record<string, string> = {
  '.usda': 'text/plain; charset=utf-8',
  '.usd': 'application/octet-stream',
  '.usdc': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.py': 'text/x-python; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

export interface ModelLibraryFile {
  data: Uint8Array;
  mediaType: string;
}

/**
 * Studio's 3D model library: the robot and prop model kits that generated
 * USD layers reference under `omniverse-assets/`, and the warehouse simulation
 * programs that configurations ship beside them. Only model, image and program
 * files inside these folders are readable.
 */
export class ModelLibraryService {
  constructor(private readonly root: string = config.modelLibraryDir) {}

  private locate(relativePath: string): string | undefined {
    const segments = relativePath.replace(/\\/g, '/').split('/');
    if (segments.some(segment => !segment || segment.startsWith('.'))) return undefined;
    if (!KITS.includes(segments[0])) return undefined;
    if (!(path.extname(relativePath).toLowerCase() in MEDIA_TYPES)) return undefined;
    return path.join(this.root, ...segments);
  }

  /** The names of the readable files in a folder. */
  async list(folder: string): Promise<string[]> {
    const root = this.locate(`${folder.replace(/\/$/, '')}/any.py`);
    const names = root ? await fs.readdir(path.dirname(root)).catch(() => []) : [];
    return names.filter(name => path.extname(name).toLowerCase() in MEDIA_TYPES).sort();
  }

  async read(relativePath: string): Promise<ModelLibraryFile | undefined> {
    const file = this.locate(relativePath);
    if (!file) return undefined;
    try {
      const data = new Uint8Array(await fs.readFile(file));
      return { data, mediaType: MEDIA_TYPES[path.extname(file).toLowerCase()] };
    } catch (error) {
      if (['ENOENT', 'EISDIR', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code || '')) return undefined;
      throw error;
    }
  }
}

export const modelLibraryService = new ModelLibraryService();
