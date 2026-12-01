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
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { CodeGenerationTemplate, Metamodel, Model } from '../shared/types';
import { codeGenerationEngine } from '../backend/src/services/pipeline/code-generation.engine';

const repoRoot = path.resolve(__dirname, '..');
const resultsDir = path.join(__dirname, 'results');
const outDir = path.join(resultsDir, 'ar-package');
const readJson = (relativePath: string): any => JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));
const metamodel = readJson('frontend/src/examples/data/smart-warehouse-metamodel.json') as Metamodel;
const model = readJson('frontend/src/examples/data/smart-warehouse-model.json') as Model;
const templates = readJson('examples/codegen-projects/smart-warehouse-ar-project.json').templates as CodeGenerationTemplate[];

// The validator ships without type declarations.
const { validateBytes } = require('../backend/node_modules/gltf-validator') as {
  validateBytes(data: Uint8Array): Promise<{
    info: { totalTriangleCount: number; materialCount: number };
    issues: { numErrors: number; numWarnings: number; messages: Array<{ code: string; message: string; pointer?: string }> };
  }>;
};

interface Check { name: string; status: 'passed' | 'failed' | 'skipped'; detail: string }

const tool = (name: string): string | undefined => {
  try {
    return execFileSync('/usr/bin/which', [name], { encoding: 'utf8' }).trim() || undefined;
  } catch {
    return undefined;
  }
};

const run = (command: string, args: string[]): { ok: boolean; output: string } => {
  try {
    return { ok: true, output: execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (error: any) {
    return { ok: false, output: `${error.stdout || ''}${error.stderr || ''}` };
  }
};

const main = async (): Promise<void> => {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const files = await codeGenerationEngine.generate(model, metamodel, templates);
  files.forEach(file => {
    fs.writeFileSync(path.join(outDir, file.filename), file.kind === 'packed' ? Buffer.from(file.content, 'base64') : file.content);
  });
  const usdz = path.join(outDir, 'warehouse_ar.usdz');
  const glb = path.join(outDir, 'warehouse_ar.glb');
  const usdzEntries = files.find(file => file.filename === 'warehouse_ar.usdz')?.entries || [];
  const checks: Check[] = [];

  const usdchecker = tool('usdchecker');
  if (usdchecker) {
    const result = run(usdchecker, ['--arkit', '--strict', usdz]);
    const findings = result.output.split('\n').filter(line => line.trim() && !line.startsWith('Coding Error'));
    checks.push({ name: 'usdchecker --arkit --strict', status: result.ok ? 'passed' : 'failed', detail: findings.join(' ') });
  } else {
    checks.push({ name: 'usdchecker --arkit --strict', status: 'skipped', detail: 'usdchecker is not installed' });
  }

  const swiftc = os.platform() === 'darwin' ? tool('swiftc') : undefined;
  let realityKit: { parts?: number; size?: number[]; error?: string } = {};
  if (swiftc) {
    const binary = path.join(outDir, 'realitykit-check');
    const build = run(swiftc, ['-O', '-parse-as-library', path.join(__dirname, 'lib', 'realitykit-check.swift'), '-o', binary]);
    const result = build.ok ? run(binary, [usdz]) : build;
    realityKit = result.ok ? JSON.parse(result.output.trim().split('\n').pop() || '{}') : { error: result.output };
    const loaded = !realityKit.error && (realityKit.parts || 0) > 0;
    checks.push({
      name: 'RealityKit load',
      status: loaded ? 'passed' : 'failed',
      detail: loaded
        ? `${realityKit.parts} model parts, ${realityKit.size!.map(value => value.toFixed(3)).join(' x ')} m`
        : realityKit.error || 'no model parts',
    });
  } else {
    checks.push({ name: 'RealityKit load', status: 'skipped', detail: 'needs macOS with swiftc' });
  }

  const report = await validateBytes(new Uint8Array(fs.readFileSync(glb)));
  const issues = report.issues;
  checks.push({
    name: 'Khronos glTF validator',
    status: issues.numErrors === 0 && issues.numWarnings === 0 ? 'passed' : 'failed',
    detail: `${issues.numErrors} errors, ${issues.numWarnings} warnings, ${report.info.totalTriangleCount} triangles, `
      + `${report.info.materialCount} materials${issues.messages.slice(0, 5).map(item => `; ${item.code} ${item.pointer || ''}`).join('')}`,
  });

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
    '| Check | Result | Detail |',
    '| --- | --- | --- |',
    ...checks.map(check => `| ${check.name} | ${check.status} | ${check.detail.replace(/\|/g, '/')} |`),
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
