import React, { useMemo, useState } from 'react';
import { Alert, Box, Button, Paper, Stack, Typography } from '@mui/material';
import { Metamodel, Model } from '../../models/types';
import { behaviourElements, behaviourLanguage } from '../../services/behaviour/behaviour-net';
import { BehaviourFinding, behaviourFindings } from '../../services/behaviour/behaviour-analysis';
import { ruleFindings, rulesOf } from '../../services/behaviour/rules';
import { namesOf } from '../../services/behaviour-report';
import { systemNetOf } from '../../services/system-net/system-net';
import { downloadFile } from '../codegeneration/utils/fileDownload';
import { AnalysisCheck } from './AnalysisCheck';
import { AnalysisCompare } from './AnalysisCompare';
import { ElementLinksProvider, ShowElement } from './AnalysisParts';
import { AnalysisRun, secondsIn } from './AnalysisRun';
import { BehaviourTab, BehaviourTabProps } from './types';

const EVENT_SECONDS = 60;

/** The tab where the user can repair what stops the analysis. */
function tabToFix(metamodel: Metamodel): BehaviourTab {
  try {
    const ready = behaviourLanguage(metamodel).importsLibrary && ruleFindings(metamodel, rulesOf(metamodel)).length === 0;
    return ready ? 'behaviours' : 'language';
  } catch {
    return 'language';
  }
}

function findingsOf(model: Model, metamodel: Metamodel): BehaviourFinding[] {
  const language = behaviourLanguage(metamodel);
  return language.importsLibrary ? behaviourFindings(behaviourElements(model.elements, language), language) : [];
}

const FindingList: React.FC<{ findings: BehaviourFinding[] }> = ({ findings }) => (
  <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
    {findings.map(({ message, elementId }, index) => (
      <li key={index}>{message}{elementId && <ShowElement elementId={elementId} />}</li>
    ))}
  </Box>
);

const Analysis: React.FC<BehaviourTabProps & { model: Model }> = ({ metamodel, model, models = [], onOpenTab }) => {
  const [seconds, setSeconds] = useState('3600');
  const [eventText, setEventText] = useState(String(EVENT_SECONDS));
  const eventSeconds = secondsIn(eventText, 0) ?? EVENT_SECONDS;
  // The services can change a model in place, so its text says if it changed.
  const source = JSON.stringify([model, metamodel]);
  /* eslint-disable react-hooks/exhaustive-deps */
  const { net, problems } = useMemo(() => systemNetOf(model, metamodel, { eventSeconds }), [source, eventSeconds]);
  const names = useMemo(() => net && namesOf(net, model), [net]);
  const findings = useMemo(() => findingsOf(model, metamodel), [source]);
  /* eslint-enable react-hooks/exhaustive-deps */
  const others = findings.filter(({ message }) => problems.indexOf(message) < 0);
  const errors = others.filter(({ severity }) => severity === 'error'), warnings = others.filter(({ severity }) => severity !== 'error');
  const fix = problems.length > 0 ? tabToFix(metamodel) : undefined;
  const fileName = model.name.trim().replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'model';

  return (
    <Stack spacing={2}>
      <Box>
        <Typography>
          Check that the behaviours of all elements of &quot;{model.name}&quot; work together, and estimate what happens over time.
        </Typography>
        <Typography variant="body2" color="text.secondary">
          An owner is an element that follows a behaviour. Owners can wait for each other when they share a resource or an area.
        </Typography>
      </Box>
      {fix && (
        <Alert severity="error" action={(
          <Button color="inherit" size="small" onClick={() => onOpenTab(fix)}>
            {fix === 'language' ? 'Open the Language tab' : 'Open the Behaviours tab'}
          </Button>
        )}>
          Studio cannot check or run this model yet.
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>{problems.map((problem, index) => <li key={index}>{problem}</li>)}</Box>
        </Alert>
      )}
      {others.length > 0 && (
        <Paper component="section" variant="outlined" sx={{ p: 2 }} aria-label="Each behaviour by itself">
          <Typography component="h2" variant="h6" gutterBottom>Each behaviour by itself</Typography>
          <Stack spacing={1}>
            {errors.length > 0 && <Alert severity="error"><FindingList findings={errors} /></Alert>}
            {warnings.length > 0 && <Alert severity="warning"><FindingList findings={warnings} /></Alert>}
          </Stack>
        </Paper>
      )}
      {net && names && (
        <>
          <AnalysisCheck net={net} names={names} source={source} fileName={fileName} />
          <AnalysisRun net={net} names={names} source={source} fileName={fileName}
            seconds={seconds} onSeconds={setSeconds} eventSeconds={eventText} onEventSeconds={setEventText} />
          <AnalysisCompare metamodel={metamodel} model={model} models={models} seconds={secondsIn(seconds, 1)} eventSeconds={eventSeconds} />
          <Paper component="section" variant="outlined" sx={{ p: 2 }} aria-label="Petri net">
            <Typography component="h2" variant="h6">Petri net</Typography>
            <Typography variant="body2" color="text.secondary" gutterBottom>
              Studio made one Petri net from all behaviours: {net.places.length} places and {net.transitions.length} transitions.
              You can read it with your own tool. It is plain JSON.
            </Typography>
            <Button onClick={() => downloadFile(JSON.stringify(net, null, 2), `${fileName}-petri-net.json`)}>Download net (JSON)</Button>
          </Paper>
        </>
      )}
    </Stack>
  );
};

/** The "Check and run" step: the check of the whole system, one timed run, and the net as a file. */
export const AnalysisTab: React.FC<BehaviourTabProps> = props => {
  const { model, metamodel, projectId } = props;
  if (!model) {
    return <Alert severity="info">There is no model of &quot;{metamodel.name}&quot; yet. Make a model on the Models page, then come back.</Alert>;
  }
  return <ElementLinksProvider projectId={projectId} model={model}><Analysis {...props} model={model} /></ElementLinksProvider>;
};
