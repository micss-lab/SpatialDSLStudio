import fs from 'fs';
import path from 'path';
import { CodeGenerationTemplate, Metamodel, Model } from '../../../../shared/types';
import { base64Decode, utf8Decode, utf8Encode } from '../../../../shared/packaging/bytes';
import { AssetBindings } from '../../../../shared/packaging/scene-assets';
import { usdAssetPaths } from '../../../../shared/packaging/usda';
import { resolveAssetPath } from '../../../../shared/packaging/paths';
import { codeGenerationEngine } from '../../services/pipeline/code-generation.engine';

const repoRoot = path.resolve(__dirname, '../../../..');
const readJson = (relativePath: string): any => JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));
const metamodel = readJson('frontend/src/examples/data/smart-warehouse-metamodel.json') as Metamodel;
const warehouse = readJson('frontend/src/examples/data/smart-warehouse-model.json') as Model;
const project = readJson('examples/codegen-projects/smart-warehouse-omniverse-project.json');
const templates = project.templates as CodeGenerationTemplate[];
const assets = project.assets as AssetBindings;

// The validator ships without type declarations.
const { validateBytes } = require('gltf-validator') as {
  validateBytes(data: Uint8Array): Promise<{ issues: { numErrors: number; numWarnings: number } }>;
};

/** A binary glTF holding one triangle. */
const triangleGlb = (): Uint8Array => {
  const bin = new Uint8Array(44);
  bin.set(new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer), 0);
  bin.set(new Uint8Array(new Uint16Array([0, 1, 2]).buffer), 36);
  let json = JSON.stringify({
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }],
    buffers: [{ byteLength: 44 }],
  });
  while (json.length % 4) json += ' ';
  const bytes = new Uint8Array(28 + json.length + bin.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, bytes.length, true);
  view.setUint32(12, json.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  bytes.set(utf8Encode(json), 20);
  view.setUint32(20 + json.length, bin.length, true);
  view.setUint32(24 + json.length, 0x004e4942, true);
  bytes.set(bin, 28 + json.length);
  return bytes;
};

const FORKLIFT_CLASS = '10000000-0000-4000-8000-0000000001f1';
const PALLET_CLASS = '10000000-0000-4000-8000-0000000001f2';

/** The warehouse with two new placed classes: one with an uploaded 3D model, one without. */
const extendedWarehouse = (): { model: Model; metamodel: Metamodel } => {
  const extendedMetamodel = JSON.parse(JSON.stringify(metamodel)) as Metamodel;
  const fixedEquipment = extendedMetamodel.classes.find(metaClass => metaClass.name === 'FixedEquipment')!;
  extendedMetamodel.classes.push(
    { ...fixedEquipment, id: FORKLIFT_CLASS, name: 'Forklift', abstract: false, superTypes: [fixedEquipment.id], attributes: [], references: [],
      concreteSyntax: { three_d: { modelFileId: 'forklift-model' } } } as any,
    { ...fixedEquipment, id: PALLET_CLASS, name: 'Pallet', abstract: false, superTypes: [fixedEquipment.id], attributes: [], references: [] } as any,
  );
  const placed = (id: string, modelElementId: string, name: string, x: number) => ({
    id, modelElementId, style: { name }, references: {},
    placement: { position: { x, y: 2000, z: 0 }, rotationZ: 0, size: { extentXMm: 1200, extentYMm: 800, extentZMm: 1500 } },
  });
  const model = JSON.parse(JSON.stringify(warehouse)) as Model;
  model.elements.push(
    placed('30000000-0000-4000-8000-000000000001', FORKLIFT_CLASS, 'Forklift One', 3000) as any,
    placed('30000000-0000-4000-8000-000000000002', PALLET_CLASS, 'Pallet One', 6000) as any,
  );
  return { model, metamodel: extendedMetamodel };
};

/** Asset paths in the generated USD layers that point at no file of the run. */
const unresolvedPaths = (files: Array<{ filename: string; content: string }>): string[] => {
  const names = new Set(files.map(file => file.filename));
  return files.filter(file => file.filename.endsWith('.usda')).flatMap(file => (
    usdAssetPaths(file.content, file.filename)
      .filter(assetPath => !names.has(resolveAssetPath(file.filename, assetPath)))
      .map(assetPath => `${file.filename} -> ${assetPath}`)
  ));
};

