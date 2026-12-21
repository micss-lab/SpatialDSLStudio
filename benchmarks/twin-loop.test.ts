import './lib/offline-env';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { contentHash } from '../backend/src/services/lifecycle/canonical';
import { codeGenerationEngine } from '../backend/src/services/pipeline/code-generation.engine';
import { matchingSimulationModels, parseSimulationReport } from '../frontend/src/services/simulation-results.service';
import { CodeGenerationProject, Metamodel, Model } from '../shared/types';
import { withImports } from '../shared/libraries';
import { OBSERVATION_SCHEMA, TwinReport, readObservationLog } from './lib/twin';

const repo = path.resolve(__dirname, '..');
const readJson = <T>(filename: string): T => JSON.parse(fs.readFileSync(path.join(repo, filename), 'utf8'));

test('checks the bundle recorded against a changed model and imports its report', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'spatialdsl-twin-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const bundle = path.join(directory, 'bundle');
  const modelFile = path.join(directory, 'model.json');
  const metamodelFile = path.join(directory, 'metamodel.json');
  const configurationFile = path.join(repo, 'examples/codegen-projects/smart-warehouse-omniverse-project.json');
  const model = readJson<Model>('frontend/src/examples/data/smart-warehouse-model.json');
  const metamodel = withImports(readJson<Metamodel>('frontend/src/examples/data/smart-warehouse-metamodel.json'));
  const configuration = JSON.parse(fs.readFileSync(configurationFile, 'utf8')) as CodeGenerationProject;
  model.id = '67b7dc8b-0d52-49e3-8e65-7c3214dd4388';
  const rack = model.elements.find(element => element.style.name === 'Storage Rack #2')!;
  rack.placement!.position!.x += 300;
  fs.writeFileSync(modelFile, JSON.stringify(model));
  fs.writeFileSync(metamodelFile, JSON.stringify(metamodel));

  const files = await codeGenerationEngine.generate(model, metamodel, configuration.templates, { assets: configuration.assets });
  for (const file of files) {
    const filename = path.join(bundle, file.filename);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, file.kind === 'packed' ? Buffer.from(file.content, 'base64') : file.content);
  }
  const scene = path.join(bundle, 'warehouse_simulation.usda');
  const layout = path.join(bundle, 'warehouse_layout.json');
  const authored = path.join(directory, 'authored.jsonl');
  const log = path.join(directory, 'recording.jsonl');
  const python = path.join(__dirname, '.venv', 'bin', 'python');
  const sim = path.join(repo, 'examples/omniverse-assets/warehouse_sim');
  execFileSync(python, ['observe.py', 'snapshot', '--scene', scene, '--layout', layout, '--out', authored], { cwd: sim });
  execFileSync(python, [
    'run_standin_sim.py', '--layout', layout, '--authored', authored, '--observe-out', log,
    '--seconds', '1', '--disturb', 'Storage Rack #2:0.3,0@0',
  ], { cwd: sim });

  const run = (...options: string[]) => spawnSync(process.execPath, [
    path.join(repo, 'backend/node_modules/ts-node/dist/bin.js'), '--transpile-only',
    '--project', path.join(repo, 'backend/tsconfig.json'), path.join(__dirname, 'twin-loop.ts'),
    '--observations', log, '--bundle', bundle, '--model', modelFile, '--metamodel', metamodelFile, ...options,
  ], { encoding: 'utf8' });
  const reportPath = path.join(__dirname, 'results/twin-loop/external/report.json');

  const withoutConfiguration = run();
  assert.equal(withoutConfiguration.status, 0, withoutConfiguration.stderr);
  assert.match(withoutConfiguration.stdout, /Template information is unavailable/);
  const json = fs.readFileSync(reportPath, 'utf8');
  const parsed = parseSimulationReport(json);
  assert.deepEqual(matchingSimulationModels(parsed, [model], [metamodel]), [model]);
  assert.equal(parsed.provenance.modelId, model.id);
  assert.equal(parsed.provenance.modelHash, contentHash(model));
  assert.equal(parsed.deviations[0].trace.elementId, rack.id);
  assert.equal((JSON.parse(json) as TwinReport).deviations[0].trace.template, undefined);

  const withConfiguration = run('--configuration', configurationFile);
  assert.equal(withConfiguration.status, 0, withConfiguration.stderr);
  const traced = JSON.parse(fs.readFileSync(reportPath, 'utf8')) as TwinReport;
  const template = configuration.templates.find(candidate => candidate.outputPattern === 'warehouse_layout.usda')!;
  assert.deepEqual(traced.deviations[0].trace.template, { id: template.id, name: template.name });

  fs.appendFileSync(layout, '\n');
  const wrongGeneration = run();
  assert.equal(wrongGeneration.status, 1);
  assert.match(wrongGeneration.stderr, /different generation of the model; generated files that differ: warehouse_layout\.json/);
});

test('reads the behaviour steps of a run log and skips other records that are not poses', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'spatialdsl-twin-log-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const header = { schema: OBSERVATION_SCHEMA, source: 'standin', controlledElementIds: ['robot'] };
  const pose = (time: number) => ({ t: time, elementId: 'robot', prim: '/World/R', x: time, y: 0, z: 0, yaw: 0 });
  const step = { kind: 'transition', t: 0.5, robotId: 'robot', behaviourId: 'cycle', transitionId: 'picked-up', from: 'a', to: 'b' };
  const write = (name: string, records: object[]): string => {
    const file = path.join(directory, name);
    fs.writeFileSync(file, records.map(record => JSON.stringify(record)).join('\n'));
    return file;
  };

  const old = readObservationLog(write('old.jsonl', [header, pose(0), pose(1)]));
  const traced = readObservationLog(write('new.jsonl', [header, pose(0), step, { kind: 'later-record', t: 0.7 }, pose(1)]));
  assert.deepEqual(old.transitions, []);
  assert.deepEqual(traced.samples, old.samples);
  assert.deepEqual(traced.transitions, [step]);
});
