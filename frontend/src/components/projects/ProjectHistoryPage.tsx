import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Chip,
  CircularProgress, Container, MenuItem, Paper, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { useProject } from '../../contexts/ProjectContext';
import { HeadlessPipelineRun, ProjectCheckpoint, ProjectCheckpointDiff, ProjectCheckpointForkResult } from '../../models/lifecycle.types';
import { CodeGenerationResult } from '../../models/types';
import { apiClient } from '../../services/core';
import { lifecycleService } from '../../services/lifecycle.service';
import { CheckpointForkDialog } from './CheckpointForkDialog';
import { CheckpointBranchesPanel } from './CheckpointBranchesPanel';
import { downloadGeneratedFile } from '../codegeneration/utils/fileDownload';
import { checkpointLabel } from './checkpoint-label';
import { CheckpointChanges, CheckpointRestoreDialog } from './CheckpointRestoreDialog';
import { PipelineRunDialog, pipelineStepLabels } from './PipelineRunDialog';

const dateLabel = (value: string) => new Date(value).toLocaleString();
const errorMessage = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

interface CheckpointsProps {
  projectId: string;
  projectName: string;
  canCreate: boolean;
  canRestore: boolean;
  canFork: boolean;
  initialCheckpointId: string;
  initialAgainstId: string;
  recoveryId: string;
  onRestored: (checkpointId: string, recoveryId: string) => void;
  onForked: (result: ProjectCheckpointForkResult) => void;
}

