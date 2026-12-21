import React from 'react';
import { Alert, Box, Button, IconButton, MenuItem, TextField, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { transitionPlaces } from '../../services/behaviour/behaviour-click-through';
import { BehaviourClickThrough } from './shared/hooks/useBehaviourClickThrough';

interface BehaviourRunPanelProps {
  clickThrough: BehaviourClickThrough;
  onClose: () => void;
}

const MAX_TOKENS = 99;

const BehaviourRunPanel: React.FC<BehaviourRunPanelProps> = ({ clickThrough, onClose }) => {
  const { behaviours, selected, run, enabled } = clickThrough;
  const names: Record<string, string> = {};
  if (selected) [...selected.net.places, ...selected.net.transitions].forEach(item => { names[item.id] = item.name; });
  const placeNames = (ids: string[]) => ids.map(id => names[id]).join(', ');

  return (
    <Box
      data-testid="behaviour-run-panel"
      sx={{ width: 320, flexShrink: 0, borderLeft: '1px solid #ddd', bgcolor: 'background.paper', overflowY: 'auto', p: 2 }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', mb: 1 }}>
        <Typography variant="h6" sx={{ flexGrow: 1 }}>Run behaviour</Typography>
        <IconButton size="small" aria-label="Close the behaviour run" onClick={onClose}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </Box>

      {!selected || !run ? (
        <Typography color="text.secondary">This view shows no state machine or Petri net.</Typography>
      ) : (
        <>
          {behaviours.length > 1 ? (
            <TextField
              select
              fullWidth
              size="small"
              label="Behaviour"
              value={selected.net.id}
              onChange={event => clickThrough.select(event.target.value)}
              sx={{ mb: 2 }}
            >
              {behaviours.map(({ net }) => <MenuItem key={net.id} value={net.id}>{net.name}</MenuItem>)}
            </TextField>
          ) : (
            <Typography variant="subtitle2" sx={{ mb: 2 }}>
              {selected.net.name} ({selected.net.source === 'StateMachine' ? 'state machine' : 'Petri net'})
            </Typography>
          )}

          <TextField
            type="number"
            fullWidth
            size="small"
            label="Tokens per owner start"
            value={clickThrough.tokens}
            inputProps={{ min: 1, max: MAX_TOKENS }}
            onChange={event => {
              const value = Math.floor(Number(event.target.value));
              if (value >= 1) clickThrough.setTokens(Math.min(value, MAX_TOKENS));
            }}
          />
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1, mb: 2 }}>
            Every guard counts as true in this run.
          </Typography>

          <Typography variant="subtitle2" gutterBottom>Can fire now</Typography>
          {enabled.length === 0 ? (
            <Alert severity="warning" sx={{ mb: 1 }}>No transition can fire: this is a deadlock.</Alert>
          ) : (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mb: 1 }}>
              {enabled.map(transition => {
                const { from, to } = transitionPlaces(selected.net, transition.id);
                return (
                  <Button
                    key={transition.id}
                    variant="outlined"
                    size="small"
                    onClick={() => clickThrough.fire(transition.id)}
                    sx={{ justifyContent: 'flex-start', textAlign: 'left', textTransform: 'none' }}
                  >
                    <Box>
                      <Typography variant="body2" component="span" sx={{ fontWeight: 600 }}>{transition.name}</Typography>
                      {transition.guard && (
                        <Typography variant="body2" component="span" color="text.secondary"> [{transition.guard}]</Typography>
                      )}
                      <Typography variant="caption" component="span" display="block" color="text.secondary">
                        {placeNames(from)} → {placeNames(to)}
                      </Typography>
                    </Box>
                  </Button>
                );
              })}
            </Box>
          )}

          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mb: 2 }}>
            <Button size="small" variant="contained" disabled={enabled.length === 0} onClick={clickThrough.fireRandom}>
              Fire a random enabled transition
            </Button>
            <Button size="small" disabled={run.fired.length === 0} onClick={clickThrough.back}>Back one step</Button>
            <Button size="small" disabled={run.fired.length === 0} onClick={clickThrough.reset}>Reset</Button>
          </Box>

          <Typography variant="subtitle2" gutterBottom>Tokens</Typography>
          <Box component="ul" sx={{ m: 0, mb: 2, pl: 2.5 }}>
            {selected.net.places.map(place => (
              <Typography key={place.id} component="li" variant="body2" data-testid={`behaviour-run-tokens-${place.id}`}>
                {place.name}: {clickThrough.tokensByPlace[place.id]}
              </Typography>
            ))}
          </Box>

          <Typography variant="subtitle2" gutterBottom>Steps fired</Typography>
          {run.fired.length === 0 ? (
            <Typography variant="body2" color="text.secondary">No step fired yet.</Typography>
          ) : (
            <Box component="ol" sx={{ m: 0, pl: 2.5 }} aria-label="Steps fired">
              {run.fired.map((step, index) => (
                <Typography key={index} component="li" variant="body2">
                  {names[step.transition]}: {placeNames(step.from)} → {placeNames(step.to)}
                </Typography>
              ))}
            </Box>
          )}
        </>
      )}
    </Box>
  );
};

export default BehaviourRunPanel;
