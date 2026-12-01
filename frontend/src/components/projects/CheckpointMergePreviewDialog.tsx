import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, Button, CircularProgress,
  Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import {
  CheckpointMergeDisposition, CheckpointMergePreview, CheckpointMergeResolutions, CheckpointMergeSide,
  ProjectArtifactType, ProjectCheckpoint, ProjectCheckpointBranch,
} from '../../models/lifecycle.types';
import { lifecycleService } from '../../services/lifecycle.service';
import { checkpointLabel } from './checkpoint-label';

const dispositionLabel: Record<CheckpointMergeDisposition, string> = {
  conflict: 'Conflicts',
  source: 'Source changes',
  target: 'Target changes',
  both: 'Same changes on both',
};

type Choices = Record<string, CheckpointMergeSide>;

const artifactChoiceKey = ({ type, id }: { type: string; id: string }) => `${type}:${id}`;
const projectChoiceKey = (field: string) => `project:${field}`;

function toResolutions(choices: Choices): CheckpointMergeResolutions {
  const resolutions: Required<CheckpointMergeResolutions> = { artifacts: [], project: [] };
  for (const [key, keep] of Object.entries(choices)) {
    const separator = key.indexOf(':');
    const kind = key.slice(0, separator);
    const id = key.slice(separator + 1);
    if (kind === 'project') resolutions.project.push({ field: id as 'name' | 'description', keep });
    else resolutions.artifacts.push({ type: kind as ProjectArtifactType, id, keep });
  }
  return resolutions;
}

function appliedChoices(report: CheckpointMergePreview): Choices {
  return Object.fromEntries([
    ...report.changes.flatMap(change => change.resolution ? [[artifactChoiceKey(change), change.resolution]] : []),
    ...report.projectChanges.flatMap(change => change.resolution ? [[projectChoiceKey(change.field), change.resolution]] : []),
  ]);
}

const sameChoices = (left: Choices, right: Choices) => {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key => left[key] === right[key]);
};

function KeepChoice({ label, value, onChoose }: {
  label: string; value?: CheckpointMergeSide; onChoose: (keep: CheckpointMergeSide) => void;
}) {
  return (
    <ToggleButtonGroup exclusive size="small" value={value ?? null} aria-label={label}
      onChange={(_, keep: CheckpointMergeSide | null) => { if (keep) onChoose(keep); }}>
      <ToggleButton value="source">Keep source</ToggleButton>
      <ToggleButton value="target">Keep target</ToggleButton>
    </ToggleButtonGroup>
  );
}

