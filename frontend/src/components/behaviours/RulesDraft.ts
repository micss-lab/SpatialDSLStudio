import { useState } from 'react';
import { BehaviourRules, RuleFinding } from '../../services/behaviour/rules';
import { rebaseRules, sameRule } from '../../services/behaviour-setup';

interface Draft {
  /** The stored rules that the user started from. */
  base: BehaviourRules;
  rules: BehaviourRules;
}

/** Rules that a user changed and did not save, by metamodel ID. They stay when the user opens another tab or page. */
const drafts: Record<string, Draft> = {};

const keep = (metamodelId: string, draft: Draft) => {
  if (sameRule(draft.rules, draft.base)) delete drafts[metamodelId];
  else drafts[metamodelId] = draft;
};

export function useRulesDraft(metamodelId: string, stored: BehaviourRules) {
  const [, setVersion] = useState(0);
  const present = drafts[metamodelId];
  // The stored rules changed under the draft, for example because a pattern added its rules.
  if (present && !sameRule(present.base, stored)) {
    keep(metamodelId, { base: stored, rules: rebaseRules(present.base, present.rules, stored) });
  }
  const draft = drafts[metamodelId];
  return {
    rules: draft ? draft.rules : stored,
    changed: draft !== undefined,
    /** Changes the unsaved rules, or starts them. */
    change: (next: BehaviourRules) => {
      keep(metamodelId, { base: stored, rules: next });
      setVersion(version => version + 1);
    },
    discard: () => {
      delete drafts[metamodelId];
      setVersion(version => version + 1);
    },
  };
}

/** What is not filled in yet, which the check of the rules does not say. */
export function unfinishedFindings(rules: BehaviourRules): RuleFinding[] {
  const findings: RuleFinding[] = [];
  rules.variables.forEach((variable, index) => {
    if (typeof variable.default === 'number' && !Number.isFinite(variable.default)) {
      findings.push({ path: `variables.${index}.default`, message: 'Write a number.' });
    }
  });
  Object.keys(rules.actions).forEach(word => {
    const { goTo } = rules.actions[word];
    if (goTo && !goTo.link && goTo.classes.length === 0) {
      findings.push({ path: `actions.${word}.goTo.link`, message: 'Choose a link or at least one class to go to.' });
    }
  });
  return findings;
}

const PARTS: Record<string, string> = {
  set: '', name: 'name', attribute: 'attribute', default: 'start value', condition: 'condition', after: 'time to wait', expected: 'expected time',
  seconds: 'seconds', goTo: 'go to', link: 'link', classes: 'class', class: 'class', leave: 'leave', capacity: 'capacity', direction: 'direction',
  speedLimit: 'speed limit', start: 'start action', speed: 'speed', onMove: 'change in a move', done: 'last action', owner: 'owner', priority: 'priority attribute',
  policyClass: 'class with the choice', policyAttribute: 'attribute with the choice',
};

/** Where a finding is, in the words of the form. */
export function placeOfFinding(path: string, rules: BehaviourRules): string {
  const [area, second, ...rest] = path.split('.');
  const words = (parts: string[]) => parts.filter(part => !/^\d+$/.test(part)).map(part => PARTS[part] ?? part).filter(Boolean);
  if (area === 'variables') {
    const variable = rules.variables[Number(second)];
    return [`Variable ${variable && variable.name ? `"${variable.name}"` : Number(second) + 1}`, ...words(rest)].join(', ');
  }
  if (area === 'guards') return [`Guard word "${second}"`, ...words(rest)].join(', ');
  if (area === 'actions') return [`Action word "${second}"`, ...words(rest)].join(', ');
  if (area === 'jobs') return ['Jobs', ...words([second])].join(', ');
  if (second === 'areas' || second === 'sites') {
    return [`Movement, ${second === 'areas' ? 'area' : 'site'} ${Number(rest[0]) + 1}`, ...words(rest)].join(', ');
  }
  return ['Movement', ...words(second ? [second, ...rest] : [])].join(', ');
}
