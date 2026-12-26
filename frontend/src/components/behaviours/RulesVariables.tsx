import React from 'react';
import { Box, IconButton, Paper, Stack, Typography } from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import { RuleVariable } from '../../services/behaviour/rules';
import { Value, ValueType, typeOfValue } from '../../services/behaviour/expression';
import { AddButton, RuleChoice, RuleField, RuleNumber, RulesPartProps, messageAt, ruleChoices, tidy } from './RulesFields';

const EMPTY: Record<ValueType, Value> = { number: 0, text: '', 'yes/no': false };
const TYPES = [{ value: 'number', label: 'Number' }, { value: 'text', label: 'Text' }, { value: 'yes/no', label: 'Yes or no' }];
const SOURCES = [
  { value: 'estimate', label: 'The rules estimate it' },
  { value: 'sensor', label: 'A sensor measures it' },
];

const typeFor = (attributeType: unknown, current: ValueType): ValueType => {
  if (attributeType === 'number') return 'number';
  if (attributeType === 'boolean') return 'yes/no';
  return attributeType === undefined ? current : 'text';
};

/** The variables that each element with a behaviour has. */
export const RulesVariables: React.FC<RulesPartProps> = ({ metamodel, rules, findings, readOnly, onChange }) => {
  const { ownerAttributes, typeOfOwnerAttribute } = ruleChoices(metamodel, rules);
  const change = (index: number, changes: Partial<RuleVariable>) => onChange({
    ...rules, variables: rules.variables.map((variable, at) => {
      if (at !== index) return variable;
      const { default: value, name, ...optional } = { ...variable, ...changes };
      return { name, ...tidy(optional), default: value };
    }),
  });
  const names = rules.variables.map(variable => variable.name);
  const newName = (): string => {
    let number = names.length + 1;
    while (names.indexOf(`value${number}`) >= 0) number += 1;
    return `value${number}`;
  };

  return (
    <Stack spacing={1.5} component="section" aria-labelledby="rules-variables">
      <div>
        <Typography variant="h6" component="h3" id="rules-variables">Variables</Typography>
        <Typography variant="body2" color="text.secondary">
          A variable is a value that each element with a behaviour has, such as a level. Conditions read variables, and actions change them.
        </Typography>
      </div>
      {rules.variables.length === 0 && <Typography variant="body2">No variables yet.</Typography>}
      {rules.variables.map((variable, index) => {
        const path = `variables.${index}`;
        const type = typeOfValue(variable.default);
        const setType = (next: string) => change(index, { default: EMPTY[next as ValueType] });
        return (
          <Paper key={index} variant="outlined" sx={{ p: 1.5 }} role="group" aria-label={`Variable ${variable.name || index + 1}`}>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: '1.2fr 1.4fr 0.9fr 0.9fr 1.4fr auto' } }}>
              <RuleField label="Name" value={variable.name} disabled={readOnly} message={messageAt(findings, `${path}.name`)}
                onChange={name => change(index, { name })} />
              <RuleChoice label="Start value from attribute" value={variable.attribute} options={ownerAttributes} none="No attribute"
                disabled={readOnly} message={messageAt(findings, `${path}.attribute`)}
                onChange={attribute => {
                  const wanted = typeFor(typeOfOwnerAttribute(attribute), type);
                  change(index, { attribute, ...(wanted !== type && { default: EMPTY[wanted] }) });
                }} />
              <RuleChoice label="Type" value={type} options={TYPES} disabled={readOnly} onChange={setType} />
              {type === 'number' ? (
                <RuleNumber label={variable.attribute ? 'If it is empty' : 'Start value'} value={variable.default as number} disabled={readOnly}
                  message={messageAt(findings, `${path}.default`)} onChange={value => change(index, { default: value })} />
              ) : type === 'yes/no' ? (
                <RuleChoice label={variable.attribute ? 'If it is empty' : 'Start value'} value={String(variable.default)} disabled={readOnly}
                  options={[{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]}
                  onChange={value => change(index, { default: value === 'true' })} />
              ) : (
                <RuleField label={variable.attribute ? 'If it is empty' : 'Start value'} value={variable.default as string} disabled={readOnly}
                  onChange={value => change(index, { default: value })} />
              )}
              <RuleChoice label="Where the value comes from" value={variable.source} options={SOURCES} none="Only the rules change it"
                disabled={readOnly}
                help={variable.source === 'estimate' ? 'A check expects any value.'
                  : variable.source === 'sensor' ? 'Rules cannot set it. A check expects any value.' : undefined}
                onChange={source => change(index, { source: (source || undefined) as RuleVariable['source'] })} />
              {!readOnly && (
                <IconButton aria-label={`Remove variable ${variable.name || index + 1}`} sx={{ justifySelf: 'start', alignSelf: 'start' }}
                  onClick={() => onChange({ ...rules, variables: rules.variables.filter((_, at) => at !== index) })}>
                  <DeleteIcon fontSize="small" />
                </IconButton>
              )}
            </Box>
          </Paper>
        );
      })}
      {!readOnly && (
        <AddButton onClick={() => onChange({ ...rules, variables: [...rules.variables, { name: newName(), default: 0 }] })}>Add variable</AddButton>
      )}
    </Stack>
  );
};
