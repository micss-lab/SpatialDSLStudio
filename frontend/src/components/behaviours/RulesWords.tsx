import React, { useState } from 'react';
import { Accordion, AccordionDetails, AccordionSummary, Box, Button, FormHelperText, MenuItem, Stack, TextField, Typography } from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { WordSetting, behaviourLanguage } from '../../services/behaviour/behaviour-net';
import { ActionRule, GuardRule } from '../../services/behaviour/rules';
import { NeedsFix, PartFindings, RuleChanges, RuleChoice, RuleField, RulesPartProps, messageAt, ruleChoices, tidy, touches } from './RulesFields';

interface RulesWordsProps extends RulesPartProps {
  busy: boolean;
  onAddWord: (setting: WordSetting, word: string) => Promise<boolean>;
  onRemoveWord: (setting: WordSetting, word: string) => void;
}

const wordsIn = (list: string[] | undefined, rules: Record<string, unknown>): string[] => (
  [...(list || []), ...Object.keys(rules).filter(word => (list || []).indexOf(word) < 0)]
);

const withRule = <T extends object>(rules: Record<string, T>, word: string, rule: T): Record<string, T> => {
  const next = { ...rules, [word]: tidy(rule) };
  if (Object.keys(next[word]).length === 0) delete next[word];
  return next;
};

interface WordCardProps {
  word: string;
  /** What the rule says, in a few words. */
  summary: string;
  wrong: boolean;
  /** Findings about the word itself. */
  message?: string;
  readOnly: boolean;
  busy: boolean;
  onRemove: () => void;
  children: React.ReactNode;
}

const WordCard: React.FC<WordCardProps> = ({ word, summary, wrong, message, readOnly, busy, onRemove, children }) => (
  <Accordion variant="outlined" disableGutters slotProps={{ transition: { unmountOnExit: true } }}>
    <AccordionSummary expandIcon={<ExpandMoreIcon />}>
      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
        <Typography fontWeight={600}>{word}</Typography>
        <Typography variant="body2" color="text.secondary">{summary}</Typography>
        {wrong && <NeedsFix />}
      </Box>
    </AccordionSummary>
    <AccordionDetails>
      <Stack spacing={1.5}>
        <PartFindings message={message} />
        {children}
        {!readOnly && (
          <Button size="small" color="error" disabled={busy} onClick={onRemove} sx={{ alignSelf: 'flex-start' }}>Remove word {word}</Button>
        )}
      </Stack>
    </AccordionDetails>
  </Accordion>
);

const AddWord: React.FC<{ label: string; busy: boolean; onAdd: (word: string) => Promise<boolean> }> = ({ label, busy, onAdd }) => {
  const [word, setWord] = useState('');
  return (
    <Stack component="form" direction="row" spacing={1} onSubmit={async (event: React.FormEvent) => {
      event.preventDefault();
      if (word.trim() && await onAdd(word.trim())) setWord('');
    }}>
      <TextField size="small" label={label} value={word} disabled={busy} onChange={event => setWord(event.target.value)} />
      <Button type="submit" disabled={busy || !word.trim()} aria-label={`Add ${label.toLowerCase().replace('new ', '')}`}>Add word</Button>
    </Stack>
  );
};

/** What each guard word means: when a transition can happen. */
export const RulesGuards: React.FC<RulesWordsProps> = ({ metamodel, rules, findings, readOnly, busy, onChange, onAddWord, onRemoveWord }) => {
  const words = wordsIn(behaviourLanguage(metamodel).guards.words, rules.guards);
  return (
    <Stack spacing={1.5} component="section" aria-labelledby="rules-guards">
      <div>
        <Typography variant="h6" component="h3" id="rules-guards">Guard words</Typography>
        <Typography variant="body2" color="text.secondary">
          A guard says when a step can happen. A word without a condition and without a waiting time is an event from outside, such as a button press.
        </Typography>
      </div>
      {words.length === 0 && <Typography variant="body2">No guard words yet.</Typography>}
      <div>
        {words.map(word => {
          const rule: GuardRule = rules.guards[word] || {};
          const path = `guards.${word}`;
          const change = (changes: GuardRule) => onChange({ ...rules, guards: withRule(rules.guards, word, { ...rule, ...changes }) });
          const summary = [rule.condition, rule.after && `after ${rule.after} s`].filter(Boolean).join(', ') || 'Event from outside';
          return (
            <WordCard key={word} word={word} summary={summary} readOnly={readOnly} busy={busy} message={messageAt(findings, path)}
              wrong={findings.some(finding => touches(finding.path, path))} onRemove={() => onRemoveWord('guardWords', word)}>
              <RuleField fullWidth label="Condition" value={rule.condition} disabled={readOnly} message={messageAt(findings, `${path}.condition`)}
                help="What must be true, such as level <= 20 and not blocked. Leave it empty for an event from outside."
                onChange={condition => change({ condition })} />
              <RuleField label="Waiting time in seconds" value={rule.after} disabled={readOnly} message={messageAt(findings, `${path}.after`)}
                help="The step can happen only after this time in the state before, such as a time-out. A number or a variable."
                onChange={after => change({ after })} />
              <RuleField label="Expected after, in seconds" value={rule.expected} disabled={readOnly} message={messageAt(findings, `${path}.expected`)}
                help="Only for a run on this page: when an event from outside, or a value from a sensor, is expected."
                onChange={expected => change({ expected })} />
            </WordCard>
          );
        })}
      </div>
      {!readOnly && <AddWord label="New guard word" busy={busy} onAdd={word => onAddWord('guardWords', word)} />}
    </Stack>
  );
};

