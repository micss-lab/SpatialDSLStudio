import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

export interface Check { name: string; status: 'passed' | 'failed' | 'skipped'; detail: string }

export interface RealityKitResult {
  parts?: number;
  size?: number[];
  clipSeconds?: number[];
  animatedEntities?: string[];
  error?: string;
}

// The validator ships without type declarations.
const { validateBytes } = require('../../backend/node_modules/gltf-validator') as {
  validateBytes(data: Uint8Array): Promise<{
    info: { totalTriangleCount: number; materialCount: number; animationCount: number };
    issues: { numErrors: number; numWarnings: number; messages: Array<{ code: string; pointer?: string }> };
  }>;
};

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

export const usdcheckerArkit = (usdz: string): Check => {
  const usdchecker = tool('usdchecker');
  if (!usdchecker) return { name: 'usdchecker --arkit --strict', status: 'skipped', detail: 'usdchecker is not installed' };
  const result = run(usdchecker, ['--arkit', '--strict', usdz]);
  const findings = result.output.split('\n').filter(line => line.trim() && !line.startsWith('Coding Error'));
  return { name: 'usdchecker --arkit --strict', status: result.ok ? 'passed' : 'failed', detail: findings.join(' ') };
};

/** Loads a .usdz with RealityKit on macOS; undefined where swiftc is unavailable. */
export const loadWithRealityKit = (usdz: string, workDir: string): RealityKitResult | undefined => {
  const swiftc = os.platform() === 'darwin' ? tool('swiftc') : undefined;
  if (!swiftc) return undefined;
  const binary = path.join(workDir, 'realitykit-check');
  if (!fs.existsSync(binary)) {
    const build = run(swiftc, ['-O', '-parse-as-library', path.join(__dirname, 'realitykit-check.swift'), '-o', binary]);
    if (!build.ok) return { error: build.output };
  }
  const result = run(binary, [usdz]);
  return result.ok ? JSON.parse(result.output.trim().split('\n').pop() || '{}') : { error: result.output };
};

export const validateGlb = async (glb: string, expectedAnimations: number): Promise<Check> => {
  const report = await validateBytes(new Uint8Array(fs.readFileSync(glb)));
  const { issues, info } = report;
  const passed = issues.numErrors === 0 && issues.numWarnings === 0 && info.animationCount === expectedAnimations;
  return {
    name: 'Khronos glTF validator',
    status: passed ? 'passed' : 'failed',
    detail: `${issues.numErrors} errors, ${issues.numWarnings} warnings, ${info.totalTriangleCount} triangles, `
      + `${info.materialCount} materials, ${info.animationCount} animations`
      + issues.messages.slice(0, 5).map(item => `; ${item.code} ${item.pointer || ''}`).join(''),
  };
};

export const checksTable = (checks: Check[]): string[] => [
  '| Check | Result | Detail |',
  '| --- | --- | --- |',
  ...checks.map(check => `| ${check.name} | ${check.status} | ${check.detail.replace(/\|/g, '/')} |`),
];
