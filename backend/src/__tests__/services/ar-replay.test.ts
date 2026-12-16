import fs from 'fs';
import path from 'path';
import { CodeGenerationTemplate, Metamodel, Model } from '../../../../shared/types';
import { utf8Decode } from '../../../../shared/packaging/bytes';
import { RECORDING_SCHEMA, RunRecording, packReplay, parseRunRecording } from '../../../../shared/packaging/replay';
import { composeStage, findPrim } from '../../../../shared/packaging/usd-stage';
import { localTransform } from '../../../../shared/packaging/usd-xform';
import { readUsdz } from '../../../../shared/packaging/usdz';
import { codeGenerationEngine } from '../../services/pipeline/code-generation.engine';
import { modelLibraryService } from '../../services/model-library.service';

const repoRoot = path.resolve(__dirname, '../../../..');
const readJson = (relativePath: string): any => JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));
const metamodel = readJson('frontend/src/examples/data/smart-warehouse-metamodel.json') as Metamodel;
const warehouse = readJson('frontend/src/examples/data/smart-warehouse-model.json') as Model;
const arProject = readJson('examples/codegen-projects/smart-warehouse-ar-project.json');
const templates = arProject.templates as CodeGenerationTemplate[];

// The validator ships without type declarations.
const { validateBytes } = require('gltf-validator') as {
  validateBytes(data: Uint8Array): Promise<{ issues: { numErrors: number; numWarnings: number } }>;
};

const robotClass = metamodel.classes.find(metaClass => metaClass.name === 'MobileRobot')!;
const [mover, idle] = warehouse.elements.filter(element => element.modelElementId === robotClass.id);
const start = {
  x: mover.presentation!.position3D!.x / 1000,
  y: mover.presentation!.position3D!.y / 1000,
  z: mover.presentation!.position3D!.z / 1000,
  yaw: mover.presentation!.rotationZ ?? 0,
};
const wrap = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180;
const heading = (matrix: number[]) => Math.atan2(matrix[1], matrix[0]) * 180 / Math.PI;

/** 10 s at 2 Hz: one robot drives 1 m/s along +X while turning a full circle, the other stands still. */
const recording = (): RunRecording => ({
  header: { schema: RECORDING_SCHEMA, source: 'test' },
  samples: Array.from({ length: 21 }, (_, index) => index / 2).flatMap(t => [
    { t, elementId: mover.id, x: start.x + t, y: start.y, z: start.z, yaw: wrap(start.yaw + 36 * t) },
    { t, elementId: idle.id, x: idle.presentation!.position3D!.x / 1000, y: idle.presentation!.position3D!.y / 1000, z: 0, yaw: 0 },
    { t, elementId: 'not-in-the-model', x: t, y: 0, z: 0, yaw: 0 },
  ]),
});

const readLibrary = async (relativePath: string) => (await modelLibraryService.read(relativePath))?.data;

