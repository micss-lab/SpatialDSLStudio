import fs from 'fs';
import path from 'path';
import { utf8Decode, utf8Encode } from '../../services/codegeneration/packaging/bytes';
import { glbToUsda } from '../../services/codegeneration/packaging/gltf-import';
import {
  AssetBindings,
  ASSET_MANIFEST_VERSION,
  SceneElementInput,
  bundleSceneAssets,
  classModelFileId,
  elementModelFileId,
  planSceneAssets,
  uploadedModelAssetPath,
  validateAssetBindings,
} from '../../services/codegeneration/packaging/scene-assets';
import omniverseProject from '../../examples/data/smart-warehouse-omniverse-project.json';

const libraryRoot = path.resolve(process.cwd(), '..', 'examples', 'omniverse-assets');
const readLibrary = async (relativePath: string) => {
  const file = path.join(libraryRoot, relativePath);
  return fs.existsSync(file) ? new Uint8Array(fs.readFileSync(file)) : undefined;
};

/** A binary glTF holding one red triangle, 2 m wide, lying in glTF's Y-up frame. */
const triangleGlb = (textured = false): Uint8Array => {
  const positions = new Float32Array([0, 0, 0, 2, 0, 0, 0, 1, 0]);
  const indices = new Uint16Array([0, 1, 2]);
  const bin = new Uint8Array(44);
  bin.set(new Uint8Array(positions.buffer), 0);
  bin.set(new Uint8Array(indices.buffer), 36);
  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Body', mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1], ...(textured && { baseColorTexture: { index: 0 } }) } }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [2, 1, 0] },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }],
    buffers: [{ byteLength: bin.length }],
  };
  let json = JSON.stringify(gltf);
  while (json.length % 4) json += ' ';
  const total = 12 + 8 + json.length + 8 + bin.length;
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, json.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  bytes.set(utf8Encode(json), 20);
  view.setUint32(20 + json.length, bin.length, true);
  view.setUint32(24 + json.length, 0x004e4942, true);
  bytes.set(bin, 28 + json.length);
  return bytes;
};

const element = (overrides: Partial<SceneElementInput>): SceneElementInput => ({
  id: overrides.name || 'e',
  name: 'Element',
  className: 'Thing',
  placed: true,
  attributes: {},
  ...overrides,
});

const exampleAssets = omniverseProject.assets as AssetBindings;

describe('validateAssetBindings', () => {
  it('accepts the 3D assets of the Smart Warehouse Omniverse configuration', () => {
    expect(validateAssetBindings(exampleAssets)).toEqual({ valid: true, errors: [] });
  });

  it('rejects physical values of the thing modelled, which belong to the model', () => {
    const result = validateAssetBindings({ version: 3, defaults: { MobileRobot: { asset: 'robot.usda', massKg: 3.1 } } });
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(['defaults.MobileRobot has unexpected property "massKg"']);
  });

  it('rejects paths that leave the asset folder and malformed fields', () => {
    const result = validateAssetBindings({
      defaults: { A: { asset: '../outside.usda' }, B: { asset: 'b.usda', scaleMode: 'stretch', wheelRadiusM: 0 } },
    });
    expect(result.errors).toEqual([
      'version must be an integer',
      'defaults.A.asset must be a path inside the asset folder, such as warehouse-kit/conveyor.usda',
      'defaults.B.scaleMode must be one of uniform, fit',
      'defaults.B.wheelRadiusM must be a positive number',
    ]);
  });

  it('rejects programs outside the asset folder', () => {
    const result = validateAssetBindings({ version: 3, defaults: {}, programs: ['warehouse_sim/nav.py', '../secrets.py'] });
    expect(result.errors).toEqual(['programs[1] must be a path inside the asset folder, such as warehouse_sim/warehouse_brain.py']);
  });
});

