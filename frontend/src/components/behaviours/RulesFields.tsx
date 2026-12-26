import React, { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, IconButton, MenuItem, Stack, TextField, TextFieldProps, Typography } from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import { BehaviourRules, RuleFinding, RulesMetamodel } from '../../services/behaviour/rules';
import { behaviourLanguage } from '../../services/behaviour/behaviour-net';
import { typeOfValue } from '../../services/behaviour/expression';

/** What each part of the rules form gets. */
export interface RulesPartProps {
  metamodel: RulesMetamodel;
  rules: BehaviourRules;
  findings: RuleFinding[];
  readOnly: boolean;
  onChange: (rules: BehaviourRules) => void;
}

export const messageAt = (findings: RuleFinding[], path: string): string | undefined => {
  const messages = findings.filter(finding => finding.path === path).map(finding => finding.message);
  return messages.length > 0 ? messages.join(' ') : undefined;
};

/** True for a path and for each path below it. */
export const touches = (path: string, prefix: string): boolean => path === prefix || path.indexOf(`${prefix}.`) === 0;

export const NeedsFix: React.FC = () => <Chip size="small" color="error" label="Needs a fix" />;

/** The record without the keys that have no value. */
export function tidy<T extends object>(record: T): T {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => (
    value !== undefined && value !== '' && value !== false
  ))) as T;
}

type FieldProps = Omit<TextFieldProps, 'onChange' | 'value' | 'error' | 'helperText'> & {
  value: string | undefined;
  message?: string;
  help?: string;
  onChange: (value: string) => void;
};

/** A text field that shows the finding at its path in the place of its help text. */
export const RuleField: React.FC<FieldProps> = ({ value, message, help, onChange, ...field }) => (
  <TextField size="small" {...field} value={value ?? ''} error={Boolean(message)} helperText={message || help}
    onChange={event => onChange(event.target.value)} />
);

type ChoiceProps = FieldProps & {
  options: Array<string | { value: string; label: string }>;
  /** The text of the choice for no value. Without it, the user must choose. */
  none?: string;
};

/** A choice from a list. A stored value that is not in the list stays visible. */
export const RuleChoice: React.FC<ChoiceProps> = ({ options, none, value, ...field }) => {
  const items = options.map(option => (typeof option === 'string' ? { value: option, label: option } : option));
  const unknown = value && !items.some(item => item.value === value) ? [{ value, label: value }] : [];
  return (
    <RuleField select {...field} value={value}
      {...(none && { slotProps: { select: { displayEmpty: true }, inputLabel: { shrink: true } } })}>
      {none && <MenuItem value="">{none}</MenuItem>}
      {[...items, ...unknown].map(item => <MenuItem key={item.value} value={item.value}>{item.label}</MenuItem>)}
    </RuleField>
  );
};

/** A number field. It gives NaN while its text is not a number. */
export const RuleNumber: React.FC<Omit<FieldProps, 'value' | 'onChange'> & { value: number; onChange: (value: number) => void }> = ({
  value, onChange, ...field
}) => {
  const [text, setText] = useState(Number.isFinite(value) ? String(value) : '');
  const read = (source: string) => (source.trim() === '' ? NaN : Number(source));
  useEffect(() => {
    setText(current => {
      if (Object.is(read(current), value)) return current;
      return Number.isFinite(value) ? String(value) : '';
    });
  }, [value]);
  return (
    <RuleField {...field} value={text} slotProps={{ htmlInput: { inputMode: 'decimal' } }}
      onChange={next => { setText(next); onChange(read(next)); }} />
  );
};

interface RuleChangesProps {
  /** What the changes belong to, for the labels that a screen reader reads. */
  of: string;
  path: string;
  set: Record<string, string>;
  rules: BehaviourRules;
  findings: RuleFinding[];
  readOnly: boolean;
  onChange: (set: Record<string, string>) => void;
}