function MergeReport({ report, choices, onChoose }: {
  report: CheckpointMergePreview; choices: Choices; onChoose: (key: string, keep: CheckpointMergeSide) => void;
}) {
  const hasChanges = report.changes.length > 0 || report.projectChanges.length > 0;
  const hasConflicts = report.changes.some(change => change.disposition === 'conflict')
    || report.projectChanges.some(change => change.disposition === 'conflict');
  return (
    <Stack spacing={1.5} aria-label="Merge preview">
      <Stack direction="row" gap={1} flexWrap="wrap">
        {(['base', 'source', 'target'] as const).map(side => (
          <Button component={Link} key={side} to={`?checkpoint=${encodeURIComponent(report[side].id)}`}
            size="small" sx={{ textTransform: 'none' }}>
            {side[0].toUpperCase() + side.slice(1)} · {checkpointLabel(report[side])}
          </Button>
        ))}
      </Stack>
      {!hasChanges && <Alert severity="info">These checkpoints contain the same project state.</Alert>}
      {hasChanges && !hasConflicts && report.missingDependencies.length === 0 && (
        <Alert severity="info">No conflicting artifact or project setting edits found.</Alert>
      )}
      {report.missingDependencies.length > 0 && (
        <Alert severity="warning">
          <Typography variant="subtitle2">Missing dependencies if these edits are combined</Typography>
          {report.missingDependencies.map(({ artifact, dependency }) => (
            <Typography key={`${artifact.type}:${artifact.id}:${dependency.type}:${dependency.id}`} variant="body2"
              sx={{ overflowWrap: 'anywhere' }}>
              {artifact.name} ({artifact.type}) depends on {dependency.name} ({dependency.type}).
            </Typography>
          ))}
        </Alert>
      )}
      {report.projectChanges.map(change => (
        <Paper key={change.field} variant="outlined" sx={{ p: 1.5, overflowWrap: 'anywhere' }}>
          <Typography variant="subtitle2" color={change.disposition === 'conflict' ? 'error' : undefined}>
            Project {change.field} · {change.disposition === 'conflict' ? 'Conflict' : dispositionLabel[change.disposition]}
          </Typography>
          <Typography variant="body2">Base · {change.base ?? 'Empty'}</Typography>
          <Typography variant="body2">Source · {change.source ?? 'Empty'}</Typography>
          <Typography variant="body2">Target · {change.target ?? 'Empty'}</Typography>
          {change.disposition === 'conflict' && (
            <KeepChoice label={`Project ${change.field} to keep`} value={choices[projectChoiceKey(change.field)]}
              onChoose={keep => onChoose(projectChoiceKey(change.field), keep)} />
          )}
        </Paper>
      ))}
      {(Object.keys(dispositionLabel) as CheckpointMergeDisposition[]).map(kind => {
        const items = report.changes.filter(change => change.disposition === kind);
        if (!items.length) return null;
        return (
          <Accordion key={kind} disableGutters defaultExpanded={kind === 'conflict'} slotProps={{ transition: { unmountOnExit: true } }}>
            <AccordionSummary expandIcon={<ExpandMoreIcon />}>
              <Typography variant="subtitle2" color={kind === 'conflict' ? 'error' : undefined}>
                {dispositionLabel[kind]} · {items.length}
              </Typography>
            </AccordionSummary>
            <AccordionDetails>
              <Stack spacing={1}>
                {items.map(item => (
                  <div key={`${item.type}:${item.id}`}>
                    <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{item.name} · {item.type}</Typography>
                    {item.source && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                      Source · {item.source.kind}{item.source.name !== item.name && ` · ${item.source.name}`}
                    </Typography>}
                    {item.target && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                      Target · {item.target.kind}{item.target.name !== item.name && ` · ${item.target.name}`}
                    </Typography>}
                    {kind === 'conflict' && (
                      <KeepChoice label={`Version of ${item.name} to keep`} value={choices[artifactChoiceKey(item)]}
                        onChoose={keep => onChoose(artifactChoiceKey(item), keep)} />
                    )}
                  </div>
                ))}
              </Stack>
            </AccordionDetails>
          </Accordion>
        );
      })}
    </Stack>
  );
}

