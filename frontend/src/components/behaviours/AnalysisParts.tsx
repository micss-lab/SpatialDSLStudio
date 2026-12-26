import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, LinearProgress, Link, Stack, Typography } from '@mui/material';
import { Model } from '../../models/types';
import { AnalysisJob, AnalysisResult } from '../../services/behaviour-report/analysis-jobs';
import { NetNames, Named, Sentence, errorText } from '../../services/behaviour-report';
import { SystemNet } from '../../services/system-net/timed-net';
import { diagramService, viewValidationService } from '../../services/diagram';
import viewpointService from '../../services/viewpoint.service';

const ElementLinks = createContext<(elementId: string) => string | undefined>(() => undefined);

/** Lets the names inside it open a view that shows their element. */
export const ElementLinksProvider: React.FC<{ projectId: string; model: Model; children: React.ReactNode }> = ({ projectId, model, children }) => {
  const linkOf = useMemo(() => {
    const views = diagramService.getDiagramsByModelId(model.id).filter(view => {
      const representation = viewpointService.resolveRepresentationDescription(view).representationDescription
        || viewpointService.resolveDefaultForMetamodel(model.conformsTo).representationDescription;
      return !representation?.kind || representation.kind === 'diagram';
    });
    const known: Record<string, string | undefined> = {};
    return (elementId: string) => {
      if (!(elementId in known)) {
        const view = views.find(candidate => viewValidationService.findElementForIssue(candidate, { elementId, severity: 'info', message: '' }));
        known[elementId] = view && `/projects/${projectId}/views/${view.id}?element=${encodeURIComponent(elementId)}`;
      }
      return known[elementId];
    };
  }, [projectId, model]);
  return <ElementLinks.Provider value={linkOf}>{children}</ElementLinks.Provider>;
};

export const ElementName: React.FC<{ value: Named }> = ({ value }) => {
  const to = useContext(ElementLinks)(value.id || '');
  return value.id && to ? <Link component={RouterLink} to={to} title="Open in a view">{value.name}</Link> : <>{value.name}</>;
};

export const ShowElement: React.FC<{ elementId: string }> = ({ elementId }) => {
  const to = useContext(ElementLinks)(elementId);
  return to ? <> <Link component={RouterLink} to={to}>Show in a view</Link></> : null;
};

export const SentenceText: React.FC<{ value: Sentence }> = ({ value }) => (
  <>{value.map((part, index) => (typeof part === 'string' ? part : <ElementName key={index} value={part} />))}</>
);

type JobState<R> =
  | { status: 'idle' }
  | { status: 'running' | 'stopped'; source: string }
  | { status: 'done'; source: string; result: R }
  | { status: 'failed'; source: string; message: string };

export type ShownState<R> = JobState<R> | { status: 'outdated' };

/**
 * Runs analysis jobs. `source` identifies the data that the jobs read: a
 * result of other data is out of date, and a job on other data stops.
 */
export function useAnalysis<J extends AnalysisJob>(source: string) {
  const [state, setState] = useState<JobState<Array<AnalysisResult<J>>>>({ status: 'idle' });
  const stop = useRef<() => void>(() => undefined);
  useEffect(() => () => stop.current(), [source]);

  const start = (jobs: J[]) => {
    stop.current();
    let stopped = false;
    let cancels: Array<() => void> = [];
    const finish = (next: JobState<Array<AnalysisResult<J>>>) => {
      if (stopped) return;
      stop.current();
      setState(next);
    };
    stop.current = () => {
      stopped = true;
      cancels.forEach(cancel => cancel());
      cancels = [];
      setState(current => (current.status === 'running' ? { status: 'stopped', source } : current));
    };
    setState({ status: 'running', source });
    // Loaded on demand, because only a bundler can load the module that starts a worker.
    import('../../services/behaviour-report/analysis-client').then(({ startJob }) => {
      if (stopped) return undefined;
      const running = jobs.map(job => startJob(job));
      cancels = running.map(({ cancel }) => cancel);
      return Promise.all(running.map(({ result }) => result));
    }).then(result => {
      if (result) finish({ status: 'done', source, result });
    }).catch(error => finish({ status: 'failed', source, message: error instanceof Error ? error.message : String(error) }));
  };
  const shown: ShownState<Array<AnalysisResult<J>>> = state.status === 'idle' || state.source === source ? state : { status: 'outdated' };
  return { state: shown, start, cancel: () => stop.current() };
}

/** The progress, stop and failure messages that every analysis shows. */
export const AnalysisProgress: React.FC<{
  net: SystemNet; names: NetNames; state: ShownState<unknown>; label: string; onCancel: () => void;
}> = ({ net, names, state, label, onCancel }) => (
  <Box role="status">
    {state.status === 'running' && (
      <Stack direction="row" spacing={2} alignItems="center">
        <Box sx={{ flexGrow: 1 }}>
          <Typography variant="body2" gutterBottom>{label}</Typography>
          <LinearProgress aria-label={label} />
        </Box>
        <Button variant="outlined" onClick={onCancel}>Cancel</Button>
      </Stack>
    )}
    {state.status === 'done' && <Typography variant="body2">Done. The result is below.</Typography>}
    {state.status === 'stopped' && <Typography variant="body2">You stopped it. There is no result.</Typography>}
    {state.status === 'outdated' && (
      <Typography variant="body2">The last result is out of date, because the model, the rules or the settings changed. Start again.</Typography>
    )}
    {state.status === 'failed' && <Typography variant="body2" color="error">{errorText(net, names, state.message)}</Typography>}
  </Box>
);
