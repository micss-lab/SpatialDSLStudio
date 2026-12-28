/** Reads recordings from files and writes twin loop reports as text. The analysis is the one that Studio uses for its runs. */
import fs from 'fs';
import { ElementRef, ObservationLog, TraceChain, TwinReport, parseObservationLog } from '../../backend/src/services/cloud-run/run-report';

export * from '../../backend/src/services/cloud-run/run-report';

export const readObservationLog = (file: string): ObservationLog => parseObservationLog(fs.readFileSync(file, 'utf8'), file);

export const shortHash = (hash: string): string => hash.replace(/^sha256:/, '').slice(0, 12);

const traceCell = (trace: TraceChain): string => (
  `${trace.elementName} (${trace.className})<br>\`${trace.prim}\`<br>${trace.generatedFile || 'unknown file'}`
  + (trace.template ? ` from template "${trace.template.name}"` : '<br>Template information is unavailable.')
);

export function renderReport(title: string, report: TwinReport): string {
  const { provenance, summary } = report;
  const lines = [
    `# Twin loop report: ${title}`,
    '',
    `Observation source **${provenance.observation.source}**: ${provenance.observation.samples} samples over `
    + `${provenance.observation.durationS} s, ${provenance.observation.tracedElements} traced elements `
    + `(${provenance.observation.controlledElements} driven by the simulator). Model \`${shortHash(provenance.modelHash)}\`, `
    + `tolerance ${provenance.tolerances.positionMm} mm / ${provenance.tolerances.angleDeg} deg.`,
    '',
    '| Finding | Count |',
    '| --- | ---: |',
    `| Realization offsets (authored pose never reached) | ${summary.realizationOffsets} |`,
    `| Runtime drifts (undriven element moved) | ${summary.runtimeDrifts} |`,
    `| Rule violations at runtime only | ${summary.runtimeRuleViolations} |`,
    `| Design-time rule issues not observed at runtime | ${summary.designViolationsNotObserved} |`,
    `| Design-time rule issues | ${summary.designRuleIssues} |`,
    `| Behaviour steps (fired transitions) | ${summary.behaviourSteps} |`,
    '',
  ];
  if (report.deviations.length > 0) {
    const delta = (mm: { x: number; y: number; z: number }, yaw: number): string => `${mm.x}, ${mm.y}, ${mm.z} / ${yaw}`;
    lines.push('## Deviations', '',
      'Realization offsets are measured from the authored pose, runtime drifts from the first sample.', '',
      '| Kind | Onset (s) | At onset: x, y, z (mm) / yaw (deg) | At end | Traced to |', '| --- | ---: | --- | --- | --- |');
    report.deviations.forEach(item => lines.push(
      `| ${item.kind} | ${item.onsetT} | ${delta(item.deltaMm, item.deltaYawDeg)} | ${delta(item.finalDeltaMm, item.finalDeltaYawDeg)} | ${traceCell(item.trace)} |`
    ));
    lines.push('');
  }
  if (report.ruleFindings.length > 0) {
    lines.push('## Rule verdicts that differ between model and run', '',
      '| Kind | Rule | Differs from first to last (s) | Samples | Message | Elements |', '| --- | --- | --- | ---: | --- | --- |');
    report.ruleFindings.forEach(item => lines.push(
      `| ${item.kind} | ${item.ruleName} (${item.severity}) | ${item.firstT} to ${item.lastT} | ${item.samples} | ${item.message} | ${item.elements.map(trace => trace.elementName).join(', ')} |`
    ));
    lines.push('');
  }
  if (report.motion.length > 0) {
    lines.push('## Driven elements', '', '| Element | Path length (mm) |', '| --- | ---: |');
    report.motion.forEach(item => lines.push(`| ${item.trace.elementName} | ${item.pathLengthMm} |`));
    lines.push('');
  }
  if (report.behaviour.length > 0) {
    const place = (ref?: ElementRef): string => ref?.elementName ?? 'unknown';
    lines.push('## Behaviour steps', '', 'Each step is a transition of the robot\'s behaviour that the robot brain fired.', '');
    report.behaviour.forEach(({ robot, steps }) => {
      lines.push(`### ${robot.elementName}`, '', '| Time (s) | Transition | From | To | Transition element |', '| ---: | --- | --- | --- | --- |');
      steps.forEach(step => lines.push(
        `| ${step.t} | ${step.transition.elementName} | ${place(step.from)} | ${place(step.to)} | \`${step.transition.elementId}\` |`
      ));
      lines.push('');
    });
  }
  lines.push('## Reconciliation proposal', '');
  if (report.reconciliation.patch.length === 0) {
    lines.push('The final observed state agrees with the model; nothing to reconcile.', '');
  } else {
    lines.push('Accepting the observed state would change the model as follows (`reconciled-model.json`):', '',
      '| Element | Attribute | From | To |', '| --- | --- | --- | --- |');
    report.reconciliation.patch.forEach(entry => lines.push(
      `| ${entry.elementName} | ${entry.path} | \`${JSON.stringify(entry.from)}\` | \`${JSON.stringify(entry.to)}\` |`
    ));
    lines.push('');
    const { introduced, resolved } = report.reconciliation.ruleImpact;
    if (introduced.length > 0) lines.push('Rule issues the accepted model would gain:', '', ...introduced.map(text => `- ${text}`), '');
    if (resolved.length > 0) lines.push('Rule issues the accepted model would lose:', '', ...resolved.map(text => `- ${text}`), '');
    if (introduced.length === 0 && resolved.length === 0) lines.push('The accepted model has the same rule verdicts as the design model.', '');
  }
  return lines.join('\n');
}
