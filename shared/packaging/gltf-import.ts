import { base64Decode, utf8Decode } from './bytes';
import { Matrix4, identityMatrix, multiplyMatrices } from './usd-xform';

/** A file a converted model needs beside its layer, with its path relative to the layer. */
export interface ConvertedFile {
  path: string;
  bytes: Uint8Array;
}

export interface ConvertedModel {
  text: string;
  warnings: string[];
  files: ConvertedFile[];
}

export interface GlbToUsdaOptions {
  /** The folder, next to the converted layer, that holds the model's texture images. */
  textureFolder?: string;
}

interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
  normalized?: boolean;
  sparse?: unknown;
}

interface GltfBufferView {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
}

interface GltfPrimitive {
  attributes: Record<string, number>;
  indices?: number;
  material?: number;
  mode?: number;
}

interface GltfNode {
  name?: string;
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}

interface GltfTextureInfo {
  index: number;
  texCoord?: number;
  scale?: number;
  strength?: number;
  extensions?: Record<string, unknown>;
}

interface GltfMaterial {
  name?: string;
  doubleSided?: boolean;
  alphaMode?: 'OPAQUE' | 'MASK' | 'BLEND';
  alphaCutoff?: number;
  emissiveFactor?: number[];
  normalTexture?: GltfTextureInfo;
  occlusionTexture?: GltfTextureInfo;
  emissiveTexture?: GltfTextureInfo;
  pbrMetallicRoughness?: {
    baseColorFactor?: number[];
    metallicFactor?: number;
    roughnessFactor?: number;
    baseColorTexture?: GltfTextureInfo;
    metallicRoughnessTexture?: GltfTextureInfo;
  };
}

interface GltfDocument {
  scene?: number;
  scenes?: Array<{ nodes?: number[] }>;
  nodes?: GltfNode[];
  meshes?: Array<{ name?: string; primitives: GltfPrimitive[] }>;
  accessors?: GltfAccessor[];
  bufferViews?: GltfBufferView[];
  buffers?: Array<{ uri?: string; byteLength: number }>;
  materials?: GltfMaterial[];
  textures?: Array<{ source?: number; sampler?: number }>;
  images?: Array<{ uri?: string; bufferView?: number; mimeType?: string }>;
  samplers?: Array<{ wrapS?: number; wrapT?: number }>;
  extensionsRequired?: string[];
}

interface MeshPart {
  name: string;
  points: number[];
  normals?: number[];
  /** Texture coordinates per glTF set, already flipped to USD's bottom-left origin. */
  texCoords: Map<number, number[]>;
  indices: number[];
  color: [number, number, number];
  doubleSided: boolean;
  material?: number;
}

interface TextureImage {
  path: string;
  bytes: Uint8Array;
}

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const TRIANGLES = 4;
const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const COMPONENT_BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

const parseGlb = (bytes: Uint8Array): { json: GltfDocument; bin?: Uint8Array } => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== GLB_MAGIC) throw new Error('not a binary glTF (.glb) file');
  if (view.getUint32(4, true) !== 2) throw new Error(`glTF version ${view.getUint32(4, true)} is not supported`);
  let json: GltfDocument | undefined;
  let bin: Uint8Array | undefined;
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === CHUNK_JSON) json = JSON.parse(utf8Decode(data));
    else if (type === CHUNK_BIN && !bin) bin = data;
    offset += 8 + length;
  }
  if (!json) throw new Error('the .glb file has no JSON chunk');
  return { json, bin };
};

const bufferData = (document: GltfDocument, bin: Uint8Array | undefined, index: number): Uint8Array => {
  const buffer = document.buffers?.[index];
  if (!buffer) throw new Error(`buffer ${index} is missing`);
  if (!buffer.uri) {
    if (!bin) throw new Error('the .glb file has no binary chunk');
    return bin;
  }
  const match = /^data:[^,]*;base64,(.*)$/.exec(buffer.uri);
  if (!match) throw new Error(`buffer ${index} refers to the external file ${buffer.uri}; only self-contained .glb files can be converted`);
  return base64Decode(match[1]);
};

