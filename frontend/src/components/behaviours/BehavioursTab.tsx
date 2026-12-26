import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { Metamodel, Model } from '../../models/types';
import { behaviourFindings } from '../../services/behaviour/behaviour-analysis';
import { behaviourElements, behaviourLanguage, hasRole, modelBehaviours, ownerBehaviours, single } from '../../services/behaviour/behaviour-net';
import {
  BehaviourPattern, PatternChoice, findBehaviourView, openBehaviourView, savePattern, setOwnerBehaviour,
} from '../../services/behaviour-setup';
import { modelService } from '../../services/model';
import { PatternDialog } from './PatternDialog';
import { useSave } from './SetupSave';
import { BehaviourTabProps } from './types';

const SHOWN_OWNERS = 50;

const ModelBehaviours: React.FC<BehaviourTabProps & { model: Model }> = ({
  projectId, metamodel, model, canEditLanguage, canEditModel, onChanged, onOpenTab,
}) => {
  const navigate = useNavigate();
  const { busy, error, run, clearError } = useSave();
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');
  const { behaviours, owners, netIdByOwner, findings, viewIds } = useMemo(() => {
    const language = behaviourLanguage(metamodel);
    const elements = behaviourElements(model.elements, language);
    const nets = modelBehaviours(elements).map(({ net }) => net);
    const views: Record<string, string> = {};
    nets.forEach(net => {
      const view = findBehaviourView(metamodel, model, net.id);
      if (view) views[net.id] = view.id;
    });
    return {
      behaviours: nets.map(net => ({ net, isDefault: elements.find(({ id }) => id === net.id)!.attributes.Default === true })),
      owners: elements.filter(element => hasRole(element, 'BehaviourOwner')),
      netIdByOwner: ownerBehaviours(elements).netIdByOwner,
      findings: behaviourFindings(elements, language),
      viewIds: views,
    };
  }, [metamodel, model]);

  const count = (netId: string) => Object.keys(netIdByOwner).filter(owner => netIdByOwner[owner] === netId).length;
  const own = (netId: string) => {
    const net = behaviours.find(behaviour => behaviour.net.id === netId)!.net;
    const ids = [net.id, ...net.places.map(({ id }) => id), ...net.transitions.map(({ id }) => id), ...net.arcs.map(({ id }) => id)];
    return findings.filter(finding => finding.elementId !== undefined && ids.indexOf(finding.elementId) >= 0);
  };
  const shownElsewhere = behaviours.flatMap(({ net }) => own(net.id));
  const general = findings.filter(finding => shownElsewhere.indexOf(finding) < 0);
  const open = (netId: string) => run(async () => {
    const viewId = await openBehaviourView(metamodel.id, model.id, netId, canEditLanguage);
    navigate(`/projects/${projectId}/views/${viewId}`);
  });
  const add = async (pattern: BehaviourPattern, choice: PatternChoice) => {
    const saved = await run(() => savePattern(metamodel.id, model.id, pattern, choice));
    onChanged();
    if (saved) setAdding(false);
  };
  const follow = async (ownerId: string, behaviourId: string) => {
    await run(async () => { await modelService.saveModel(model.id, current => setOwnerBehaviour(current, [ownerId], behaviourId || null)); });
    onChanged();
  };
  const defaultBehaviour = behaviours.find(({ isDefault }) => isDefault);
  const wanted = search.trim().toLowerCase();
  const found = owners.filter(owner => `${owner.name} ${owner.className}`.toLowerCase().indexOf(wanted) >= 0);

  return (
    <Stack spacing={2}>
      {error && !adding && <Alert severity="error" onClose={clearError}>{error}</Alert>}
      {!canEditModel && <Alert severity="info">You can read this page, but you cannot change the model.</Alert>}
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
          <Typography variant="h6" component="h2">Behaviours of {model.name}</Typography>
          {canEditModel && (
            <Button variant="contained" disabled={busy} onClick={() => { clearError(); setAdding(true); }}>Add from a pattern</Button>
          )}
        </Stack>
        {behaviours.length === 0 ? (
          <Typography>
            This model has no behaviours yet.{canEditModel && ' Add one from a pattern, then change it in its diagram.'}
          </Typography>
        ) : (
          <TableContainer>
            <Table size="small" aria-label="Behaviours">
              <TableHead>
                <TableRow><TableCell>Name</TableCell><TableCell>Kind</TableCell><TableCell>Followed by</TableCell><TableCell /></TableRow>
              </TableHead>
              <TableBody>
                {behaviours.map(({ net, isDefault }) => {
                  const problems = own(net.id);
                  const followers = count(net.id);
                  return (
                    <TableRow key={net.id}>
                      <TableCell sx={{ verticalAlign: 'top' }}>
                        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                          {net.name}
                          {isDefault && <Chip size="small" label="Default" title="Elements without their own behaviour follow this one." />}
                        </Box>
                        {problems.map((problem, index) => (
                          <Alert key={index} severity={problem.severity} sx={{ mt: 1 }}>{problem.message}</Alert>
                        ))}
                      </TableCell>
                      <TableCell sx={{ verticalAlign: 'top' }}>{net.source === 'StateMachine' ? 'State machine' : 'Petri net'}</TableCell>
                      <TableCell sx={{ verticalAlign: 'top' }}>{followers === 1 ? '1 element' : `${followers} elements`}</TableCell>
                      <TableCell align="right" sx={{ verticalAlign: 'top' }}>
                        <Button size="small" disabled={busy || (!canEditModel && !viewIds[net.id])} aria-label={`Open diagram of ${net.name}`}
                          onClick={() => open(net.id)}>
                          {!canEditModel && !viewIds[net.id] ? 'No diagram yet' : 'Open diagram'}
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        {general.map((finding, index) => <Alert key={index} severity={finding.severity} sx={{ mt: 1 }}>{finding.message}</Alert>)}
      </Paper>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography variant="h6" component="h2">Who follows what</Typography>
        {owners.length === 0 ? (
          <Typography>
            This model has no element that can have a behaviour. Add one to the model, or choose more classes on the Language tab.
          </Typography>
        ) : (
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            {owners.length > 10 && <TextField size="small" label="Search elements" value={search} onChange={event => setSearch(event.target.value)} />}
            {found.slice(0, SHOWN_OWNERS).map(owner => {
              const followed = single(owner.references.behaviour) || '';
              const known = behaviours.some(({ net }) => net.id === followed);
              return (
                <Box key={owner.id} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1, alignItems: 'center' }}>
                  <Typography>
                    {owner.name} <Typography component="span" variant="body2" color="text.secondary">({owner.className})</Typography>
                  </Typography>
                  <TextField select size="small" label={`Behaviour of ${owner.name}`} value={known ? followed : ''} disabled={!canEditModel || busy}
                    slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
                    onChange={event => follow(owner.id, event.target.value)}>
                    <MenuItem value="">{defaultBehaviour ? `The default: ${defaultBehaviour.net.name}` : 'No behaviour'}</MenuItem>
                    {behaviours.map(({ net }) => <MenuItem key={net.id} value={net.id}>{net.name}</MenuItem>)}
                  </TextField>
                </Box>
              );
            })}
            {found.length > SHOWN_OWNERS && (
              <Typography variant="body2" color="text.secondary">
                The list shows {SHOWN_OWNERS} of {found.length} elements. Search for a name to see others.
              </Typography>
            )}
          </Stack>
        )}
      </Paper>
      {behaviours.length > 0 && (
        <Button onClick={() => onOpenTab('analysis')} sx={{ alignSelf: 'flex-start' }}>Check and run the whole system</Button>
      )}
      {adding && (
        <PatternDialog metamodel={metamodel} model={model} canEditLanguage={canEditLanguage} busy={busy} saveError={error}
          onClose={() => setAdding(false)} onAdd={add} />
      )}
    </Stack>
  );
};

const isSetUp = (metamodel: Metamodel): boolean => behaviourLanguage(metamodel).importsLibrary;

/** The behaviours of a model, and which element follows which one. */
export const BehavioursTab: React.FC<BehaviourTabProps> = props => {
  const { projectId, metamodel, model, onOpenTab } = props;
  if (!isSetUp(metamodel)) {
    return (
      <Alert severity="info" action={<Button color="inherit" size="small" onClick={() => onOpenTab('language')}>Open the Language tab</Button>}>
        {metamodel.name} has no behaviours yet. Set them up on the Language tab first.
      </Alert>
    );
  }
  if (!model) {
    return (
      <Alert severity="info" action={<Button color="inherit" size="small" component={Link} to={`/projects/${projectId}/models`}>Open Models</Button>}>
        {metamodel.name} has no model yet. Make a model on the Models page and add your elements to it. Then come back to give them behaviours.
      </Alert>
    );
  }
  return <ModelBehaviours {...props} model={model} />;
};
