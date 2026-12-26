import React from 'react';
import {
  Accordion, AccordionDetails, AccordionSummary, Box, Checkbox, FormControlLabel, IconButton, Paper, Stack, Switch, Typography,
} from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { ActionRule, JobRules, MovementRules, SpaceRule } from '../../services/behaviour/rules';
import { AddButton, NeedsFix, PartFindings, RuleChanges, RuleChoice, RuleNumber, RulesPartProps, messageAt, ruleChoices, tidy, touches } from './RulesFields';

interface SpacesProps extends RulesPartProps {
  kind: 'areas' | 'sites';
  title: string;
  help: string;
  one: string;
}

const Spaces: React.FC<SpacesProps> = ({ kind, title, help, one, metamodel, rules, findings, readOnly, onChange }) => {
  const { classes, attributesOf } = ruleChoices(metamodel, rules);
  const movement = rules.movement!;
  const spaces = movement[kind];
  const save = (next: SpaceRule[]) => onChange({ ...rules, movement: { ...movement, [kind]: next } });
  const change = (index: number, changes: Partial<SpaceRule>) => save(spaces.map((space, at) => {
    if (at !== index) return space;
    const { class: name, ...rest } = { ...space, ...changes };
    return { class: name, ...tidy(rest) };
  }));
  return (
    <Stack spacing={1}>
      <div>
        <Typography variant="subtitle1" component="h4">{title}</Typography>
        <Typography variant="body2" color="text.secondary">{help}</Typography>
      </div>
      {spaces.map((space, index) => {
        const path = `movement.${kind}.${index}`;
        const sized = space.capacity === 'footprint';
        return (
          <Paper key={index} variant="outlined" sx={{ p: 1.5 }} role="group" aria-label={`${one} ${index + 1}`}>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(5, 1fr) auto' } }}>
              <RuleChoice label="Class" value={space.class} options={classes} disabled={readOnly} message={messageAt(findings, `${path}.class`)}
                onChange={name => change(index, { class: name, direction: undefined, speedLimit: undefined })} />
              <RuleChoice label="Room" value={sized ? 'footprint' : 'number'} disabled={readOnly}
                options={[{ value: 'number', label: 'A number of elements' }, { value: 'footprint', label: 'As many as fit by size' }]}
                onChange={value => change(index, { capacity: value === 'footprint' ? 'footprint' : 1 })} />
              {sized ? <Box /> : (
                <RuleNumber label="Most elements" value={space.capacity as number} disabled={readOnly} message={messageAt(findings, `${path}.capacity`)}
                  onChange={capacity => change(index, { capacity })} />
              )}
              <RuleChoice label="Direction attribute" value={space.direction} options={attributesOf(space.class)} none="Both ways" disabled={readOnly}
                message={messageAt(findings, `${path}.direction`)} help="Its value is Forward or Backward for one way."
                onChange={direction => change(index, { direction })} />
              <RuleChoice label="Speed limit attribute" value={space.speedLimit} options={attributesOf(space.class, 'number')} none="No limit"
                disabled={readOnly} message={messageAt(findings, `${path}.speedLimit`)} help="In mm per second."
                onChange={speedLimit => change(index, { speedLimit })} />
              {!readOnly && (
                <IconButton aria-label={`Remove ${one.toLowerCase()} ${index + 1}`} sx={{ justifySelf: 'start', alignSelf: 'start' }}
                  onClick={() => save(spaces.filter((_, at) => at !== index))}>
                  <DeleteIcon fontSize="small" />
                </IconButton>
              )}
            </Box>
          </Paper>
        );
      })}
      {!readOnly && <AddButton onClick={() => save([...spaces, { class: '', capacity: 1 }])}>Add {one.toLowerCase()}</AddButton>}
    </Stack>
  );
};

