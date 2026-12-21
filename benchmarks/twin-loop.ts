/**
 * Check the Smart Warehouse scenarios or analyse a recording from a Studio bundle.
 * Run npm run twin-loop -- --help for the input options.
 */
import './lib/offline-env';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { parseArgs } from 'util';
import { CodeGenerationProject, Metamodel, Model } from '../shared/types';
import type { GeneratedFile } from '../backend/src/services/pipeline/code-generation.engine';
import { codeGenerationEngine } from '../backend/src/services/pipeline/code-generation.engine';
import { contentHash } from '../backend/src/services/lifecycle/canonical';
import { migrateMetamodelPlacement, migrateModelPlacement } from '../shared/placement';
import { withImports } from '../shared/libraries';
import {
  GeneratedFileTrace, ObservationLog, TwinReport, analyzeRun, readObservationLog, renderReport, shortHash,
} from './lib/twin';

const repoRoot = path.resolve(__dirname, '..');
const resultsDir = path.join(__dirname, 'results');
const outDir = path.join(resultsDir, 'twin-loop');
const bundleDir = path.join(outDir, 'bundle');
const simDir = path.join(repoRoot, 'examples', 'omniverse-assets', 'warehouse_sim');
const python = path.join(__dirname, '.venv', 'bin', 'python');
const BUNDLE_FILES = [
  'warehouse_layout.usda', 'warehouse_assets.usda', 'warehouse_physics.usda', 'warehouse_simulation.usda',
  'warehouse_layout.json',
];
const SCENE = 'warehouse_simulation.usda';
const LAYOUT = 'warehouse_layout.json';
const RACK_AISLE_RULE = '10000000-0000-4000-8000-000000000302';

const readJson = <T>(filename: string): T => JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''));
const readSample = <T>(filename: string): T => readJson(path.join(repoRoot, filename));

interface AnalysisInputs {
  model: Model;
  metamodel: Metamodel;
  generatedFiles: GeneratedFileTrace[];
  authored: ObservationLog;
}

interface Scenario {
  name: string;
  description: string;
  disturbances: string[];
  /** Returns the reasons the report differs from what the scenario injected. */
  check: (report: TwinReport) => string[];
}

/** Every robot fires steps of its modelled behaviour, and each step starts where the step before it ended. */
const behaviourStepFailures = (report: TwinReport): string[] => {
  const robots = new Set(report.behaviour.map(item => item.robot.elementId));
  if (report.motion.some(item => !robots.has(item.trace.elementId))) return ['expected behaviour steps for every robot'];
  const steps = report.behaviour.flatMap(item => item.steps);
  if (steps.some(step => step.transition.className === 'unknown')) return ['expected every behaviour step to name a model transition'];
  const chained = report.behaviour.every(item => item.steps.every((step, index) => (
    index === 0 || step.from?.elementId === item.steps[index - 1].to?.elementId
  )));
  return chained ? [] : ['expected each behaviour step to start in the state where the step before it ended'];
};

