/**
 * AR replay of a recorded run on the Smart Warehouse example: generate the
 * Smart Warehouse AR configuration, play the run recording over it, and check
 * the animated .usdz (usdchecker --arkit, and in RealityKit one clip on every
 * moving element) and .glb (Khronos glTF validator, one animation).
 *
 *   npm run ar-replay                                  # results/twin-loop/clean/observations.jsonl
 *   npm run ar-replay -- <observations.jsonl>          # any recording of the bundled model
 */
import './lib/offline-env';
import fs from 'fs';
import path from 'path';
import { CodeGenerationTemplate, Metamodel, Model } from '../shared/types';
import { withImports } from '../shared/libraries';
import { codeGenerationEngine } from '../backend/src/services/pipeline/code-generation.engine';
import { modelLibraryService } from '../backend/src/services/model-library.service';
import { packReplay, parseRunRecording } from '../shared/packaging/replay';
import { Check, checksTable, loadWithRealityKit, usdcheckerArkit, validateGlb } from './lib/ar-checks';

const repoRoot = path.resolve(__dirname, '..');
const resultsDir = path.join(__dirname, 'results');
const outDir = path.join(resultsDir, 'ar-replay');
const readJson = (relativePath: string): any => JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));
const metamodel = withImports(readJson('frontend/src/examples/data/smart-warehouse-metamodel.json') as Metamodel);
const model = readJson('frontend/src/examples/data/smart-warehouse-model.json') as Model;
const arProject = readJson('examples/codegen-projects/smart-warehouse-ar-project.json');
const templates = arProject.templates as CodeGenerationTemplate[];
const recordingPath = path.resolve(process.argv[2] || path.join(resultsDir, 'twin-loop', 'clean', 'observations.jsonl'));

const main = async (): Promise<void> => {
  if (!fs.existsSync(recordingPath)) {
    throw new Error(`No run recording at ${recordingPath}. Run npm run twin-loop first, or pass a recording.`);
  }
  const recording = parseRunRecording(fs.readFileSync(recordingPath, 'utf8'));
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const files = await codeGenerationEngine.generate(model, metamodel, templates, { assets: arProject.assets });
  const { replay, packed } = await packReplay({
    recording,
    files,
    readModelLibraryFile: async relativePath => (await modelLibraryService.read(relativePath))?.data,
  });
  packed.forEach(file => fs.writeFileSync(path.join(outDir, file.filename), file.bytes));
  const usdz = path.join(outDir, packed.find(file => file.format === 'usdz')!.filename);
  const glb = path.join(outDir, packed.find(file => file.format === 'glb')!.filename);
  const moving = replay.animated.map(element => element.prim.split('/').pop()!);
  const checks: Check[] = [usdcheckerArkit(usdz)];

  const realityKit = loadWithRealityKit(usdz, outDir);
  if (!realityKit) {
    checks.push({ name: 'RealityKit clips', status: 'skipped', detail: 'needs macOS with swiftc' });
  } else {
    const withClips = new Set(realityKit.animatedEntities || []);
    const missing = moving.filter(name => !withClips.has(name));
    const durations = realityKit.clipSeconds || [];
    const passed = !realityKit.error && missing.length === 0 && durations.length > 0
      && durations.every(seconds => Math.abs(seconds - replay.durationS) < 0.05);
    checks.push({
      name: 'RealityKit clips',
      status: passed ? 'passed' : 'failed',
      detail: realityKit.error || `clips on ${moving.length - missing.length} of ${moving.length} moving elements`
        + `${missing.length ? ` (missing: ${missing.join(', ')})` : ''}; clip lengths ${durations.join(', ')} s`,
    });
  }
  checks.push(await validateGlb(glb, 1));

  const summary = {
    date: new Date().toISOString(),
    recording: recordingPath,
    source: recording.header.source,
    durationS: replay.durationS,
    frames: replay.frames,
    animated: replay.animated,
    unmatched: replay.unmatched,
    files: packed.map(file => ({ filename: file.filename, bytes: file.bytes.length })),
    realityKit,
    checks,
  };
  fs.writeFileSync(path.join(resultsDir, 'ar-replay.json'), `${JSON.stringify(summary, null, 2)}\n`);
  const lines = [
    '# AR replay results',
    '',
    `Recording ${path.basename(path.dirname(recordingPath))}/${path.basename(recordingPath)} (${recording.header.source}), `
      + `${replay.durationS} s resampled to ${replay.frames + 1} frames; moving: ${moving.join(', ')}.`,
    '',
    ...checksTable(checks),
    '',
    '| File | Bytes |',
    '| --- | ---: |',
    ...summary.files.map(file => `| ${file.filename} | ${file.bytes} |`),
    '',
  ];
  fs.writeFileSync(path.join(resultsDir, 'ar-replay.md'), lines.join('\n'));
  process.stdout.write(`${lines.join('\n')}\n`);
  if (checks.some(check => check.status === 'failed')) process.exitCode = 1;
};

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