describe('uploaded 3D models', () => {
  it('reads an element appearance stored as JSON text or as an object', () => {
    expect(elementModelFileId({ style: { appearance: '{"modelFileId":"file-1"}' } })).toBe('file-1');
    expect(elementModelFileId({ presentation: { appearance: { modelFileId: 'file-2' } } })).toBe('file-2');
    expect(elementModelFileId({ style: { appearance: 'not json' } })).toBeUndefined();
  });

  it('inherits a class model from a superclass', () => {
    const classes = [
      { id: 'base', concreteSyntax: { three_d: { modelFileId: 'base-model' } } },
      { id: 'child', superTypes: ['base'] },
    ];
    expect(classModelFileId(classes, 'child')).toBe('base-model');
    expect(classModelFileId(classes, 'missing')).toBeUndefined();
  });

  it('keeps uploaded model paths inside the uploads folder', () => {
    expect(uploadedModelAssetPath('a/../b c')).toBe('uploads/a____b_c.usda');
  });
});

describe('planSceneAssets', () => {
  const bindings: AssetBindings = {
    version: 3,
    defaults: { Robot: { asset: 'kit/robot.usda', articulationAsset: 'kit/robot_drive.usda', wheelRadiusM: 0.057 } },
    overrides: { 'Special Robot': { asset: 'kit/special.usda', scaleMode: 'fit' } },
  };

  it('uses the element upload, then the element binding, then the class upload, then the class binding', () => {
    const plan = planSceneAssets(bindings, [
      element({ id: '1', name: 'Special Robot', className: 'Robot', modelFileId: 'special-upload', classModelFileId: 'robot-upload' }),
      element({ id: '2', name: 'Special Robot', className: 'Robot', classModelFileId: 'robot-upload' }),
      element({ id: '3', name: 'Robot A', className: 'Robot', classModelFileId: 'robot-upload' }),
      element({ id: '4', name: 'Cart A', className: 'Cart' }),
    ]);

    expect(['1', '2', '3', '4'].map(id => plan.assets.get(id)?.source)).toEqual(['element-upload', 'element', 'class-upload', 'none']);
    expect(plan.assets.get('1')).toEqual(expect.objectContaining({ found: true, fit: true, path: 'omniverse-assets/uploads/special-upload.usda' }));
    expect(plan.assets.get('2')).toEqual(expect.objectContaining({ found: true, fit: true, path: 'omniverse-assets/kit/special.usda' }));
    expect(plan.assets.get('3')).toEqual(expect.objectContaining({ fit: true, path: 'omniverse-assets/uploads/robot-upload.usda', modelFileId: 'robot-upload' }));
    expect(plan.uploads).toEqual({ 'uploads/special-upload.usda': 'special-upload', 'uploads/robot-upload.usda': 'robot-upload' });
  });

  it('lets an uploaded model replace the configuration binding of its class', () => {
    const plan = planSceneAssets(bindings, [
      element({ id: '1', name: 'Robot A', className: 'Robot', classModelFileId: 'robot-upload' }),
      element({ id: '2', name: 'Robot B', className: 'Robot', modelFileId: 'robot-b-upload' }),
    ]);

    expect(plan.manifest).toEqual({
      version: ASSET_MANIFEST_VERSION,
      defaults: { Robot: expect.objectContaining({ asset: 'uploads/robot-upload.usda', scaleMode: 'fit' }) },
      overrides: { 'Robot B': expect.objectContaining({ asset: 'uploads/robot-b-upload.usda' }) },
    });
    expect(plan.manifest.defaults.Robot.articulationAsset).toBeUndefined();
  });

  it('keeps the configuration binding of a class without an uploaded model', () => {
    const plan = planSceneAssets(bindings, [element({ id: '1', name: 'Robot A', className: 'Robot' })]);

    expect(plan.assets.get('1')).toEqual(expect.objectContaining({
      source: 'class',
      fit: false,
      path: 'omniverse-assets/kit/robot.usda',
      articulationPath: 'omniverse-assets/kit/robot_drive.usda',
    }));
    expect(plan.manifest.defaults).toEqual({ Robot: bindings.defaults.Robot });
    expect(plan.warnings).toEqual([]);
  });

  it('reports the asset of every class with placed elements and of every element with its own', () => {
    const plan = planSceneAssets(bindings, [
      element({ id: '1', name: 'Special Robot', className: 'Robot' }),
      element({ id: '2', name: 'Robot A', className: 'Robot' }),
      element({ id: '3', name: 'Cart A', className: 'Cart', modelFileId: 'cart-a' }),
      element({ id: '4', name: 'Cart B', className: 'Cart', classModelFileId: 'cart' }),
      element({ id: '5', name: 'Pallet', className: 'Pallet' }),
      element({ id: '6', name: 'Order', className: 'Task', placed: false }),
    ]);

    expect(plan.choices).toEqual([
      { name: 'Cart', className: 'Cart', element: false, source: 'class-upload', asset: 'uploads/cart.usda' },
      { name: 'Cart A', className: 'Cart', element: true, source: 'element-upload', asset: 'uploads/cart-a.usda' },
      { name: 'Pallet', className: 'Pallet', element: false, source: 'none' },
      { name: 'Robot', className: 'Robot', element: false, source: 'class', asset: 'kit/robot.usda' },
      { name: 'Special Robot', className: 'Robot', element: true, source: 'element', asset: 'kit/special.usda' },
    ]);
  });

  it('warns when an upload replaces an asset with wheel joints', () => {
    const jointed: AssetBindings = {
      version: 3,
      defaults: { Robot: { asset: 'kit/robot.usda', leftWheelJoint: 'Drive/Left', rightWheelJoint: 'Drive/Right' } },
    };
    const plan = planSceneAssets(jointed, [
      element({ id: '1', name: 'Robot A', className: 'Robot', classModelFileId: 'robot-upload' }),
      element({ id: '2', name: 'Robot B', className: 'Robot', classModelFileId: 'robot-upload' }),
      element({ id: '3', name: 'Robot C', className: 'Robot', modelFileId: 'robot-c' }),
    ]);

    expect(plan.warnings).toEqual([
      'Robot: the uploaded 3D model replaces kit/robot.usda, which has wheel joints, so --articulation cannot drive Robot.',
      'Robot C: the uploaded 3D model replaces kit/robot.usda, which has wheel joints, so --articulation cannot drive Robot C.',
    ]);
  });

  it('draws placed elements without an asset as boxes and says so once per class', () => {
    const plan = planSceneAssets(bindings, [
      element({ id: '1', name: 'Pallet 1', className: 'Pallet' }),
      element({ id: '2', name: 'Pallet 2', className: 'Pallet' }),
      element({ id: '3', name: 'Order', className: 'Task', placed: false }),
    ]);

    expect(plan.assets.get('1')).toEqual({ found: false, fit: true, source: 'none' });
    expect(plan.warnings).toEqual([
      'Pallet has no 3D asset in this configuration and no uploaded 3D model, so 2 elements are drawn as boxes.',
    ]);
  });

  it('warns when the model and the asset disagree on wheel geometry', () => {
    const plan = planSceneAssets(bindings, [
      element({ id: '1', name: 'Robot A', className: 'Robot', attributes: { WheelRadiusMm: 57.3 } }),
      element({ id: '2', name: 'Robot B', className: 'Robot', attributes: { WheelRadiusMm: 80 } }),
    ]);

    expect(plan.warnings).toEqual([
      "Robot B: the model's wheel radius is 80 mm but its 3D asset kit/robot.usda is built for 57 mm.",
    ]);
  });

  it('gives no warnings for a configuration without 3D assets', () => {
    const plan = planSceneAssets(undefined, [element({ id: '1', name: 'Pallet', className: 'Pallet' })]);
    expect(plan.warnings).toEqual([]);
    expect(plan.manifest).toEqual({ version: ASSET_MANIFEST_VERSION, defaults: {}, overrides: {} });
  });
});