/** The new values of variables, one row for each variable. */
export const RuleChanges: React.FC<RuleChangesProps> = ({ of, path, set, rules, findings, readOnly, onChange }) => {
  const free = rules.variables.filter(variable => variable.source !== 'sensor' && variable.name && !(variable.name in set)).map(({ name }) => name);
  return (
    <Stack spacing={1}>
      {Object.keys(set).map(name => (
        <Box key={name} sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
          <RuleField fullWidth label={`New value of ${name}`} value={set[name]} disabled={readOnly}
            message={messageAt(findings, `${path}.${name}`)} onChange={value => onChange({ ...set, [name]: value })} />
          {!readOnly && (
            <IconButton aria-label={`Remove the change of ${name} from ${of}`}
              onClick={() => onChange(Object.fromEntries(Object.entries(set).filter(([key]) => key !== name)))}>
              <DeleteIcon fontSize="small" />
            </IconButton>
          )}
        </Box>
      ))}
      {!readOnly && free.length > 0 && (
        <RuleChoice label="Change a variable" value="" options={free} sx={{ maxWidth: 260 }}
          onChange={name => onChange({ ...set, [name]: name })} />
      )}
      {Object.keys(set).length === 0 && (readOnly || free.length === 0) && (
        <Typography variant="body2" color="text.secondary">
          {readOnly ? 'No variable changes.' : 'Add a variable first, and then an action can change it.'}
        </Typography>
      )}
    </Stack>
  );
};

export const PartFindings: React.FC<{ message?: string }> = ({ message }) => (
  message ? <Alert severity="error">{message}</Alert> : null
);

export const AddButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <Button size="small" onClick={onClick} sx={{ alignSelf: 'flex-start' }}>{children}</Button>
);

/** The names that the choices of the form offer. */
export function ruleChoices(metamodel: RulesMetamodel, rules: BehaviourRules) {
  const language = behaviourLanguage(metamodel);
  const byId = (id: string) => metamodel.classes.find(metaClass => metaClass.id === id);
  const line = (id: string, seen: string[] = []): string[] => {
    const metaClass = byId(id);
    if (!metaClass || seen.indexOf(id) >= 0) return [];
    return [id, ...(metaClass.superTypes || []).flatMap(parent => line(parent, [...seen, id]))];
  };
  const distinct = (names: string[]) => names.filter((name, index) => names.indexOf(name) === index);
  const attributes = (ids: string[]) => ids.flatMap(id => line(id)).flatMap(id => byId(id)!.attributes || []);
  const names = (ids: string[], type?: string) => distinct(
    attributes(ids).filter(attribute => type === undefined || attribute.type === type).map(attribute => attribute.name)
  );
  const isOwner = (id: string) => (language.roles[id] || []).indexOf('BehaviourOwner') >= 0;
  const owners = metamodel.classes.map(metaClass => metaClass.id).filter(isOwner);
  const plain = metamodel.classes.filter(metaClass => (language.roles[metaClass.id] || []).every(role => role === 'BehaviourOwner')
    && metaClass.name !== 'BehaviourOwner');
  const idsOf = (className: string) => metamodel.classes.filter(metaClass => metaClass.name === className).map(metaClass => metaClass.id);
  const jobReferences = rules.jobs ? idsOf(rules.jobs.class).flatMap(id => language.parameters[id] || []) : [];
  const linked = metamodel.classes.map(metaClass => metaClass.id)
    .filter(id => isOwner(id) || (language.roles[id] || []).some(role => role === 'Transition' || role === 'NetTransition'));
  const typeByAttribute: Record<string, unknown> = {};
  attributes(owners).forEach(attribute => { typeByAttribute[attribute.name] = attribute.type; });
  return {
    ownerAttributes: names(owners),
    typeOfOwnerAttribute: (name: string): unknown => typeByAttribute[name],
    classes: plain.map(metaClass => metaClass.name),
    attributesOf: (className: string, type?: string) => names(idsOf(className), type),
    /** The references of a class that can name an owner. */
    ownerReferencesOf: (className: string) => distinct(idsOf(className).flatMap(id => language.parameters[id] || [])
      .filter(reference => isOwner(reference.target) || owners.some(id => line(id).indexOf(reference.target) >= 0))
      .map(reference => reference.name)),
    links: distinct([...linked.flatMap(id => language.parameters[id] || []), ...jobReferences].map(reference => reference.name)),
    numberVariables: rules.variables.filter(variable => typeOfValue(variable.default) === 'number' && variable.name).map(({ name }) => name),
    actionWords: distinct([...(language.actions.words || []), ...Object.keys(rules.actions)]),
  };
}
