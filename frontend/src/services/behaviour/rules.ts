import { importsOf } from '../libraries';
import { BEHAVIOUR_LIBRARY, BehaviourMetamodel, MetaClassLike, WordList, behaviourLanguage } from './behaviour-net';
import { Expr, RESERVED_NAMES, Value, ValueType, fieldsOf, parseExpression, typeOfExpression, typeOfValue } from './expression';

/**
 * The behaviour rules of a language: what its guard and action words mean.
 *
 * A user writes the rules on the Behaviours page. Studio stores them as JSON
 * text in the setting `rules` of the import of the Behaviour library. They
 * name classes, attributes and words, never IDs, so they stay valid when a
 * metamodel is copied or exported. A language needs no rules: a guard word
 * without a rule is an event from outside, which can always happen.
 */
export const RULES_SETTING = 'rules';

export interface RuleVariable {
  name: string;
  /** The attribute of the owner that gives the value at the start. */
  attribute?: string;
  /** The value of an owner without the attribute. Its type is the type of the variable. */
  default: Value;
  /**
   * Not set: only the rules change the value. `estimate`: the rules estimate
   * it, such as a battery level, so a check expects any value. `sensor`: only
   * the real world changes it, such as a temperature, so a check expects any
   * value and a run with time cannot calculate it.
   */
  source?: 'estimate' | 'sensor';
}

export interface GuardRule {
  /** An expression that must be true. */
  condition?: string;
  /** An expression: the seconds that the owner must be in the state before, such as a time-out. */
  after?: string;
  /**
   * An expression: the seconds after which a run with time expects the event,
   * when it comes from outside or from a sensor. Generated code does not use it.
   */
  expected?: string;
}

export interface ActionRule {
  /** The new value of each variable, as an expression over the old values. */
  set?: Record<string, string>;
  /** An expression: how long the action takes. */
  seconds?: string;
  /** The owner goes to the element that the link names, else to the nearest element of the classes. */
  goTo?: { link: string; classes: string[] };
  /** The owner leaves the space. */
  leave?: boolean;
}

/** Elements that owners move through or stop at. */
export interface SpaceRule {
  class: string;
  /** The most owners in one element, or `footprint`: as many of the largest owner as fit in it. */
  capacity: number | 'footprint';
  /** The attribute with the one-way direction: Forward, Backward, or another word for both ways. */
  direction?: string;
  /** The attribute with the speed limit in mm/s. */
  speedLimit?: string;
}

export interface MovementRules {
  /** Areas that owners drive through. */
  areas: SpaceRule[];
  /** Places where a route ends. */
  sites: SpaceRule[];
  /** Owners start outside the space and can enter each site from there. */
  startOutside?: boolean;
  /** The action word that gives an owner its first goal. */
  start?: string;
  /** The variable with the speed in mm/s. */
  speed?: string;
  /** What a move changes, as expressions that can also read `metres`. */
  onMove?: Record<string, string>;
}

/** How an owner that is free gets a job: the one with the shortest way, the lowest priority number, or the longest wait. */
export const JOB_POLICIES = ['nearest-first', 'priority-first', 'fifo'] as const;
export type JobPolicy = typeof JOB_POLICIES[number];

/** Elements that give an owner its goals in turn. */
export interface JobRules {
  class: string;
  /** The reference from a job to its owner. A job without an owner is for each owner that is free. */
  owner: string;
  /** The action word that ends a job. */
  done: string;
  policy?: JobPolicy;
  /** The number attribute of a job for `priority-first`. */
  priority?: string;
  /** The class and its attribute that hold the policy, when the model gives it. */
  policyClass?: string;
  policyAttribute?: string;
}

export interface BehaviourRules {
  variables: RuleVariable[];
  guards: Record<string, GuardRule>;
  actions: Record<string, ActionRule>;
  movement?: MovementRules;
  jobs?: JobRules;
}

export interface RuleFinding {
  /** Where the problem is, such as `guards.TooCold.condition`. */
  path: string;
  message: string;
}

/** What the rules read from a metamodel. */
export interface RulesMetamodel extends BehaviourMetamodel {
  classes: Array<MetaClassLike & { attributes?: Array<{ name: string; type?: unknown }> }>;
}

export const emptyRules = (): BehaviourRules => ({ variables: [], guards: {}, actions: {} });