describe('bundleSceneAssets', () => {
  it('collects the files the layers and the manifest refer to, and every file those refer to', async () => {
    const plan = planSceneAssets(exampleAssets, [
      element({ id: '1', name: 'Robot', className: 'MobileRobot' }),
      element({ id: '2', name: 'Rack', className: 'StorageRack' }),
    ]);
    const { files, warnings } = await bundleSceneAssets({
      plan,
      generatedFiles: {
        'scene.usda': '#usda 1.0\ndef Xform "Rack" (\n    prepend references = @omniverse-assets/warehouse-kit/storage_rack.usda@\n)\n{\n}\n',
      },
      readModelLibraryFile: readLibrary,
    });

    expect(warnings).toEqual([]);
    expect(files.map(file => file.path)).toEqual([
      'omniverse-assets/nvidia-f1tenth-amr/f1tenth_amr.usda',
      'omniverse-assets/nvidia-f1tenth-amr/f1tenth_amr_articulation.usda',
      'omniverse-assets/nvidia-f1tenth-amr/f1tenth_amr_collision.usda',
      'omniverse-assets/nvidia-f1tenth-amr/layers/articulation.usda',
      'omniverse-assets/nvidia-f1tenth-amr/layers/collision.usda',
      'omniverse-assets/nvidia-f1tenth-amr/layers/materials.usda',
      'omniverse-assets/nvidia-f1tenth-amr/layers/visual.usda',
      'omniverse-assets/warehouse-kit/storage_rack.usda',
      'omniverse-assets/warehouse_sim/README.md',
      'omniverse-assets/warehouse_sim/layout.py',
      'omniverse-assets/warehouse_sim/nav.py',
      'omniverse-assets/warehouse_sim/observe.py',
      'omniverse-assets/warehouse_sim/run_standin_sim.py',
      'omniverse-assets/warehouse_sim/run_warehouse_sim.py',
      'omniverse-assets/warehouse_sim/warehouse_brain.py',
    ]);
  });

  it('converts uploaded models and reports files it cannot find', async () => {
    const plan = planSceneAssets(
      { version: 3, defaults: { Gone: { asset: 'kit/gone.usda' } } },
      [element({ id: '1', name: 'Cart', className: 'Cart', modelFileId: 'cart' }), element({ id: '2', name: 'G', className: 'Gone' })],
    );
    const { files, warnings } = await bundleSceneAssets({
      plan,
      generatedFiles: {},
      readModelLibraryFile: readLibrary,
      readUploadedModel: async fileId => (fileId === 'cart' ? { bytes: triangleGlb(), filename: 'cart.glb' } : undefined),
    });

    expect(files.map(file => file.path)).toEqual(['omniverse-assets/uploads/cart.usda']);
    expect(utf8Decode(files[0].bytes)).toContain('def Xform "Asset"');
    expect(warnings).toEqual([`Studio's 3D model library has no kit/gone.usda (named in omniverse-assets/asset-manifest.json).`]);
  });

  it('names an uploaded model in warnings by its file name and the classes and elements it belongs to', async () => {
    const plan = planSceneAssets(undefined, [
      element({ id: '1', name: 'Cart #1', className: 'Cart', modelFileId: '5f0c9a', classModelFileId: '9b2e41' }),
      element({ id: '2', name: 'Cart #2', className: 'Cart', classModelFileId: '9b2e41' }),
      element({ id: '3', name: 'Cart #3', className: 'Cart', modelFileId: '5f0c9a', classModelFileId: '9b2e41' }),
    ]);
    const { warnings } = await bundleSceneAssets({
      plan,
      generatedFiles: {},
      readModelLibraryFile: readLibrary,
      readUploadedModel: async fileId => (fileId === '5f0c9a'
        ? { bytes: triangleGlb(true), filename: 'cart.glb' }
        : { bytes: new Uint8Array(24), filename: 'broken.glb' }),
    });

    expect(plan.uploadOwners).toEqual({ '5f0c9a': ['Cart #1', 'Cart #3'], '9b2e41': ['class Cart'] });
    expect(warnings).toEqual([
      expect.stringMatching(/^The uploaded 3D model broken\.glb of class Cart could not be converted: /),
      'The uploaded 3D model cart.glb of Cart #1 and Cart #3: textures were left out; each mesh keeps its base colour',
    ]);
  });
});

describe('glbToUsda', () => {
  it('writes a Z-up mesh fitted to a 1 m box around the origin, with the material colour', () => {
    const { text, warnings } = glbToUsda(triangleGlb(), 'test');

    expect(warnings).toEqual([]);
    expect(text).toContain('def Xform "Asset" (');
    expect(text).toContain('def Mesh "Body"');
    expect(text).toContain('int[] faceVertexCounts = [3]');
    expect(text).toContain('color3f[] primvars:displayColor = [(1, 0, 0)]');
    // glTF +Y (up) becomes USD +Z; the flat triangle keeps zero depth.
    expect(text).toContain('point3f[] points = [(-0.5, 0, -0.5), (0.5, 0, -0.5), (-0.5, 0, 0.5)]');
  });

  it('refuses a file that is not binary glTF', () => {
    expect(() => glbToUsda(new Uint8Array(24), 'test')).toThrow();
  });
});
