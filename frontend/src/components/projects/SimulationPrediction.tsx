import React, { useMemo } from 'react';
import {
  Alert, Box, Button, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@mui/material';
import { Metamodel, Model } from '../../models/types';
import { OwnerComparison, RecordedOwner, StepTimes, comparePrediction, namesOf } from '../../services/behaviour-report';
import { timeText } from '../../services/behaviour-report/timeline';
import { resolveSimulationElementId, SimulationReport } from '../../services/simulation-results.service';
import { systemNetOf } from '../../services/system-net/system-net';
import { SystemNet } from '../../services/system-net/timed-net';
import { AnalysisProgress, ElementLinksProvider, ElementName, useAnalysis } from '../behaviours/AnalysisParts';

/** The same default as on the Behaviours page. */
const EVENT_SECONDS = 60;

const secondsText = ({ seconds }: StepTimes): string => (seconds === undefined ? '-' : timeText(seconds));

const differenceText = (recorded: StepTimes, predicted: StepTimes): string => {
  if (recorded.seconds === undefined || predicted.seconds === undefined) return '-';
  const difference = Math.round((predicted.seconds - recorded.seconds) * 10) / 10;
  return `${difference > 0 ? '+' : ''}${difference} s`;
};

const orderText = ({ recorded, sameFromStart }: OwnerComparison): string => {
  if (recorded === 0) return 'The simulation has no steps of this element.';
  return sameFromStart === recorded
    ? `Same order: the estimate has each step of the simulation (${recorded}).`
    : `Same order for the first ${sameFromStart} of ${recorded} steps of the simulation. After that, the order is different.`;
};

const OwnerTable: React.FC<{ value: OwnerComparison }> = ({ value }) => (
  <Box>
    <Typography component="h3" variant="subtitle1" fontWeight={600}><ElementName value={value.owner} /></Typography>
    <Typography variant="body2" color="text.secondary" gutterBottom>{orderText(value)}</Typography>
    <TableContainer tabIndex={0}>
      <Table size="small" aria-label={`Estimate and simulation of ${value.owner.name}`}>
        <TableHead>
          <TableRow>
            <TableCell>Step</TableCell>
            <TableCell align="right">Times, simulation</TableCell>
            <TableCell align="right">Times, estimate</TableCell>
            <TableCell align="right">Time to get there, simulation</TableCell>
            <TableCell align="right">Time to get there, estimate</TableCell>
            <TableCell align="right">Difference</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {value.steps.map(({ transition, recorded, predicted }) => (
            <TableRow key={transition.id || transition.name}>
              <TableCell><ElementName value={transition} /></TableCell>
              <TableCell align="right">{recorded.times}</TableCell>
              <TableCell align="right">{predicted.times}</TableCell>
              <TableCell align="right">{secondsText(recorded)}</TableCell>
              <TableCell align="right">{secondsText(predicted)}</TableCell>
              <TableCell align="right">{differenceText(recorded, predicted)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  </Box>
);

interface SimulationPredictionProps {
  projectId: string;
  report: SimulationReport;
  model: Model;
  metamodel: Metamodel;
  elementIds?: Record<string, string>;
}

/** The timed run of the model next to the steps that a simulation recorded. */
export const SimulationPrediction: React.FC<SimulationPredictionProps> = ({ projectId, report, model, metamodel, elementIds }) => {
  const seconds = report.provenance.observation.durationS;
  // The services can change a model in place, so its text says if it changed.
  const source = JSON.stringify([model, metamodel, seconds]);
  /* eslint-disable react-hooks/exhaustive-deps */
  const { net, problems } = useMemo(() => systemNetOf(model, metamodel, { eventSeconds: EVENT_SECONDS }), [source]);
  const names = useMemo(() => net && namesOf(net, model), [net]);
  /* eslint-enable react-hooks/exhaustive-deps */
  const recording = useMemo((): RecordedOwner[] => {
    const idOf = (ref: Parameters<typeof resolveSimulationElementId>[1]) => (
      resolveSimulationElementId(report, ref, model, metamodel, elementIds) || ref.elementId
    );
    return report.behaviour.map(({ robot, steps }) => ({
      owner: idOf(robot), steps: steps.map(({ t, transition }) => ({ t, transition: idOf(transition) })),
    }));
  }, [report, model, metamodel, elementIds]);
  const { state, start, cancel } = useAnalysis<{ kind: 'run'; net: SystemNet; seconds: number }>(source);
  const owners = useMemo(() => (
    state.status === 'done' && net && names ? comparePrediction(net, names, state.result[0], recording) : undefined
  ), [state, net, names, recording]);

  return (
    <Paper component="section" variant="outlined" sx={{ p: 2 }} aria-label="Estimate and simulation">
      <Stack spacing={2}>
        <Box>
          <Typography component="h2" variant="h6">Estimate and simulation</Typography>
          <Typography variant="body2" color="text.secondary">
            Studio calculates a timed run of {timeText(seconds)} and puts it next to the simulation. The estimate uses the model
            as it is now. If you changed the model after the simulation, that is also a cause of differences.
          </Typography>
        </Box>
        {net && names ? (
          <>
            <Box>
              <Button variant="contained" disabled={state.status === 'running'} onClick={() => start([{ kind: 'run', net, seconds }])}>
                Compare with the estimate
              </Button>
            </Box>
            <AnalysisProgress net={net} names={names} state={state} onCancel={cancel} label="Studio calculates the run." />
          </>
        ) : (
          <Alert severity="info">
            Studio cannot calculate a run of this model.
            <Box component="ul" sx={{ m: 0, pl: 2.5 }}>{problems.map((problem, index) => <li key={index}>{problem}</li>)}</Box>
          </Alert>
        )}
        {owners && (owners.length === 0
          ? <Alert severity="info">The simulation has no steps of an element that follows a behaviour in this model.</Alert>
          : (
            <ElementLinksProvider projectId={projectId} model={model}>
              <Typography variant="body2" color="text.secondary">
                &quot;Time to get there&quot; is the time since the step before it. If a step occurs more than one time, it is the median.
              </Typography>
              {owners.map(value => <OwnerTable key={value.owner.id || value.owner.name} value={value} />)}
            </ElementLinksProvider>
          ))}
      </Stack>
    </Paper>
  );
};
