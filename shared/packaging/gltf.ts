import { concatBytes, utf8Encode } from './bytes';
import { resolveAssetPath } from './paths';
import { ComposedPrim, ComposedStage, findPrim } from './usd-stage';
import { Matrix4, axisRotationMatrix, decomposeTrs, identityMatrix, localTransform, multiplyMatrices, propertyValueAt, scaleMatrix, transformSampleTimes } from './usd-xform';
import { UsdValue } from './usda';

type Shape = 'cube' | 'sphere' | 'cylinder' | 'cone';

interface Geometry {
  positions: number[];
  normals: number[];
  indices: number[];
  texCoords?: Record<string, number[]>;
}

interface TextureInfo { index: number; texCoord?: number }

interface SurfaceTexture {
  path: string;
  channel: string;
  texCoord: number;
  wrapS: number;
  wrapT: number;
  scale: number[];
  bias: number[];
}

interface MaterialFactors {
  baseColor: [number, number, number, number];
  metallic: number;
  roughness: number;
  emissive: [number, number, number];
  doubleSided: boolean;
  baseColorTexture?: TextureInfo;
  metallicRoughnessTexture?: TextureInfo;
  emissiveTexture?: TextureInfo;
  normalTexture?: TextureInfo;
  occlusionTexture?: TextureInfo & { strength?: number };
  alphaCutoff?: number;
  alphaBlend?: boolean;
}

interface GltfNode {
  name: string;
  mesh?: number;
  children?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}

const SHAPES: Record<string, Shape> = { Cube: 'cube', Sphere: 'sphere', Cylinder: 'cylinder', Cone: 'cone' };
const UNSUPPORTED_GPRIMS = ['Capsule', 'Plane', 'Points', 'BasisCurves', 'NurbsCurves', 'NurbsPatch', 'PointInstancer'];
const NOT_RENDERED = ['Material', 'Shader', 'NodeGraph', 'GeomSubset'];
const SEGMENTS = 24;
const DEFAULT_COLOR: [number, number, number] = [0.5, 0.5, 0.5];

const boxGeometry = (): Geometry => {
  const geometry: Geometry = { positions: [], normals: [], indices: [] };
  const faces: Array<[number[], number[], number[]]> = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
    [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
  ];
  faces.forEach(([normal, u, v]) => {
    const base = geometry.positions.length / 3;
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b]) => {
      for (let axis = 0; axis < 3; axis += 1) {
        geometry.positions.push(0.5 * (normal[axis] + a * u[axis] + b * v[axis]));
      }
      geometry.normals.push(...normal);
    });
    geometry.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  return geometry;
};

const sphereGeometry = (): Geometry => {
  const geometry: Geometry = { positions: [], normals: [], indices: [] };
  const rings = SEGMENTS / 2;
  for (let ring = 0; ring <= rings; ring += 1) {
    const theta = (ring * Math.PI) / rings;
    for (let segment = 0; segment <= SEGMENTS; segment += 1) {
      const phi = (segment * 2 * Math.PI) / SEGMENTS;
      const point = [Math.sin(theta) * Math.cos(phi), Math.sin(theta) * Math.sin(phi), Math.cos(theta)];
      geometry.positions.push(...point);
      geometry.normals.push(...point);
    }
  }
  for (let ring = 0; ring < rings; ring += 1) {
    for (let segment = 0; segment < SEGMENTS; segment += 1) {
      const a = ring * (SEGMENTS + 1) + segment;
      const b = a + SEGMENTS + 1;
      if (ring > 0) geometry.indices.push(a, b, a + 1);
      if (ring < rings - 1) geometry.indices.push(a + 1, b, b + 1);
    }
  }
  return geometry;
};