const scenarios: Scenario[] = [
  {
    name: 'clean',
    description: 'Nothing disturbs the scene; only the robots move.',
    disturbances: [],
    check: report => [
      ...(report.deviations.length === 0 ? [] : [`expected no deviations, found ${report.deviations.length}`]),
      ...(report.summary.runtimeRuleViolations === 0 ? [] : ['expected no runtime-only rule violations']),
      ...(report.reconciliation.patch.length === 0 ? [] : ['expected an empty reconciliation patch']),
      ...(report.motion.length > 0 && report.motion.every(item => item.pathLengthMm > 0) ? [] : ['expected every robot to move']),
      ...behaviourStepFailures(report),
    ],
  },
  {
    name: 'runtime-drift',
    description: 'Storage Rack #2 is pushed 1.2 m towards Storage Rack at t = 20 s, closing the aisle.',
    disturbances: ['Storage Rack #2:-1.2,0@20'],
    check: report => {
      const failures: string[] = [];
      const [deviation] = report.deviations;
      if (report.deviations.length !== 1 || deviation.kind !== 'runtime-drift'
        || deviation.trace.elementName !== 'Storage Rack #2' || deviation.onsetT !== 20 || deviation.deltaMm.x !== -1200) {
        failures.push('expected one runtime drift of Storage Rack #2 by -1200 mm in x from t = 20 s');
      } else if (deviation.trace.generatedFile !== 'warehouse_layout.usda' || !deviation.trace.template?.id) {
        failures.push('expected the drift to trace to the layout layer and its template');
      }
      const aisle = report.ruleFindings.find(item => item.kind === 'runtime-rule-violation' && item.ruleId === RACK_AISLE_RULE);
      if (!aisle || aisle.firstT !== 20) failures.push('expected the rack aisle rule to fail at runtime from t = 20 s');
      const movedRack = aisle?.poses?.find(pose => pose.elementId === deviation?.trace.elementId);
      if (!movedRack || movedRack.observedPose.x - movedRack.designPose.x !== -1200) {
        failures.push('expected the first failing sample to report the moved rack pose');
      }
      if (!report.reconciliation.ruleImpact.introduced.some(text => text.startsWith('Storage rack aisle width'))) {
        failures.push('expected accepting the observed layout to introduce the rack aisle issue');
      }
      return failures;
    },
  },
  {
    name: 'realization-offset',
    description: 'Loading Dock rests 150 mm above its authored pose from the first sample on.',
    disturbances: ['Loading Dock:0,0,0.15@0'],
    check: report => {
      const [deviation] = report.deviations;
      return report.deviations.length === 1 && deviation.kind === 'realization-offset'
        && deviation.trace.elementName === 'Loading Dock' && deviation.deltaMm.z === 150 && deviation.onsetT === 0
        ? []
        : ['expected one realization offset of Loading Dock by 150 mm in z from t = 0 s'];
    },
  },
  {
    name: 'transient-drift',
    description: 'Storage Rack #2 is pushed into the aisle at t = 20 s and back to its place at t = 40 s.',
    disturbances: ['Storage Rack #2:-1.2,0@20', 'Storage Rack #2:1.2,0@40'],
    check: report => {
      const failures: string[] = [];
      const [deviation] = report.deviations;
      if (report.deviations.length !== 1 || deviation.kind !== 'runtime-drift' || deviation.onsetT !== 20
        || deviation.deltaMm.x !== -1200 || deviation.finalDeltaMm.x !== 0) {
        failures.push('expected one runtime drift of Storage Rack #2 by -1200 mm at t = 20 s, back in place at the end');
      }
      const aisle = report.ruleFindings.find(item => item.kind === 'runtime-rule-violation' && item.ruleId === RACK_AISLE_RULE);
      if (!aisle || aisle.firstT !== 20 || aisle.lastT !== 39.5) {
        failures.push('expected the rack aisle rule to fail at runtime from t = 20 s to t = 39.5 s only');
      }
      if (report.reconciliation.patch.length !== 0) failures.push('expected an empty reconciliation patch');
      return failures;
    },
  },
];

const runPython = (args: string[]): void => {
  if (!fs.existsSync(python)) throw new Error(`Missing ${python}; see benchmarks/README.md for the venv setup`);
  execFileSync(python, args, { cwd: simDir, stdio: ['ignore', 'ignore', 'inherit'] });
};

const snapshot = (scene: string, layout: string, output: string): ObservationLog => {
  runPython(['observe.py', 'snapshot', '--scene', scene, '--layout', layout, '--out', output]);
  return readObservationLog(output);
};

const templateTrace = (generated: GeneratedFile[], configuration: CodeGenerationProject): GeneratedFileTrace[] =>
  generated.slice(0, configuration.templates.length).map((file, index) => ({
    filename: file.filename,
    contentHash: file.contentHash,
    templateId: configuration.templates[index].id,
    templateName: configuration.templates[index].name,
  }));

function assertMatchingBundle(name: string, authored: ObservationLog, observations: ObservationLog): void {
  const { bundleFingerprint } = authored.header;
  if (bundleFingerprint && observations.header.bundleFingerprint === bundleFingerprint) return;
  const expected = authored.header.bundleFiles || {};
  const recorded = observations.header.bundleFiles || {};
  const differing = [...new Set([...Object.keys(expected), ...Object.keys(recorded)])]
    .filter(file => expected[file] !== recorded[file]);
  const unknown = observations.header.bundleFingerprint ? 'unknown' : 'unknown (the log carries no bundle fingerprint)';
  throw new Error(`${name}: the log was recorded against a different generation of the model; `
    + `generated files that differ: ${differing.join(', ') || unknown}`);
}