const readAccessor = (document: GltfDocument, bin: Uint8Array | undefined, index: number): number[][] => {
  const accessor = document.accessors?.[index];
  if (!accessor) throw new Error(`accessor ${index} is missing`);
  if (accessor.sparse) throw new Error(`accessor ${index} is sparse, which is not supported`);
  const components = COMPONENTS[accessor.type];
  const size = COMPONENT_BYTES[accessor.componentType];
  if (!components || !size) throw new Error(`accessor ${index} has an unsupported type`);
  if (accessor.bufferView === undefined) return Array.from({ length: accessor.count }, () => new Array(components).fill(0));
  const bufferView = document.bufferViews?.[accessor.bufferView];
  if (!bufferView) throw new Error(`buffer view ${accessor.bufferView} is missing`);
  const data = bufferData(document, bin, bufferView.buffer);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const stride = bufferView.byteStride || components * size;
  const start = (bufferView.byteOffset || 0) + (accessor.byteOffset || 0);
  const read = (at: number): number => {
    switch (accessor.componentType) {
      case 5120: return view.getInt8(at);
      case 5121: return view.getUint8(at);
      case 5122: return view.getInt16(at, true);
      case 5123: return view.getUint16(at, true);
      case 5125: return view.getUint32(at, true);
      default: return view.getFloat32(at, true);
    }
  };
  const values: number[][] = [];
  for (let item = 0; item < accessor.count; item += 1) {
    const base = start + item * stride;
    if (base + components * size > data.byteLength) throw new Error(`accessor ${index} reads past the end of its buffer`);
    values.push(Array.from({ length: components }, (_, component) => read(base + component * size)));
  }
  return values;
};

const nodeMatrix = (node: GltfNode): Matrix4 => {
  if (node.matrix && node.matrix.length === 16) return [...node.matrix];
  const [tx, ty, tz] = node.translation || [0, 0, 0];
  const [qx, qy, qz, qw] = node.rotation || [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale || [1, 1, 1];
  return [
    (1 - 2 * (qy * qy + qz * qz)) * sx, 2 * (qx * qy + qz * qw) * sx, 2 * (qx * qz - qy * qw) * sx, 0,
    2 * (qx * qy - qz * qw) * sy, (1 - 2 * (qx * qx + qz * qz)) * sy, 2 * (qy * qz + qx * qw) * sy, 0,
    2 * (qx * qz + qy * qw) * sz, 2 * (qy * qz - qx * qw) * sz, (1 - 2 * (qx * qx + qy * qy)) * sz, 0,
    tx, ty, tz, 1,
  ];
};

// Column-major, as glTF stores matrices: a point p maps to M * p.
const transformPoint = (m: Matrix4, [x, y, z]: number[]): number[] => [
  m[0] * x + m[4] * y + m[8] * z + m[12],
  m[1] * x + m[5] * y + m[9] * z + m[13],
  m[2] * x + m[6] * y + m[10] * z + m[14],
];

const determinant3 = (m: Matrix4): number => (
  m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2])
);

const usdName = (value: string, fallback: string): string => {
  const cleaned = value.replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  if (!cleaned) return fallback;
  return /^\d/.test(cleaned) ? `_${cleaned}` : cleaned;
};

const number = (value: number): string => {
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? '0' : String(rounded);
};

const tuple = (values: number[]): string => `(${values.map(number).join(', ')})`;

const WRAP_MODES: Record<number, string> = { 33071: 'clamp', 33648: 'mirror', 10497: 'repeat' };

