import React, { useState } from 'react';
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography,
} from '@mui/material';
import { ProjectCheckpoint, ProjectCheckpointForkResult } from '../../models/lifecycle.types';
import { lifecycleService } from '../../services/lifecycle.service';

interface CheckpointForkDialogProps {
  projectId: string;
  projectName: string;
  checkpoint: ProjectCheckpoint;
  label: string;
  onClose: () => void;
  onForked: (result: ProjectCheckpointForkResult) => void;
}

export function CheckpointForkDialog({ projectId, projectName, checkpoint, label, onClose, onForked }: CheckpointForkDialogProps) {
  const [name, setName] = useState(`${projectName} (fork)`);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim() || pending) return;
    setPending(true);
    setError('');
    let result: ProjectCheckpointForkResult;
    try {
      result = await lifecycleService.forkCheckpoint(projectId, checkpoint.id, name.trim(), checkpoint.contentHash);
    } catch (error) {
      setError(error instanceof TypeError || error instanceof SyntaxError
        ? 'The connection was interrupted. Check Projects for the fork before trying again.'
        : error instanceof Error ? error.message : 'Could not fork this checkpoint.');
      setPending(false);
      return;
    }
    onForked(result);
  };

  return (
    <Dialog open fullWidth maxWidth="xs" aria-labelledby="checkpoint-fork-title"
      disableEscapeKeyDown={pending} onClose={() => { if (!pending) onClose(); }}>
      <DialogTitle id="checkpoint-fork-title">Fork checkpoint</DialogTitle>
      <form onSubmit={submit}>
        <DialogContent dividers>
          <Stack spacing={2}>
            <Typography variant="body2">
              Studio will copy the artifacts from {label} into a new project owned by your account.
            </Typography>
            <TextField autoFocus label="New project name" value={name} required fullWidth
              disabled={pending} onChange={event => setName(event.target.value)} />
            {error && <Alert severity="error">{error}</Alert>}
            {pending && <Typography role="status">Creating the project and its first checkpoint…</Typography>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={pending} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={!name.trim() || pending}>
            {pending ? 'Creating…' : 'Create fork'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
