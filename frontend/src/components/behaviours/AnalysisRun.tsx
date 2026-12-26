import React, { useMemo } from 'react';
import {
  Alert, Box, Button, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { NetNames, RunReport, UseRow, listOf, runCsv, runReport, timelineCsv } from '../../services/behaviour-report';
import { timeText } from '../../services/behaviour-report/timeline';
import { SystemNet } from '../../services/system-net/timed-net';
import { downloadFile } from '../codegeneration/utils/fileDownload';
import { AnalysisProgress, ElementName, SentenceText, useAnalysis } from './AnalysisParts';
import { AnalysisTimeline } from './AnalysisTimeline';

const percent = (use: number): string => `${Math.round(use * 100)}%`;

const UseBars: React.FC<{ title: string; help: string; rows: UseRow[] }> = ({ title, help, rows }) => {
  const used = rows.filter(row => row.use > 0), unused = rows.filter(row => row.use === 0);
  if (rows.length === 0) return null;
  return (
    <Box>
      <Typography component="h3" variant="subtitle1">{title}</Typography>
      <Typography variant="body2" color="text.secondary" gutterBottom>{help}</Typography>
      <Box component="ul" aria-label={title} sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {used.map(({ id, unit, total, use }) => (
          <Stack key={id} component="li" direction="row" spacing={2} alignItems="center" sx={{ py: 0.25 }}>
            <Typography variant="body2" sx={{ width: 220, flexShrink: 0, overflowWrap: 'anywhere' }}>
              <ElementName value={unit} />{total > 1 && ` (${total})`}
            </Typography>
            <Box aria-hidden sx={{ flexGrow: 1, height: 10, bgcolor: '#cce3fd', borderRadius: '0 4px 4px 0', overflow: 'hidden' }}>
              <Box sx={{ width: `${Math.min(100, use * 100)}%`, height: 1, bgcolor: '#257de0', borderRadius: '0 4px 4px 0' }} />
            </Box>
            <Typography variant="body2" sx={{ width: 44, textAlign: 'right' }}>{percent(use)}</Typography>
          </Stack>
        ))}
      </Box>
      {unused.length > 0 && (
        <Typography variant="body2" sx={{ mt: 0.5 }}>Not used in this run: <SentenceText value={listOf(unused.map(({ unit }) => unit))} />.</Typography>
      )}
    </Box>
  );
};

const RunResult: React.FC<{ report: RunReport }> = ({ report }) => (
  <>
    {report.stopped ? (
      <Alert severity={report.stopped.every(({ kind }) => kind === 'finished') ? 'info' : 'warning'}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {report.stopped.every(({ kind }) => kind === 'finished')
            ? `The run ended after ${timeText(report.end)}, because every owner has finished.`
            : `The run stopped after ${timeText(report.end)}, because no owner can move again.`}
        </Typography>
        <Box component="ul" sx={{ my: 0.5, pl: 2.5 }}>
          {report.stopped.map(({ owner, sentences }) => (
            <li key={owner}>
              {sentences.map((sentence, index) => <React.Fragment key={index}><SentenceText value={sentence} />{' '}</React.Fragment>)}
            </li>
          ))}
        </Box>
      </Alert>
    ) : <Typography variant="body2">The run went on for all of its {timeText(report.end)}.</Typography>}
    {report.end > 0 && (
      <>
        <Typography component="h3" variant="subtitle1">Timeline</Typography>
        {report.behaviours.filter(({ owners }) => owners.length > 0).map(item => (
          <AnalysisTimeline key={item.behaviour.id || item.behaviour.name} report={item} end={report.end} />
        ))}
        <UseBars title="Use of shared resources" help="How much of the time each resource was taken."
          rows={report.use.filter(({ space }) => !space)} />
        <UseBars title="Use of areas" help="How much of the room in each area was taken, over the whole run."
          rows={report.use.filter(({ space }) => space)} />
      </>
    )}
    <Box>
      <Typography component="h3" variant="subtitle1">How often each transition fired</Typography>
      <TableContainer tabIndex={0} sx={{ maxHeight: 360 }}>
        <Table size="small" stickyHeader aria-label="How often each transition fired">
          <TableHead>
            <TableRow><TableCell>Behaviour</TableCell><TableCell>Transition</TableCell><TableCell align="right">Times</TableCell></TableRow>
          </TableHead>
          <TableBody>
            {report.fired.map(({ id, behaviour, transition, times }) => (
              <TableRow key={id}>
                <TableCell><ElementName value={behaviour} /></TableCell>
                <TableCell><ElementName value={transition} /></TableCell>
                <TableCell align="right">{times.toLocaleString('en-US')}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  </>
);

/** The number in a field, or undefined when it is not a number of at least `least`. */
export const secondsIn = (text: string, least: number): number | undefined => {
  const value = Number(text);
  return text.trim() !== '' && Number.isFinite(value) && value >= least ? value : undefined;
};

interface AnalysisRunProps {
  net: SystemNet;
  names: NetNames;
  source: string;
  fileName: string;
  seconds: string;
  onSeconds: (value: string) => void;
  eventSeconds: string;
  onEventSeconds: (value: string) => void;
}

export const AnalysisRun: React.FC<AnalysisRunProps> = ({
  net, names, source, fileName, seconds, onSeconds, eventSeconds, onEventSeconds,
}) => {
  const length = secondsIn(seconds, 1), event = secondsIn(eventSeconds, 0);
  const { state, start, cancel } = useAnalysis<{ kind: 'run'; net: SystemNet; seconds: number }>(JSON.stringify([source, seconds, eventSeconds]));
  const run = state.status === 'done' ? state.result[0] : undefined;
  const report = useMemo(() => (run ? runReport(net, names, run) : undefined), [run, net, names]);

  return (
    <Paper component="section" variant="outlined" sx={{ p: 2 }} aria-label="Timed run">
      <Stack spacing={2}>
        <Box>
          <Typography component="h2" variant="h6">Timed run</Typography>
          <Typography variant="body2" color="text.secondary">
            Studio calculates one run from the times in the rules. It is an estimate, not a simulation with physics.
            Another order or other times can give a different run.
          </Typography>
        </Box>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="flex-start">
          <TextField size="small" type="number" label="Run for (seconds)" value={seconds} onChange={({ target }) => onSeconds(target.value)}
            error={length === undefined} helperText={length === undefined ? 'Give a number of 1 or more.' : timeText(length)}
            slotProps={{ htmlInput: { min: 1 } }} />
          <TextField size="small" type="number" label="Seconds until an outside event, when its rule does not say it" value={eventSeconds}
            onChange={({ target }) => onEventSeconds(target.value)} error={event === undefined} sx={{ flexGrow: 1 }}
            helperText={event === undefined ? 'Give a number of 0 or more.' : 'Studio does not know when a person or a sensor acts, so the run expects it after this time.'}
            slotProps={{ htmlInput: { min: 0 } }} />
        </Stack>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button variant="contained" disabled={state.status === 'running' || length === undefined || event === undefined}
            onClick={() => start([{ kind: 'run', net, seconds: length! }])}>
            Run
          </Button>
          {report && (
            <>
              <Button onClick={() => downloadFile(timelineCsv(report), `${fileName}-timeline.csv`)}>Download timeline (CSV)</Button>
              <Button onClick={() => downloadFile(runCsv(report), `${fileName}-run.csv`)}>Download totals (CSV)</Button>
            </>
          )}
        </Stack>
        <AnalysisProgress net={net} names={names} state={state} onCancel={cancel} label="Studio calculates the run." />
        {report && <RunResult report={report} />}
      </Stack>
    </Paper>
  );
};
