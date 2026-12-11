import fs from 'fs';
import path from 'path';
import { CodeGenerationTemplate, Metamodel, Model } from '../../../../shared/types';
import { base64Decode, utf8Decode, utf8Encode } from '../../../../shared/packaging/bytes';
import { packScene } from '../../../../shared/packaging/ar-package';
import { readUsdz, USDZ_ALIGNMENT, writeUsdz } from '../../../../shared/packaging/usdz';
import { codeGenerationEngine } from '../../services/pipeline/code-generation.engine';
import { ModelLibraryService } from '../../services/model-library.service';

const repoRoot = path.resolve(__dirname, '../../../..');
const libraryRoot = path.join(repoRoot, 'examples/omniverse-assets');
const readJson = (relativePath: string): any => JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));
const metamodel = readJson('frontend/src/examples/data/smart-warehouse-metamodel.json') as Metamodel;
const warehouse = readJson('frontend/src/examples/data/smart-warehouse-model.json') as Model;
const arProject = readJson('examples/codegen-projects/smart-warehouse-ar-project.json');
const arTemplates = arProject.templates as CodeGenerationTemplate[];
const omniverseProject = readJson('examples/codegen-projects/smart-warehouse-omniverse-project.json');

// The validator ships without type declarations.
const { validateBytes } = require('gltf-validator') as {
  validateBytes(data: Uint8Array): Promise<{ issues: { numErrors: number; numWarnings: number; messages: unknown[] } }>;
};

interface GltfJson {
  asset: { copyright?: string };
  scenes: Array<{ nodes: number[] }>;
  nodes: Array<{ name: string; mesh?: number; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }>;
  meshes: Array<{ primitives: Array<{ attributes: { POSITION: number } }> }>;
  accessors: Array<{ min?: number[]; max?: number[] }>;
}

it('writes each supported texture slot and flips indexed USD texture coordinates', async () => {
  const texture = (name: string, set: string, scale: string, bias = '0, 0, 0, 0') => `
        def Shader "${name}" {
            uniform token info:id = "UsdUVTexture"
            asset inputs:file = @./omniverse-assets/textures/colour.png@
            float4 inputs:scale = (${scale})
            float4 inputs:bias = (${bias})
            float2 inputs:st.connect = </Scene/Paint/${set}.outputs:result>
        }`;
  const reader = (name: string) => `
        def Shader "${name}" {
            uniform token info:id = "UsdPrimvarReader_float2"
            string inputs:varname = "${name}"
        }`;
  const png = base64Decode('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGP4kMd1AoQZYAwAUIoIwfsTsE4AAAAASUVORK5CYII=');
  const [file] = await packScene({
    rootFilename: 'test.usda',
    formats: ['glb'],
    generatedFiles: {},
    readModelLibraryFile: async name => name === 'textures/colour.png' ? png : undefined,
    rootText: `#usda 1.0
def Xform "Scene" {
    def Material "Paint" {
        token outputs:surface.connect = </Scene/Paint/Surface.outputs:surface>
        def Shader "Surface" {
            uniform token info:id = "UsdPreviewSurface"
            color3f inputs:diffuseColor.connect = </Scene/Paint/Colour.outputs:rgb>
            float inputs:opacity.connect = </Scene/Paint/Colour.outputs:a>
            float inputs:metallic.connect = </Scene/Paint/Metal.outputs:b>
            float inputs:roughness.connect = </Scene/Paint/Metal.outputs:g>
            color3f inputs:emissiveColor.connect = </Scene/Paint/Colour.outputs:rgb>
            normal3f inputs:normal.connect = </Scene/Paint/Normal.outputs:rgb>
            float inputs:occlusion.connect = </Scene/Paint/Occlusion.outputs:r>
        }
        ${reader('st')}
        ${reader('st1')}
        ${texture('Colour', 'st', '1, 0.75, 0.5, 1')}
        ${texture('Metal', 'st', '1, 0.4, 0.6, 1')}
        ${texture('Normal', 'st1', '2, 2, 2, 1', '-1, -1, -1, 0')}
        ${texture('Occlusion', 'st', '0.5, 0.5, 0.5, 1', '0.5, 0.5, 0.5, 0')}
    }
    def Mesh "Triangle" {
        rel material:binding = </Scene/Paint>
        point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]
        int[] faceVertexCounts = [3]
        int[] faceVertexIndices = [0, 1, 2]
        texCoord2f[] primvars:st = [(0.5, 0.25), (1, 0.25), (0, 0.75)] (interpolation = "faceVarying")
        int[] primvars:st:indices = [2, 1, 0]
        texCoord2f[] primvars:st1 = [(0, 0), (1, 0), (0, 1)] (interpolation = "vertex")
    }
}`,
  });
  const glb = Buffer.from(file.bytes);
  const jsonEnd = 20 + glb.readUInt32LE(12);
  const scene = JSON.parse(glb.toString('utf8', 20, jsonEnd));
  expect(scene.materials[0]).toMatchObject({
    alphaMode: 'BLEND',
    pbrMetallicRoughness: {
      baseColorFactor: [1, 0.75, 0.5, 1], baseColorTexture: { index: 0 },
      metallicFactor: 0.6, roughnessFactor: 0.4, metallicRoughnessTexture: { index: 0 },
    },
    emissiveFactor: [1, 0.75, 0.5], emissiveTexture: { index: 0 },
    normalTexture: { index: 0, texCoord: 1 }, occlusionTexture: { index: 0, strength: 0.5 },
  });
  const { TEXCOORD_0, TEXCOORD_1, TANGENT } = scene.meshes[0].primitives[0].attributes;
  expect([TEXCOORD_1, TANGENT]).toEqual([expect.any(Number), expect.any(Number)]);
  const uv = scene.bufferViews[scene.accessors[TEXCOORD_0].bufferView];
  const start = jsonEnd + 8 + uv.byteOffset;
  expect(Array.from({ length: 6 }, (_, index) => glb.readFloatLE(start + index * 4))).toEqual([
    0, 0.25, 1, 0.75, 0.5, 0.75,
  ]);
  expect((await validateBytes(glb)).issues).toEqual(expect.objectContaining({ numErrors: 0, numWarnings: 0 }));
});

