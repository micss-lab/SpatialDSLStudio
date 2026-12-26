import React, { useState } from 'react';
import { Box, Button, Chip, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { Metamodel, Viewpoint } from '../../models/types';
import { behaviourLanguage } from '../../services/behaviour/behaviour-net';
import { BehaviourKinds, behaviourDiagram, ownerClasses } from '../../services/behaviour-setup';
import { withoutImports } from '../../services/libraries';

interface SetupLanguagePartsProps {
  metamodel: Metamodel;
  viewpoints: Viewpoint[];
  readOnly: boolean;
  busy: boolean;
  onAddOwner: (classId: string) => void;
  onAddDiagram: (kinds: BehaviourKinds) => void;
  onAddLink: (name: string, targetClassId: string) => Promise<boolean>;
}

const KINDS: Array<{ key: keyof BehaviourKinds; label: string }> = [
  { key: 'stateMachines', label: 'State machine diagram' }, { key: 'petriNets', label: 'Petri net diagram' },
];

/** What the setup made: the classes with a behaviour, the diagrams, and the links of transitions. */
export const SetupLanguageParts: React.FC<SetupLanguagePartsProps> = ({
  metamodel, viewpoints, readOnly, busy, onAddOwner, onAddDiagram, onAddLink,
}) => {
  const [ownerId, setOwnerId] = useState('');
  const [linkName, setLinkName] = useState('');
  const [targetId, setTargetId] = useState('');
  const owners = ownerClasses(metamodel);
  const own = withoutImports(metamodel).classes;
  const { roles, parameters, classNames } = behaviourLanguage(metamodel);
  const isBehaviourClass = (id: string) => (roles[id] || []).some(role => role !== 'BehaviourOwner');
  const others = own.filter(metaClass => !owners.some(owner => owner.id === metaClass.id) && !isBehaviourClass(metaClass.id));
  const links: Record<string, string> = {};
  own.filter(metaClass => (roles[metaClass.id] || []).some(role => role === 'Transition' || role === 'NetTransition'))
    .forEach(metaClass => parameters[metaClass.id].forEach(({ name, target }) => { links[name] = classNames[target] || target; }));

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack spacing={2}>
        <div>
          <Typography variant="h6" component="h2">Classes with a behaviour</Typography>
          <Stack direction="row" flexWrap="wrap" gap={1} sx={{ my: 1 }}>
            {owners.map(owner => <Chip key={owner.id} label={owner.name} />)}
          </Stack>
          {!readOnly && others.length > 0 && (
            <Stack direction="row" spacing={1} alignItems="center">
              <TextField select size="small" label="Another class" value={ownerId} disabled={busy} sx={{ minWidth: 220 }}
                onChange={event => setOwnerId(event.target.value)}>
                {others.map(metaClass => <MenuItem key={metaClass.id} value={metaClass.id}>{metaClass.name}</MenuItem>)}
              </TextField>
              <Button disabled={!ownerId || busy} onClick={() => { onAddOwner(ownerId); setOwnerId(''); }}>Add class</Button>
            </Stack>
          )}
        </div>
        <div>
          <Typography variant="subtitle1" component="h3">Diagrams</Typography>
          {KINDS.map(({ key, label }) => {
            const found = behaviourDiagram(metamodel, viewpoints, key);
            return (
              <Box key={key} sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 34 }}>
                <Typography variant="body2">
                  {label}: {found ? `"${found.representation.name}" in the viewpoint "${found.viewpoint.name}"` : 'not in this language'}
                </Typography>
                {!found && !readOnly && (
                  <Button size="small" disabled={busy} aria-label={`Add ${label}`}
                    onClick={() => onAddDiagram({ stateMachines: key === 'stateMachines', petriNets: key === 'petriNets' })}>
                    Add
                  </Button>
                )}
              </Box>
            );
          })}
        </div>
        <div>
          <Typography variant="subtitle1" component="h3">Links from a transition</Typography>
          <Typography variant="body2" color="text.secondary">
            A link lets one transition name one element, so that a rule can read its values. With the link "meter", a rule can use meter.limit.
          </Typography>
          <Typography variant="body2" sx={{ my: 1 }}>
            {Object.keys(links).length === 0 ? 'No links yet.' : Object.keys(links).map(name => `${name} (${links[name]})`).join(', ')}
          </Typography>
          {!readOnly && (
            <>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                <TextField size="small" label="Link name" value={linkName} disabled={busy} onChange={event => setLinkName(event.target.value)} />
                <TextField select size="small" label="Link to class" value={targetId} disabled={busy} sx={{ minWidth: 220 }}
                  onChange={event => setTargetId(event.target.value)}>
                  {own.filter(metaClass => !isBehaviourClass(metaClass.id)).map(metaClass => (
                    <MenuItem key={metaClass.id} value={metaClass.id}>{metaClass.name}</MenuItem>
                  ))}
                </TextField>
                <Button disabled={!linkName.trim() || !targetId || busy} onClick={async () => {
                  if (!await onAddLink(linkName, targetId)) return;
                  setLinkName('');
                  setTargetId('');
                }}>Add link</Button>
              </Stack>
              <Typography variant="caption" color="text.secondary">
                The first link gives the language its own transition classes. Only transitions that you add after that have the link.
              </Typography>
            </>
          )}
        </div>
      </Stack>
    </Paper>
  );
};
