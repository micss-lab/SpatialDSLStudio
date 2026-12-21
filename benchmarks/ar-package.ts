/**
 * AR package check on the Smart Warehouse example: generate the Smart
 * Warehouse AR configuration, then check the .usdz with Pixar's
 * `usdchecker --arkit` and Apple's RealityKit, and the .glb with the Khronos
 * glTF validator.
 *
 *   npm run ar-package
 *
 * usdchecker and RealityKit run where they are installed (RealityKit needs
 * macOS with swiftc); a missing tool is reported as skipped, not passed.
 */
import './lib/offline-env';
import fs from 'fs';
import path from 'path';
import { CodeGenerationTemplate, Metamodel, Model } from '../shared/types';
import { withImports } from '../shared/libraries';
import { codeGenerationEngine } from '../backend/src/services/pipeline/code-generation.engine';
import { Check, checksTable, loadWithRealityKit, usdcheckerArkit, validateGlb } from './lib/ar-checks';

const repoRoot = path.resolve(__dirname, '..');
const resultsDir = path.join(__dirname, 'results');
const outDir = path.join(resultsDir, 'ar-package');
const readJson = (relativePath: string): any => JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));
const metamodel = withImports(readJson('frontend/src/examples/data/smart-warehouse-metamodel.json') as Metamodel);
const model = readJson('frontend/src/examples/data/smart-warehouse-model.json') as Model;
const arProject = readJson('examples/codegen-projects/smart-warehouse-ar-project.json');
const templates = arProject.templates as CodeGenerationTemplate[];

const main = async (): Promise<void> => {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const files = await codeGenerationEngine.generate(model, metamodel, templates, { assets: arProject.assets });
  files.forEach(file => {
    const target = path.join(outDir, file.filename);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.kind === 'packed' ? Buffer.from(file.content, 'base64') : file.content);
  });
  const usdz = path.join(outDir, 'warehouse_ar.usdz');
  const usdzEntries = files.find(file => file.filename === 'warehouse_ar.usdz')?.entries || [];
  const checks: Check[] = [usdcheckerArkit(usdz)];

  const realityKit = loadWithRealityKit(usdz, outDir);
  if (!realityKit) {
    checks.push({ name: 'RealityKit load', status: 'skipped', detail: 'needs macOS with swiftc' });
  } else {
    const loaded = !realityKit.error && (realityKit.parts || 0) > 0;
    checks.push({
      name: 'RealityKit load',
      status: loaded ? 'passed' : 'failed',
      detail: loaded
        ? `${realityKit.parts} model parts, ${realityKit.size!.map(value => value.toFixed(3)).join(' x ')} m`
        : realityKit.error || 'no model parts',
    });
  }
  checks.push(await validateGlb(path.join(outDir, 'warehouse_ar.glb'), 0));

  const summary = {
    date: new Date().toISOString(),
    files: files.map(file => ({ filename: file.filename, kind: file.kind || 'text', bytes: Buffer.byteLength(file.content, file.kind === 'packed' ? 'base64' : 'utf8') })),
    usdzEntries,
    realityKit,
    checks,
  };
  fs.writeFileSync(path.join(resultsDir, 'ar-package.json'), `${JSON.stringify(summary, null, 2)}\n`);
  const lines = [
    '# AR package results',
    '',
    `Smart Warehouse AR configuration on the bundled model; the .usdz packs ${usdzEntries.length} files.`,
    '',
    ...checksTable(checks),
    '',
    '| File | Kind | Bytes |',
    '| --- | --- | ---: |',
    ...summary.files.map(file => `| ${file.filename} | ${file.kind} | ${file.bytes} |`),
    '',
  ];
  fs.writeFileSync(path.join(resultsDir, 'ar-package.md'), lines.join('\n'));
  process.stdout.write(`${lines.join('\n')}\n`);
  if (checks.some(check => check.status === 'failed')) process.exitCode = 1;
};

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
