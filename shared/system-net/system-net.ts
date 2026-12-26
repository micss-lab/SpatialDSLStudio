import { BehaviourNet, behaviourElements, behaviourLanguage, ownerBehaviours } from '../behaviour/behaviour-net';
import { netFindings, structureFindings } from '../behaviour/behaviour-analysis';
import { Expr } from '../behaviour/expression';
import { BehaviourRules, RulesMetamodel, SpaceRule, readExpression, ruleFindings, rulesOf } from '../behaviour/rules';
import { GenerateOptions, SpaceBinding, SystemModel, SystemNetBinding, generateSystemNet } from './generate';
import { SystemNet } from './timed-net';

/** The rules of a language as the generator reads them. The rules must have no findings. */
export function bindingOf(rules: BehaviourRules): SystemNetBinding {
  const read = (text: string | undefined): Expr | undefined => (text !== undefined && text.trim() ? readExpression(text) : undefined);
  const readAll = (set: Record<string, string> | undefined): Record<string, Expr> => (
    Object.fromEntries(Object.keys(set || {}).map(name => [name, readExpression(set![name])]))
  );
  const spaceOf = ({ direction, speedLimit, ...space }: SpaceRule): SpaceBinding => ({
    ...space, ...(direction && { direction }), ...(speedLimit && { speedLimit }),
  });
  const { movement, jobs } = rules;
  return {
    fields: Object.fromEntries(rules.variables.map(({ name, attribute, default: value }) => [name, { ...(attribute && { attribute }), default: value }])),
    measured: rules.variables.filter(variable => variable.source !== undefined).map(variable => variable.name),
    sensors: rules.variables.filter(variable => variable.source === 'sensor').map(variable => variable.name),
    guards: Object.fromEntries(Object.keys(rules.guards).map(word => [
      word, {
        condition: read(rules.guards[word].condition), after: read(rules.guards[word].after), expected: read(rules.guards[word].expected),
      },
    ])),
    actions: Object.fromEntries(Object.keys(rules.actions).map(word => {
      const { set, seconds, goTo, leave } = rules.actions[word];
      return [word, { ...(goTo && { goTo }), ...(leave && { leave }), set: readAll(set), delay: read(seconds) }];
    })),
    areas: (movement ? movement.areas : []).map(spaceOf),
    sites: (movement ? movement.sites : []).map(spaceOf),
    ...(movement && movement.startOutside && { startOutside: true }),
    ...(movement && movement.start && { start: movement.start }),
    ...(movement && movement.speed && { move: { speed: movement.speed, set: readAll(movement.onMove) } }),
    ...(jobs && { jobs }),
  };
}

export interface SystemNetResult {
  net?: SystemNet;
  /** Why there is no net, in words for the user. */
  problems: string[];
}

/** The net of all behaviours of a model, or the reasons why Studio cannot make it. Never throws. */
export function systemNetOf(model: SystemModel, metamodel: RulesMetamodel, options: GenerateOptions = {}): SystemNetResult {
  try {
    const language = behaviourLanguage(metamodel);
    if (!language.importsLibrary) return { problems: ['The language has no behaviours yet.'] };
    const rules = rulesOf(metamodel);
    const wrong = ruleFindings(metamodel, rules);
    if (wrong.length > 0) return { problems: wrong.map(finding => `Rule ${finding.path}: ${finding.message}`) };
    const elements = behaviourElements(model.elements, language);
    const { nets, netIdByOwner } = ownerBehaviours(elements);
    const ownersOf = (net: BehaviourNet) => Object.keys(netIdByOwner).filter(owner => netIdByOwner[owner] === net.id).length;
    if (nets.length === 0) return { problems: ['No element of this model follows a behaviour.'] };
    const errors = [
      ...structureFindings(elements).filter(finding => finding.severity === 'error'),
      // Without a situation to follow, only the problems that stop a run are left.
      ...nets.flatMap(net => netFindings(net, ownersOf(net), 1)).filter(finding => finding.location === 'behaviourAnalysis.cannotRun'),
    ];
    if (errors.length > 0) return { problems: errors.map(finding => finding.message) };
    return { net: generateSystemNet(model, metamodel, bindingOf(rules), options), problems: [] };
  } catch (error) {
    return { problems: [error instanceof Error ? error.message : String(error)] };
  }
}
