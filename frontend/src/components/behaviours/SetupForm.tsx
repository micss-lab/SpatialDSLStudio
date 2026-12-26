import React, { useState } from 'react';
import {
  Alert, Button, Checkbox, FormControl, FormControlLabel, FormGroup, FormHelperText, FormLabel, Paper, Stack, TextField, Typography,
} from '@mui/material';
import { Metamodel } from '../../models/types';
import { LanguageSetup, ownerClasses } from '../../services/behaviour-setup';
import { withoutImports } from '../../services/libraries';

interface SetupFormProps {
  metamodel: Metamodel;
  busy: boolean;
  onSetUp: (setup: LanguageSetup) => void;
}

export const splitWords = (text: string): string[] => text.split(/[,\n]/).map(word => word.trim()).filter(Boolean);

/** The first step: which classes have a behaviour, which kinds of behaviour there are, and the first words. */
export const SetupForm: React.FC<SetupFormProps> = ({ metamodel, busy, onSetUp }) => {
  const [ownerClassIds, setOwnerClassIds] = useState<string[]>(() => ownerClasses(metamodel).map(metaClass => metaClass.id));
  const [stateMachines, setStateMachines] = useState(true);
  const [petriNets, setPetriNets] = useState(true);
  const [guardWords, setGuardWords] = useState('');
  const [actionWords, setActionWords] = useState('');
  const classes = withoutImports(metamodel).classes;

  if (classes.length === 0) {
    return <Alert severity="info">This metamodel has no classes yet. Add the classes of your language first, then set up behaviours.</Alert>;
  }
  const ready = ownerClassIds.length > 0 && (stateMachines || petriNets);

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack component="form" spacing={2.5} onSubmit={(event: React.FormEvent) => {
        event.preventDefault();
        onSetUp({ ownerClassIds, stateMachines, petriNets, guardWords: splitWords(guardWords), actionWords: splitWords(actionWords) });
      }}>
        <div>
          <Typography variant="h6" component="h2">Set up behaviours for {metamodel.name}</Typography>
          <Typography variant="body2" color="text.secondary">
            A behaviour says what an element does over time. Studio adds what the language needs. You can change all of it later.
          </Typography>
        </div>
        <FormControl component="fieldset" disabled={busy}>
          <FormLabel component="legend">Which classes have a behaviour?</FormLabel>
          <FormGroup row>
            {classes.map(metaClass => (
              <FormControlLabel key={metaClass.id} label={metaClass.name} control={(
                <Checkbox checked={ownerClassIds.indexOf(metaClass.id) >= 0} onChange={(_, checked) => setOwnerClassIds(
                  checked ? [...ownerClassIds, metaClass.id] : ownerClassIds.filter(id => id !== metaClass.id)
                )} />
              )} />
            ))}
          </FormGroup>
          <FormHelperText>Classes that extend a chosen class have a behaviour too.</FormHelperText>
        </FormControl>
        <FormControl component="fieldset" disabled={busy}>
          <FormLabel component="legend">Which kinds of behaviour do you want to draw?</FormLabel>
          <FormControlLabel label="State machines: an element is in one state at a time" control={(
            <Checkbox checked={stateMachines} onChange={(_, checked) => setStateMachines(checked)} />
          )} />
          <FormControlLabel label="Petri nets: elements share something, such as a limited number of units" control={(
            <Checkbox checked={petriNets} onChange={(_, checked) => setPetriNets(checked)} />
          )} />
        </FormControl>
        <TextField label="Guard words" value={guardWords} disabled={busy} onChange={event => setGuardWords(event.target.value)}
          helperText="Optional. What must be true or happen before a step, such as StartRequested. Put commas between words." />
        <TextField label="Action words" value={actionWords} disabled={busy} onChange={event => setActionWords(event.target.value)}
          helperText="Optional. What an element does in a step, such as StartWork. Patterns bring their own words." />
        <div>
          <Button type="submit" variant="contained" disabled={!ready || busy}>{busy ? 'Setting up' : 'Set up behaviours'}</Button>
          {!ready && <FormHelperText>Choose at least one class and one kind of behaviour.</FormHelperText>}
        </div>
      </Stack>
    </Paper>
  );
};
