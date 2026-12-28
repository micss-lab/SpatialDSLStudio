import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, Chip, CircularProgress, Link, Paper, Stack, Typography } from '@mui/material';
import { showError } from '../../services/common/error-notification.service';
import { CloudRun, cloudRunService, CloudRunStatus, isActiveRun } from '../../services/cloud-run/cloud-run.service';

const POLL_MS = 15_000;
const SHOWN = 5;

const STATUS: Record<CloudRunStatus, { label: string; color: 'default' | 'info' | 'success' | 'error' }> = {
  PREPARING: { label: 'Sending the files', color: 'info' },
  QUEUED: { label: 'Waiting for a machine', color: 'info' },
  RUNNING: { label: 'Running', color: 'info' },
  SUCCEEDED: { label: 'Ready', color: 'success' },
  FAILED: { label: 'Failed', color: 'error' },
  CANCELLED: { label: 'Stopped', color: 'default' },
};

/** The runs of this project at a cloud service. Calls onFinished when a run ends while the page is open. */
export const CloudRuns: React.FC<{ projectId: string; canStop: boolean; onFinished: () => void }> = ({ projectId, canStop, onFinished }) => {
  const [runs, setRuns] = useState<CloudRun[]>([]);
  const [stopping, setStopping] = useState('');
  const activeIds = useRef<string[]>([]);
  const finished = useRef(onFinished);
  finished.current = onFinished;

  const load = useCallback(async () => {
    try {
      const items = await cloudRunService.list(projectId);
      const active = items.filter(isActiveRun).map(run => run.id);
      if (activeIds.current.some(id => !active.includes(id))) finished.current();
      activeIds.current = active;
      setRuns(items);
    } catch {
      // The next poll asks again.
    }
  }, [projectId]);

  const hasActive = runs.some(isActiveRun);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!hasActive) return undefined;
    const timer = setInterval(() => { void load(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [hasActive, load]);

  const stop = async (run: CloudRun) => {
    setStopping(run.id);
    try {
      await cloudRunService.stop(projectId, run.id);
    } catch (error) {
      showError(error instanceof Error ? error.message : 'Studio could not stop the run.');
    } finally {
      setStopping('');
      void load();
    }
  };

  if (runs.length === 0) return null;
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography component="h2" variant="h6" gutterBottom>Runs on Kaggle</Typography>
      {hasActive && (
        <Typography variant="body2" color="text.secondary" gutterBottom>
          You can close this page. Studio sends you a notification when the recording is ready.
        </Typography>
      )}
      <Stack spacing={1.5}>
        {runs.filter((run, index) => index < SHOWN || isActiveRun(run)).map(run => (
          <Box key={run.id}>
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'center' }}>
              <Chip size="small" label={STATUS[run.status].label} color={STATUS[run.status].color}
                icon={isActiveRun(run) ? <CircularProgress size={12} color="inherit" /> : undefined} />
              <Typography variant="body2" sx={{ flex: 1 }}>
                {run.title} · {new Date(run.createdAt).toLocaleString()} · {run.createdBy.email}
              </Typography>
              {run.url && <Link href={run.url} target="_blank" rel="noopener noreferrer" variant="body2">Open at Kaggle</Link>}
              {run.reportFileIds.map((id, index) => (
                <Button key={id} size="small" variant="outlined" component={RouterLink} to={`/projects/${projectId}/simulation-results?report=${id}`}>
                  {run.reportFileIds.length === 1 ? 'Open report' : `Open report ${index + 1}`}
                </Button>
              ))}
              {canStop && isActiveRun(run) && (
                <Button size="small" color="error" disabled={stopping === run.id} onClick={() => { void stop(run); }}>Stop</Button>
              )}
            </Stack>
            {run.status === 'FAILED' && run.message && (
              <Typography component="pre" variant="caption" color="error" sx={{ m: 0, mt: 0.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 160, overflowY: 'auto' }}>
                {run.message}
              </Typography>
            )}
          </Box>
        ))}
      </Stack>
    </Paper>
  );
};
