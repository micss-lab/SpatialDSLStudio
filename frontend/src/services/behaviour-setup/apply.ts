import { Metamodel, Model } from '../../models/types';
import { behaviourElements, behaviourLanguage, hasRole, isBehaviour } from '../behaviour/behaviour-net';
import { BehaviourRules, ruleFindings, rulesOf } from '../behaviour/rules';
import { WordUses, addWords, uniqueName, withRules, wordUses } from './language';
import { BehaviourPattern, makePatternElements } from './patterns';

/** The rules with those of `extra` that they lack. A rule or a variable that is there stays as it is. */
export function mergeRules(rules: BehaviourRules, extra: BehaviourRules): BehaviourRules {
  const names = rules.variables.map(variable => variable.name);
  return {
    ...extra,
    ...rules,
    variables: [...rules.variables, ...extra.variables.filter(variable => names.indexOf(variable.name) < 0)],
    guards: { ...extra.guards, ...rules.guards },
    actions: { ...extra.actions, ...rules.actions },
  };
}

/** The text of a value with its keys in order, so that equal values have equal texts. */
const textOf = (value: unknown): string => JSON.stringify(value, (_, part) => (
  part && typeof part === 'object' && !Array.isArray(part)
    ? Object.fromEntries(Object.keys(part).sort().map(key => [key, part[key]])) : part
)) ?? '';

export const sameRule = (a: unknown, b: unknown): boolean => textOf(a) === textOf(b);

const rebaseRecord = <T>(base: Record<string, T>, edited: Record<string, T>, stored: Record<string, T>): Record<string, T> => {
  const next: Record<string, T> = {};
  [...Object.keys(edited), ...Object.keys(stored)].forEach(key => {
    const value = sameRule(edited[key], base[key]) ? stored[key] : edited[key];
    if (value !== undefined) next[key] = value;
  });
  return next;
};

/**
 * Rules that a user edited, moved to newer stored rules. `base` are the rules
 * that the user started from. What the user changed, renamed or deleted stays
 * so, and everything else comes from the stored rules.
 */
export function rebaseRules(base: BehaviourRules, edited: BehaviourRules, stored: BehaviourRules): BehaviourRules {
  const named = (rules: BehaviourRules, name: string) => rules.variables.find(variable => variable.name === name);
  const variables = [
    // The list can have a name two times while the user types.
    ...edited.variables.flatMap(variable => {
      const own = !sameRule(variable, named(base, variable.name));
      const value = own ? variable : named(stored, variable.name);
      return value ? [value] : [];
    }),
    ...stored.variables.filter(({ name }) => !named(edited, name) && !named(base, name)),
  ];
  const movement = sameRule(edited.movement, base.movement) ? stored.movement : edited.movement;
  const jobs = sameRule(edited.jobs, base.jobs) ? stored.jobs : edited.jobs;
  return {
    variables,
    guards: rebaseRecord(base.guards, edited.guards, stored.guards),
    actions: rebaseRecord(base.actions, edited.actions, stored.actions),
    ...(movement && { movement }),
    ...(jobs && { jobs }),
  };
}

export interface MissingParts {
  /** Guard and action words that the language does not have. */
  words: string[];
  variables: string[];
  /** Words that the language has or gets, but without a rule. */
  rules: string[];
}

/** What a pattern adds to the language. */
export function missingFromLanguage(metamodel: Metamodel, pattern: BehaviourPattern): MissingParts {
  const { guards, actions } = behaviourLanguage(metamodel);
  const rules = rulesOf(metamodel);
  const lacks = (words: string[] | undefined, wanted: string[]) => wanted.filter(word => words !== undefined && words.indexOf(word) < 0);
  return {
    words: [...lacks(guards.words, pattern.guardWords), ...lacks(actions.words, pattern.actionWords)],
    variables: pattern.rules.variables.map(variable => variable.name)
      .filter(name => !rules.variables.some(variable => variable.name === name)),
    rules: [
      ...Object.keys(pattern.rules.guards).filter(word => !(word in rules.guards)),
      ...Object.keys(pattern.rules.actions).filter(word => !(word in rules.actions)),
    ],
  };
}

export interface PatternConflicts {
  /** Words and variables that the language already gives another meaning. The pattern uses that meaning. */
  kept: string[];
  /** Words that the language has or its transitions use without a rule, and that get the rule of the pattern. */
  changed: Array<{ word: string; transitions: WordUses['transitions'] }>;
}