/** The optional rules for elements that move through a space, and for jobs. */
export const RulesMovement: React.FC<RulesPartProps> = props => {
  const { metamodel, rules, findings, readOnly, onChange } = props;
  const { classes, numberVariables, actionWords, ownerReferencesOf } = ruleChoices(metamodel, rules);
  const { movement, jobs } = rules;
  const changeMovement = (changes: Partial<MovementRules>) => {
    const next = tidy({ ...movement!, ...changes });
    if (next.onMove && Object.keys(next.onMove).length === 0) delete next.onMove;
    onChange({ ...rules, movement: next });
  };
  const switchMovement = (on: boolean) => {
    const { movement: _movement, ...rest } = rules;
    if (on) {
      onChange({ ...rest, movement: { areas: [], sites: [] } });
      return;
    }
    // Without a space, no action can move an element.
    const actions: Record<string, ActionRule> = {};
    Object.keys(rest.actions).forEach(word => {
      const { goTo, leave, ...rule } = rest.actions[word];
      if (Object.keys(rule).length > 0 || (!goTo && !leave)) actions[word] = rule;
    });
    onChange({ ...rest, actions });
  };
  const changeJobs = (changes: Partial<JobRules>) => onChange({ ...rules, jobs: { ...jobs!, ...changes } });
  const switchJobs = (on: boolean) => {
    const { jobs: _jobs, ...rest } = rules;
    onChange(on ? { ...rest, jobs: { class: '', owner: '', done: '' } } : rest);
  };

  return (
    <div>
      <Accordion variant="outlined" disableGutters slotProps={{ transition: { unmountOnExit: true } }}>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography component="h3" fontWeight={600}>Movement (optional): {movement ? 'on' : 'off'}</Typography>
            {findings.some(finding => touches(finding.path, 'movement')) && <NeedsFix />}
          </Box>
        </AccordionSummary>
        <AccordionDetails>
          <Stack spacing={2}>
            <FormControlLabel label="Elements with a behaviour move through a space"
              control={<Switch checked={Boolean(movement)} disabled={readOnly} onChange={(_, on) => switchMovement(on)} />} />
            <PartFindings message={messageAt(findings, 'movement')} />
            {movement && (
              <>
                <Spaces {...props} kind="areas" one="Area" title="Areas" help="Elements that others drive through. Areas that touch make a route." />
                <Spaces {...props} kind="sites" one="Site" title="Sites" help="Elements where a route can end." />
                <FormControlLabel label="Elements start outside the space, and can enter each site from there"
                  control={<Checkbox checked={Boolean(movement.startOutside)} disabled={readOnly} onChange={(_, startOutside) => changeMovement({ startOutside })} />} />
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                  <RuleChoice fullWidth label="Start action" value={movement.start} none="No first goal" disabled={readOnly}
                    options={actionWords.filter(word => rules.actions[word] && rules.actions[word].goTo)}
                    message={messageAt(findings, 'movement.start')} help="The action that gives the first goal. It must go to an element."
                    onChange={start => changeMovement({ start })} />
                  <RuleChoice fullWidth label="Speed variable" value={movement.speed} none="No speed" options={numberVariables} disabled={readOnly}
                    message={messageAt(findings, 'movement.speed')} help="In mm per second." onChange={speed => changeMovement({ speed })} />
                </Stack>
                <div>
                  <Typography variant="subtitle1" component="h4">Changes in a move</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>These expressions can also read metres, the distance of the move.</Typography>
                  <RuleChanges of="a move" path="movement.onMove" set={movement.onMove || {}} rules={rules} findings={findings} readOnly={readOnly}
                    onChange={onMove => changeMovement({ onMove })} />
                </div>
              </>
            )}
          </Stack>
        </AccordionDetails>
      </Accordion>
      <Accordion variant="outlined" disableGutters slotProps={{ transition: { unmountOnExit: true } }}>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography component="h3" fontWeight={600}>Jobs (optional): {jobs ? 'on' : 'off'}</Typography>
            {findings.some(finding => touches(finding.path, 'jobs')) && <NeedsFix />}
          </Box>
        </AccordionSummary>
        <AccordionDetails>
          <Stack spacing={2}>
            <FormControlLabel label="Elements of a class give work to the elements with a behaviour, one after the other"
              control={<Switch checked={Boolean(jobs)} disabled={readOnly} onChange={(_, on) => switchJobs(on)} />} />
            {jobs && (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <RuleChoice fullWidth label="Class of the jobs" value={jobs.class} options={classes} disabled={readOnly}
                  message={messageAt(findings, 'jobs.class')} onChange={name => changeJobs({ class: name, owner: '' })} />
                <RuleChoice fullWidth label="Reference to who does the job" value={jobs.owner} options={ownerReferencesOf(jobs.class)} disabled={readOnly}
                  message={messageAt(findings, 'jobs.owner')} help="A reference from the job to an element with a behaviour."
                  onChange={owner => changeJobs({ owner })} />
                <RuleChoice fullWidth label="Action that ends a job" value={jobs.done} options={actionWords} disabled={readOnly}
                  message={messageAt(findings, 'jobs.done')} onChange={done => changeJobs({ done })} />
              </Stack>
            )}
          </Stack>
        </AccordionDetails>
      </Accordion>
    </div>
  );
};