const isRecord = (value: unknown): value is Record<string, unknown> => (
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
);

const isValue = (value: unknown): value is Value => (
  typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
);

const isTextRecord = (value: unknown): boolean => isRecord(value) && Object.keys(value).every(key => typeof value[key] === 'string');
const isOptional = (value: unknown, check: (value: unknown) => boolean): boolean => value === undefined || check(value);
const isText = (value: unknown): boolean => typeof value === 'string';
const isFlag = (value: unknown): boolean => typeof value === 'boolean';
const isListOf = (value: unknown, check: (item: unknown) => boolean): boolean => Array.isArray(value) && value.every(check);
const isRecordOf = (value: unknown, check: (item: Record<string, unknown>) => boolean): boolean => (
  isRecord(value) && Object.keys(value).every(key => isRecord(value[key]) && check(value[key] as Record<string, unknown>))
);

const isSpaceRule = (value: unknown): boolean => (
  isRecord(value) && isText(value.class) && isOptional(value.direction, isText) && isOptional(value.speedLimit, isText)
  && (value.capacity === 'footprint' || typeof value.capacity === 'number')
);

const isMovement = (value: unknown): boolean => (
  isRecord(value) && isListOf(value.areas, isSpaceRule) && isListOf(value.sites, isSpaceRule) && isOptional(value.startOutside, isFlag)
  && isOptional(value.start, isText) && isOptional(value.speed, isText) && isOptional(value.onMove, isTextRecord)
);

const isRules = (value: unknown): value is BehaviourRules => (
  isRecord(value)
  && isListOf(value.variables, variable => (
    isRecord(variable) && isText(variable.name) && isOptional(variable.attribute, isText) && isValue(variable.default)
    && isOptional(variable.source, source => source === 'estimate' || source === 'sensor')
  ))
  && isRecordOf(value.guards, rule => [rule.condition, rule.after, rule.expected].every(text => isOptional(text, isText)))
  && isRecordOf(value.actions, rule => (
    isOptional(rule.set, isTextRecord) && isOptional(rule.seconds, isText) && isOptional(rule.leave, isFlag)
    && isOptional(rule.goTo, goTo => isRecord(goTo) && isText(goTo.link) && isListOf(goTo.classes, isText))
  ))
  && isOptional(value.movement, isMovement)
  && isOptional(value.jobs, jobs => (
    isRecord(jobs) && isText(jobs.class) && isText(jobs.owner) && isText(jobs.done)
    && isOptional(jobs.policy, policy => (JOB_POLICIES as readonly unknown[]).indexOf(policy) >= 0)
    && [jobs.priority, jobs.policyClass, jobs.policyAttribute].every(text => isOptional(text, isText))
  ))
);

/** Reads the text of the setting. Throws when it is not a set of rules. */
export function parseRules(text: string): BehaviourRules {
  if (!text.trim()) return emptyRules();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('The behaviour rules are not valid JSON.');
  }
  if (!isRules(value)) throw new Error('The behaviour rules have a part that Studio cannot read.');
  return value;
}

export const rulesText = (rules: BehaviourRules): string => JSON.stringify(rules);

/** The rules of a metamodel. Throws when the stored text is not a set of rules. */
export function rulesOf(metamodel: { imports?: unknown }): BehaviourRules {
  const entry = importsOf(metamodel).find(candidate => candidate.library === BEHAVIOUR_LIBRARY);
  return parseRules((entry && entry.settings && entry.settings[RULES_SETTING]) || '');
}

const NAME = /^[A-Za-z_]\w*$/;
const PLACE_NAMES: Record<string, ValueType> = { at: 'text', goal: 'text', arrived: 'yes/no' };
/** Names that a variable cannot have, because an expression or a token already uses them. */
const TAKEN_NAMES = [...RESERVED_NAMES, ...Object.keys(PLACE_NAMES), 'metres', 'owner', 'job'];

const filled = (text: string | undefined): text is string => text !== undefined && text.trim() !== '';

const TYPES: Record<string, ValueType> = { number: 'number', boolean: 'yes/no', string: 'text', date: 'text' };