/** Where a pattern and the language do not mean the same. */
export function patternConflicts(metamodel: Metamodel, models: Model[], pattern: BehaviourPattern): PatternConflicts {
  const language = behaviourLanguage(metamodel);
  const rules = rulesOf(metamodel);
  const result: PatternConflicts = {
    kept: pattern.rules.variables.filter(variable => {
      const own = rules.variables.find(({ name }) => name === variable.name);
      return own !== undefined && !sameRule(own, variable);
    }).map(({ name }) => name),
    changed: [],
  };
  (['guardWords', 'actionWords'] as const).forEach(setting => {
    const isGuard = setting === 'guardWords';
    const own: Record<string, unknown> = isGuard ? rules.guards : rules.actions;
    const wanted: Record<string, unknown> = isGuard ? pattern.rules.guards : pattern.rules.actions;
    const listed = (isGuard ? language.guards : language.actions).words || [];
    pattern[setting].forEach(word => {
      if (sameRule(own[word], wanted[word])) return;
      if (own[word] !== undefined) {
        result.kept.push(word);
        return;
      }
      const { transitions } = wordUses(metamodel, models, rules, setting, word);
      if (listed.indexOf(word) >= 0 || transitions.length > 0) result.changed.push({ word, transitions });
    });
  });
  return result;
}

/** The language with the words and the rules of a pattern. Gives the same object back when it has them all. */
export function addPatternToLanguage(metamodel: Metamodel, pattern: BehaviourPattern): Metamodel {
  if (!behaviourLanguage(metamodel).importsLibrary) throw new Error('The language has no behaviours yet. Set them up on the Language tab first.');
  const missing = missingFromLanguage(metamodel, pattern);
  if (missing.words.length + missing.variables.length + missing.rules.length === 0) return metamodel;
  const { guards, actions } = behaviourLanguage(metamodel);
  const rules = rulesOf(metamodel);
  let next = metamodel;
  // Without a word list, a language accepts any word.
  if (guards.words) next = addWords(next, 'guardWords', pattern.guardWords);
  if (actions.words) next = addWords(next, 'actionWords', pattern.actionWords);
  const merged = mergeRules(rules, pattern.rules);
  const before = ruleFindings(metamodel, rules).map(finding => finding.message);
  const clash = ruleFindings(next, merged).find(finding => before.indexOf(finding.message) < 0);
  if (clash) {
    throw new Error(`A variable or a rule of the language does not fit the pattern "${pattern.name}": ${clash.message}`
      + ' Rename it on the Language tab, and add the pattern again.');
  }
  return withRules(next, merged);
}

export interface PatternChoice {
  /** The name of the new behaviour. */
  name: string;
  /** The owners that follow the pattern, by group. */
  owners: Record<string, string[]>;
  options?: Record<string, number>;
}

export interface AppliedPattern {
  metamodel: Metamodel;
  model: Model;
  /** The new behaviours, in the order of the groups. */
  behaviourIds: string[];
}

/** Lets an owner follow a behaviour, or the default behaviour when there is no ID. */
export function setOwnerBehaviour(model: Model, ownerIds: string[], behaviourId: string | null): Model {
  return {
    ...model,
    elements: model.elements.map(element => (
      ownerIds.indexOf(element.id) >= 0 ? { ...element, references: { ...element.references, behaviour: behaviourId } } : element
    )),
    ...(model.connections && {
      connections: model.connections.filter(connection => (
        ownerIds.indexOf(connection.sourceId) < 0 || connection.referenceName !== 'behaviour'
      )),
    }),
  };
}

/**
 * Adds a pattern to a model: its words and rules to the language, its
 * elements to the model, and the chosen owners follow it. The inputs stay as
 * they are.
 */
export function applyPattern(metamodel: Metamodel, model: Model, pattern: BehaviourPattern, choice: PatternChoice): AppliedPattern {
  const name = choice.name.trim();
  if (!name) throw new Error('Give the behaviour a name.');
  const language = addPatternToLanguage(metamodel, pattern);
  const elements = behaviourElements(model.elements, behaviourLanguage(language));
  const chosen: string[] = [];
  pattern.groups.forEach(group => {
    const ids = choice.owners[group.key] || [];
    if (ids.length === 0) throw new Error(`Choose at least one element for "${group.label}".`);
    ids.forEach(id => {
      const owner = elements.find(element => element.id === id);
      if (!owner || !hasRole(owner, 'BehaviourOwner')) throw new Error('An element that you chose cannot follow a behaviour.');
      if (chosen.indexOf(id) >= 0) throw new Error(`"${owner.name}" can follow only one behaviour, but it is in two lists.`);
      chosen.push(id);
    });
  });
  const taken = elements.filter(isBehaviour).map(element => element.name);
  // A pattern with two behaviours names them "name: send" and "name: handle".
  const free = uniqueName(name, taken.flatMap(other => [other, other.split(': ')[0]]), ' ');
  const made = makePatternElements(language, pattern, free, choice.options);
  const next = pattern.groups.reduce(
    (current, group) => setOwnerBehaviour(current, choice.owners[group.key], made.behaviourByGroup[group.key]),
    { ...model, elements: [...model.elements, ...made.elements] }
  );
  return { metamodel: language, model: next, behaviourIds: pattern.groups.map(group => made.behaviourByGroup[group.key]) };
}