/** A unit-radius, unit-height cylinder or cone along +Z, centred on the origin. */
const lathedGeometry = (topRadius: number): Geometry => {
  const geometry: Geometry = { positions: [], normals: [], indices: [] };
  const slope = 1 - topRadius;
  const sideLength = Math.hypot(1, slope);
  for (let segment = 0; segment <= SEGMENTS; segment += 1) {
    const angle = (segment * 2 * Math.PI) / SEGMENTS;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const normal = [cos / sideLength, sin / sideLength, slope / sideLength];
    geometry.positions.push(cos, sin, -0.5, cos * topRadius, sin * topRadius, 0.5);
    geometry.normals.push(...normal, ...normal);
  }
  for (let segment = 0; segment < SEGMENTS; segment += 1) {
    const a = segment * 2;
    geometry.indices.push(a, a + 2, a + 1);
    if (topRadius > 0) geometry.indices.push(a + 1, a + 2, a + 3);
  }
  const caps: Array<[number, number]> = topRadius > 0 ? [[-0.5, 1], [0.5, topRadius]] : [[-0.5, 1]];
  caps.forEach(([z, radius]) => {
    const centre = geometry.positions.length / 3;
    const direction = z < 0 ? -1 : 1;
    geometry.positions.push(0, 0, z);
    geometry.normals.push(0, 0, direction);
    for (let segment = 0; segment < SEGMENTS; segment += 1) {
      const angle = (segment * 2 * Math.PI) / SEGMENTS;
      geometry.positions.push(Math.cos(angle) * radius, Math.sin(angle) * radius, z);
      geometry.normals.push(0, 0, direction);
    }
    for (let segment = 0; segment < SEGMENTS; segment += 1) {
      const a = centre + 1 + segment;
      const b = centre + 1 + ((segment + 1) % SEGMENTS);
      if (direction > 0) geometry.indices.push(centre, a, b);
      else geometry.indices.push(centre, b, a);
    }
  });
  return geometry;
};

const GEOMETRY: Record<Shape, () => Geometry> = {
  cube: boxGeometry,
  sphere: sphereGeometry,
  cylinder: () => lathedGeometry(1),
  cone: () => lathedGeometry(0),
};

const cross = (a: number[], b: number[]): number[] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: number[], b: number[]): number => a.reduce((sum, entry, index) => sum + entry * b[index], 0);

const textureCoordinates = (prim: ComposedPrim, pointCount: number, cornerCount: number) => (
  Object.values(prim.properties).flatMap(property => {
    const { name, typeName, interpolation } = property;
    if (!name.startsWith('primvars:') || !['texCoord2f[]', 'float2[]'].includes(typeName)) return [];
    const values = propertyValueAt(property);
    if (!Array.isArray(values) || !values.length) return [];
    const indices = propertyValueAt(prim.properties[`${name}:indices`]);
    const indexed = Array.isArray(indices);
    const count = indexed ? indices.length : values.length;
    const mode = interpolation || (count === pointCount ? 'vertex' : count === cornerCount ? 'faceVarying' : 'constant');
    return [{
      name: name.slice('primvars:'.length),
      read: (point: UsdValue, corner: number, face: number): number[] | undefined => {
        const slot = mode === 'faceVarying' ? corner : mode === 'uniform' ? face
          : mode === 'vertex' || mode === 'varying' ? point : 0;
        if (typeof slot !== 'number') return undefined;
        const index = indexed ? indices[slot] : slot;
        const uv = typeof index === 'number' ? values[index] : undefined;
        if (!Array.isArray(uv) || typeof uv[0] !== 'number' || typeof uv[1] !== 'number') return undefined;
        return [uv[0], 1 - uv[1]];
      },
    }];
  })
);

