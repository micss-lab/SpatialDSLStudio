import React from 'react';
import { Alert, AlertTitle, Button, Divider, Paper, Stack, Typography } from '@mui/material';
import { Metamodel } from '../../models/types';
import { WordSetting } from '../../services/behaviour/behaviour-net';
import { BehaviourRules, ruleFindings } from '../../services/behaviour/rules';
import { placeOfFinding, unfinishedFindings } from './RulesDraft';
import { RulesMovement } from './RulesMovement';
import { RulesVariables } from './RulesVariables';
import { RulesActions, RulesGuards } from './RulesWords';

interface RulesEditorProps {
  metamodel: Metamodel;
  rules: BehaviourRules;
  /** The rules differ from the saved ones. */
  changed: boolean;
  readOnly: boolean;
  busy: boolean;
  onChange: (rules: BehaviourRules) => void;
  onSave: () => void;
  onDiscard: () => void;
  onAddWord: (setting: WordSetting, word: string) => Promise<boolean>;
  onRemoveWord: (setting: WordSetting, word: string) => void;
}

/** The meaning of the words of a language, in forms. */
export const RulesEditor: React.FC<RulesEditorProps> = ({
  metamodel, rules, changed, readOnly, busy, onChange, onSave, onDiscard, onAddWord, onRemoveWord,
}) => {
  const findings = [...ruleFindings(metamodel, rules), ...unfinishedFindings(rules)];
  const part = { metamodel, rules, findings, readOnly: readOnly || busy, onChange };
  const words = { ...part, busy, onAddWord, onRemoveWord };

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack spacing={3}>
        <div>
          <Typography variant="h6" component="h2">Words and rules</Typography>
          <Typography variant="body2" color="text.secondary">
            The steps of a behaviour use guard and action words. A rule says what a word means, so that Studio can check and run the behaviour.
            {' '}Rules can use names, numbers, text in quotes, + - * /, min(a, b), max(a, b), {'<= < = != > >='}, and, or, not.
          </Typography>
        </div>
        <RulesVariables {...part} />
        <Divider />
        <RulesGuards {...words} />
        <Divider />
        <RulesActions {...words} />
        <Divider />
        <RulesMovement {...part} />
        {findings.length > 0 && (
          <Alert severity="error">
            <AlertTitle>{findings.length === 1 ? 'One rule needs a fix' : `${findings.length} rules need a fix`}</AlertTitle>
            {findings.map((finding, index) => (
              <Typography key={index} variant="body2">{placeOfFinding(finding.path, rules)}: {finding.message}</Typography>
            ))}
          </Alert>
        )}
        {!readOnly && (
          <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap"
            sx={{ position: 'sticky', bottom: 0, zIndex: 1, bgcolor: 'background.paper', py: 1 }}>
            <Button variant="contained" disabled={!changed || findings.length > 0 || busy} onClick={onSave}>Save rules</Button>
            <Button disabled={!changed || busy} onClick={onDiscard}>Discard changes</Button>
            <Typography variant="body2" color="text.secondary" role="status">
              {!changed ? 'All rules are saved.' : findings.length > 0 ? 'Fix the rules above to save them.' : 'You have changes that are not saved.'}
            </Typography>
          </Stack>
        )}
      </Stack>
    </Paper>
  );
};
