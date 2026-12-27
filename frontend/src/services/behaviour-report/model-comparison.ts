import { CheckReport } from './check-report';
import { csvOf } from './csv';
import { RunReport } from './run-report';
import { timeText } from './timeline';

/** The results of one model, or the reasons why Studio could not make them. */
export interface ModelResult {
  name: string;
  problems: string[];
  check?: CheckReport;
  run?: RunReport;
}

export interface ComparisonRow {
  label: string;
  cells: string[];
}

const VERDICT = { ok: 'OK', problem: 'An owner can get stuck', incomplete: 'Not finished' };
const NONE = '-';

const runText = ({ stopped, end }: RunReport): string => {
  if (!stopped) return `Went on for ${timeText(end)}`;
  return stopped.every(({ kind }) => kind === 'finished') ? `Finished after ${timeText(end)}` : `Stopped after ${timeText(end)}`;
};

const blockedSeconds = ({ behaviours }: RunReport): number => (
  behaviours.flatMap(({ owners }) => owners).reduce((sum, owner) => sum + owner.blockedSeconds, 0)
);

const busiest = ({ use: [first] }: RunReport): string => {
  const percent = first ? Math.round(first.use * 100) : 0;
  return percent > 0 ? `${first.unit.name}, ${percent}%` : NONE;
};

/** Copies of a model have other element IDs, so a transition is the same one when the names are the same. */
const firedOf = ({ fired }: RunReport): Map<string, number> => fired.reduce((times, row) => {
  const key = `${row.behaviour.name}: ${row.transition.name}`;
  return times.set(key, (times.get(key) || 0) + row.times);
}, new Map<string, number>());

/** One row for each measure, with a cell for each model. */
export function comparisonRows(results: ModelResult[]): ComparisonRow[] {
  const ofRun = (label: string, text: (run: RunReport) => string): ComparisonRow => (
    { label, cells: results.map(({ run }) => (run ? text(run) : NONE)) }
  );
  const fired = results.map(({ run }) => (run ? firedOf(run) : new Map<string, number>()));
  const transitions = Array.from(new Set(fired.flatMap(times => Array.from(times.keys()))));
  return [
    { label: 'Check', cells: results.map(({ problems, check }) => (check ? VERDICT[check.verdict] : problems.join(' ') || NONE)) },
    ofRun('Timed run', runText),
    ofRun('Time that owners were blocked, together', run => timeText(blockedSeconds(run))),
    ofRun('Busiest area or resource', busiest),
    ...transitions.map(name => ({
      label: `Times fired, ${name}`,
      cells: fired.map((times, index) => (results[index].run && times.has(name) ? times.get(name)!.toLocaleString('en-US') : NONE)),
    })),
  ];
}

export const comparisonCsv = (results: ModelResult[]): string => (
  csvOf([['measure', ...results.map(({ name }) => name)], ...comparisonRows(results).map(({ label, cells }) => [label, ...cells])])
);