/** A polygon mesh as flat-shaded triangles: each face is split into a fan and keeps its own normal. */
const polygonGeometry = (prim: ComposedPrim): Geometry => {
  const value = (name: string) => propertyValueAt(prim.properties[name]);
  const points = value('points');
  const counts = value('faceVertexCounts');
  const faceIndices = value('faceVertexIndices');
  if (!Array.isArray(points) || !Array.isArray(counts) || !Array.isArray(faceIndices)) {
    throw new Error(`${prim.path} is a Mesh without points, faceVertexCounts and faceVertexIndices`);
  }
  const point = (index: UsdValue): number[] => {
    const found = typeof index === 'number' ? points[index] : undefined;
    if (!Array.isArray(found) || found.length < 3 || !found.every(item => typeof item === 'number')) {
      throw new Error(`${prim.path} has a face that names a point it does not have`);
    }
    return found as number[];
  };
  const leftHanded = value('orientation') === 'leftHanded';
  const geometry: Geometry = { positions: [], normals: [], indices: [] };
  const uvSets = textureCoordinates(prim, points.length, faceIndices.length).map(set => ({ ...set, values: [] as number[] }));
  let offset = 0;
  counts.forEach((count, faceIndex) => {
    const faceStart = offset;
    offset += Number(count);
    const face = faceIndices.slice(faceStart, offset);
    for (let corner = 1; corner + 1 < face.length; corner += 1) {
      const corners = leftHanded ? [0, corner + 1, corner] : [0, corner, corner + 1];
      const triangle = corners.map(index => point(face[index]));
      const normal = cross(triangle[1].map((item, axis) => item - triangle[0][axis]), triangle[2].map((item, axis) => item - triangle[0][axis]));
      const length = Math.hypot(...normal) || 1;
      const base = geometry.positions.length / 3;
      triangle.forEach((vertex, index) => {
        geometry.positions.push(...vertex.slice(0, 3));
        geometry.normals.push(...normal.map(item => item / length));
        const faceCorner = corners[index];
        uvSets.forEach(set => {
          const uv = set.read(face[faceCorner], faceStart + faceCorner, faceIndex);
          if (uv) set.values.push(...uv);
        });
      });
      geometry.indices.push(base, base + 1, base + 2);
    }
  });
  if (offset !== faceIndices.length) throw new Error(`${prim.path} has faceVertexCounts that do not add up to its faceVertexIndices`);
  if (uvSets.length) {
    geometry.texCoords = Object.fromEntries(uvSets
      .filter(set => set.values.length === geometry.positions.length / 3 * 2)
      .map(set => [set.name, set.values]));
  }
  return geometry;
};

