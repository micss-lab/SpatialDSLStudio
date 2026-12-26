import { CheckReport, CoverageReport } from './check-report';
import { textOf } from './names';
import { RunReport } from './run-report';

type Cell = string | number;

/** A name can start with a sign that a spreadsheet reads as a formula. */
const cellText = (cell: Cell): string => {
  if (typeof cell === 'number') return String(Math.round(cell * 1000) / 1000);
  const text = /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const csvOf = (rows: Cell[][]): string => `${rows.map(row => row.map(cellText).join(',')).join('\r\n')}\r\n`;

/** One row for each time that an owner is in a state or is blocked. */
export function timelineCsv(report: RunReport): string {
  const rows: Cell[][] = [['behaviour', 'owner', 'kind', 'state', 'from_s', 'to_s', 'seconds']];
  report.behaviours.forEach(({ behaviour, states, owners }) => {
    const stateName: Record<string, string> = {};
    states.forEach(({ id, state }) => { stateName[id] = state.name; });
    owners.forEach(({ name, stays, blocked }) => {
      stays.forEach(({ place, from, to }) => rows.push([behaviour.name, name.name, 'state', stateName[place], from, to, to - from]));
      blocked.forEach(({ from, to }) => rows.push([behaviour.name, name.name, 'blocked', '', from, to, to - from]));
    });
  });
  return csvOf(rows);
}

/** The totals of a run, one number in each row. */
export function runCsv(report: RunReport): string {
  const rows: Cell[][] = [['measure', 'behaviour', 'name', 'state', 'value', 'unit'], ['run length', '', '', '', report.end, 's']];
  report.behaviours.forEach(({ behaviour, states, owners }) => owners.forEach(({ name, seconds, blockedSeconds }) => {
    states.forEach(({ id, state }) => rows.push(['time in state', behaviour.name, name.name, state.name, seconds[id] || 0, 's']));
    rows.push(['time blocked', behaviour.name, name.name, '', blockedSeconds, 's']);
  }));
  report.use.forEach(({ unit, space, use }) => rows.push([space ? 'area use' : 'resource use', '', unit.name, '', use * 100, '%']));
  report.fired.forEach(({ behaviour, transition, times }) => rows.push(['transition count', behaviour.name, transition.name, '', times, 'times']));
  (report.stopped || []).forEach(({ sentences }) => rows.push(['stopped', '', sentences.map(textOf).join(' '), '', report.end, 's']));
  return csvOf(rows);
}

export function checkCsv(checks: Array<{ name: string; report: CheckReport }>, coverage: CoverageReport): string {
  const rows: Cell[][] = [['check', 'kind', 'number', 'behaviour', 'text']];
  checks.forEach(({ name, report }) => {
    rows.push([name, 'result', '', '', report.headline]);
    report.waits.forEach(({ sentences }, index) => rows.push([name, 'stuck owner', index + 1, '', sentences.map(textOf).join(' ')]));
    report.steps.forEach((step, index) => rows.push([name, 'step', index + 1, '', textOf(step)]));
  });
  coverage.states.forEach(({ behaviour, state, most }) => rows.push(['', 'most owners at the same time', most, behaviour.name, state.name]));
  coverage.neverFired.forEach(({ behaviour, transition }) => rows.push(['', 'transition that never fires', '', behaviour.name, transition.name]));
  return csvOf(rows);
}