const classId = (name: string): string => metamodel.classes.find(metaClass => metaClass.name === name)!.id;

const generateTexturedAr = () => {
  const { model, metamodel: extendedMetamodel } = extendedWarehouse();
  const ar = readJson('examples/codegen-projects/smart-warehouse-ar-project.json');
  const conveyor = new Uint8Array(fs.readFileSync(path.join(repoRoot, 'frontend/public/models/conveyor_2.glb')));
  return codeGenerationEngine.generate(model, extendedMetamodel, ar.templates, {
    assets: ar.assets,
    readUploadedModel: async () => ({ bytes: conveyor, filename: 'conveyor_2.glb' }),
  });
};

describe('Self-contained Omniverse bundles', () => {
  it('bundles every asset the layers refer to, plus the asset manifest', async () => {
    const run = await codeGenerationEngine.generateRun(warehouse, metamodel, templates, { assets });
    const files = new Map(run.files.map(file => [file.filename, file]));

    expect(run.warnings).toEqual([]);
    expect(JSON.parse(files.get('omniverse-assets/asset-manifest.json')!.content)).toEqual(
      expect.objectContaining({ version: 3, defaults: expect.objectContaining({ MobileRobot: assets.defaults.MobileRobot }) })
    );
    expect(unresolvedPaths(run.files)).toEqual([]);
    run.files.filter(file => file.filename.startsWith('omniverse-assets/')).forEach(file => expect(file.contentHash).toBeTruthy());
  });

  it('carries the example of an own robot brain beside the generated files', async () => {
    const { files } = await codeGenerationEngine.generateRun(warehouse, metamodel, templates, { assets, ownFiles: project.files });

    expect(files.filter(file => file.own)).toEqual([expect.objectContaining({
      filename: 'my_brain.py', content: fs.readFileSync(path.join(repoRoot, 'examples/own-brain/my_brain.py'), 'utf8'),
    })]);
  });

  it('carries the robot brain and the Isaac Sim bridge as text, unchanged', async () => {
    const run = await codeGenerationEngine.generateRun(warehouse, metamodel, templates, { assets });
    const files = new Map(run.files.map(file => [file.filename, file]));

    assets.programs!.forEach(program => {
      const file = files.get(`omniverse-assets/${program}`);
      expect(file).toEqual(expect.objectContaining({
        content: fs.readFileSync(path.join(repoRoot, 'examples/omniverse-assets', program), 'utf8'),
      }));
      expect(file!.kind).toBeUndefined();
    });
    expect(JSON.parse(files.get('omniverse-assets/asset-manifest.json')!.content).programs).toEqual(assets.programs);
  });

  it('carries every module of the asset folder that a carried program imports', () => {
    const imported = assets.programs!.filter(program => program.endsWith('.py')).flatMap(program => {
      const source = fs.readFileSync(path.join(repoRoot, 'examples/omniverse-assets', program), 'utf8');
      return [...source.matchAll(/^(?:from|import) (\w+)/gm)]
        .map(([, module]) => path.posix.join(path.posix.dirname(program), `${module}.py`))
        .filter(module => fs.existsSync(path.join(repoRoot, 'examples/omniverse-assets', module)));
    });
    expect(imported.length).toBeGreaterThan(0);
    imported.forEach(module => expect(assets.programs).toContain(module));
  });

  it('draws a new class with an uploaded 3D model from that model, with no template change', async () => {
    const { model, metamodel: extendedMetamodel } = extendedWarehouse();
    const readUploadedModel = jest.fn(async (fileId: string) => (fileId === 'forklift-model' ? { bytes: triangleGlb() } : undefined));

    const run = await codeGenerationEngine.generateRun(model, extendedMetamodel, templates, { assets, readUploadedModel });
    const files = new Map(run.files.map(file => [file.filename, file.content]));

    expect(readUploadedModel).toHaveBeenCalledWith('forklift-model');
    expect(files.get('warehouse_layout.usda')).toContain('def Xform "Forklift"');
    expect(files.get('warehouse_assets.usda')).toContain('prepend references = @omniverse-assets/uploads/forklift-model.usda@');
    expect(files.get('omniverse-assets/uploads/forklift-model.usda')).toContain('def Xform "Asset"');
    expect(JSON.parse(files.get('omniverse-assets/asset-manifest.json')!).defaults.Forklift.asset).toBe('uploads/forklift-model.usda');
    expect(files.get('generate_warehouse_usd.py')).toContain('"class_name": "Forklift"');

    expect(files.get('warehouse_assets.usda')).toMatch(/over "Pallet_One_0"\s*\{\s*def Cube "PlaceholderBox"/);
    expect(run.warnings).toEqual([
      'Pallet has no 3D asset in this configuration and no uploaded 3D model, so Pallet One is drawn as a box.',
    ]);
  });

  it('packs an uploaded model into the AR files', async () => {
    const { model, metamodel: extendedMetamodel } = extendedWarehouse();
    const ar = readJson('examples/codegen-projects/smart-warehouse-ar-project.json');

    const files = await codeGenerationEngine.generate(model, extendedMetamodel, ar.templates, {
      assets: ar.assets,
      readUploadedModel: async () => ({ bytes: triangleGlb() }),
    });

    expect(files.find(file => file.filename === 'warehouse_ar.usdz')!.entries).toContain('omniverse-assets/uploads/forklift-model.usda');
    const glb = base64Decode(files.find(file => file.filename === 'warehouse_ar.glb')!.content);
    expect((await validateBytes(glb)).issues).toEqual(expect.objectContaining({ numErrors: 0, numWarnings: 0 }));
  });

  it('packs the textures of an uploaded model into the AR scene for iPhone', async () => {
    const files = await generateTexturedAr();
    expect(files.find(file => file.filename === 'warehouse_ar.usdz')!.entries).toEqual(expect.arrayContaining([
      'omniverse-assets/uploads/forklift-model.usda',
      'omniverse-assets/uploads/forklift-model/image_2.png',
      'omniverse-assets/uploads/forklift-model/image_3.png',
    ]));
  });

  it('packs the textures of an uploaded model into the AR scene for Android', async () => {
    const files = await generateTexturedAr();
    const glb = base64Decode(files.find(file => file.filename === 'warehouse_ar.glb')!.content);
    const jsonLength = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true);
    const scene = JSON.parse(utf8Decode(glb.subarray(20, 20 + jsonLength)));
    expect(scene.images).toEqual(expect.arrayContaining([
      expect.objectContaining({ mimeType: 'image/png', bufferView: expect.any(Number) }),
    ]));
    expect(scene.images).toHaveLength(2);
    expect(scene.textures).toHaveLength(2);
    expect(scene.materials).toContainEqual(expect.objectContaining({
      normalTexture: expect.objectContaining({ index: expect.any(Number) }),
      occlusionTexture: expect.objectContaining({ index: expect.any(Number) }),
    }));
    expect((await validateBytes(glb)).issues).toEqual(expect.objectContaining({ numErrors: 0, numWarnings: 0 }));
  });

  it('takes robot mass, wheel geometry, speed and safe distance from the model and warns when the asset disagrees', async () => {
    const model = JSON.parse(JSON.stringify(warehouse)) as Model;
    const robotClass = metamodel.classes.find(metaClass => metaClass.name === 'MobileRobot')!.id;
    const robot = model.elements.find(element => element.modelElementId === robotClass)!;
    robot.style = { ...robot.style, MassKg: 4.2, WheelRadiusMm: 80 };

    const run = await codeGenerationEngine.generateRun(model, metamodel, templates, { assets });
    const files = new Map(run.files.map(file => [file.filename, file.content]));
    const layout = JSON.parse(files.get('warehouse_layout.json')!);

    expect(files.get('warehouse_physics.usda')).toContain('float physics:mass = 4.2');
    expect(layout.robots[0]).toEqual(expect.objectContaining({
      massKg: 4.2, wheelRadiusM: 0.08, wheelSeparationM: 0.324, maxSpeedMps: 1.2, safeDistanceM: 1,
    }));
    expect(run.warnings).toEqual([
      `${robot.style.name}: the model's wheel radius is 80 mm but its 3D asset nvidia-f1tenth-amr/f1tenth_amr_collision.usda is built for 57 mm.`,
    ]);
  });

  it('takes walkway direction and speed limit from the model', async () => {
    const model = JSON.parse(JSON.stringify(warehouse)) as Model;
    const walkwayClass = metamodel.classes.find(metaClass => metaClass.name === 'PathwayArea')!.id;
    const [oneWay, slow] = model.elements.filter(element => element.modelElementId === walkwayClass);
    oneWay.style = { ...oneWay.style, Direction: 'Forward' };
    slow.style = { ...slow.style, SpeedLimitMmPerS: 500 };

    const run = await codeGenerationEngine.generateRun(model, metamodel, templates, { assets });
    const layout = JSON.parse(new Map(run.files.map(file => [file.filename, file.content])).get('warehouse_layout.json')!);
    const walkway = (id: string) => layout.walkways.find((record: { id: string }) => record.id === id);

    expect(walkway(oneWay.id)).toEqual(expect.objectContaining({ direction: 'Forward' }));
    expect(walkway(oneWay.id).speedLimitMps).toBeUndefined();
    expect(walkway(slow.id)).toEqual(expect.objectContaining({ speedLimitMps: 0.5 }));
    expect(walkway(slow.id).direction).toBeUndefined();
  });

  it('generates a marked no-go area in metres without a physics body', async () => {
    const area = warehouse.elements.find(element => element.modelElementId === classId('NoGoArea'))!;
    const run = await codeGenerationEngine.generateRun(warehouse, metamodel, templates, { assets });
    const files = new Map(run.files.map(file => [file.filename, file.content]));
    const layout = JSON.parse(files.get('warehouse_layout.json')!);

    expect(layout.units).toBe('m');
    expect(layout.noGoAreas).toEqual([expect.objectContaining({
      id: area.id, x: 9.9, y: 3.7, z: 0.025, length: 1.1, width: 0.7, yaw: 30,
    })]);
    expect(files.get('warehouse_layout.usda')).toContain(area.id);
    expect(files.get('warehouse_assets.usda')).toContain('warehouse-kit/no_go_area.usda');
    expect(files.get('omniverse-assets/warehouse-kit/no_go_area.usda')).toContain('inputs:opacity = 0.5');
    expect(files.get('warehouse_physics.usda')).not.toContain('NoGoArea');
  });

  it('lets a model uploaded for a class replace the configuration asset of that class', async () => {
    const withUpload = JSON.parse(JSON.stringify(metamodel)) as Metamodel;
    withUpload.classes.find(metaClass => metaClass.name === 'MobileRobot')!.concreteSyntax = { three_d: { modelFileId: 'my-robot' } } as any;

    const run = await codeGenerationEngine.generateRun(warehouse, withUpload, templates, {
      assets,
      readUploadedModel: async fileId => (fileId === 'my-robot' ? { bytes: triangleGlb() } : undefined),
    });
    const files = new Map(run.files.map(file => [file.filename, file.content]));

    expect(files.get('warehouse_assets.usda')).toContain('@omniverse-assets/uploads/my-robot.usda@');
    expect(files.get('warehouse_assets.usda')).not.toContain('f1tenth_amr_collision.usda');
    expect(files.has('omniverse-assets/uploads/my-robot.usda')).toBe(true);
    expect(run.assets).toContainEqual({ name: 'MobileRobot', className: 'MobileRobot', element: false, source: 'class-upload', asset: 'uploads/my-robot.usda' });
    expect(run.warnings).toEqual([
      'MobileRobot: the uploaded 3D model replaces nvidia-f1tenth-amr/f1tenth_amr_collision.usda, which has wheel joints, so --articulation cannot drive MobileRobot.',
    ]);
    expect(unresolvedPaths(run.files)).toEqual([]);
  });

  it('bundles the starter\'s uploaded models next to its library assets', async () => {
    const starterMetamodel = JSON.parse(JSON.stringify(metamodel)) as Metamodel;
    const starterModel = JSON.parse(JSON.stringify(warehouse)) as Model;
    const uploads = readJson('frontend/src/examples/data/smart-warehouse-uploads.json') as Array<{ file: string; metaClassId?: string; elementId?: string }>;
    // Stored files get random IDs, as in production.
    const fileIds = ['7d1e0b52-c3a4', '0f9a6c31-e8d2'];
    uploads.forEach((upload, index) => {
      const fileId = fileIds[index];
      const metaClass = starterMetamodel.classes.find(candidate => candidate.id === upload.metaClassId);
      if (metaClass) metaClass.concreteSyntax = { three_d: { modelFileId: fileId } } as any;
      const element = starterModel.elements.find(candidate => candidate.id === upload.elementId);
      if (element) element.presentation = { ...element.presentation, appearance: { type: 'custom-3d-model', modelFileId: fileId } };
    });
    const readUploadedModel = async (fileId: string) => {
      const upload = uploads[fileIds.indexOf(fileId)];
      return upload && { bytes: new Uint8Array(fs.readFileSync(path.join(repoRoot, 'frontend/public', upload.file))), filename: path.basename(upload.file) };
    };

    const run = await codeGenerationEngine.generateRun(starterModel, starterMetamodel, templates, { assets, readUploadedModel });

    expect(run.files.map(file => file.filename).filter(name => name.startsWith('omniverse-assets/uploads/')).sort()).toEqual([
      'omniverse-assets/uploads/0f9a6c31-e8d2.usda',
      'omniverse-assets/uploads/0f9a6c31-e8d2/image_2.png',
      'omniverse-assets/uploads/0f9a6c31-e8d2/image_3.png',
      'omniverse-assets/uploads/7d1e0b52-c3a4.usda',
      'omniverse-assets/uploads/7d1e0b52-c3a4/image_0.png',
      'omniverse-assets/uploads/7d1e0b52-c3a4/image_1.png',
      'omniverse-assets/uploads/7d1e0b52-c3a4/image_2.png',
    ]);
    expect(run.warnings).toEqual([
      'The uploaded 3D model charging_station.glb of class ChargingStation: surface bump textures (normal maps) with a strength other than 1 were left out',
    ]);
    expect(run.assets.map(choice => `${choice.name}: ${choice.source}`)).toEqual(expect.arrayContaining([
      'ChargingStation: class-upload',
      'Conveyor: class',
      'Conveyor #2: element-upload',
      'MobileRobot: class',
    ]));
    expect(unresolvedPaths(run.files)).toEqual([]);
  });

  it('leaves out uploaded models that cannot be read, as the 3D view does', async () => {
    const model = JSON.parse(JSON.stringify(warehouse)) as Model;
    const robot = model.elements.find(element => element.modelElementId === classId('MobileRobot'))!;
    robot.presentation = { ...robot.presentation, appearance: { modelFileId: 'deleted-file' } };

    const run = await codeGenerationEngine.generateRun(model, metamodel, templates, { assets, readUploadedModel: async () => undefined });

    expect(run.files.find(file => file.filename === 'warehouse_assets.usda')!.content).not.toContain('uploads/');
    expect(run.warnings).toEqual([`The uploaded 3D model of ${robot.style.name} cannot be read, so it is left out.`]);
    expect(unresolvedPaths(run.files)).toEqual([]);
  });

  it('bundles uploaded models without bindings, and adds nothing to a scene that refers to no files', async () => {
    const model = JSON.parse(JSON.stringify(warehouse)) as Model;
    const conveyors = model.elements.filter(element => element.modelElementId === classId('Conveyor'));
    conveyors.forEach((element, index) => {
      element.presentation = { ...element.presentation, appearance: { modelFileId: `conveyor-${index}` } };
    });
    const withUploads = await codeGenerationEngine.generateRun(model, metamodel, templates, {
      readUploadedModel: async () => ({ bytes: triangleGlb() }),
    });
    const bundled = withUploads.files.map(file => file.filename).filter(name => name.startsWith('omniverse-assets/'));
    expect(bundled[0]).toBe('omniverse-assets/asset-manifest.json');
    expect(bundled.slice(1)).toEqual(conveyors.map((_element, index) => `omniverse-assets/uploads/conveyor-${index}.usda`));

    const run = await codeGenerationEngine.generateRun(warehouse, metamodel, templates);
    expect(run.files.map(file => file.filename)).toEqual(templates.map(template => template.outputPattern));
    expect(run.warnings).toEqual([]);
  });
});