function analyse(name: string, title: string, inputs: AnalysisInputs, observations: ObservationLog): TwinReport {
  const { model, metamodel, authored } = inputs;
  assertMatchingBundle(name, authored, observations);
  const { report, reconciledModel } = analyzeRun({
    ...inputs, modelHash: contentHash(model), metamodelHash: contentHash(metamodel), observations,
  });
  const directory = path.join(outDir, name);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(path.join(directory, 'report.md'), renderReport(title, report));
  const reconciledPath = path.join(directory, 'reconciled-model.json');
  if (report.reconciliation.patch.length > 0) {
    fs.writeFileSync(reconciledPath, `${JSON.stringify(reconciledModel, null, 2)}\n`);
  } else {
    fs.rmSync(reconciledPath, { force: true });
  }
  return report;
}

async function generateSample(): Promise<AnalysisInputs> {
  const metamodel = withImports(readSample<Metamodel>('frontend/src/examples/data/smart-warehouse-metamodel.json'));
  const model = readSample<Model>('frontend/src/examples/data/smart-warehouse-model.json');
  const configuration = readSample<CodeGenerationProject>('examples/codegen-projects/smart-warehouse-omniverse-project.json');
  const generated = await codeGenerationEngine.generate(model, metamodel, configuration.templates, { assets: configuration.assets });
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(bundleDir, { recursive: true });
  BUNDLE_FILES.forEach(name => {
    fs.writeFileSync(path.join(bundleDir, name), generated.find(file => file.filename === name)!.content);
  });
  // The bundle carries the asset files its layers refer to, as a download from Studio does.
  generated.filter(file => file.filename.startsWith('omniverse-assets/')).forEach(file => {
    const target = path.join(bundleDir, file.filename);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.kind === 'packed' ? Buffer.from(file.content, 'base64') : file.content);
  });
  return {
    model, metamodel, generatedFiles: templateTrace(generated, configuration),
    authored: snapshot(path.join(bundleDir, SCENE), path.join(bundleDir, LAYOUT), path.join(bundleDir, 'authored.jsonl')),
  };
}

const options = {
  observations: { type: 'string' },
  bundle: { type: 'string' },
  model: { type: 'string' },
  metamodel: { type: 'string' },
  configuration: { type: 'string' },
  scene: { type: 'string' },
  layout: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const;

async function readBundleInputs(args: {
  bundle: string; model: string; metamodel: string; configuration?: string; scene?: string; layout?: string;
}, observations: ObservationLog): Promise<AnalysisInputs> {
  const exportedModel = readJson<Model>(args.model);
  const exported = readJson<Metamodel>(args.metamodel);
  if (!exportedModel?.id || !Array.isArray(exportedModel.elements)) throw new Error('Choose a model JSON export from Studio for --model.');
  if (!exported?.id || !Array.isArray(exported.classes)) throw new Error('Choose a metamodel JSON export from Studio for --metamodel.');
  // As an import in Studio would: exports from before the Placement setting get it and their
  // placements, and an export gets the classes of the libraries that it imports.
  const metamodel = withImports(migrateMetamodelPlacement(exported, { models: [exportedModel] }));
  const model = migrateModelPlacement(exportedModel, metamodel);
  if ((model.conformsTo || model.metamodelId) !== metamodel.id) {
    throw new Error(`Model "${model.name}" does not conform to metamodel "${metamodel.name}".`);
  }
  const bundle = path.resolve(args.bundle);
  const bundleFile = (filename: string): string => {
    const file = path.resolve(bundle, filename);
    if (!file.startsWith(bundle + path.sep)) throw new Error(`Choose a file inside the bundle: ${filename}`);
    return file;
  };
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'spatialdsl-twin-'));
  let authored: ObservationLog;
  try {
    authored = snapshot(bundleFile(args.scene ?? SCENE), bundleFile(args.layout ?? LAYOUT), path.join(temporary, 'authored.jsonl'));
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
  assertMatchingBundle('external', authored, observations);

  let generatedFiles: GeneratedFileTrace[] = [];
  if (args.configuration) {
    const configuration = readJson<CodeGenerationProject>(args.configuration);
    if (!Array.isArray(configuration?.templates)) {
      throw new Error('Choose a generator configuration JSON file with templates for --configuration.');
    }
    const templates = configuration.templates.map(template => ({ ...template, packages: undefined }));
    try {
      const generated = await codeGenerationEngine.generate(model, metamodel, templates, { assets: configuration.assets });
      generatedFiles = templateTrace(generated, configuration).filter((trace, index) => {
        const filename = bundleFile(trace.filename);
        return fs.existsSync(filename) && fs.statSync(filename).isFile()
          && Buffer.from(generated[index].content).equals(fs.readFileSync(filename));
      });
    } catch (error) {
      process.stderr.write(`Could not match the generator templates: ${error instanceof Error ? error.message : String(error)}\n`);
    }
  }
  return { model, metamodel, authored, generatedFiles };
}