const readGlb = (bytes: Uint8Array): GltfJson => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(view.getUint32(0, true)).toBe(0x46546c67);
  expect(view.getUint32(8, true)).toBe(bytes.length);
  const jsonLength = view.getUint32(12, true);
  return JSON.parse(utf8Decode(bytes.subarray(20, 20 + jsonLength)));
};

type Matrix = number[];
const multiply = (a: Matrix, b: Matrix): Matrix => Array.from({ length: 16 }, (_, index) => {
  const col = Math.floor(index / 4);
  const row = index % 4;
  return [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + row] * b[col * 4 + k], 0);
});
const trsMatrix = (node: GltfJson['nodes'][number]): Matrix => {
  const [x, y, z, w] = node.rotation || [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale || [1, 1, 1];
  const [tx, ty, tz] = node.translation || [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
};

/** Mesh node count and world bounds of a glTF scene, from accessor bounds. */
const sceneBounds = (gltf: GltfJson) => {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let meshNodes = 0;
  const visit = (index: number, parent: Matrix) => {
    const node = gltf.nodes[index];
    const world = multiply(parent, trsMatrix(node));
    if (node.mesh !== undefined) {
      meshNodes += 1;
      const accessor = gltf.accessors[gltf.meshes[node.mesh].primitives[0].attributes.POSITION];
      for (let corner = 0; corner < 8; corner += 1) {
        const local = [0, 1, 2].map(axis => (corner >> axis) & 1 ? accessor.max![axis] : accessor.min![axis]);
        [0, 1, 2].forEach(axis => {
          const value = world[axis] * local[0] + world[4 + axis] * local[1] + world[8 + axis] * local[2] + world[12 + axis];
          min[axis] = Math.min(min[axis], value);
          max[axis] = Math.max(max[axis], value);
        });
      }
    }
    (node.children || []).forEach(child => visit(child, world));
  };
  gltf.scenes[0].nodes.forEach(index => visit(index, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
  return { meshNodes, size: [0, 1, 2].map(axis => max[axis] - min[axis]) };
};

/** Every file a layer names, followed through layers, read straight from the repository. */
const referencedClosure = (generated: Record<string, string>, root: string): string[] => {
  const found = new Set<string>([root]);
  const queue = [root];
  while (queue.length) {
    const current = queue.shift()!;
    const text = generated[current] ?? fs.readFileSync(path.join(libraryRoot, current.replace(/^omniverse-assets\//, '')), 'utf8');
    for (const match of text.matchAll(/@([^@\s]+)@/g)) {
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(current), match[1]));
      if (!found.has(resolved)) {
        found.add(resolved);
        queue.push(resolved);
      }
    }
  }
  return [...found];
};

const generateAr = () => codeGenerationEngine.generate(warehouse, metamodel, arTemplates, { assets: arProject.assets });

describe('usdz writer', () => {
  const entries = [
    { path: 'scene.usda', data: utf8Encode('#usda 1.0\n') },
    { path: 'textures/a.png', data: new Uint8Array(37).fill(7) },
    { path: 'models/long-directory-name/part.usda', data: utf8Encode('#usda 1.0\ndef Xform "Part" {}\n') },
  ];

  it('stores every file uncompressed on a 64-byte boundary, root layer first', () => {
    const bytes = writeUsdz(entries);
    const stored = readUsdz(bytes);

    expect(stored.map(entry => entry.path)).toEqual(entries.map(entry => entry.path));
    stored.forEach((entry, index) => {
      expect(entry.dataOffset % USDZ_ALIGNMENT).toBe(0);
      expect(entry.data).toEqual(entries[index].data);
    });
    expect(writeUsdz(entries)).toEqual(bytes);
  });

  it('refuses files a .usdz may not hold and a non-USD first file', () => {
    expect(() => writeUsdz([...entries, { path: 'notes.txt', data: new Uint8Array(1) }])).toThrow('cannot go in a .usdz');
    expect(() => writeUsdz([entries[1], entries[0]])).toThrow('must be a USD layer');
    expect(() => writeUsdz([entries[0], entries[0]])).toThrow('twice');
  });
});

describe('Smart Warehouse AR generation', () => {
  it('writes the layers, the AR scene, and both packed files', async () => {
    const files = await generateAr();

    expect(files.slice(0, 5).map(file => [file.filename, file.kind || 'text'])).toEqual([
      ['warehouse_layout.usda', 'text'],
      ['warehouse_assets.usda', 'text'],
      ['warehouse_ar.usda', 'text'],
      ['warehouse_ar.usdz', 'packed'],
      ['warehouse_ar.glb', 'packed'],
    ]);
    expect(files.slice(5).every(file => file.filename.startsWith('omniverse-assets/'))).toBe(true);
    const omniverse = await codeGenerationEngine.generate(
      warehouse, metamodel, omniverseProject.templates, { assets: omniverseProject.assets }
    );
    ['warehouse_layout.usda', 'warehouse_assets.usda'].forEach(name => {
      expect(files.find(file => file.filename === name)!.content).toBe(omniverse.find(file => file.filename === name)!.content);
    });
    expect(files.find(file => file.filename === 'warehouse_ar.usda')!.content)
      .toContain('double3 xformOp:scale = (0.01, 0.01, 0.01)');
  });

  it('packs exactly the files the layers point to, aligned, without the physics layer', async () => {
    const files = await generateAr();
    const text = Object.fromEntries(files.filter(file => !file.kind).map(file => [file.filename, file.content]));
    const usdz = files.find(file => file.filename === 'warehouse_ar.usdz')!;
    const stored = readUsdz(base64Decode(usdz.content));
    const expected = referencedClosure(text, 'warehouse_ar.usda');

    expect(stored.map(entry => entry.path)).toEqual(usdz.entries);
    expect([...stored.map(entry => entry.path)].sort()).toEqual([...expected].sort());
    expect(stored[0].path).toBe('warehouse_ar.usda');
    expect(stored.some(entry => entry.path.includes('physics'))).toBe(false);
    expect(stored.some(entry => entry.path === 'omniverse-assets/nvidia-f1tenth-amr/layers/visual.usda')).toBe(true);
    stored.forEach(entry => expect(entry.dataOffset % USDZ_ALIGNMENT).toBe(0));
  });

  it('converts the scene to a valid glTF file at desk size with the robot licence', async () => {
    const files = await generateAr();
    const glb = base64Decode(files.find(file => file.filename === 'warehouse_ar.glb')!.content);
    const report = await validateBytes(glb);
    const gltf = readGlb(glb);
    const { meshNodes, size } = sceneBounds(gltf);

    expect(report.issues).toEqual(expect.objectContaining({ numErrors: 0, numWarnings: 0 }));
    // One node per visible shape: what RealityKit counts as model parts in the .usdz.
    expect(meshNodes).toBe(154);
    expect(size[0]).toBeCloseTo(0.8, 4);
    expect(size[1]).toBeCloseTo(0.0586, 4);
    expect(size[2]).toBeCloseTo(0.6, 4);
    expect(gltf.asset.copyright).toContain('Copyright (c) 2024 NVIDIA CORPORATION & AFFILIATES');
  });

  it('applies the template scale setting and stays deterministic', async () => {
    const life = arTemplates.map(template => (
      template.packages ? { ...template, settings: { scale: '0.02' } } : template
    ));
    const [first, second] = await Promise.all([generateAr(), generateAr()]);
    const lifeSized = await codeGenerationEngine.generate(warehouse, metamodel, life, { assets: arProject.assets });
    const { size } = sceneBounds(readGlb(base64Decode(lifeSized.find(file => file.filename === 'warehouse_ar.glb')!.content)));

    expect(first.map(file => file.contentHash)).toEqual(second.map(file => file.contentHash));
    expect(size[0]).toBeCloseTo(1.6, 4);
  });

  it('names the template and the missing file when the library lacks a referenced model', async () => {
    const assets = {
      ...arProject.assets,
      defaults: { ...arProject.assets.defaults, Dock: { asset: 'warehouse-kit/missing.usda', scaleMode: 'fit' } },
    };

    await expect(codeGenerationEngine.generate(warehouse, metamodel, arTemplates, { assets })).rejects.toMatchObject({
      statusCode: 422,
      message: expect.stringContaining("Generate AR Scene: warehouse_ar.usda: Studio's 3D model library has no omniverse-assets/warehouse-kit/missing.usda"),
    });
  });
});

describe('packScene', () => {
  const read = async (relativePath: string) => (await new ModelLibraryService(libraryRoot).read(relativePath))?.data;

  it('refuses references outside the package and files nobody provides', async () => {
    const pack = (rootText: string) => packScene({
      rootFilename: 'scene.usda', rootText, formats: ['usdz'], generatedFiles: {}, readModelLibraryFile: read,
    });

    await expect(pack('#usda 1.0\n(\n    subLayers = [@../secret.usda@]\n)\n')).rejects.toThrow('outside the package');
    await expect(pack('#usda 1.0\n(\n    subLayers = [@/etc/passwd@]\n)\n')).rejects.toThrow('only relative asset paths');
    await expect(pack('#usda 1.0\n(\n    subLayers = [@./other.usda@]\n)\n')).rejects.toThrow('which this generator does not write');
  });

  it('refuses USD features the glTF export cannot read instead of dropping them', async () => {
    const pack = (body: string) => packScene({
      rootFilename: 'scene.usda',
      rootText: `#usda 1.0\n(\n    defaultPrim = "World"\n    upAxis = "Z"\n)\n\n${body}\n`,
      formats: ['glb'],
      generatedFiles: { 'heavy.usda': '#usda 1.0\n(\n    defaultPrim = "Heavy"\n)\n\ndef Xform "Heavy"\n{\n}\n' },
      readModelLibraryFile: read,
    });

    await expect(pack('def Xform "World"\n{\n    def Capsule "Body"\n    {\n    }\n}')).rejects.toThrow('/World/Body is a Capsule');
    await expect(pack('def Xform "World"\n{\n    def Mesh "Body"\n    {\n    }\n}')).rejects.toThrow('/World/Body is a Mesh without points');
    await expect(pack('def Xform "World" (\n    payload = @./heavy.usda@\n)\n{\n}')).rejects.toThrow('uses payload');
  });
});

describe('ModelLibraryService', () => {
  const library = new ModelLibraryService(libraryRoot);

  it('reads model and image files inside the kits', async () => {
    const file = await library.read('warehouse-kit/dock.usda');
    expect(file?.mediaType).toBe('text/plain; charset=utf-8');
    expect(utf8Decode(file!.data)).toContain('#usda 1.0');
  });

  it('reads the warehouse simulation programs', async () => {
    const file = await library.read('warehouse_sim/nav.py');
    expect(file?.mediaType).toBe('text/x-python; charset=utf-8');
    expect(utf8Decode(file!.data)).toContain('class OccupancyGrid');
  });

  it.each([
    '../backend/.env',
    'warehouse-kit/../../backend/.env',
    'warehouse_sim/warehouse_layout.json',
    'nvidia-f1tenth-amr/LICENSE',
    'warehouse-kit/.hidden.usda',
    'warehouse-kit/missing.usda',
    '',
  ])('refuses %j', async relativePath => {
    expect(await library.read(relativePath)).toBeUndefined();
  });
});
