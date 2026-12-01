import { concatBytes, crc32, utf8Decode, utf8Encode } from './bytes';

export interface PackageEntry {
  path: string;
  data: Uint8Array;
}

/** Every file's data in a .usdz starts on this boundary, so viewers can map it in place. */
export const USDZ_ALIGNMENT = 64;

const USDZ_EXTENSIONS = ['usda', 'usdc', 'usd', 'png', 'jpg', 'jpeg', 'm4a', 'mp3', 'wav'];
const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const PADDING_FIELD_ID = 0x1986;
const DOS_DATE_1980_01_01 = 0x0021;

const extensionOf = (path: string): string => path.slice(path.lastIndexOf('.') + 1).toLowerCase();

class ByteWriter {
  private parts: Uint8Array[] = [];
  length = 0;

  bytes(data: Uint8Array): void {
    this.parts.push(data);
    this.length += data.length;
  }

  u16(value: number): void {
    this.bytes(Uint8Array.of(value & 0xff, (value >>> 8) & 0xff));
  }

  u32(value: number): void {
    this.bytes(Uint8Array.of(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff));
  }

  result(): Uint8Array {
    return concatBytes(this.parts);
  }
}

/**
 * Writes an uncompressed zip whose first entry is the stage's root layer, as
 * the USDZ format requires. Dates are fixed so the same entries give the same
 * bytes.
 */
export const writeUsdz = (entries: PackageEntry[]): Uint8Array => {
  if (entries.length === 0) throw new Error('A .usdz package needs at least its root layer');
  const seen = new Set<string>();
  entries.forEach(entry => {
    if (seen.has(entry.path)) throw new Error(`The package lists ${entry.path} twice`);
    seen.add(entry.path);
    if (!USDZ_EXTENSIONS.includes(extensionOf(entry.path))) {
      throw new Error(`${entry.path} cannot go in a .usdz package; it holds only ${USDZ_EXTENSIONS.join(', ')} files`);
    }
  });
  if (!['usda', 'usdc', 'usd'].includes(extensionOf(entries[0].path))) {
    throw new Error(`The first file of a .usdz package must be a USD layer, not ${entries[0].path}`);
  }

  const out = new ByteWriter();
  const central = new ByteWriter();
  entries.forEach(entry => {
    const name = utf8Encode(entry.path);
    const crc = crc32(entry.data);
    const offset = out.length;
    const unpadded = offset + LOCAL_HEADER_SIZE + name.length;
    const extraLength = unpadded % USDZ_ALIGNMENT === 0
      ? 0
      : 4 + ((USDZ_ALIGNMENT - ((unpadded + 4) % USDZ_ALIGNMENT)) % USDZ_ALIGNMENT);

    out.u32(0x04034b50);
    out.u16(20);
    out.u16(0);
    out.u16(0);
    out.u16(0);
    out.u16(DOS_DATE_1980_01_01);
    out.u32(crc);
    out.u32(entry.data.length);
    out.u32(entry.data.length);
    out.u16(name.length);
    out.u16(extraLength);
    out.bytes(name);
    if (extraLength > 0) {
      out.u16(PADDING_FIELD_ID);
      out.u16(extraLength - 4);
      out.bytes(new Uint8Array(extraLength - 4));
    }
    out.bytes(entry.data);

    central.u32(0x02014b50);
    central.u16(20);
    central.u16(20);
    central.u16(0);
    central.u16(0);
    central.u16(0);
    central.u16(DOS_DATE_1980_01_01);
    central.u32(crc);
    central.u32(entry.data.length);
    central.u32(entry.data.length);
    central.u16(name.length);
    central.u16(0);
    central.u16(0);
    central.u16(0);
    central.u16(0);
    central.u32(0);
    central.u32(offset);
    central.bytes(name);
  });

  const centralOffset = out.length;
  const centralBytes = central.result();
  out.bytes(centralBytes);
  out.u32(0x06054b50);
  out.u16(0);
  out.u16(0);
  out.u16(entries.length);
  out.u16(entries.length);
  out.u32(centralBytes.length);
  out.u32(centralOffset);
  out.u16(0);
  return out.result();
};

export interface StoredEntry extends PackageEntry {
  /** Byte offset of the entry's data within the package. */
  dataOffset: number;
}

/** Lists the entries of an uncompressed zip, such as a .usdz package. */
export const readUsdz = (bytes: Uint8Array): StoredEntry[] => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('Not a zip package: no end of central directory');
  const count = view.getUint16(end + 10, true);
  let cursor = view.getUint32(end + 16, true);
  const entries: StoredEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error('Corrupt zip central directory');
    const method = view.getUint16(cursor + 10, true);
    const size = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const path = utf8Decode(bytes.subarray(cursor + CENTRAL_HEADER_SIZE, cursor + CENTRAL_HEADER_SIZE + nameLength));
    if (method !== 0) throw new Error(`${path} is compressed; a .usdz package stores files uncompressed`);
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataOffset = localOffset + LOCAL_HEADER_SIZE + localNameLength + localExtraLength;
    entries.push({ path, dataOffset, data: bytes.slice(dataOffset, dataOffset + size) });
    cursor += CENTRAL_HEADER_SIZE + nameLength + extraLength + commentLength;
  }
  return entries;
};