const actionSummary = (rule: ActionRule): string => [
  ...Object.keys(rule.set || {}).map(name => `changes ${name}`),
  rule.seconds && `takes ${rule.seconds} s`,
  rule.goTo && 'goes to an element',
  rule.leave && 'leaves',
].filter(Boolean).join(', ') || 'Changes nothing in the model';

/** What each action word does. */
export const RulesActions: React.FC<RulesWordsProps> = ({ metamodel, rules, findings, readOnly, busy, onChange, onAddWord, onRemoveWord }) => {
  const words = wordsIn(behaviourLanguage(metamodel).actions.words, rules.actions);
  const { classes, links } = ruleChoices(metamodel, rules);
  return (
    <Stack spacing={1.5} component="section" aria-labelledby="rules-actions">
      <div>
        <Typography variant="h6" component="h3" id="rules-actions">Action words</Typography>
        <Typography variant="body2" color="text.secondary">
          An action says what an element does in a step. An action without a rule takes no time and changes no variable.
        </Typography>
      </div>
      {words.length === 0 && <Typography variant="body2">No action words yet.</Typography>}
      <div>
        {words.map(word => {
          const rule: ActionRule = rules.actions[word] || {};
          const path = `actions.${word}`;
          const change = (changes: ActionRule) => {
            const next = { ...rule, ...changes };
            if (next.set && Object.keys(next.set).length === 0) delete next.set;
            onChange({ ...rules, actions: withRule(rules.actions, word, next) });
          };
          const classMessage = (rule.goTo?.classes || []).map((_, index) => messageAt(findings, `${path}.goTo.classes.${index}`)).filter(Boolean).join(' ');
          return (
            <WordCard key={word} word={word} summary={actionSummary(rule)} readOnly={readOnly} busy={busy} message={messageAt(findings, path)}
              wrong={findings.some(finding => touches(finding.path, path))} onRemove={() => onRemoveWord('actionWords', word)}>
              <RuleField label="Time in seconds" value={rule.seconds} disabled={readOnly} message={messageAt(findings, `${path}.seconds`)}
                help="How long the action takes. A number, a variable, or a sum such as distance / 2." onChange={seconds => change({ seconds })} />
              <RuleChanges of={word} path={`${path}.set`} set={rule.set || {}} rules={rules} findings={findings} readOnly={readOnly}
                onChange={set => change({ set })} />
              {rules.movement && (
                <>
                  <RuleChoice label="Movement" value={rule.goTo ? 'goTo' : rule.leave ? 'leave' : 'stay'} disabled={readOnly} sx={{ maxWidth: 320 }}
                    options={[
                      { value: 'stay', label: 'The element stays' }, { value: 'goTo', label: 'Go to an element' }, { value: 'leave', label: 'Leave the space' },
                    ]}
                    message={messageAt(findings, `${path}.leave`)}
                    onChange={value => change({
                      goTo: value === 'goTo' ? { link: '', classes: [] } : undefined, leave: value === 'leave' ? true : undefined,
                    })} />
                  {rule.goTo && (
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                      <RuleChoice label="Link that names the element" value={rule.goTo.link} options={links} none="No link" disabled={readOnly} fullWidth
                        message={messageAt(findings, `${path}.goTo.link`)}
                        help="The link of the transition, of the job, or of the element itself."
                        onChange={link => change({ goTo: { ...rule.goTo!, link } })} />
                      <TextField select fullWidth size="small" label="Else the nearest of" value={rule.goTo.classes} disabled={readOnly}
                        error={Boolean(classMessage)} helperText={classMessage || 'Classes to choose from when no link names an element.'}
                        slotProps={{ select: { multiple: true } }}
                        onChange={event => change({ goTo: { ...rule.goTo!, classes: event.target.value as unknown as string[] } })}>
                        {[...classes, ...rule.goTo.classes.filter(name => classes.indexOf(name) < 0)].map(name => (
                          <MenuItem key={name} value={name}>{name}</MenuItem>
                        ))}
                      </TextField>
                    </Stack>
                  )}
                </>
              )}
            </WordCard>
          );
        })}
      </div>
      {!readOnly && <AddWord label="New action word" busy={busy} onAdd={word => onAddWord('actionWords', word)} />}
      <FormHelperText>Studio saves a new or removed word at once. It saves rules when you click Save rules.</FormHelperText>
    </Stack>
  );
};
