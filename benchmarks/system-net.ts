/**
 * Generates one coloured, timed Petri net from each starter model, checks it,
 * and compares its times with the robot brain. No simulator or GPU is needed.
 *
 *   npm run system-net
 */
import './lib/offline-env';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { behaviourFindings } from '../shared/behaviour/behaviour-analysis';
import { behaviourElements, behaviourLanguage } from '../shared/behaviour/behaviour-net';
import { rulesOf } from '../shared/behaviour/rules';
import { withImports } from '../shared/libraries';
import { Metamodel, Model } from '../shared/types';
import { generateSystemNet, SystemNetBinding } from '../shared/system-net/generate';
import { bindingOf, systemNetOf } from '../shared/system-net/system-net';
import { checkSystemNet, simulateSystemNet, StuckSituation, summariseRun, SystemNet } from '../shared/system-net/timed-net';
import { codeGenerationEngine } from '../backend/src/services/pipeline/code-generation.engine';

const root = path.resolve(__dirname, '..');
const outDir = path.join(__dirname, 'results', 'system-net');
const SECONDS = 600;
const readJson = (file: string): any => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));

const starter = (name: string) => {
  const metamodel = withImports(readJson(`frontend/src/examples/data/${name}-metamodel.json`)) as Metamodel;
  return {
    name, metamodel,
    model: readJson(`frontend/src/examples/data/${name}-model.json`) as Model,
    binding: bindingOf(rulesOf(metamodel)),
  };
};
type Starter = ReturnType<typeof starter>;

const withRoom = (binding: SystemNetBinding, capacity: number): SystemNetBinding => ({
  ...binding,
  areas: binding.areas.map(space => ({ ...space, capacity })),
  sites: binding.sites.map(space => ({ ...space, capacity })),
});

const namesOf = (model: Model) => {
  const names = new Map(model.elements.map(element => [element.id, String(element.style?.name || element.id)]));
  return (id: unknown): string => names.get(String(id)) || String(id);
};

const describe = (stuck: StuckSituation, name: (id: unknown) => string): string[] => stuck.waits.map(wait => (
  `"${name(wait.owner)}" is in "${name(wait.token.at)}" on the way to "${name(wait.token.goal)}" and waits for `
  + `${[...new Set(wait.needs.map(need => `"${name(need.token.zone ?? need.token.unit)}"`))].join(' or ') || 'a guard'}`
));

/** The net as the Behaviours page makes it, from the rules of the language. */
const netOf = (source: Starter): SystemNet => {
  const { net, problems } = systemNetOf(source.model, source.metamodel);
  if (!net) throw new Error(problems.join('\n'));
  return net;
};

/** The net with room for two owners in each area and site. */
const roomyNetOf = (source: Starter): SystemNet => (
  generateSystemNet(source.model, source.metamodel, withRoom(source.binding, 2))
);

function report(source: Starter, title: string, net: SystemNet, lines: string[]) {
  const name = namesOf(source.model);
  lines.push(`### ${title}`, '', `${net.places.length} places, ${net.transitions.length} transitions, ${net.trace.length} trace links.`, '');
  [true, false].forEach(trustOutside => {
    const check = checkSystemNet(net, { trustOutside });
    const label = trustOutside ? 'Check, outside events and measured values can help' : 'Check, outside events and measured values do not help';
    lines.push(`- ${label}: ${check.situations} situations${check.complete ? '' : ' (stopped at the limit)'},`
      + ` ${check.deadlocks} deadlocks, ${check.stuckSituations} with an owner that is stuck for good.`);
    if (check.firstStuck) describe(check.firstStuck, name).forEach(line => lines.push(`  - ${line}.`));
  });
  const run = simulateSystemNet(net, SECONDS);
  const summary = summariseRun(net, run);
  lines.push(`- Run with time: ${run.stopped ? `every owner stops at ${run.end.toFixed(1)} s` : `no stop in ${SECONDS} s`}.`
    + ` Blocked: ${summary.owners.map(({ owner, blockedSeconds }) => `${name(owner)} ${blockedSeconds.toFixed(1)} s`).join(', ')}.`);
  const busy = summary.resources.filter(({ use }) => use > 0).sort((a, b) => b.use - a.use).slice(0, 5);
  if (busy.length > 0) lines.push(`- Most used: ${busy.map(({ unit, use }) => `${name(unit)} ${(use * 100).toFixed(0)}%`).join(', ')}.`);
  lines.push('');
}