describe('AR replay of a recorded run', () => {
  it('moves only what moved, from the generated scene to the last recorded pose, at 30 frames per second', async () => {
    const files = await codeGenerationEngine.generate(warehouse, metamodel, templates, { assets: arProject.assets });
    const { replay, packed } = await packReplay({ recording: recording(), files, readModelLibraryFile: readLibrary });

    expect(packed.map(file => file.filename)).toEqual(['warehouse_replay.usdz', 'warehouse_replay.glb']);
    expect(replay.animated.map(element => element.elementId)).toEqual([mover.id]);
    expect(replay.unmatched).toEqual(['not-in-the-model']);
    expect(replay.frames).toBe(300);
    expect(replay.durationS).toBe(10);

    const stored = readUsdz(packed[0].bytes);
    expect(stored.map(entry => entry.path).slice(0, 2)).toEqual(['warehouse_replay.usda', 'warehouse_ar.usda']);
    const layers = new Map(stored.map(entry => [entry.path, utf8Decode(entry.data)]));
    const replayStage = composeStage('warehouse_replay.usda', layerPath => layers.get(layerPath)!);
    const sceneStage = composeStage('warehouse_ar.usda', layerPath => layers.get(layerPath)!);
    const prim = replay.animated[0].prim;
    const robotAt = (time?: number) => localTransform(findPrim(replayStage, prim)!, time);

    expect(replayStage.timeCodesPerSecond).toBe(30);
    robotAt(0).forEach((value, index) => expect(value).toBeCloseTo(localTransform(findPrim(sceneStage, prim)!)[index], 6));
    const last = robotAt(300);
    expect([last[12], last[13], last[14]].map(value => Math.round(value * 1e6) / 1e6))
      .toEqual([start.x + 10, start.y, start.z].map(value => Math.round(value * 1e6) / 1e6));
    expect(wrap(heading(last) - start.yaw)).toBeCloseTo(0, 4);
    // Between the two samples either side of ±180°, the heading keeps turning the short way.
    const halfTurnAt = ((((180 - start.yaw) % 360) + 360) % 360 || 360) / 36;
    const crossing = Math.ceil(halfTurnAt / 0.5) * 0.5 - 0.25;
    expect(wrap(heading(robotAt(crossing * 30)) - (start.yaw + 36 * crossing))).toBeCloseTo(0, 4);
  });

  it('writes one glTF animation that drives the moving robot', async () => {
    const files = await codeGenerationEngine.generate(warehouse, metamodel, templates, { assets: arProject.assets });
    const { packed } = await packReplay({ recording: recording(), files, readModelLibraryFile: readLibrary, formats: ['glb'] });
    const glb = packed[0].bytes;
    const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    const gltf = JSON.parse(utf8Decode(glb.subarray(20, 20 + view.getUint32(12, true))));
    const report = await validateBytes(glb);

    expect(report.issues).toEqual(expect.objectContaining({ numErrors: 0, numWarnings: 0 }));
    expect(gltf.animations).toHaveLength(1);
    const targets = gltf.animations[0].channels.map((channel: any) => `${gltf.nodes[channel.target.node].name}.${channel.target.path}`);
    expect(targets).toEqual(['Mobile_Robot_Resource_0.translation', 'Mobile_Robot_Resource_0.rotation']);
    expect(gltf.accessors[gltf.animations[0].samplers[0].input]).toEqual(expect.objectContaining({ count: 301, min: [0], max: [10] }));
  });

  it('maps recorded element IDs to renamed model elements', async () => {
    const renamed = JSON.parse(JSON.stringify(warehouse)) as Model;
    renamed.elements.forEach(element => { element.id = `project-${element.id}`; });
    const files = await codeGenerationEngine.generate(renamed, metamodel, templates, { assets: arProject.assets });
    const { replay } = await packReplay({
      recording: recording(), files, readModelLibraryFile: readLibrary, formats: ['usdz'],
      resolveElementId: recordedId => `project-${recordedId}`,
    });

    expect(replay.animated).toEqual([expect.objectContaining({ elementId: mover.id, prim: expect.stringContaining('/World/MobileRobot/') })]);
  });

  it('reads recordings line by line and refuses other files', () => {
    const text = [
      JSON.stringify({ schema: RECORDING_SCHEMA, source: 'standin', units: { length: 'm', angle: 'deg' } }),
      JSON.stringify({ t: 0, elementId: 'robot', prim: '/World/MobileRobot/R_0', layer: 'warehouse_layout.usda', x: 1, y: 2, z: 0, yaw: 90 }),
      JSON.stringify({ kind: 'transition', t: 0, robotId: 'robot', behaviourId: 'cycle', transitionId: 'picked-up', from: 'a', to: 'b' }),
      '',
    ].join('\n');

    expect(parseRunRecording(text).samples).toEqual([{ t: 0, elementId: 'robot', x: 1, y: 2, z: 0, yaw: 90 }]);
    expect(() => parseRunRecording(text.split('\n').filter((_, index) => index !== 1).join('\n')))
      .toThrow('at least one sample');
    expect(() => parseRunRecording('{"provenance": {}}\n{}')).toThrow('This is not a run recording');
    expect(() => parseRunRecording(`${JSON.stringify({ schema: RECORDING_SCHEMA })}\n{"t": 0}`))
      .toThrow('Line 2 of the run recording needs elementId, t, x, y, z and yaw');
  });

  it('needs a packed AR scene to replay the run over', async () => {
    const omniverse = readJson('examples/codegen-projects/smart-warehouse-omniverse-project.json');
    const files = await codeGenerationEngine.generate(warehouse, metamodel, omniverse.templates, { assets: omniverse.assets });

    await expect(packReplay({ recording: recording(), files, readModelLibraryFile: readLibrary }))
      .rejects.toThrow('no packed AR scene');
  });
});

describe('packed replay content', () => {
  it('keeps the robot motion in the .usdz as time samples', async () => {
    const files = await codeGenerationEngine.generate(warehouse, metamodel, templates, { assets: arProject.assets });
    const { packed } = await packReplay({ recording: recording(), files, readModelLibraryFile: readLibrary, formats: ['usdz'] });
    const root = utf8Decode(readUsdz(packed[0].bytes)[0].data);

    expect(root).toContain('timeCodesPerSecond = 30');
    expect(root).toContain('endTimeCode = 300');
    expect(root).toContain('double3 xformOp:translate.timeSamples = {');
  });
});
