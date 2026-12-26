import React, { useMemo } from 'react';
import {
  Alert, AlertColor, AlertTitle, Box, Button, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@mui/material';
import {
  CheckReport, NetNames, Verdict, checkCsv, checkReport, coverageReport, listOf,
} from '../../services/behaviour-report';
import { SystemNet } from '../../services/system-net/timed-net';
import { downloadFile } from '../codegeneration/utils/fileDownload';
import { AnalysisProgress, ElementName, SentenceText, useAnalysis } from './AnalysisParts';

interface CheckJob {
  kind: 'check';
  net: SystemNet;
  trustOutside: boolean;
}

const CHECKS = [
  { trustOutside: true, name: 'Outside events can always happen' },
  { trustOutside: false, name: 'Nobody counts on an outside event' },
];

const LOOK: Record<Verdict, { severity: AlertColor; title: string }> = {
  ok: { severity: 'success', title: 'OK' },
  problem: { severity: 'error', title: 'Problem' },
  incomplete: { severity: 'warning', title: 'Incomplete' },
};

const CheckResult: React.FC<{ name: string; report: CheckReport }> = ({ name, report }) => (
  <Box component="section" aria-label={name}>
    <Typography component="h3" variant="subtitle1" gutterBottom>{name}</Typography>
    <Alert severity={LOOK[report.verdict].severity}>
      <AlertTitle>{LOOK[report.verdict].title}</AlertTitle>
      {report.headline}
    </Alert>
    {report.waits.length > 0 && (
      <>
        <Typography component="h4" variant="subtitle2" sx={{ mt: 2 }}>Who is stuck, in the nearest case</Typography>
        <Box component="ul" sx={{ mt: 0.5 }}>
          {report.waits.map(wait => (
            <li key={wait.owner}>
              {wait.sentences.map((sentence, index) => (
                <Typography key={index} variant="body2" component="span"><SentenceText value={sentence} />{' '}</Typography>
              ))}
            </li>
          ))}
        </Box>
        <Typography component="h4" variant="subtitle2">Steps that lead there</Typography>
        {report.steps.length === 0 ? <Typography variant="body2">None. It is so from the start.</Typography> : (
          <Box component="ol" tabIndex={0} aria-label={`Steps: ${name}`} sx={{ mt: 0.5, maxHeight: 300, overflowY: 'auto' }}>
            {report.steps.map((step, index) => (
              <Typography key={index} component="li" variant="body2"><SentenceText value={step} /></Typography>
            ))}
          </Box>
        )}
      </>
    )}
  </Box>
);

interface AnalysisCheckProps {
  net: SystemNet;
  names: NetNames;
  /** Identifies the model and the language that the net comes from. */
  source: string;
  fileName: string;
}

export const AnalysisCheck: React.FC<AnalysisCheckProps> = ({ net, names, source, fileName }) => {
  const { state, start, cancel } = useAnalysis<CheckJob>(source);
  const result = state.status === 'done' ? state.result : undefined;
  const reports = useMemo(() => {
    if (!result) return undefined;
    return {
      checks: CHECKS.map(({ name }, index) => ({ name, report: checkReport(net, names, result[index]) })),
      coverage: coverageReport(net, names, result[0]),
    };
  }, [result, net, names]);

  return (
    <Paper component="section" variant="outlined" sx={{ p: 2 }} aria-label="Check">
      <Stack spacing={2}>
        <Box>
          <Typography component="h2" variant="h6">Check</Typography>
          <Typography variant="body2" color="text.secondary">
            Studio follows every order in which the behaviours can go on, and looks for owners that can never move again.
            It does this two times. The first time, an outside event or a sensor can always happen.
            The second time, owners do not count on such an event to get out of a wait, so you also see the stops that only an event can end.
            A variable that a sensor measures, or that a rule estimates, can have any value in both checks.
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button variant="contained" disabled={state.status === 'running'}
            onClick={() => start(CHECKS.map(({ trustOutside }) => ({ kind: 'check', net, trustOutside })))}>
            Check all behaviours together
          </Button>
          {reports && (
            <Button onClick={() => downloadFile(checkCsv(reports.checks, reports.coverage), `${fileName}-check.csv`)}>Download check (CSV)</Button>
          )}
        </Stack>
        <AnalysisProgress net={net} names={names} state={state} onCancel={cancel} label="Studio checks the behaviours. A big system can take a minute or more." />
        {reports && (
          <>
            {reports.checks.map(({ name, report }) => <CheckResult key={name} name={name} report={report} />)}
            <Box>
              <Typography component="h3" variant="subtitle1">What the owners can do</Typography>
              <Typography variant="body2" color="text.secondary">
                From the check in which outside events can always happen.
                {!reports.coverage.complete && ' It is not complete, so the real numbers can be higher.'}
              </Typography>
              <TableContainer>
                <Table size="small" aria-label="The most owners in each state">
                  <TableHead>
                    <TableRow>
                      <TableCell>Behaviour</TableCell><TableCell>State</TableCell>
                      <TableCell align="right">Most owners at the same time</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {reports.coverage.states.map(({ behaviour, state: place, most, owners }, index) => (
                      <TableRow key={index}>
                        <TableCell><ElementName value={behaviour} /></TableCell>
                        <TableCell><ElementName value={place} /></TableCell>
                        <TableCell align="right">{reports.coverage.complete ? '' : 'at least '}{most} of {owners}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
              {reports.coverage.ends.length > 0 && (
                <Typography variant="body2" sx={{ mt: 1 }}>
                  Owners can finish in: <SentenceText value={listOf(reports.coverage.ends)} />. A finished owner has nothing left to do, so it does not count as stuck.
                </Typography>
              )}
              <Typography variant="body2" sx={{ mt: 1 }}>
                {!reports.coverage.complete ? 'The check is not complete, so Studio cannot say which transitions never fire.'
                  : reports.coverage.neverFired.length === 0 ? 'Every transition can fire.' : (
                    <>Transitions that never fire: <SentenceText value={listOf(reports.coverage.neverFired.map(({ transition }) => transition))} />. Look at their conditions, or remove them.</>
                  )}
              </Typography>
            </Box>
          </>
        )}
      </Stack>
    </Paper>
  );
};