function Checkpoints({
  projectId, projectName, canCreate, canRestore, canFork, initialCheckpointId, initialAgainstId, recoveryId, onRestored, onForked,
}: CheckpointsProps) {
  const [checkpoints, setCheckpoints] = useState<ProjectCheckpoint[] | null>(null);
  const [error, setError] = useState('');
  const [tag, setTag] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [sourceId, setSourceId] = useState(initialCheckpointId);
  const [againstId, setAgainstId] = useState(initialAgainstId === initialCheckpointId ? '' : initialAgainstId);
  const [diff, setDiff] = useState<ProjectCheckpointDiff | null>(null);
  const [diffLabel, setDiffLabel] = useState('');
  const [comparing, setComparing] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [action, setAction] = useState<{ kind: 'restore' | 'fork'; checkpoint: ProjectCheckpoint } | null>(null);

  const compare = useCallback(async (from: ProjectCheckpoint, against?: ProjectCheckpoint, isCurrent: () => boolean = () => true) => {
    setComparing(true);
    setError('');
    setDiff(null);
    try {
      const comparison = await lifecycleService.diffCheckpoint(projectId, from.id, against?.id);
      if (isCurrent()) {
        setDiff(comparison);
        setDiffLabel(`${checkpointLabel(from)} → ${against ? checkpointLabel(against) : 'Current project'}`);
      }
    } catch (error) {
      if (isCurrent()) setError(errorMessage(error, 'Could not compare checkpoints.'));
    } finally {
      if (isCurrent()) setComparing(false);
    }
  }, [projectId]);

  useEffect(() => {
    let active = true;
    lifecycleService.listCheckpoints(projectId).then(items => {
      if (!active) return;
      setCheckpoints(items);
      const from = items.find(checkpoint => checkpoint.id === initialCheckpointId);
      const against = items.find(checkpoint => checkpoint.id === initialAgainstId);
      if (from && against && from.id !== against.id) void compare(from, against, () => active);
    }).catch(error => {
      if (active) setError(errorMessage(error, 'Could not load checkpoints.'));
    });
    return () => { active = false; };
  }, [projectId, initialCheckpointId, initialAgainstId, compare, refresh]);

  const source = sourceId ? checkpoints?.find(item => item.id === sourceId) : checkpoints?.[0];
  const target = checkpoints?.find(item => item.id === againstId);
  const recovery = checkpoints?.find(item => item.id === recoveryId);

  const createCheckpoint = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const checkpoint = await lifecycleService.createCheckpoint(projectId, {
        tag: tag.trim() || undefined, message: message.trim() || undefined,
      });
      setCheckpoints(previous => [checkpoint, ...(previous ?? [])]);
      setSourceId(checkpoint.id);
      setDiff(null);
      setTag('');
      setMessage('');
    } catch (error) {
      setError(errorMessage(error, 'Could not create checkpoint.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack spacing={2}>
      {error && <Alert severity="error">{error}</Alert>}
      {checkpoints === null && !error && <CircularProgress size={24} aria-label="Loading checkpoints" />}
      {checkpoints === null && error && <Button onClick={() => { setError(''); setRefresh(value => value + 1); }}>Retry</Button>}
      {recovery && (
        <Alert severity="success" action={<Button component={Link} to={`?checkpoint=${encodeURIComponent(recovery.id)}`}
          color="inherit">View recovery checkpoint</Button>}>
          Restore completed. A recovery checkpoint contains the project state from before the restore.
        </Alert>
      )}
      {canCreate && checkpoints !== null && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Box component="form" onSubmit={createCheckpoint}>
            <Stack gap={2} direction={{ xs: 'column', md: 'row' }}>
              <TextField label="Tag" size="small" value={tag} onChange={event => setTag(event.target.value)}
                slotProps={{ htmlInput: { maxLength: 100 } }} />
              <TextField label="Message" size="small" value={message} onChange={event => setMessage(event.target.value)}
                slotProps={{ htmlInput: { maxLength: 1000 } }} sx={{ flexGrow: 1 }} />
              <Button type="submit" variant="contained" disabled={saving || comparing}>
                {saving ? 'Creating…' : 'Create checkpoint'}
              </Button>
            </Stack>
          </Box>
        </Paper>
      )}
      {checkpoints?.length === 0 && <Typography color="text.secondary">No checkpoints yet.</Typography>}
      {!!checkpoints?.length && sourceId && !source && (
        <Alert severity="warning">The linked checkpoint is unavailable in this project. Select another checkpoint to continue.</Alert>
      )}
      {!!checkpoints?.length && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Stack spacing={2}>
            <Stack gap={2} direction={{ xs: 'column', md: 'row' }}>
              <TextField select size="small" label="From checkpoint" value={source?.id ?? ''} disabled={comparing}
                onChange={event => {
                  setSourceId(event.target.value);
                  if (event.target.value === againstId) setAgainstId('');
                  setDiff(null);
                }} sx={{ flex: 1 }}>
                {checkpoints.map(item => <MenuItem key={item.id} value={item.id}>{checkpointLabel(item)}</MenuItem>)}
              </TextField>
              <TextField select size="small" label="Compare with" value={target?.id ?? ''} disabled={comparing}
                onChange={event => { setAgainstId(event.target.value); setDiff(null); }} sx={{ flex: 1 }}>
                <MenuItem value="">Current project</MenuItem>
                {checkpoints.filter(item => item.id !== source?.id).map(item => (
                  <MenuItem key={item.id} value={item.id}>{checkpointLabel(item)}</MenuItem>
                ))}
              </TextField>
              <Button variant="outlined" onClick={() => { if (source) void compare(source, target); }} disabled={!source || comparing || saving}>
                {comparing ? 'Comparing…' : 'Compare'}
              </Button>
            </Stack>
            {source && (canFork || canRestore) && (
              <Stack direction="row" gap={1} flexWrap="wrap">
                {canFork && (
                  <Button variant="outlined" onClick={() => setAction({ kind: 'fork', checkpoint: source })}
                    disabled={comparing || saving}>Fork checkpoint</Button>
                )}
                {canRestore && (
                  <Button color="error" variant="outlined" onClick={() => setAction({ kind: 'restore', checkpoint: source })}
                    disabled={comparing || saving}>Review restore</Button>
                )}
              </Stack>
            )}
            {diff && (
              <Box aria-label="Checkpoint comparison">
                <Typography variant="subtitle2" gutterBottom>{diffLabel}</Typography>
                <CheckpointChanges diff={diff} />
              </Box>
            )}
          </Stack>
        </Paper>
      )}
      {checkpoints?.map(checkpoint => (
        <Paper key={checkpoint.id} variant="outlined" sx={{ p: 2 }}>
          <Typography variant="subtitle1">{checkpointLabel(checkpoint)}</Typography>
          <Typography color="text.secondary" variant="body2">{dateLabel(checkpoint.createdAt)}</Typography>
          {checkpoint.message && <Typography variant="body2" sx={{ mt: 1 }}>{checkpoint.message}</Typography>}
          <Typography component="code" variant="caption" sx={{ overflowWrap: 'anywhere' }}>{checkpoint.contentHash}</Typography>
        </Paper>
      ))}
      {canRestore && action?.kind === 'restore' && (
        <CheckpointRestoreDialog projectId={projectId} checkpointId={action.checkpoint.id} label={checkpointLabel(action.checkpoint)}
          onClose={() => setAction(null)} onRestored={id => onRestored(action.checkpoint.id, id)} />
      )}
      {canFork && action?.kind === 'fork' && (
        <CheckpointForkDialog projectId={projectId} projectName={projectName} checkpoint={action.checkpoint}
          label={checkpointLabel(action.checkpoint)} onClose={() => setAction(null)} onForked={onForked} />
      )}
    </Stack>
  );
}