/** The attribute of a class or its supertypes. */
function attributeOf(metamodel: RulesMetamodel, classId: string, name: string): { type?: unknown } | undefined {
  const line = [classId];
  for (let i = 0; i < line.length; i += 1) {
    const metaClass = metamodel.classes.find(candidate => candidate.id === line[i]);
    const attribute = metaClass && (metaClass.attributes || []).find(candidate => candidate.name === name);
    if (attribute) return attribute;
    ((metaClass && metaClass.superTypes) || []).forEach(id => { if (line.indexOf(id) < 0) line.push(id); });
  }
  return undefined;
}

/** The type of an attribute in a rule. An enumeration gives text. */
const typeOfAttribute = (attribute: { type?: unknown }): ValueType | undefined => (
  typeof attribute.type === 'string' ? TYPES[attribute.type] || 'text' : undefined
);

/** The value of an attribute of an element as a rule reads it: undefined when it is empty, NaN when a number is wrong. */
export function attributeValue(metamodel: RulesMetamodel, classId: string, name: string, value: unknown): Value | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const type = typeOfAttribute(attributeOf(metamodel, classId, name) || {});
  if (type === 'number') return Number.isFinite(Number(value)) ? Number(value) : NaN;
  if (type === 'yes/no') return value === true || value === 'true';
  return type === 'text' ? String(value) : value as Value;
}

/** The condition as the net reads it: `arrived` compares two fields of the owner. */
export const readExpression = (text: string): Expr => {
  const inline = (expr: Expr): Expr => {
    if (typeof expr !== 'object') return expr;
    if ('field' in expr) return expr.field === 'arrived' ? { op: 'eq', args: [{ field: 'at' }, { field: 'goal' }] } : expr;
    return 'op' in expr ? { ...expr, args: expr.args.map(inline) } : expr;
  };
  return inline(parseExpression(text));
};

