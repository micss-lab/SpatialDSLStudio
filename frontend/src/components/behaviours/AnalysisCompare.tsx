import React, { useMemo, useState } from 'react';
import {
  Box, Button, Checkbox, FormControlLabel, FormGroup, LinearProgress, Paper, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Typography,
} from '@mui/material';
import { Metamodel, Model } from '../../models/types';
import { ModelResult, checkReport, comparisonCsv, comparisonRows, namesOf, runReport } from '../../services/behaviour-report';
import { AnalysisJob } from '../../services/behaviour-report/analysis-jobs';
import { timeText } from '../../services/behaviour-report/timeline';
import { systemNetOf } from '../../services/system-net/system-net';
import { SystemCheck, SystemRun } from '../../services/system-net/timed-net';
import { downloadFile } from '../codegeneration/utils/fileDownload';
import { useAnalysis } from './AnalysisParts';

/** Each model needs two calculations at the same time. */
const MOST_MODELS = 4;

interface AnalysisCompareProps {
  metamodel: Metamodel;
  /** The model of the page. It is always in the comparison. */
  model: Model;
  models: Model[];
  /** The length of the timed run, or undefined when its field has no number. */
  seconds?: number;
  eventSeconds: number;
}

/** The check and the timed run of a number of models of one language, in one table. */
export const AnalysisCompare: React.FC<AnalysisCompareProps> = ({ metamodel, model, models, seconds, eventSeconds }) => {
  const others = models.filter(({ id }) => id !== model.id);
  const [chosen, setChosen] = useState<string[]>([]);
  const compared = [model, ...others.filter(({ id }) => chosen.includes(id))];
  const source = JSON.stringify([metamodel, compared, seconds, eventSeconds]);
  // The services can change a model in place, so its text says if it changed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const nets = useMemo(() => compared.map(item => systemNetOf(item, metamodel, { eventSeconds })), [source]);
  const { state, start, cancel } = useAnalysis<AnalysisJob>(source);

  const results = useMemo((): ModelResult[] | undefined => {
    if (state.status !== 'done') return undefined;
    const answers = [...state.result];
    return nets.map(({ net, problems }, index) => {
      const { name } = compared[index];
      if (!net) return { name, problems };
      const names = namesOf(net, compared[index]);
      const [check, run] = answers.splice(0, 2) as [SystemCheck, SystemRun];
      return { name, problems, check: checkReport(net, names, check), run: runReport(net, names, run) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, nets]);

  const compare = () => start(nets.flatMap(({ net }): AnalysisJob[] => (
    net ? [{ kind: 'check', net, trustOutside: false }, { kind: 'run', net, seconds: seconds! }] : []
  )));
  const toggle = (id: string) => setChosen(ids => (ids.includes(id) ? ids.filter(other => other !== id) : [...ids, id]));

  return (
    <Paper component="section" variant="outlined" sx={{ p: 2 }} aria-label="Compare models">
      <Stack spacing={2}>
        <Box>
          <Typography component="h2" variant="h6">Compare models</Typography>
          <Typography variant="body2" color="text.secondary">
            Compare &quot;{model.name}&quot; with other models of &quot;{metamodel.name}&quot;, for example with another layout.
            Studio checks and runs each model with the settings of the timed run.
          </Typography>
        </Box>
        {others.length === 0 ? (
          <Typography variant="body2">
            This project has no other model of the language. On the Models page, click Copy Model, change the copy, and come back.
          </Typography>
        ) : (
          <>
            <FormGroup row aria-label="Models to compare with">
              {others.map(({ id, name }) => (
                <FormControlLabel key={id} label={name} control={(
                  <Checkbox size="small" checked={chosen.includes(id)} onChange={() => toggle(id)}
                    disabled={!chosen.includes(id) && compared.length >= MOST_MODELS} />
                )} />
              ))}
            </FormGroup>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button variant="contained" onClick={compare}
                disabled={compared.length < 2 || seconds === undefined || state.status === 'running'}>
                Compare
              </Button>
              {state.status === 'running' && <Button variant="outlined" onClick={cancel}>Cancel</Button>}
              {results && <Button onClick={() => downloadFile(comparisonCsv(results), 'model-comparison.csv')}>Download comparison (CSV)</Button>}
            </Stack>
          </>
        )}
        <Box role="status">
          {state.status === 'running' && <LinearProgress aria-label="Studio checks and runs the models." />}
          {state.status === 'outdated' && <Typography variant="body2">The last comparison is out of date. Start again.</Typography>}
          {state.status === 'stopped' && <Typography variant="body2">You stopped it. There is no result.</Typography>}
          {state.status === 'failed' && <Typography variant="body2" color="error">{state.message}</Typography>}
        </Box>
        {results && (
          <TableContainer tabIndex={0}>
            <Table size="small" aria-label="Comparison of models">
              <TableHead>
                <TableRow>
                  <TableCell>{`Run of ${timeText(seconds!)}`}</TableCell>
                  {results.map(({ name }, index) => <TableCell key={index}>{name}</TableCell>)}
                </TableRow>
              </TableHead>
              <TableBody>
                {comparisonRows(results).map(({ label, cells }) => (
                  <TableRow key={label} sx={{ bgcolor: cells.some(cell => cell !== cells[0]) ? 'action.hover' : undefined }}>
                    <TableCell component="th" scope="row">{label}</TableCell>
                    {cells.map((cell, index) => <TableCell key={index}>{cell}</TableCell>)}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Stack>
    </Paper>
  );
};
