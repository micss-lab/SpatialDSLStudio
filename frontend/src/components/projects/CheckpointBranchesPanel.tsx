import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material';
import { ProjectCheckpoint, ProjectCheckpointBranch } from '../../models/lifecycle.types';
import { lifecycleService } from '../../services/lifecycle.service';
import { checkpointLabel } from './checkpoint-label';
import { CheckpointMergePreviewDialog } from './CheckpointMergePreviewDialog';

const checkpointLink = (checkpoint: string, against?: string) => (
  `?${new URLSearchParams(against ? { checkpoint, against } : { checkpoint })}`
);

interface BranchDialogProps {
  projectId: string;
  branch?: ProjectCheckpointBranch;
  onClose: () => void;
  onRefresh: () => void;
  onSaved: (branch: ProjectCheckpointBranch) => void;
}

function BranchDialog({ projectId, branch, onClose, onRefresh, onSaved }: BranchDialogProps) {
  const [checkpoints, setCheckpoints] = useState<ProjectCheckpoint[] | null>(null);
  const [baseId, setBaseId] = useState('');
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (branch) return;
    let active = true;
    lifecycleService.listCheckpoints(projectId).then(items => {
      if (active) setCheckpoints(items);
    }).catch(error => {
      if (active) setLoadError(error instanceof Error ? error.message : 'Could not load checkpoints.');
    });
    return () => { active = false; };
  }, [projectId, branch, attempt]);

  const base = baseId || checkpoints?.[0]?.id;
  const canSubmit = !!branch || (!!name.trim() && !!base);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit || pending) return;
    setPending(true);
    setError('');
    let saved: ProjectCheckpointBranch;
    try {
      saved = branch
        ? await lifecycleService.saveBranchCheckpoint(projectId, branch.id, branch.revision, message.trim() || undefined)
        : await lifecycleService.createCheckpointBranch(projectId, name.trim(), base!);
    } catch (error) {
      setError(error instanceof TypeError || error instanceof SyntaxError
        ? 'The connection was interrupted. Refresh branches to check whether it was saved.'
        : error instanceof Error ? error.message : 'Could not save the branch.');
      setPending(false);
      return;
    }
    onSaved(saved);
  };

  return (
    <Dialog open fullWidth maxWidth="sm" aria-labelledby="branch-dialog-title"
      disableEscapeKeyDown={pending} onClose={() => { if (!pending) onClose(); }}>
      <DialogTitle id="branch-dialog-title">{branch ? `Save to ${branch.name}` : 'New branch'}</DialogTitle>
      <form onSubmit={submit}>
        <DialogContent dividers>
          <Stack spacing={2}>
            {branch ? (
              <>
                <Typography variant="body2">
                  Save the current project to a new checkpoint and move the branch head from {checkpointLabel(branch.headCheckpoint)}.
                </Typography>
                <TextField label="Checkpoint message (optional)" value={message} disabled={pending}
                  onChange={event => setMessage(event.target.value)} slotProps={{ htmlInput: { maxLength: 1000 } }} />
              </>
            ) : (
              <>
                <TextField autoFocus label="Branch name" value={name} required disabled={pending}
                  onChange={event => setName(event.target.value)} slotProps={{ htmlInput: { maxLength: 100 } }} />
                {loadError && <Alert severity="error" action={<Button onClick={() => {
                  setLoadError('');
                  setAttempt(value => value + 1);
                }}>Retry</Button>}>{loadError}</Alert>}
                {checkpoints === null && !loadError && <CircularProgress size={24} aria-label="Loading branch starting points" />}
                {checkpoints?.length === 0 && <Alert severity="info">Create a checkpoint in the Checkpoints tab to start a branch.</Alert>}
                {!!checkpoints?.length && (
                  <TextField select label="Starting checkpoint" value={base} disabled={pending}
                    onChange={event => setBaseId(event.target.value)}>
                    {checkpoints.map(checkpoint => <MenuItem key={checkpoint.id} value={checkpoint.id}>{checkpointLabel(checkpoint)}</MenuItem>)}
                  </TextField>
                )}
              </>
            )}
            {error && <Alert severity="error" action={<Button onClick={onRefresh}>Refresh branches</Button>}>{error}</Alert>}
            {pending && <Typography role="status">{branch ? 'Saving checkpoint…' : 'Creating branch…'}</Typography>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={pending} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={pending || !canSubmit}>
            {branch ? 'Save checkpoint' : 'Create branch'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

export function CheckpointBranchesPanel({ projectId, canSave }: { projectId: string; canSave: boolean }) {
  const [branches, setBranches] = useState<ProjectCheckpointBranch[] | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [action, setAction] = useState<'create' | ProjectCheckpointBranch | null>(null);
  const [showMergePreview, setShowMergePreview] = useState(false);

  useEffect(() => {
    let active = true;
    lifecycleService.listCheckpointBranches(projectId).then(items => {
      if (active) setBranches(items);
    }).catch(error => {
      if (active) setError(error instanceof Error ? error.message : 'Could not load branches.');
    });
    return () => { active = false; };
  }, [projectId, refresh]);

  const refreshBranches = () => {
    setAction(null);
    setShowMergePreview(false);
    setError('');
    setBranches(null);
    setRefresh(value => value + 1);
  };
  const upsertBranch = (saved: ProjectCheckpointBranch) => {
    setBranches(previous => [saved, ...(previous ?? []).filter(branch => branch.id !== saved.id)]
      .sort((left, right) => left.name.localeCompare(right.name)));
  };
  const loading = branches === null && !error;

  return (
    <Stack spacing={2}>
      <Stack direction="row" gap={1} flexWrap="wrap">
        {canSave && <Button variant="contained" disabled={loading} onClick={() => setAction('create')}>New branch</Button>}
        {branches && branches.length >= 2 && (
          <Button variant="outlined" onClick={() => setShowMergePreview(true)}>Preview merge</Button>
        )}
        <Button variant="outlined" disabled={loading} onClick={refreshBranches}>Refresh branches</Button>
      </Stack>
      {loading && <CircularProgress size={24} aria-label="Loading branches" />}
      {error && <Alert severity="error">{error}</Alert>}
      {branches?.length === 0 && <Typography color="text.secondary">No checkpoint branches yet.</Typography>}
      {branches?.map(branch => (
        <Paper key={branch.id} component="section" aria-label={branch.name} variant="outlined" sx={{ p: 2 }}>
          <Stack spacing={1.5}>
            <Typography component="h2" variant="subtitle1" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{branch.name}</Typography>
            <Stack gap={1} direction={{ xs: 'column', sm: 'row' }}>
              <Typography variant="body2" color="text.secondary">Base · {checkpointLabel(branch.baseCheckpoint)}</Typography>
              <Typography variant="body2">Head · {checkpointLabel(branch.headCheckpoint)}</Typography>
            </Stack>
            <Stack direction="row" gap={1} flexWrap="wrap">
              <Button component={Link} to={checkpointLink(branch.headCheckpoint.id)} size="small">View head</Button>
              {branch.baseCheckpoint.id !== branch.headCheckpoint.id && (
                <Button component={Link} to={checkpointLink(branch.baseCheckpoint.id, branch.headCheckpoint.id)} size="small">
                  Compare with base
                </Button>
              )}
              {canSave && <Button size="small" onClick={() => setAction(branch)}>Save checkpoint</Button>}
            </Stack>
          </Stack>
        </Paper>
      ))}
      {canSave && action && (
        <BranchDialog projectId={projectId} branch={action === 'create' ? undefined : action}
          onClose={() => setAction(null)} onRefresh={refreshBranches} onSaved={saved => {
            upsertBranch(saved);
            setAction(null);
          }} />
      )}
      {showMergePreview && branches && (
        <CheckpointMergePreviewDialog projectId={projectId} branches={branches} canSave={canSave}
          onClose={() => setShowMergePreview(false)} onRefresh={refreshBranches} onSaved={saved => {
            upsertBranch(saved);
            setShowMergePreview(false);
          }} />
      )}
    </Stack>
  );
}