function PipelineRuns({ projectId, canRun }: { projectId: string; canRun: boolean }) {
  const [runs, setRuns] = useState<HeadlessPipelineRun[] | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [expandedId, setExpandedId] = useState('');
  const [showBuilder, setShowBuilder] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const loading = runs === null && !error;

  useEffect(() => {
    let active = true;
    lifecycleService.listPipelineRuns(projectId).then(items => {
      if (active) setRuns(items);
    }).catch(error => {
      if (active) setError(errorMessage(error, 'Could not load pipeline runs.'));
    });
    return () => { active = false; };
  }, [projectId, refresh]);

  return (
    <Stack spacing={2}>
      <Stack direction="row" gap={1} flexWrap="wrap">
        {canRun && <Button variant="contained" disabled={loading} onClick={() => setShowBuilder(true)}>New pipeline run</Button>}
        <Button variant="outlined" disabled={loading} onClick={() => {
          setError('');
          setRuns(null);
          setRefresh(value => value + 1);
        }}>Refresh runs</Button>
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {refreshFailed && (
        <Alert severity="warning" action={<Button onClick={() => window.location.reload()}>Reload project</Button>}>
          The run was recorded. Reload Studio to refresh the models in your editors.
        </Alert>
      )}
      {loading && <CircularProgress size={24} aria-label="Loading pipeline runs" />}
      {runs?.length === 0 && <Typography color="text.secondary">No pipeline runs yet.</Typography>}
      {runs?.map(run => (
        <Accordion key={run.id} expanded={expandedId === run.id} onChange={(_, open) => setExpandedId(open ? run.id : '')}>
          <AccordionSummary expandIcon={<ExpandMoreIcon />}>
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'center' }} sx={{ width: '100%', pr: 1 }}>
              <Typography fontWeight={600} sx={{ flex: 1 }}>{run.name}</Typography>
              <Typography variant="body2" color="text.secondary">{dateLabel(run.startedAt)}</Typography>
              <Chip size="small" label={run.status} color={run.status === 'FAILED' ? 'error' : run.status === 'SUCCEEDED' ? 'success' : 'default'} />
            </Stack>
          </AccordionSummary>
          {expandedId === run.id && (
            <AccordionDetails>
              <Stack spacing={1.5}>
                {run.failureMessage && <Alert severity="error">{run.failureMessage}</Alert>}
                {run.sourceCheckpointId && (
                  <Button component={Link} to={`?checkpoint=${encodeURIComponent(run.sourceCheckpointId)}`}
                    size="small" sx={{ alignSelf: 'flex-start' }}>View source checkpoint</Button>
                )}
                {run.contentHash && <Typography component="code" variant="caption" sx={{ overflowWrap: 'anywhere' }}>{run.contentHash}</Typography>}
                {run.results.length === 0 && <Typography variant="body2">No step results recorded yet.</Typography>}
                {run.results.map(step => (
                  <Paper variant="outlined" key={step.stepId} sx={{ p: 1.5 }}>
                    <Typography variant="subtitle2">{step.stepId} · {pipelineStepLabels[step.kind] ?? step.kind} · {step.status}</Typography>
                    {step.error && <Typography color="error" variant="body2">{step.error}</Typography>}
                    {step.kind === 'generate' && Array.isArray(step.output?.files) && (
                      <Stack spacing={0.5} sx={{ my: 1 }}>
                        {(step.output!.files as CodeGenerationResult[]).map(file => (
                          <Stack key={file.filename} direction="row" alignItems="center" gap={1}>
                            <Typography component="code" variant="body2" sx={{ flex: 1, overflowWrap: 'anywhere' }}>{file.filename}</Typography>
                            <Button size="small" startIcon={<DownloadIcon />} aria-label={`Download ${file.filename}`}
                              onClick={() => downloadGeneratedFile(file)}>Download</Button>
                          </Stack>
                        ))}
                      </Stack>
                    )}
                    {step.output && (
                      <details>
                        <summary>Step output</summary>
                        <Box component="pre" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 320, overflow: 'auto' }}>
                          {JSON.stringify(step.output, null, 2)}
                        </Box>
                      </details>
                    )}
                  </Paper>
                ))}
              </Stack>
            </AccordionDetails>
          )}
        </Accordion>
      ))}
      {showBuilder && canRun && (
        <PipelineRunDialog projectId={projectId} onClose={() => setShowBuilder(false)} onComplete={(run, editorRefreshFailed) => {
          setRuns(previous => [run, ...(previous ?? []).filter(item => item.id !== run.id)]);
          setExpandedId(run.id);
          setShowBuilder(false);
          setRefreshFailed(previous => previous || editorRefreshFailed);
        }} />
      )}
    </Stack>
  );
}

