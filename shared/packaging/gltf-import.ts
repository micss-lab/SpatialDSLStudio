import { base64Decode, utf8Decode } from './bytes';
import { Matrix4, identityMatrix, multiplyMatrices } from './usd-xform';

export interface ConvertedModel {
  text: string;
  warnings: string[];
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

interface GltfDocument {
  scene?: number;
  scenes?: Array<{ nodes?: number[] }>;
  nodes?: GltfNode[];
  meshes?: Array<{ name?: string; primitives: GltfPrimitive[] }>;
  accessors?: GltfAccessor[];
  bufferViews?: GltfBufferView[];
  buffers?: Array<{ uri?: string; byteLength: number }>;
  materials?: Array<{ doubleSided?: boolean; pbrMetallicRoughness?: { baseColorFactor?: number[]; baseColorTexture?: unknown } }>;
  extensionsRequired?: string[];
}

interface MeshPart {
  name: string;
  points: number[];
  indices: number[];
  color: [number, number, number];
  doubleSided: boolean;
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

/**
 * Converts a binary glTF model, such as one uploaded as an element's 3D
 * appearance, to a text USD layer that a generated scene can reference.
 * Meshes are baked into one Z-up layer and stretched to a 1 m box centred
 * on the origin, so the scene can scale the asset to an element's size.
 * Only triangle meshes and base colours are carried over.
 */
export const glbToUsda = (bytes: Uint8Array, source: string): ConvertedModel => {
  const { json: document, bin } = parseGlb(bytes);
  const warnings: string[] = [];
  const unsupported = (document.extensionsRequired || []).filter(name => /compression/i.test(name));
  if (unsupported.length > 0) throw new Error(`compressed meshes (${unsupported.join(', ')}) cannot be converted`);

  const parts: MeshPart[] = [];
  const skipped = new Set<string>();
  let textured = false;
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
      if (material?.pbrMetallicRoughness?.baseColorTexture) textured = true;
      parts.push({
        name: usdName(mesh.name || node.name || 'Mesh', 'Mesh'),
        points: positions.flatMap(position => {
          const [x, y, z] = transformPoint(world, position);
          return [x, -z, y];
        }),
        indices: triangles,
        color: [factor[0], factor[1], factor[2]],
        doubleSided: Boolean(material?.doubleSided),
      });
    });
    (node.children || []).forEach(child => visit(child, world, depth + 1));
  };
  const scene = document.scenes?.[document.scene ?? 0];
  const roots = scene?.nodes || (document.nodes || []).map((_, index) => index);
  roots.forEach(root => visit(root, identityMatrix(), 0));
  if (parts.length === 0 || parts.every(part => part.indices.length === 0)) throw new Error('the model has no triangle meshes');
  skipped.forEach(reason => warnings.push(`${source}: ${reason} were left out`));
  if (textured) warnings.push(`${source}: textures were left out; each mesh keeps its base colour`);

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
    lines.push(
      '',
      `    def Mesh "${name}"`,
      '    {',
      `        uniform bool doubleSided = ${part.doubleSided ? 1 : 0}`,
      `        float3[] extent = [${tuple(partMin)}, ${tuple(partMax)}]`,
      `        int[] faceVertexCounts = [${new Array(part.indices.length / 3).fill(3).join(', ')}]`,
      `        int[] faceVertexIndices = [${part.indices.join(', ')}]`,
      `        point3f[] points = [${points.map(tuple).join(', ')}]`,
      `        color3f[] primvars:displayColor = [${tuple(part.color)}]`,
      '        uniform token subdivisionScheme = "none"',
      '    }',
    );
  });
  lines.push('}', '');
  return { text: lines.join('\n'), warnings };
};