const imageExtension = (bytes: Uint8Array): 'png' | 'jpg' | undefined => {
  if (bytes.length > 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  return undefined;
};

// The inverse transpose of the upper 3x3 of a column-major matrix, for normals.
const normalMatrix = (m: Matrix4): number[] => {
  const [a, b, c, d, e, f, g, h, i] = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
  const det = determinant3(m) || 1;
  return [
    (e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
    (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
    (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det,
  ];
};

const transformNormal = (n: number[], [x, y, z]: number[]): number[] => [
  n[0] * x + n[1] * y + n[2] * z,
  n[3] * x + n[4] * y + n[5] * z,
  n[6] * x + n[7] * y + n[8] * z,
];

const unit = (vector: number[]): number[] => {
  const length = Math.hypot(vector[0], vector[1], vector[2]);
  return length > 1e-12 ? vector.map(value => value / length) : [0, 0, 1];
};

/**
 * Converts a binary glTF model, such as one uploaded as an element's 3D
 * appearance, to a text USD layer that a generated scene can reference.
 * Meshes are baked into one Z-up layer and stretched to a 1 m box centred
 * on the origin, so the scene can scale the asset to an element's size.
 * Triangle meshes, normals, texture coordinates and glTF materials are
 * carried over; materials become UsdPreviewSurface shaders, and their PNG and
 * JPEG textures are returned as files for `options.textureFolder`.
 */
export const glbToUsda = (bytes: Uint8Array, source: string, options: GlbToUsdaOptions = {}): ConvertedModel => {
  const { json: document, bin } = parseGlb(bytes);
  const textureFolder = options.textureFolder || 'textures';
  const warnings: string[] = [];
  const unsupported = (document.extensionsRequired || []).filter(name => /compression/i.test(name));
  if (unsupported.length > 0) throw new Error(`compressed meshes (${unsupported.join(', ')}) cannot be converted`);

  const parts: MeshPart[] = [];
  const skipped = new Set<string>();
  const visit = (nodeIndex: number, parent: Matrix4, depth: number): void => {
    const node = document.nodes?.[nodeIndex];
    if (!node || depth > 64) return;
    const world = multiplyMatrices(parent, nodeMatrix(node));
    const mesh = node.mesh === undefined ? undefined : document.meshes?.[node.mesh];
    mesh?.primitives.forEach(primitive => {
      if ((primitive.mode ?? TRIANGLES) !== TRIANGLES) {
        skipped.add('primitives that are not triangle lists');
        return;
      }
      if (primitive.attributes.POSITION === undefined) return;
      const positions = readAccessor(document, bin, primitive.attributes.POSITION);
      const indices = primitive.indices === undefined
        ? positions.map((_, index) => index)
        : readAccessor(document, bin, primitive.indices).map(([value]) => value);
      if (indices.some(index => index >= positions.length)) throw new Error(`mesh ${node.mesh} has an index out of range`);
      const triangles = indices.slice(0, indices.length - (indices.length % 3));
      if (determinant3(world) < 0) {
        for (let at = 0; at < triangles.length; at += 3) [triangles[at + 1], triangles[at + 2]] = [triangles[at + 2], triangles[at + 1]];
      }
      const material = primitive.material === undefined ? undefined : document.materials?.[primitive.material];
      const factor = material?.pbrMetallicRoughness?.baseColorFactor || [0.8, 0.8, 0.8, 1];
      const normalTransform = normalMatrix(world);
      const normals = primitive.attributes.NORMAL === undefined
        ? undefined
        : readAccessor(document, bin, primitive.attributes.NORMAL).flatMap(normal => {
          const [x, y, z] = transformNormal(normalTransform, normal);
          return [x, -z, y];
        });
      const texCoords = new Map<number, number[]>();
      Object.entries(primitive.attributes).forEach(([attribute, accessor]) => {
        const set = /^TEXCOORD_(\d+)$/.exec(attribute);
        if (!set) return;
        const scale = normalizedScale(document.accessors?.[accessor]);
        texCoords.set(Number(set[1]), readAccessor(document, bin, accessor).flatMap(([u, v]) => [u * scale, 1 - v * scale]));
      });
      parts.push({
        name: usdName(mesh.name || node.name || 'Mesh', 'Mesh'),
        points: positions.flatMap(position => {
          const [x, y, z] = transformPoint(world, position);
          return [x, -z, y];
        }),
        normals: normals && normals.length === positions.length * 3 ? normals : undefined,
        texCoords,
        indices: triangles,
        color: [factor[0], factor[1], factor[2]],
        doubleSided: Boolean(material?.doubleSided),
        material: material ? primitive.material : undefined,
      });
    });
    (node.children || []).forEach(child => visit(child, world, depth + 1));
  };
  const scene = document.scenes?.[document.scene ?? 0];
  const roots = scene?.nodes || (document.nodes || []).map((_, index) => index);
  roots.forEach(root => visit(root, identityMatrix(), 0));
  if (parts.length === 0 || parts.every(part => part.indices.length === 0)) throw new Error('the model has no triangle meshes');
  skipped.forEach(reason => warnings.push(`${source}: ${reason} were left out`));

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  parts.forEach(part => {
    for (let at = 0; at < part.points.length; at += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        min[axis] = Math.min(min[axis], part.points[at + axis]);
        max[axis] = Math.max(max[axis], part.points[at + axis]);
      }
    }
  });
  const centre = min.map((low, axis) => (low + max[axis]) / 2);
  const extent = min.map((low, axis) => (max[axis] - low > 1e-9 ? max[axis] - low : 1));
  const normalize = (points: number[]): number[][] => {
    const result: number[][] = [];
    for (let at = 0; at < points.length; at += 3) {
      result.push([0, 1, 2].map(axis => (points[at + axis] - centre[axis]) / extent[axis]));
    }
    return result;
  };
  // Stretching points by 1 / extent stretches normals by extent.
  const stretchNormals = (normals: number[]): number[][] => {
    const result: number[][] = [];
    for (let at = 0; at < normals.length; at += 3) {
      result.push(unit([0, 1, 2].map(axis => normals[at + axis] * extent[axis])));
    }
    return result;
  };

  const textures = new TextureWriter(document, bin, textureFolder);
  const materialNames = new Map<number, string>();
  const materialLines: string[] = [];
  const usedMaterialNames = new Set<string>();
  parts.filter(part => part.indices.length > 0 && part.material !== undefined).forEach(part => {
    const index = part.material!;
    if (materialNames.has(index)) return;
    const material = document.materials![index];
    let name = usdName(material.name || `Material_${index}`, `Material_${index}`);
    for (let suffix = 1; usedMaterialNames.has(name); suffix += 1) name = `${usdName(material.name || 'Material', 'Material')}_${suffix}`;
    usedMaterialNames.add(name);
    materialNames.set(index, name);
    materialLines.push(...materialPrim(material, `/Asset/Materials/${name}`, name, textures));
  });
  warnings.push(...textures.warnings.map(reason => `${source}: ${reason}`));

  const lines = [
    '#usda 1.0',
    '(',
    '    defaultPrim = "Asset"',
    `    doc = ${JSON.stringify(`Converted by SpatialDSL Studio from ${source}; stretched to a 1 m box centred on the origin.`)}`,
    '    metersPerUnit = 1',
    '    upAxis = "Z"',
    ')',
    '',
    'def Xform "Asset" (',
    '    kind = "component"',
    ')',
    '{',
    '    custom string spatialDsl:pivot = "center"',
  ];
  const used = new Set<string>();
  parts.filter(part => part.indices.length > 0).forEach(part => {
    let name = part.name;
    for (let suffix = 1; used.has(name); suffix += 1) name = `${part.name}_${suffix}`;
    used.add(name);
    const points = normalize(part.points);
    const partMin = [0, 1, 2].map(axis => Math.min(...points.map(point => point[axis])));
    const partMax = [0, 1, 2].map(axis => Math.max(...points.map(point => point[axis])));
    const materialName = part.material === undefined ? undefined : materialNames.get(part.material);
    lines.push(
      '',
      ...(materialName
        ? [`    def Mesh "${name}" (`, '        prepend apiSchemas = ["MaterialBindingAPI"]', '    )']
        : [`    def Mesh "${name}"`]),
      '    {',
      `        uniform bool doubleSided = ${part.doubleSided ? 1 : 0}`,
      `        float3[] extent = [${tuple(partMin)}, ${tuple(partMax)}]`,
      `        int[] faceVertexCounts = [${new Array(part.indices.length / 3).fill(3).join(', ')}]`,
      `        int[] faceVertexIndices = [${part.indices.join(', ')}]`,
      ...(materialName ? [`        rel material:binding = </Asset/Materials/${materialName}>`] : []),
      ...(part.normals ? [`        normal3f[] normals = [${stretchNormals(part.normals).map(tuple).join(', ')}] (`, '            interpolation = "vertex"', '        )'] : []),
      `        point3f[] points = [${points.map(tuple).join(', ')}]`,
      `        color3f[] primvars:displayColor = [${tuple(part.color)}]`,
      ...Array.from(part.texCoords.entries())
        .filter(([set]) => textures.usesSet(set))
        .flatMap(([set, values]) => {
          const pairs: number[][] = [];
          for (let at = 0; at < values.length; at += 2) pairs.push([values[at], values[at + 1]]);
          return [`        texCoord2f[] primvars:${primvarName(set)} = [${pairs.map(tuple).join(', ')}] (`, '            interpolation = "vertex"', '        )'];
        }),
      '        uniform token subdivisionScheme = "none"',
      '    }',
    );
  });
  if (materialLines.length > 0) lines.push('', '    def Scope "Materials"', '    {', ...materialLines, '    }');
  lines.push('}', '');
  return { text: lines.join('\n'), warnings, files: textures.files() };
};

const primvarName = (set: number): string => (set === 0 ? 'st' : `st${set}`);

// Unsigned byte and short texture coordinates are normalized to 0..1.
const normalizedScale = (accessor: GltfAccessor | undefined): number => {
  if (!accessor?.normalized) return 1;
  return accessor.componentType === 5121 ? 1 / 255 : accessor.componentType === 5123 ? 1 / 65535 : 1;
};

/** Writes each texture image once, and records why any texture was left out. */
class TextureWriter {
  readonly warnings: string[] = [];
  private readonly images = new Map<number, TextureImage | null>();
  private readonly sets = new Set<number>();
  private readonly reasons = new Set<string>();

  constructor(private document: GltfDocument, private bin: Uint8Array | undefined, private folder: string) {}

  usesSet(set: number): boolean {
    return this.sets.has(set);
  }

  /** The image path and sampler of a texture, or undefined if it cannot be carried over. */
  texture(info: GltfTextureInfo | undefined): { path: string; set: number; wrapS: string; wrapT: string } | undefined {
    if (!info) return undefined;
    const texture = this.document.textures?.[info.index];
    if (info.extensions?.KHR_texture_transform) this.leaveOut('texture offsets, rotations and scales were left out');
    if (!texture) {
      this.leaveOut('textures that cannot be read were left out');
      return undefined;
    }
    if (texture.source === undefined) {
      this.leaveOut('textures in formats other than PNG and JPEG were left out');
      return undefined;
    }
    const image = this.image(texture.source);
    if (!image) return undefined;
    const sampler = texture.sampler === undefined ? undefined : this.document.samplers?.[texture.sampler];
    const set = info.texCoord || 0;
    this.sets.add(set);
    return {
      path: image.path,
      set,
      wrapS: WRAP_MODES[sampler?.wrapS ?? 10497] || 'repeat',
      wrapT: WRAP_MODES[sampler?.wrapT ?? 10497] || 'repeat',
    };
  }

  files(): ConvertedFile[] {
    return Array.from(this.images.values()).filter((image): image is TextureImage => Boolean(image));
  }

  private image(index: number): TextureImage | undefined {
    if (this.images.has(index)) return this.images.get(index) || undefined;
    let image: TextureImage | null = null;
    const source = this.document.images?.[index];
    let bytes: Uint8Array | undefined;
    if (source?.bufferView !== undefined) {
      const view = this.document.bufferViews?.[source.bufferView];
      if (view) {
        const data = bufferData(this.document, this.bin, view.buffer);
        bytes = data.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength);
      }
    } else if (source?.uri) {
      const match = /^data:[^,]*;base64,(.*)$/.exec(source.uri);
      if (match) bytes = base64Decode(match[1]);
      else this.leaveOut('textures stored outside the .glb file were left out');
    }
    const extension = bytes ? imageExtension(bytes) : undefined;
    if (bytes && extension) {
      image = { path: `${this.folder}/image_${index}.${extension}`, bytes: bytes.slice() };
    } else if (bytes) {
      this.leaveOut('textures in formats other than PNG and JPEG were left out');
    } else if (!source?.uri) {
      this.leaveOut('textures that cannot be read were left out');
    }
    this.images.set(index, image);
    return image || undefined;
  }

  leaveOut(reason: string): void {
    if (this.reasons.has(reason)) return;
    this.reasons.add(reason);
    this.warnings.push(reason);
  }
}

const materialPrim = (material: GltfMaterial, path: string, name: string, textures: TextureWriter): string[] => {
  const pbr = material.pbrMetallicRoughness || {};
  const base = pbr.baseColorFactor || [1, 1, 1, 1];
  const metallic = pbr.metallicFactor ?? 1;
  const roughness = pbr.roughnessFactor ?? 1;
  const emissive = material.emissiveFactor || [0, 0, 0];
  const alphaMode = material.alphaMode || 'OPAQUE';
  const inputs: string[] = [];
  const shaders: string[][] = [];
  const readers = new Set<number>();

  const textureShader = (
    shaderName: string,
    info: GltfTextureInfo | undefined,
    colorSpace: 'sRGB' | 'raw',
    scale: number[],
    bias?: number[],
  ): string | undefined => {
    const texture = textures.texture(info);
    if (!texture) return undefined;
    readers.add(texture.set);
    shaders.push([
      '',
      `            def Shader "${shaderName}"`,
      '            {',
      '                uniform token info:id = "UsdUVTexture"',
      `                asset inputs:file = @./${texture.path}@`,
      `                float2 inputs:st.connect = <${path}/${readerName(texture.set)}.outputs:result>`,
      `                token inputs:sourceColorSpace = "${colorSpace}"`,
      `                token inputs:wrapS = "${texture.wrapS}"`,
      `                token inputs:wrapT = "${texture.wrapT}"`,
      `                float4 inputs:scale = ${tuple(scale)}`,
      ...(bias ? [`                float4 inputs:bias = ${tuple(bias)}`] : []),
      '                float outputs:a',
      '                float outputs:b',
      '                float outputs:g',
      '                float outputs:r',
      '                float3 outputs:rgb',
      '            }',
    ]);
    return `${path}/${shaderName}`;
  };

  const baseColor = textureShader('BaseColorTexture', pbr.baseColorTexture, 'sRGB', base);
  inputs.push(`                color3f inputs:diffuseColor = ${tuple(base.slice(0, 3))}`);
  if (baseColor) inputs.push(`                color3f inputs:diffuseColor.connect = <${baseColor}.outputs:rgb>`);
  if (alphaMode !== 'OPAQUE') {
    inputs.push(`                float inputs:opacity = ${number(base[3] ?? 1)}`);
    if (baseColor) inputs.push(`                float inputs:opacity.connect = <${baseColor}.outputs:a>`);
    if (alphaMode === 'MASK') inputs.push(`                float inputs:opacityThreshold = ${number(material.alphaCutoff ?? 0.5)}`);
  }
  const metallicRoughness = textureShader('MetallicRoughnessTexture', pbr.metallicRoughnessTexture, 'raw', [1, roughness, metallic, 1]);
  inputs.push(`                float inputs:metallic = ${number(metallic)}`);
  if (metallicRoughness) inputs.push(`                float inputs:metallic.connect = <${metallicRoughness}.outputs:b>`);
  inputs.push(`                float inputs:roughness = ${number(roughness)}`);
  if (metallicRoughness) inputs.push(`                float inputs:roughness.connect = <${metallicRoughness}.outputs:g>`);
  const emissiveTexture = textureShader('EmissiveTexture', material.emissiveTexture, 'sRGB', [...emissive, 1]);
  if (emissiveTexture || emissive.some(value => value > 0)) inputs.push(`                color3f inputs:emissiveColor = ${tuple(emissive)}`);
  if (emissiveTexture) inputs.push(`                color3f inputs:emissiveColor.connect = <${emissiveTexture}.outputs:rgb>`);
  // UsdPreviewSurface reads 8-bit normal maps only with this fixed scale and bias, so it has no normal strength.
  const normalScale = material.normalTexture?.scale ?? 1;
  if (material.normalTexture && Math.abs(normalScale - 1) > 1e-6) textures.leaveOut('surface bump textures (normal maps) with a strength other than 1 were left out');
  const normal = Math.abs(normalScale - 1) > 1e-6
    ? undefined
    : textureShader('NormalTexture', material.normalTexture, 'raw', [2, 2, 2, 1], [-1, -1, -1, 0]);
  if (normal) inputs.push(`                normal3f inputs:normal.connect = <${normal}.outputs:rgb>`);
  const strength = material.occlusionTexture?.strength ?? 1;
  const occlusion = textureShader('OcclusionTexture', material.occlusionTexture, 'raw', [strength, strength, strength, 1], [1 - strength, 1 - strength, 1 - strength, 0]);
  if (occlusion) inputs.push(`                float inputs:occlusion.connect = <${occlusion}.outputs:r>`);

  return [
    '',
    `        def Material "${name}"`,
    '        {',
    `            token outputs:surface.connect = <${path}/Surface.outputs:surface>`,
    '',
    '            def Shader "Surface"',
    '            {',
    '                uniform token info:id = "UsdPreviewSurface"',
    ...inputs,
    '                token outputs:surface',
    '            }',
    ...Array.from(readers).sort().flatMap(set => [
      '',
      `            def Shader "${readerName(set)}"`,
      '            {',
      '                uniform token info:id = "UsdPrimvarReader_float2"',
      `                string inputs:varname = "${primvarName(set)}"`,
      '                float2 outputs:result',
      '            }',
    ]),
    ...shaders.flat(),
    '        }',
  ];
};

const readerName = (set: number): string => `TexCoordReader${set}`;