export function ProjectHistoryPage() {
  const { project, can, openProject } = useProject();
  const [params, setParams] = useSearchParams();
  const checkpointId = params.get('checkpoint') || '';
  const againstId = params.get('against') || '';
  const requestedTab = params.get('tab');
  const tab = requestedTab === 'runs' || requestedTab === 'branches' ? requestedTab : 'checkpoints';
  const recoveryId = params.get('recovery') || '';

  const finishRestore = (checkpoint: string, recovery: string) => {
    if (apiClient.getProjectId() === project.id) {
      openProject(project.id, `history?${new URLSearchParams({ checkpoint, recovery })}`);
    }
  };

  const openFork = ({ projectId, checkpointId }: ProjectCheckpointForkResult) => {
    if (apiClient.getProjectId() === project.id) {
      openProject(projectId, `history?checkpoint=${encodeURIComponent(checkpointId)}`);
    }
  };

  return (
    <Container maxWidth="lg" sx={{ py: 4 }}>
      <Typography component="h1" variant="h4" gutterBottom>Project History</Typography>
      <Tabs value={tab} onChange={(_, value) => setParams(value === 'checkpoints' ? '' : `tab=${value}`)}
        aria-label="Project history" sx={{ mb: 2 }}>
        <Tab value="checkpoints" label="Checkpoints" id="checkpoints-tab" aria-controls="checkpoints-panel" />
        <Tab value="branches" label="Branches" id="branches-tab" aria-controls="branches-panel" />
        <Tab value="runs" label="Pipeline runs" id="runs-tab" aria-controls="runs-panel" />
      </Tabs>
      <Box role="tabpanel" id={`${tab}-panel`} aria-labelledby={`${tab}-tab`}>
        {tab === 'checkpoints' && (
          <Checkpoints key={`${project.id}:${checkpointId}:${againstId}`} projectId={project.id} projectName={project.name}
            canCreate={can('checkpoint.create')} canRestore={can('checkpoint.restore')} canFork={can('checkpoint.fork')}
            initialCheckpointId={checkpointId} initialAgainstId={againstId} recoveryId={recoveryId}
            onRestored={finishRestore} onForked={openFork} />
        )}
        {tab === 'branches' && <CheckpointBranchesPanel key={project.id} projectId={project.id} canSave={can('checkpoint.create')} />}
        {tab === 'runs' && <PipelineRuns key={project.id} projectId={project.id} canRun={can('pipeline.execute')} />}
      </Box>
    </Container>
  );
}
