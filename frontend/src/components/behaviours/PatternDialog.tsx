import React, { useState } from 'react';
import {
  Alert, Autocomplete, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField,
} from '@mui/material';
import { Metamodel, Model } from '../../models/types';
import { behaviourElements, behaviourLanguage, hasRole, ownerBehaviours } from '../../services/behaviour/behaviour-net';
import {
  BEHAVIOUR_PATTERNS, BehaviourPattern, MissingParts, PatternChoice, PatternConflicts, applyPattern, missingFromLanguage, patternConflicts, reasonOf,
} from '../../services/behaviour-setup';
import { modelService } from '../../services/model';

interface PatternDialogProps {
  metamodel: Metamodel;
  model: Model;
  canEditLanguage: boolean;
  busy: boolean;
  /** Why the last save failed. */
  saveError: string | null;
  onClose: () => void;
  onAdd: (pattern: BehaviourPattern, choice: PatternChoice) => void;
}

const readLanguage = (metamodel: Metamodel, pattern: BehaviourPattern): { missing?: MissingParts; error?: string } & PatternConflicts => {
  try {
    const models = modelService.getModelsByMetamodelId(metamodel.id);
    return { missing: missingFromLanguage(metamodel, pattern), ...patternConflicts(metamodel, models, pattern) };
  } catch (error) {
    return { kept: [], changed: [], error: `${reasonOf(error)} Repair the rules on the Language tab first.` };
  }
};

/** Adds a ready behaviour to a model. */
export const PatternDialog: React.FC<PatternDialogProps> = ({ metamodel, model, canEditLanguage, busy, saveError, onClose, onAdd }) => {
  const [pattern, setPattern] = useState(BEHAVIOUR_PATTERNS[0]);
  const [name, setName] = useState(pattern.name);
  const [owners, setOwners] = useState<Record<string, string[]>>({});
  const [options, setOptions] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const elements = behaviourElements(model.elements, behaviourLanguage(metamodel));
  const { netIdByOwner } = ownerBehaviours(elements);
  const nameById: Record<string, string> = {};
  elements.forEach(element => { nameById[element.id] = element.name; });
  const choices = elements.filter(element => hasRole(element, 'BehaviourOwner'));
  const { missing, kept, changed, error: languageError } = readLanguage(metamodel, pattern);
  const additions = missing ? [
    missing.words.length > 0 && `words: ${missing.words.join(', ')}`,
    missing.variables.length > 0 && `variables: ${missing.variables.join(', ')}`,
    missing.rules.length > 0 && `rules for: ${missing.rules.join(', ')}`,
  ].filter(Boolean) : [];
  const locked = additions.length > 0 && !canEditLanguage;
  const taken = Object.keys(owners).flatMap(group => owners[group]);
  const message = error || saveError;

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="pattern-title">
      <DialogTitle id="pattern-title">Add from a pattern</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField select label="Pattern" value={pattern.id} disabled={busy} helperText={pattern.description}
            onChange={event => {
              const next = BEHAVIOUR_PATTERNS.find(({ id }) => id === event.target.value)!;
              if (name === pattern.name) setName(next.name);
              setPattern(next);
              setOwners({});
              setOptions({});
              setError(null);
            }}>
            {BEHAVIOUR_PATTERNS.map(({ id, name: label }) => <MenuItem key={id} value={id}>{label}</MenuItem>)}
          </TextField>
          <TextField label="Name of the behaviour" value={name} disabled={busy} onChange={event => setName(event.target.value)} />
          {pattern.groups.map(group => (
            <Autocomplete key={`${pattern.id}/${group.key}`} multiple disableCloseOnSelect filterSelectedOptions disabled={busy}
              options={choices.filter(choice => taken.indexOf(choice.id) < 0 || (owners[group.key] || []).indexOf(choice.id) >= 0)}
              value={choices.filter(choice => (owners[group.key] || []).indexOf(choice.id) >= 0)}
              getOptionLabel={choice => `${choice.name} (${choice.className})${
                netIdByOwner[choice.id] ? `, now follows ${nameById[netIdByOwner[choice.id]]}` : ''}`}
              getOptionKey={choice => choice.id}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              onChange={(_, chosen) => setOwners({ ...owners, [group.key]: chosen.map(choice => choice.id) })}
              renderInput={params => <TextField {...params} label={group.label} helperText="An element follows one behaviour at a time." />} />
          ))}
          {pattern.options.map(option => (
            <TextField key={option.key} label={option.label} helperText={option.help} disabled={busy} slotProps={{ htmlInput: { inputMode: 'numeric' } }}
              value={options[option.key] ?? String(option.default)}
              onChange={event => setOptions({ ...options, [option.key]: event.target.value })} />
          ))}
          {choices.length === 0 && (
            <Alert severity="info">This model has no element that can have a behaviour. Add one to the model first.</Alert>
          )}
          {languageError && <Alert severity="error">{languageError}</Alert>}
          {additions.length > 0 && (
            <Alert severity={locked ? 'warning' : 'info'}>
              {locked ? 'The language does not have what this pattern needs. Ask a person who can change the language to add it: '
                : 'This also adds to the language: '}
              {additions.join('; ')}.
            </Alert>
          )}
          {kept.length > 0 && (
            <Alert severity="warning">
              The language already gives another meaning to {kept.join(', ')}. The pattern uses that meaning, so it can behave in another way.
            </Alert>
          )}
          {!locked && changed.length > 0 && (
            <Alert severity="warning">
              The pattern gives a rule to words that the language already has without a rule:
              <ul>
                {changed.map(({ word, transitions }) => (
                  <li key={word}>
                    {word}{transitions.length > 0 && `, which also changes ${transitions.slice(0, 5).map(use => `${use.name} (model ${use.model})`).join(', ')}${
                      transitions.length > 5 ? ` and ${transitions.length - 5} more` : ''}`}
                  </li>
                ))}
              </ul>
            </Alert>
          )}
          {message && <Alert severity="error">{message}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disabled={busy || locked || Boolean(languageError) || choices.length === 0} onClick={() => {
          try {
            const numbers = Object.fromEntries(Object.entries(options).map(([key, value]) => [key, value.trim() === '' ? NaN : Number(value)]));
            const choice = { name, owners, options: numbers };
            applyPattern(metamodel, model, pattern, choice);
            setError(null);
            onAdd(pattern, choice);
          } catch (applyError) {
            setError(reasonOf(applyError));
          }
        }}>
          {busy ? 'Adding' : 'Add behaviour'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