async function brainSteps(source: Starter) {
  const project = readJson('examples/codegen-projects/smart-warehouse-omniverse-project.json');
  const run = await codeGenerationEngine.generateRun(source.model, source.metamodel, project.templates, { assets: project.assets });
  const layout = path.join(outDir, 'warehouse_layout.json');
  fs.writeFileSync(layout, run.files.find(file => file.filename.endsWith('warehouse_layout.json'))!.content);
  return JSON.parse(execFileSync('python3', [path.join(__dirname, 'lib', 'brain_steps.py'), layout, String(SECONDS)], {
    encoding: 'utf8', maxBuffer: 1 << 26,
  })) as Array<{ t: number; robotId: string; transition: string }>;
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const lines = ['# System net', ''];
  const warehouse = starter('smart-warehouse');
  const home = starter('smart-home');
  for (const source of [warehouse, home]) {
    const language = behaviourLanguage(source.metamodel);
    const findings = behaviourFindings(behaviourElements(source.model.elements, language), language);
    lines.push(`## ${source.name}`, '', `The check of each behaviour alone gives ${findings.length} findings.`, '');
    const net = netOf(source);
    fs.writeFileSync(path.join(outDir, `${source.name}-net.json`), JSON.stringify(net, null, 2));
    report(source, 'Room from the rules', net, lines);
    if (source.binding.areas.length + source.binding.sites.length > 0) {
      report(source, 'Room for two owners everywhere', roomyNetOf(source), lines);
    }
  }

  const net = roomyNetOf(warehouse);
  const work = new Set(net.transitions.filter(t => !t.id.endsWith('/advance')).map(t => t.id));
  const predicted = simulateSystemNet(net, SECONDS).firings.filter(firing => work.has(firing.transition));
  const brain = await brainSteps(warehouse);
  const name = namesOf(warehouse.model);
  lines.push('## Times against the robot brain', '',
    `The brain drives robots that follow it exactly, for ${SECONDS} s. This is not an Isaac Sim run.`, '',
    '| Robot | Steps, net | Steps, brain | Same order | Drops, net | Drops, brain | Median carry time, net | Median carry time, brain |', '|---|---|---|---|---|---|---|---|');
  [...new Set(predicted.map(firing => firing.owner))].sort().forEach(owner => {
    const mine = predicted.filter(firing => firing.owner === owner);
    const its = brain.filter(step => step.robotId === owner);
    const shared = Math.min(mine.length, its.length);
    let same = 0;
    while (same < shared && mine[same].transition === its[same].transition) same += 1;
    /** Seconds from a pick to the drop right after it. */
    const carry = (steps: Array<{ t: number; transition: string }>) => {
      const times = steps.flatMap((step, i) => (
        i > 0 && name(step.transition) === 'Dropped off' && name(steps[i - 1].transition) === 'Picked up' ? [step.t - steps[i - 1].t] : []
      )).sort((a, b) => a - b);
      return times.length > 0 ? `${times[Math.floor(times.length / 2)].toFixed(1)} s` : 'none';
    };
    const drops = (steps: Array<{ transition: string }>) => steps.filter(step => name(step.transition) === 'Dropped off').length;
    lines.push(`| ${name(owner)} | ${mine.length} | ${its.length} | first ${same} | ${drops(mine)} | ${drops(its)} | ${carry(mine)} | ${carry(its)} |`);
  });
  lines.push('');
  const file = path.join(outDir, 'report.md');
  fs.writeFileSync(file, lines.join('\n'));
  console.log(lines.join('\n'));
}

main().catch(error => { console.error(error); process.exit(1); });
