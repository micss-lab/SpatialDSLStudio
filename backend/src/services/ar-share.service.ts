import crypto from 'crypto';
import prisma from '../config/database';
import config from '../config';
import { ApiError } from '../middleware';

export const AR_SHARE_LIFETIME_MS = 60 * 60 * 1000;

const MEDIA_TYPES = {
  glb: 'model/gltf-binary',
  usdz: 'model/vnd.usdz+zip',
} as const;

export type ArShareFormat = keyof typeof MEDIA_TYPES;

export interface ArShareFileInput {
  filename: string;
  /** The file's bytes in base64. */
  content: string;
}

export interface ArShareSummary {
  title: string;
  expiresAt: string;
  formats: ArShareFormat[];
}

export interface CreatedArShare extends ArShareSummary {
  token: string;
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;
const AR_SHARE_PURPOSE = 'ar-share';

const hashToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');

const formatOf = (filename: string): ArShareFormat | undefined => {
  const extension = filename.slice(filename.lastIndexOf('.') + 1).toLowerCase();
  return extension === 'glb' || extension === 'usdz' ? extension : undefined;
};

const checkContent = (format: ArShareFormat, data: Buffer, filename: string): void => {
  if (format === 'glb') {
    if (data.length < 20 || data.readUInt32LE(0) !== 0x46546c67 || data.readUInt32LE(4) !== 2) {
      throw new ApiError(400, `${filename} is not a binary glTF 2.0 file`);
    }
    return;
  }
  if (data.length < 30 || data.readUInt32LE(0) !== 0x04034b50 || data.readUInt16LE(8) !== 0) {
    throw new ApiError(400, `${filename} is not an uncompressed .usdz package`);
  }
  const firstEntry = data.subarray(30, 30 + data.readUInt16LE(26)).toString('utf8');
  if (!/\.usd[ac]?$/i.test(firstEntry)) throw new ApiError(400, `${filename} does not start with a USD layer`);
};

/** Links that open one generated AR scene on a phone without signing in; only a hash of each token is stored. */
export class ArShareService {
  async create(
    projectId: string,
    userId: string,
    input: { title?: unknown; files?: unknown },
    now: Date = new Date()
  ): Promise<CreatedArShare> {
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title || title.length > 200) throw new ApiError(400, 'A title of 1 to 200 characters is required');
    if (!Array.isArray(input.files) || input.files.length === 0 || input.files.length > 2) {
      throw new ApiError(400, 'Send one .glb file, one .usdz file, or both');
    }
    const files = input.files.map((file: Partial<ArShareFileInput>) => {
      const filename = typeof file?.filename === 'string' ? file.filename.trim() : '';
      const format = formatOf(filename);
      if (!format || typeof file.content !== 'string') {
        throw new ApiError(400, 'Each file needs a .glb or .usdz filename and base64 content');
      }
      const data = Buffer.from(file.content, 'base64');
      if (data.length > config.maxFileSize) throw new ApiError(413, `${filename} is larger than ${config.maxFileSize} bytes`);
      checkContent(format, data, filename);
      return { filename, format, data };
    });
    if (new Set(files.map(file => file.format)).size !== files.length) {
      throw new ApiError(400, 'Send at most one file of each format');
    }

    await this.removeExpired(now);
    const token = crypto.randomBytes(24).toString('base64url');
    const expiresAt = new Date(now.getTime() + AR_SHARE_LIFETIME_MS);
    await prisma.$transaction(async tx => {
      const fileIds: Partial<Record<ArShareFormat, string>> = {};
      for (const file of files) {
        const stored = await tx.storedFile.create({
          data: {
            filename: file.filename,
            mimetype: MEDIA_TYPES[file.format],
            size: file.data.length,
            type: 'model',
            data: file.data,
            metadata: { purpose: AR_SHARE_PURPOSE },
            userId,
          },
          select: { id: true },
        });
        fileIds[file.format] = stored.id;
      }
      await tx.arShare.create({
        data: {
          tokenHash: hashToken(token),
          title,
          projectId,
          createdById: userId,
          glbFileId: fileIds.glb,
          usdzFileId: fileIds.usdz,
          expiresAt,
        },
      });
    });
    return { token, title, expiresAt: expiresAt.toISOString(), formats: files.map(file => file.format) };
  }

  private async find(token: string, now: Date) {
    const share = TOKEN_PATTERN.test(token)
      ? await prisma.arShare.findUnique({
        where: { tokenHash: hashToken(token) },
        select: { title: true, expiresAt: true, glbFileId: true, usdzFileId: true },
      })
      : null;
    if (!share) throw new ApiError(404, 'This scene link does not exist');
    if (share.expiresAt.getTime() <= now.getTime()) {
      throw new ApiError(410, 'This scene link has expired. Make a new QR code in Studio.');
    }
    return share;
  }

  async describe(token: string, now: Date = new Date()): Promise<ArShareSummary> {
    const share = await this.find(token, now);
    return {
      title: share.title,
      expiresAt: share.expiresAt.toISOString(),
      formats: (['glb', 'usdz'] as const).filter(format => (format === 'glb' ? share.glbFileId : share.usdzFileId)),
    };
  }

  async readFile(
    token: string,
    format: ArShareFormat,
    now: Date = new Date()
  ): Promise<{ data: Buffer; mediaType: string; filename: string }> {
    const share = await this.find(token, now);
    const fileId = format === 'glb' ? share.glbFileId : share.usdzFileId;
    const file = fileId
      ? await prisma.storedFile.findUnique({ where: { id: fileId }, select: { data: true, filename: true } })
      : null;
    if (!file) throw new ApiError(404, `This scene link has no .${format} file`);
    return { data: Buffer.from(file.data), mediaType: MEDIA_TYPES[format], filename: file.filename };
  }

  /** Deletes expired links with their files, and files whose link went with its project. */
  async removeExpired(now: Date = new Date()): Promise<void> {
    const expired = await prisma.arShare.findMany({
      where: { expiresAt: { lte: now } },
      select: { glbFileId: true, usdzFileId: true },
    });
    const fileIds = expired.flatMap(share => [share.glbFileId, share.usdzFileId])
      .filter((id): id is string => !!id);
    if (fileIds.length > 0) await prisma.storedFile.deleteMany({ where: { id: { in: fileIds } } });
    await prisma.arShare.deleteMany({ where: { expiresAt: { lte: now } } });
    await prisma.storedFile.deleteMany({
      where: {
        projectId: null,
        metadata: { path: ['purpose'], equals: AR_SHARE_PURPOSE },
        glbShares: { none: {} },
        usdzShares: { none: {} },
      },
    });
  }
}

export const arShareService = new ArShareService();