function vertexTangents(geometry: Geometry, uv: number[]): number[] {
  const tangents: number[] = [];
  for (let a = 0; a < geometry.positions.length / 3; a += 3) {
    const normal = geometry.normals.slice(a * 3, a * 3 + 3);
    const edge = (vertex: number) => geometry.positions.slice(vertex * 3, vertex * 3 + 3)
      .map((value, axis) => value - geometry.positions[a * 3 + axis]);
    const ab = edge(a + 1), ac = edge(a + 2);
    const [u1, v1, u2, v2] = uv.slice((a + 1) * 2, (a + 3) * 2).map((value, index) => value - uv[a * 2 + index % 2]);
    const determinant = u1 * v2 - u2 * v1;
    const tangent = Math.abs(determinant) > 1e-12
      ? ab.map((value, axis) => (v2 * value - v1 * ac[axis]) / determinant)
      : cross(normal, Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
    const bitangent = ac.map((value, axis) => u1 * value - u2 * ab[axis]);
    const length = Math.hypot(...tangent) || 1;
    const unit = tangent.map(value => value / length);
    const sign = dot(cross(normal, unit), bitangent) * determinant < 0 ? -1 : 1;
    tangents.push(...unit, sign, ...unit, sign, ...unit, sign);
  }
  return tangents;
}

const wrapMode = (value: UsdValue | undefined): number => (
  value === 'clamp' ? 33071 : value === 'mirror' ? 33648 : 10497
);

const vector4 = (value: UsdValue | undefined, fallback: number[]): number[] => (
  Array.isArray(value) && value.length === 4 && value.every(item => typeof item === 'number') ? value as number[] : fallback
);

function surfaceTexture(stage: ComposedStage, shader: ComposedPrim, input: string, uvSets: string[]): SurfaceTexture | undefined {
  const connected = shader.properties[`inputs:${input}`]?.targets?.[0];
  if (!connected || !uvSets.length) return undefined;
  const [path, channel] = connected.split('.');
  const texture = findPrim(stage, path);
  if (!texture || propertyValueAt(texture.properties['info:id']) !== 'UsdUVTexture') return undefined;
  const file = texture.properties['inputs:file'];
  const asset = propertyValueAt(file);
  if (!asset || typeof asset !== 'object' || Array.isArray(asset) || asset.kind !== 'asset') return undefined;
  const readerPath = texture.properties['inputs:st']?.targets?.[0]?.split('.')[0];
  const reader = readerPath ? findPrim(stage, readerPath) : undefined;
  const varname = propertyValueAt(reader?.properties['inputs:varname']);
  const texCoord = uvSets.indexOf(typeof varname === 'string' ? varname : 'st');
  if (texCoord < 0) return undefined;
  const property = (name: string) => propertyValueAt(texture.properties[`inputs:${name}`]);
  return {
    path: resolveAssetPath(file.sourceLayer || stage.rootLayer.path, asset.asset),
    channel, texCoord, wrapS: wrapMode(property('wrapS')), wrapT: wrapMode(property('wrapT')),
    scale: vector4(property('scale'), [1, 1, 1, 1]), bias: vector4(property('bias'), [0, 0, 0, 0]),
  };
}

const sameTexture = (first: SurfaceTexture, second: SurfaceTexture): boolean => (
  first.path === second.path && first.texCoord === second.texCoord && first.wrapS === second.wrapS && first.wrapT === second.wrapT
);

const numberOr = (value: UsdValue | undefined, fallback: number): number => (
  typeof value === 'number' && Number.isFinite(value) ? value : fallback
);

const colorOf = (value: UsdValue | undefined): [number, number, number] | undefined => {
  const flat = Array.isArray(value) ? value.flat(2) : [];
  return flat.length >= 3 && flat.slice(0, 3).every(item => typeof item === 'number')
    ? flat.slice(0, 3) as [number, number, number]
    : undefined;
};

const shapeMatrix = (prim: ComposedPrim, shape: Shape): Matrix4 => {
  const value = (name: string) => propertyValueAt(prim.properties[name]);
  if (shape === 'cube') {
    const size = numberOr(value('size'), 2);
    return scaleMatrix(size, size, size);
  }
  if (shape === 'sphere') {
    const radius = numberOr(value('radius'), 1);
    return scaleMatrix(radius, radius, radius);
  }
  const radius = numberOr(value('radius'), 1);
  const height = numberOr(value('height'), 2);
  const axis = value('axis');
  const orient = axis === 'X' ? axisRotationMatrix('Y', 90) : axis === 'Y' ? axisRotationMatrix('X', -90) : identityMatrix();
  return multiplyMatrices(orient, scaleMatrix(radius, radius, height));
};

const trsFields = (matrix: Matrix4, context: string): Partial<GltfNode> => {
  const trs = decomposeTrs(matrix);
  if (!trs) throw new Error(`${context} has a skewed transform, which glTF cannot store`);
  const near = (values: number[], target: number[]) => values.every((item, index) => Math.abs(item - target[index]) < 1e-12);
  return {
    ...(near(trs.translation, [0, 0, 0]) ? {} : { translation: trs.translation }),
    ...(near(trs.rotation, [0, 0, 0, 1]) ? {} : { rotation: trs.rotation }),
    ...(near(trs.scale, [1, 1, 1]) ? {} : { scale: trs.scale }),
  };
};

const metadataString = (value: UsdValue | undefined, key: string): string | undefined => {
  if (value && typeof value === 'object' && !Array.isArray(value) && value.kind === 'dict') {
    const entry = value.entries[key];
    return typeof entry === 'string' ? entry : undefined;
  }
  return undefined;
};

/**
 * Converts a composed stage of simple shapes and polygon meshes into binary
 * glTF. The prim tree becomes the node tree, each USD shape a node with a
 * shared unit mesh, each polygon mesh a node with its own triangles, and
 * UsdPreviewSurface or display colours become glTF materials. A Z-up stage is
 * turned to glTF's Y-up at the root.
 */
export const stageToGlb = (
  stage: ComposedStage, generator: string, packageFiles: ReadonlyMap<string, Uint8Array> = new Map()
): Uint8Array => {
  const nodes: GltfNode[] = [];
  const meshes: Array<{ name: string; primitives: Array<{ attributes: Record<string, number>; indices: number; material: number }> }> = [];
  const materials: Array<Record<string, unknown>> = [];
  const accessors: Array<Record<string, unknown>> = [];
  const bufferViews: Array<Record<string, unknown>> = [];
  const images: Array<{ bufferView: number; mimeType: 'image/png' | 'image/jpeg' }> = [];
  const textures: Array<{ source: number; sampler: number }> = [];
  const samplers: Array<{ wrapS: number; wrapT: number }> = [];
  const binary: Uint8Array[] = [];
  let binaryLength = 0;
  const materialIndex = new Map<string, number>();
  const meshIndex = new Map<string, number>();
  const imageIndex = new Map<string, number>();
  const samplerIndex = new Map<string, number>();
  const textureIndex = new Map<string, number>();
  const geometryAccessors = new Map<string, { attributes: Record<string, number>; indices: number }>();

  const addView = (bytes: Uint8Array, target?: number): number => {
    const padding = (4 - (binaryLength % 4)) % 4;
    if (padding) {
      binary.push(new Uint8Array(padding));
      binaryLength += padding;
    }
    bufferViews.push({ buffer: 0, byteOffset: binaryLength, byteLength: bytes.length, ...(target ? { target } : {}) });
    binary.push(bytes);
    binaryLength += bytes.length;
    return bufferViews.length - 1;
  };

  const textureFor = (map: SurfaceTexture | undefined): TextureInfo | undefined => {
    if (!map) return undefined;
    const bytes = packageFiles.get(map.path);
    if (!bytes) return undefined;
    const mimeType = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 ? 'image/png'
      : bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg' : undefined;
    if (!mimeType) return undefined;
    let source = imageIndex.get(map.path);
    if (source === undefined) {
      source = images.length;
      imageIndex.set(map.path, source);
      images.push({ bufferView: addView(bytes), mimeType });
    }
    const samplerKey = `${map.wrapS}:${map.wrapT}`;
    let sampler = samplerIndex.get(samplerKey);
    if (sampler === undefined) {
      sampler = samplers.length;
      samplerIndex.set(samplerKey, sampler);
      samplers.push({ wrapS: map.wrapS, wrapT: map.wrapT });
    }
    const key = `${source}:${sampler}`;
    let index = textureIndex.get(key);
    if (index === undefined) {
      index = textures.length;
      textureIndex.set(key, index);
      textures.push({ source, sampler });
    }
    return { index, ...(map.texCoord > 0 ? { texCoord: map.texCoord } : {}) };
  };

  const accessorsFor = (key: string, build: () => Geometry, tangentSet?: number) => {
    let found = geometryAccessors.get(key);
    if (!found) {
      const geometry = build();
      const positions = Float32Array.from(geometry.positions);
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      positions.forEach((value, index) => {
        const axis = index % 3;
        min[axis] = Math.min(min[axis], value);
        max[axis] = Math.max(max[axis], value);
      });
      const vertexCount = positions.length / 3;
      accessors.push({ bufferView: addView(new Uint8Array(positions.buffer), 34962), componentType: 5126, count: vertexCount, type: 'VEC3', min, max });
      const position = accessors.length - 1;
      accessors.push({ bufferView: addView(new Uint8Array(Float32Array.from(geometry.normals).buffer), 34962), componentType: 5126, count: vertexCount, type: 'VEC3' });
      const normal = accessors.length - 1;
      const attributes: Record<string, number> = { POSITION: position, NORMAL: normal };
      const uvSets = Object.values(geometry.texCoords || {});
      uvSets.forEach((uv, index) => {
        const data = Float32Array.from(uv);
        attributes[`TEXCOORD_${index}`] = accessors.length;
        accessors.push({ bufferView: addView(new Uint8Array(data.buffer), 34962), componentType: 5126, count: vertexCount, type: 'VEC2' });
      });
      if (tangentSet !== undefined) {
        const data = Float32Array.from(vertexTangents(geometry, uvSets[tangentSet]));
        attributes.TANGENT = accessors.length;
        accessors.push({ bufferView: addView(new Uint8Array(data.buffer), 34962), componentType: 5126, count: vertexCount, type: 'VEC4' });
      }
      const wide = vertexCount > 0xffff;
      const indexBytes = new Uint8Array((wide ? Uint32Array : Uint16Array).from(geometry.indices).buffer);
      accessors.push({ bufferView: addView(indexBytes, 34963), componentType: wide ? 5125 : 5123, count: geometry.indices.length, type: 'SCALAR' });
      found = { attributes, indices: accessors.length - 1 };
      geometryAccessors.set(key, found);
    }
    return found;
  };

  const materialFor = (factors: MaterialFactors): number => {
    const round = (value: number) => Math.round(value * 1e6) / 1e6;
    const pbr = {
      baseColorFactor: factors.baseColor.map(round),
      metallicFactor: round(factors.metallic),
      roughnessFactor: round(factors.roughness),
      ...(factors.baseColorTexture ? { baseColorTexture: factors.baseColorTexture } : {}),
      ...(factors.metallicRoughnessTexture ? { metallicRoughnessTexture: factors.metallicRoughnessTexture } : {}),
    };
    const emissive = factors.emissive.map(round);
    const material: Record<string, unknown> = {
      pbrMetallicRoughness: pbr,
      ...(emissive.some(value => value > 0) ? { emissiveFactor: emissive } : {}),
      ...(factors.alphaCutoff !== undefined ? { alphaMode: 'MASK', alphaCutoff: factors.alphaCutoff }
        : factors.alphaBlend || factors.baseColor[3] < 1 ? { alphaMode: 'BLEND' } : {}),
      ...(factors.normalTexture ? { normalTexture: factors.normalTexture } : {}),
      ...(factors.occlusionTexture ? { occlusionTexture: factors.occlusionTexture } : {}),
      ...(factors.emissiveTexture ? { emissiveTexture: factors.emissiveTexture } : {}),
      ...(factors.doubleSided ? { doubleSided: true } : {}),
    };
    const key = JSON.stringify(material);
    let index = materialIndex.get(key);
    if (index === undefined) {
      index = materials.length;
      materials.push({ name: `Material${index}`, ...material });
      materialIndex.set(key, index);
    }
    return index;
  };

  const surfaceFactors = (prim: ComposedPrim, bindingPath: string | undefined, uvSets: string[]): MaterialFactors => {
    const display = colorOf(propertyValueAt(prim.properties['primvars:displayColor'])) || DEFAULT_COLOR;
    const doubleSided = propertyValueAt(prim.properties.doubleSided) === true;
    const fallback: MaterialFactors = { baseColor: [...display, 1], metallic: 0, roughness: 0.5, emissive: [0, 0, 0], doubleSided };
    const material = bindingPath ? findPrim(stage, bindingPath) : undefined;
    if (!material) return fallback;
    const surfaceTarget = material.properties['outputs:surface']?.targets?.[0];
    const shader = surfaceTarget
      ? findPrim(stage, surfaceTarget.split('.')[0])
      : material.children.find(child => propertyValueAt(child.properties['info:id']) === 'UsdPreviewSurface');
    if (!shader || propertyValueAt(shader.properties['info:id']) !== 'UsdPreviewSurface') return fallback;
    const input = (name: string) => propertyValueAt(shader.properties[`inputs:${name}`]);
    const map = (name: string) => surfaceTexture(stage, shader, name, uvSets);
    const base = map('diffuseColor');
    const opacity = map('opacity');
    const metallic = map('metallic');
    const roughness = map('roughness');
    const emission = map('emissiveColor');
    const normal = map('normal');
    const occlusion = map('occlusion');
    const baseColorTexture = base?.channel === 'outputs:rgb' ? textureFor(base) : undefined;
    const hasAlpha = !!(baseColorTexture && base && opacity?.channel === 'outputs:a' && sameTexture(base, opacity));
    const metallicRoughnessTexture = metallic?.channel === 'outputs:b' && roughness?.channel === 'outputs:g'
      && sameTexture(metallic, roughness) ? textureFor(metallic) : undefined;
    const emissiveTexture = emission?.channel === 'outputs:rgb' ? textureFor(emission) : undefined;
    const normalTexture = normal?.channel === 'outputs:rgb' ? textureFor(normal) : undefined;
    const strength = occlusion?.scale[0] ?? 1;
    const occlusionMap = occlusion?.channel === 'outputs:r' && Math.abs(occlusion.bias[0] + strength - 1) < 1e-6
      ? textureFor(occlusion) : undefined;
    const alphaCutoff = numberOr(input('opacityThreshold'), 0);
    const diffuse = colorOf(baseColorTexture ? base?.scale : input('diffuseColor')) || [0.18, 0.18, 0.18] as const;
    return {
      baseColor: [...diffuse, hasAlpha && opacity ? opacity.scale[3] : numberOr(input('opacity'), 1)],
      metallic: metallicRoughnessTexture && metallic ? metallic.scale[2] : numberOr(input('metallic'), 0),
      roughness: metallicRoughnessTexture && roughness ? roughness.scale[1] : numberOr(input('roughness'), 0.5),
      emissive: colorOf(emissiveTexture ? emission?.scale : input('emissiveColor')) || [0, 0, 0],
      doubleSided,
      baseColorTexture, metallicRoughnessTexture, emissiveTexture, normalTexture,
      occlusionTexture: occlusionMap ? { ...occlusionMap, ...(strength !== 1 ? { strength } : {}) } : undefined,
      alphaCutoff: alphaCutoff > 0 ? alphaCutoff : undefined,
      alphaBlend: hasAlpha,
    };
  };

  const meshFor = (geometryKey: string, build: () => Geometry, factors: MaterialFactors): number => {
    const material = materialFor(factors);
    const tangentSet = factors.normalTexture ? factors.normalTexture.texCoord || 0 : undefined;
    const key = `${geometryKey}:${material}`;
    let index = meshIndex.get(key);
    if (index === undefined) {
      const accessorKey = tangentSet === undefined ? geometryKey : `${geometryKey}:tangent:${tangentSet}`;
      const geometry = accessorsFor(accessorKey, build, tangentSet);
      index = meshes.length;
      meshes.push({
        name: `${geometryKey.startsWith('mesh:') ? 'mesh' : geometryKey}${material}`,
        primitives: [{ ...geometry, material }],
      });
      meshIndex.set(key, index);
    }
    return index;
  };

  const addNode = (node: GltfNode): number => {
    nodes.push(node);
    return nodes.length - 1;
  };

  const animated: Array<{ node: number; prim: ComposedPrim; times: number[] }> = [];

  const visit = (prim: ComposedPrim, inheritedBinding: string | undefined): number | undefined => {
    if (!prim.defined || prim.abstract) return undefined;
    const type = prim.typeName || '';
    if (NOT_RENDERED.includes(type)) return undefined;
    if (propertyValueAt(prim.properties.visibility) === 'invisible') return undefined;
    const purpose = propertyValueAt(prim.properties.purpose);
    if (purpose === 'guide' || purpose === 'proxy') return undefined;
    if (UNSUPPORTED_GPRIMS.includes(type)) {
      throw new Error(`${prim.path} is a ${type}; the glTF export reads Cube, Sphere, Cylinder, Cone and Mesh shapes`);
    }
    const binding = prim.properties['material:binding']?.targets?.[0] || inheritedBinding;
    const children = prim.children
      .map(child => visit(child, binding))
      .filter((index): index is number => index !== undefined);
    const local = localTransform(prim);
    const times = transformSampleTimes(prim);
    const withMotion = (node: number): number => {
      if (times.length > 1) animated.push({ node, prim, times });
      return node;
    };
    const shape = SHAPES[type];
    if (!shape && type !== 'Mesh') {
      if (children.length === 0) return undefined;
      return withMotion(addNode({ name: prim.name, ...trsFields(local, prim.path), children }));
    }
    let mesh: number;
    if (shape) {
      mesh = meshFor(shape, GEOMETRY[shape], surfaceFactors(prim, binding, []));
    } else {
      const geometry = polygonGeometry(prim);
      mesh = meshFor(`mesh:${JSON.stringify(geometry)}`, () => geometry, surfaceFactors(prim, binding, Object.keys(geometry.texCoords || {})));
    }
    const ownMatrix = shape ? shapeMatrix(prim, shape) : identityMatrix();
    const shaped = multiplyMatrices(local, ownMatrix);
    if (children.length === 0 && times.length <= 1 && decomposeTrs(shaped)) {
      return addNode({ name: prim.name, mesh, ...trsFields(shaped, prim.path) });
    }
    const shapeNode = addNode({ name: `${prim.name}_shape`, mesh, ...trsFields(ownMatrix, prim.path) });
    return withMotion(addNode({ name: prim.name, ...trsFields(local, prim.path), children: [shapeNode, ...children] }));
  };

  const addAnimation = (): Record<string, unknown> | undefined => {
    if (animated.length === 0) return undefined;
    const channels: Array<Record<string, unknown>> = [];
    const samplers: Array<Record<string, unknown>> = [];
    const inputs = new Map<string, number>();
    const floatAccessor = (values: number[], type: 'SCALAR' | 'VEC3' | 'VEC4', bounds = false): number => {
      const data = Float32Array.from(values);
      accessors.push({
        bufferView: addView(new Uint8Array(data.buffer)),
        componentType: 5126,
        count: values.length / { SCALAR: 1, VEC3: 3, VEC4: 4 }[type],
        type,
        ...(bounds ? { min: [Math.min(...Array.from(data))], max: [Math.max(...Array.from(data))] } : {}),
      });
      return accessors.length - 1;
    };
    animated.forEach(({ node, prim, times }) => {
      const key = times.join(',');
      let input = inputs.get(key);
      if (input === undefined) {
        input = floatAccessor(times.map(time => time / stage.timeCodesPerSecond), 'SCALAR', true);
        inputs.set(key, input);
      }
      const poses = times.map(time => {
        const trs = decomposeTrs(localTransform(prim, time));
        if (!trs) throw new Error(`${prim.path} has a skewed transform at time ${time}, which glTF cannot store`);
        return trs;
      });
      // Neighbouring rotations must lie in the same hemisphere for linear interpolation to take the short way.
      poses.forEach((pose, index) => {
        const previous = poses[index - 1]?.rotation;
        if (previous && pose.rotation.reduce((dot, value, axis) => dot + value * previous[axis], 0) < 0) {
          pose.rotation = pose.rotation.map(value => -value) as typeof pose.rotation;
        }
      });
      const tracks: Array<['translation' | 'rotation' | 'scale', number[][], 'VEC3' | 'VEC4']> = [
        ['translation', poses.map(pose => pose.translation), 'VEC3'],
        ['rotation', poses.map(pose => pose.rotation), 'VEC4'],
        ['scale', poses.map(pose => pose.scale), 'VEC3'],
      ];
      tracks.forEach(([path, values, type]) => {
        const varies = values.some(value => value.some((item, axis) => Math.abs(item - values[0][axis]) > 1e-9));
        if (path === 'scale' && !varies) return;
        samplers.push({ input, output: floatAccessor(values.flat(), type), interpolation: 'LINEAR' });
        channels.push({ sampler: samplers.length - 1, target: { node, path } });
      });
    });
    return { name: 'Recorded run', channels, samplers };
  };

  const roots = stage.prims.map(prim => visit(prim, undefined)).filter((index): index is number => index !== undefined);
  const animation = addAnimation();
  const zUpRotation = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
  const scale = stage.metersPerUnit;
  const stageRoot = addNode({
    name: 'Stage',
    children: roots,
    ...(stage.upAxis === 'Z' ? { rotation: zUpRotation } : {}),
    ...(scale !== 1 ? { scale: [scale, scale, scale] } : {}),
  });

  const copyright = Array.from(new Set(stage.layers
    .map(layer => metadataString(layer.metadata.customLayerData, 'copyright'))
    .filter((text): text is string => !!text))).join('\n\n');
  const json = {
    asset: { version: '2.0', generator, ...(copyright ? { copyright } : {}) },
    scene: 0,
    scenes: [{ name: stage.defaultPrim || 'Scene', nodes: [stageRoot] }],
    nodes,
    ...(meshes.length ? { meshes, materials } : {}),
    ...(textures.length ? { textures, images, samplers } : {}),
    ...(animation ? { animations: [animation] } : {}),
    ...(binaryLength ? { accessors, bufferViews, buffers: [{ byteLength: binaryLength }] } : {}),
  };

  const pad = (bytes: Uint8Array, fill: number): Uint8Array => {
    const padding = (4 - (bytes.length % 4)) % 4;
    return padding ? concatBytes([bytes, new Uint8Array(padding).fill(fill)]) : bytes;
  };
  const jsonChunk = pad(utf8Encode(JSON.stringify(json)), 0x20);
  const binChunk = pad(concatBytes(binary), 0);
  const header = new DataView(new ArrayBuffer(20));
  const total = 12 + 8 + jsonChunk.length + (binaryLength ? 8 + binChunk.length : 0);
  header.setUint32(0, 0x46546c67, true);
  header.setUint32(4, 2, true);
  header.setUint32(8, total, true);
  header.setUint32(12, jsonChunk.length, true);
  header.setUint32(16, 0x4e4f534a, true);
  const parts = [new Uint8Array(header.buffer), jsonChunk];
  if (binaryLength) {
    const binHeader = new DataView(new ArrayBuffer(8));
    binHeader.setUint32(0, binChunk.length, true);
    binHeader.setUint32(4, 0x004e4942, true);
    parts.push(new Uint8Array(binHeader.buffer), binChunk);
  }
  return concatBytes(parts);
};