function runScenarios(inputs: AnalysisInputs): void {
  const layoutPath = path.join(bundleDir, LAYOUT);
  const authoredPath = path.join(bundleDir, 'authored.jsonl');
  const started = Date.now();
  const rows = scenarios.map(scenario => {
    const directory = path.join(outDir, scenario.name);
    fs.mkdirSync(directory, { recursive: true });
    const observationsPath = path.join(directory, 'observations.jsonl');
    runPython([
      'run_standin_sim.py', '--layout', layoutPath, '--authored', authoredPath, '--observe-out', observationsPath,
      ...scenario.disturbances.flatMap(disturbance => ['--disturb', disturbance]),
    ]);
    const report = analyse(scenario.name, scenario.name, inputs, readObservationLog(observationsPath));
    return { scenario, report, failures: scenario.check(report) };
  });

  const summary = {
    scenarios: rows.map(row => ({
      name: row.scenario.name,
      description: row.scenario.description,
      disturbances: row.scenario.disturbances,
      summary: row.report.summary,
      reconciliationPatchEntries: row.report.reconciliation.patch.length,
      passed: row.failures.length === 0,
      failures: row.failures,
    })),
    tracedElements: rows[0].report.provenance.observation.tracedElements,
    samplesPerRun: rows[0].report.provenance.observation.samples,
    modelHash: rows[0].report.provenance.modelHash,
    bundleFingerprint: inputs.authored.header.bundleFingerprint,
    seconds: Math.round((Date.now() - started) / 100) / 10,
  };
  fs.writeFileSync(path.join(resultsDir, 'twin-loop.json'), `${JSON.stringify(summary, null, 2)}\n`);
  const lines = [
    '# Twin loop results',
    '',
    `Smart Warehouse model \`${shortHash(summary.modelHash)}\`, ${summary.tracedElements} traced elements, `
    + `${summary.samplesPerRun} samples per run, observation source: kinematic stand-in (no physics engine).`,
    '',
    '| Scenario | Injected | Offsets | Drifts | Runtime-only rule violations | Patch entries | Behaviour steps | Result |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
    ...summary.scenarios.map(row => (
      `| ${row.name} | ${row.disturbances.join('; ') || 'nothing'} | ${row.summary.realizationOffsets} | ${row.summary.runtimeDrifts} | `
      + `${row.summary.runtimeRuleViolations} | ${row.reconciliationPatchEntries} | ${row.summary.behaviourSteps} | ${row.passed ? 'as injected' : `MISMATCH: ${row.failures.join('; ')}`} |`
    )),
    '',
    `Per-scenario reports are in \`results/twin-loop/<scenario>/report.md\`. Runtime ${summary.seconds} s.`,
    '',
  ];
  fs.writeFileSync(path.join(resultsDir, 'twin-loop.md'), lines.join('\n'));
  process.stdout.write(`${lines.join('\n')}\n`);
  process.exitCode = summary.scenarios.every(row => row.passed) ? 0 : 1;
}

async function main(): Promise<void> {
  const { values: args } = parseArgs({ options });
  if (args.help) {
    process.stdout.write(
      'npm run twin-loop\n'
      + 'npm run twin-loop -- --observations <log.jsonl>\n'
      + 'npm run twin-loop -- --observations <log.jsonl> --bundle <folder> --model <model.json> --metamodel <metamodel.json>\n'
      + '  Optional with --bundle: --configuration <configuration.json> --scene <scene.usda> --layout <layout.json>\n',
    );
    return;
  }
  const { observations: log, bundle, model, metamodel } = args;
  if (bundle !== undefined || model !== undefined || metamodel !== undefined || args.configuration || args.scene || args.layout) {
    if (!log || !bundle || !model || !metamodel) {
      throw new Error('Supply --observations, --bundle, --model and --metamodel together for a Studio run.');
    }
  }
  if (log === undefined) {
    runScenarios(await generateSample());
    return;
  }
  if (!log) throw new Error('Supply a recording path for --observations.');
  // The default run can replace its results folder, which may contain this recording.
  const observations = readObservationLog(log);
  const inputs = bundle && model && metamodel
    ? await readBundleInputs({ ...args, bundle, model, metamodel }, observations)
    : await generateSample();
  const name = path.basename(log);
  const report = analyse('external', name, inputs, observations);
  process.stdout.write(`${renderReport(name, report)}\nReport written to ${path.join(outDir, 'external')}\n`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