export function CheckpointMergePreviewDialog({ projectId, branches, canSave, onClose, onRefresh, onSaved }: {
  projectId: string;
  branches: ProjectCheckpointBranch[];
  canSave: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onSaved: (branch: ProjectCheckpointBranch) => void;
}) {
  const [sourceId, setSourceId] = useState(branches[0]?.id ?? '');
  const [targetId, setTargetId] = useState(branches[1]?.id ?? '');
  const [chosenBase, setChosenBase] = useState('');
  const [checkpoints, setCheckpoints] = useState<ProjectCheckpoint[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [report, setReport] = useState<CheckpointMergePreview | null>(null);
  const [choices, setChoices] = useState<Choices>({});

  useEffect(() => {
    let active = true;
    lifecycleService.listCheckpoints(projectId).then(items => {
      if (active) setCheckpoints(items);
    }).catch(error => {
      if (active) setLoadError(error instanceof Error ? error.message : 'Could not load checkpoints.');
    });
    return () => { active = false; };
  }, [projectId, attempt]);

  const source = branches.find(branch => branch.id === sourceId);
  const target = branches.find(branch => branch.id === targetId);
  const sharedBase = source && target && source.baseCheckpoint.id === target.baseCheckpoint.id
    ? source.baseCheckpoint.id : '';
  const base = chosenBase || sharedBase;
  const latestBase = Math.min(source?.headCheckpoint.sequence ?? Infinity, target?.headCheckpoint.sequence ?? Infinity);
  const bases = checkpoints?.filter(checkpoint => checkpoint.sequence <= latestBase);
  const baseId = bases?.some(checkpoint => checkpoint.id === base) ? base : '';

  const resetReport = () => {
    setReport(null);
    setError('');
  };
  const changeInputs = () => {
    setChoices({});
    resetReport();
  };

  const preview = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!baseId || !source || !target || source.id === target.id || pending || saving) return;
    resetReport();
    setPending(true);
    try {
      setReport(await lifecycleService.previewCheckpointMerge(projectId, {
        baseCheckpointId: baseId,
        sourceCheckpointId: source.headCheckpoint.id,
        targetCheckpointId: target.headCheckpoint.id,
        resolutions: toResolutions(choices),
      }));
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not preview the merge.');
    } finally {
      setPending(false);
    }
  };

  const reviewed = !report || sameChoices(choices, appliedChoices(report));
  const saveable = canSave && reviewed && !!report?.merge?.contentHash;

  const apply = async () => {
    if (!saveable || !source || !target || !report?.merge?.contentHash || pending || saving) return;
    setSaving(true);
    setError('');
    try {
      const branch = await lifecycleService.applyCheckpointMerge(projectId, target.id, {
        sourceBranchId: source.id,
        baseCheckpointId: report.base.id,
        sourceCheckpointId: report.source.id,
        targetCheckpointId: report.target.id,
        confirmContentHash: report.merge.contentHash,
        resolutions: toResolutions(appliedChoices(report)),
      });
      onSaved(branch);
    } catch (error) {
      setReport(null);
      setError(error instanceof Error ? error.message : 'Could not save the merge checkpoint.');
      setSaving(false);
    }
  };

  const busy = pending || saving;
  const recommended = report?.merge?.recommendedBase;
  return (
    <Dialog open fullWidth maxWidth="md" onClose={() => { if (!saving) onClose(); }}
      disableEscapeKeyDown={saving} aria-labelledby="checkpoint-merge-title">
      <DialogTitle id="checkpoint-merge-title">Preview branch merge</DialogTitle>
      <form onSubmit={preview} style={{ display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
        <DialogContent dividers>
          <Stack spacing={2}>
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
              <TextField select fullWidth label="Source branch" value={sourceId} disabled={busy}
                onChange={event => {
                  setSourceId(event.target.value);
                  if (event.target.value === targetId) setTargetId('');
                  setChosenBase('');
                  changeInputs();
                }}>
                {branches.map(branch => <MenuItem key={branch.id} value={branch.id}>{branch.name}</MenuItem>)}
              </TextField>
              <TextField select fullWidth label="Target branch" value={targetId} disabled={busy}
                onChange={event => { setTargetId(event.target.value); setChosenBase(''); changeInputs(); }}>
                {branches.filter(branch => branch.id !== sourceId).map(branch => (
                  <MenuItem key={branch.id} value={branch.id}>{branch.name}</MenuItem>
                ))}
              </TextField>
            </Stack>
            {checkpoints === null && !loadError && <CircularProgress size={24} aria-label="Loading checkpoints" />}
            {loadError && <Alert severity="error" action={<Button onClick={() => {
              setLoadError('');
              setAttempt(value => value + 1);
            }}>Retry</Button>}>{loadError}</Alert>}
            {bases && (
              <TextField select label="Base checkpoint" value={baseId} disabled={busy}
                helperText={baseId ? undefined : 'Select the common checkpoint to compare against.'}
                onChange={event => { setChosenBase(event.target.value); changeInputs(); }}>
                {bases.map(checkpoint => <MenuItem key={checkpoint.id} value={checkpoint.id}>{checkpointLabel(checkpoint)}</MenuItem>)}
              </TextField>
            )}
            {error && <Alert severity="error" action={<Button onClick={onRefresh}>Refresh branches</Button>}>{error}</Alert>}
            {pending && <CircularProgress size={24} aria-label="Checking the branch changes" />}
            {report?.merge?.blocker && (
              <Alert severity="warning" action={recommended && <Button onClick={() => {
                setChosenBase(recommended.id);
                changeInputs();
              }}>Use checkpoint #{recommended.sequence}</Button>}>
                {report.merge.blocker}
              </Alert>
            )}
            {!reviewed && (
              <Alert severity="info">Preview the merge again to check the chosen versions.</Alert>
            )}
            {report && <MergeReport report={report} choices={choices}
              onChoose={(key, keep) => setChoices(previous => ({ ...previous, [key]: keep }))} />}
            {saveable && (
              <Typography variant="body2">
                Save the combined changes as a new checkpoint on {target?.name}. The workspace keeps its current state, so restore the new checkpoint before saving more work to {target?.name}.
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={saving}>Close</Button>
          <Button type="submit" variant={saveable ? 'outlined' : 'contained'}
            disabled={!source || !target || !baseId || busy}>Preview merge</Button>
          {saveable && (
            <Button variant="contained" onClick={apply} disabled={busy}>
              {saving ? 'Saving…' : 'Save merge checkpoint'}
            </Button>
          )}
        </DialogActions>
      </form>
    </Dialog>
  );
}