/** Every problem of the rules, for the metamodel that has them. An empty list means that Studio can use them. */
export function ruleFindings(metamodel: RulesMetamodel, rules: BehaviourRules): RuleFinding[] {
  const findings: RuleFinding[] = [];
  const add = (path: string, message: string) => { findings.push({ path, message }); };
  const language = behaviourLanguage(metamodel);
  const classes: Record<string, RulesMetamodel['classes'][number]> = {};
  metamodel.classes.forEach(metaClass => { classes[metaClass.id] = metaClass; });
  const classNames = Object.keys(language.classNames).map(id => language.classNames[id]);
  /** The attributes of some classes and their supertypes. */
  const attributesWhere = (use: (classId: string) => boolean): string[] => {
    const names: string[] = [];
    const visit = (id: string, seen: string[]) => {
      if (!classes[id] || seen.indexOf(id) >= 0) return;
      (classes[id].attributes || []).forEach(attribute => names.push(attribute.name));
      (classes[id].superTypes || []).forEach(parent => visit(parent, [...seen, id]));
    };
    Object.keys(classes).filter(use).forEach(id => visit(id, []));
    return names;
  };
  const isOwner = (id: string) => (language.roles[id] || []).indexOf('BehaviourOwner') >= 0;
  const linkTargets: Record<string, string[]> = Object.create(null);
  Object.keys(classes)
    .filter(id => isOwner(id) || (language.roles[id] || []).some(role => role === 'Transition' || role === 'NetTransition'))
    .forEach(id => (language.parameters[id] || []).forEach(reference => {
      linkTargets[reference.name] = [...(linkTargets[reference.name] || []), reference.target];
    }));
  const extendsOneOf = (id: string, targets: string[], seen: string[] = []): boolean => targets.indexOf(id) >= 0
    || (seen.indexOf(id) < 0 && ((classes[id] && classes[id].superTypes) || []).some(parent => extendsOneOf(parent, targets, [...seen, id])));

  const types: Record<string, ValueType> = Object.create(null);
  const ownerAttributes = attributesWhere(isOwner);
  rules.variables.forEach((variable, index) => {
    const path = `variables.${index}`;
    if (!NAME.test(variable.name)) {
      add(`${path}.name`, `"${variable.name}" is not a variable name. Use letters, digits and _, and start with a letter.`);
    } else if (TAKEN_NAMES.indexOf(variable.name) >= 0) {
      add(`${path}.name`, `The name "${variable.name}" has a fixed meaning in rules. Use another name.`);
    } else if (types[variable.name]) {
      add(`${path}.name`, `Two variables have the name "${variable.name}".`);
    }
    types[variable.name] = typeOfValue(variable.default);
    if (filled(variable.attribute) && ownerAttributes.indexOf(variable.attribute) < 0) {
      add(`${path}.attribute`, `No class that has a behaviour has the attribute "${variable.attribute}".`);
    }
  });

  const check = (path: string, text: string | undefined, wanted: ValueType | undefined, extra: Record<string, ValueType> = {}) => {
    if (!filled(text)) return;
    const known: Record<string, ValueType> = Object.assign(Object.create(null), types, rules.movement ? PLACE_NAMES : {}, extra);
    try {
      const expr = parseExpression(text);
      fieldsOf(expr).forEach(field => {
        const dot = field.indexOf('.');
        if (dot >= 0) {
          const link = field.slice(0, dot);
          const attribute = field.slice(dot + 1);
          const targets = linkTargets[link];
          if (!targets) throw new Error(`No transition and no class that has a behaviour has the link "${link}".`);
          const found = Object.keys(classes).filter(id => extendsOneOf(id, targets)).map(id => attributeOf(metamodel, id, attribute))
            .filter((candidate): candidate is { type?: unknown } => candidate !== undefined);
          if (found.length === 0) throw new Error(`The elements of the link "${link}" have no attribute "${attribute}".`);
          const type = typeOfAttribute(found[0]);
          if (type) known[field] = type;
        } else if (!known[field]) {
          throw new Error(Object.keys(PLACE_NAMES).indexOf(field) >= 0
            ? `"${field}" needs movement rules.`
            : `"${field}" is not a variable. Add it to the variables, or write text in quotes.`);
        }
      });
      const type = typeOfExpression(expr, field => known[field]);
      if (wanted && type && type !== wanted) throw new Error(`This must give a ${wanted} value, but it gives a ${type} value.`);
    } catch (error) {
      add(path, error instanceof Error ? error.message : String(error));
    }
  };
  const sensors = rules.variables.filter(variable => variable.source === 'sensor').map(variable => variable.name);
  const checkSet = (path: string, set: Record<string, string> | undefined, extra: Record<string, ValueType> = {}) => {
    Object.keys(set || {}).forEach(name => {
      if (!types[name]) add(`${path}.${name}`, `"${name}" is not a variable.`);
      else if (sensors.indexOf(name) >= 0) add(`${path}.${name}`, `A sensor gives the value of "${name}", so a rule cannot set it.`);
      else if (!filled(set![name])) add(`${path}.${name}`, `The new value of "${name}" is missing.`);
      else check(`${path}.${name}`, set![name], types[name], extra);
    });
  };
  const checkClass = (path: string, name: string) => {
    if (classNames.indexOf(name) < 0) add(path, `The metamodel has no class "${name}".`);
  };
  const checkWord = (path: string, list: WordList, word: string) => {
    if (list.words && list.words.indexOf(word) < 0) {
      add(path, `"${word}" is not a word of ${list.enumName}.`);
    }
  };

  const { movement, jobs } = rules;
  const jobReferences = !jobs ? [] : Object.keys(classes)
    .filter(id => extendsOneOf(id, Object.keys(classes).filter(other => language.classNames[other] === jobs.class))
      || Object.keys(classes).some(job => language.classNames[job] === jobs.class && extendsOneOf(job, [id])))
    .flatMap(id => classes[id].references || []);

  Object.keys(rules.guards).forEach(word => {
    checkWord(`guards.${word}`, language.guards, word);
    check(`guards.${word}.condition`, rules.guards[word].condition, 'yes/no');
    check(`guards.${word}.after`, rules.guards[word].after, 'number');
    check(`guards.${word}.expected`, rules.guards[word].expected, 'number');
  });
  Object.keys(rules.actions).forEach(word => {
    const rule = rules.actions[word];
    checkWord(`actions.${word}`, language.actions, word);
    checkSet(`actions.${word}.set`, rule.set);
    check(`actions.${word}.seconds`, rule.seconds, 'number');
    if ((rule.goTo || rule.leave) && !rules.movement) add(`actions.${word}`, `"${word}" moves the owner, but there are no movement rules.`);
    if (rule.goTo && rule.leave) add(`actions.${word}`, `"${word}" cannot both go to an element and leave.`);
    if (rule.leave && rules.movement && !rules.movement.startOutside) {
      add(`actions.${word}.leave`, `"${word}" leaves the space. That needs the movement rule that owners start outside.`);
    }
    const { goTo } = rule;
    if (!goTo) return;
    if (filled(goTo.link) && !linkTargets[goTo.link] && !jobReferences.some(reference => reference.name === goTo.link)) {
      add(`actions.${word}.goTo.link`, `No transition, no class that has a behaviour and no job has the link "${goTo.link}".`);
    }
    goTo.classes.forEach((name, index) => {
      const path = `actions.${word}.goTo.classes.${index}`;
      checkClass(path, name);
      const ids = Object.keys(classes).filter(id => language.classNames[id] === name);
      const sites = Object.keys(classes).filter(id => rules.movement && rules.movement.sites.some(site => site.class === language.classNames[id]));
      if (rules.movement && ids.length > 0 && !ids.some(id => extendsOneOf(id, sites) || sites.some(site => extendsOneOf(site, [id])))) {
        add(path, `"${name}" is not a class of the sites in the movement rules, so no route ends there.`);
      }
    });
  });

  if (movement) {
    [['areas', movement.areas] as const, ['sites', movement.sites] as const].forEach(([kind, spaces]) => spaces.forEach((space, index) => {
      const path = `movement.${kind}.${index}`;
      checkClass(`${path}.class`, space.class);
      if (space.capacity !== 'footprint' && (!Number.isInteger(space.capacity) || space.capacity < 1)) {
        add(`${path}.capacity`, 'The capacity must be a whole number of 1 or more, or the size of the owners.');
      }
      const own = attributesWhere(id => language.classNames[id] === space.class);
      [['direction', space.direction] as const, ['speedLimit', space.speedLimit] as const].forEach(([key, attribute]) => {
        if (filled(attribute) && own.indexOf(attribute) < 0) add(`${path}.${key}`, `${space.class} has no attribute "${attribute}".`);
      });
    }));
    if (movement.areas.length + movement.sites.length === 0) add('movement', 'Movement rules need at least one class of areas or sites.');
    if (movement.areas.length > 0 && !filled(movement.speed)) add('movement.speed', 'Owners that drive through areas need a variable with their speed.');
    if (filled(movement.speed) && types[movement.speed] !== 'number') add('movement.speed', `"${movement.speed}" is not a number variable.`);
    if (filled(movement.start)) {
      if (!rules.actions[movement.start] || !rules.actions[movement.start].goTo) {
        add('movement.start', `"${movement.start}" does not go to an element, so it cannot give the first goal.`);
      }
    }
    checkSet('movement.onMove', movement.onMove, { metres: 'number' });
    Object.keys(movement.onMove || {}).filter(name => (movement.onMove![name] || '').indexOf('.') >= 0).forEach(name => {
      try {
        const link = fieldsOf(parseExpression(movement.onMove![name])).find(field => field.indexOf('.') >= 0);
        if (link) add(`movement.onMove.${name}`, `A move cannot read a value from a link, such as "${link}". Use a variable.`);
      } catch (error) {
        // `checkSet` reports an expression that Studio cannot read.
      }
    });
  }
  if (jobs) {
    checkClass('jobs.class', jobs.class);
    checkWord('jobs.done', language.actions, jobs.done);
    if (!jobReferences.some(reference => reference.name === jobs.owner)) {
      add('jobs.owner', `${jobs.class} has no reference "${jobs.owner}".`);
    }
    if (filled(jobs.policyClass)) checkClass('jobs.policyClass', jobs.policyClass);
    [['priority', jobs.class, jobs.priority] as const, ['policyAttribute', jobs.policyClass, jobs.policyAttribute] as const]
      .forEach(([key, className, attribute]) => {
        if (filled(attribute) && attributesWhere(id => language.classNames[id] === className).indexOf(attribute) < 0) {
          add(`jobs.${key}`, `${className || 'No class'} has no attribute "${attribute}".`);
        }
      });
    if (filled(jobs.policyClass) !== filled(jobs.policyAttribute)) {
      add('jobs.policyAttribute', 'Set both the class and the attribute that hold the policy, or none.');
    }
    const byPriority = jobs.policy === 'priority-first' || filled(jobs.policyAttribute);
    if (byPriority && !filled(jobs.priority)) add('jobs.priority', 'The priority number of a job needs an attribute.');
  }
  return findings;
}
