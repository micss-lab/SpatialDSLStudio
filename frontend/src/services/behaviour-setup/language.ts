import { v4 as uuidv4 } from 'uuid';
import { ConcreteSyntax, MetaClass, MetaEnum, Metamodel, MetaReference, Model } from '../../models/types';
import {
  BEHAVIOUR_LIBRARY, BehaviourRole, WordSetting, behaviourElements, behaviourLanguage, isTransition, parseActions,
} from '../behaviour/behaviour-net';
import { BehaviourRules, RULES_SETTING, rulesOf, rulesText } from '../behaviour/rules';
import { getLibrary, importsOf, withImports, withoutImports } from '../libraries';

/**
 * Changes that give a language its behaviours. Each function returns a new
 * metamodel and leaves its input as it is, so a failed save changes nothing.
 */

const LIBRARY_VERSION = 1;
const WORD = /^[A-Za-z_]\w*$/;

export const TRANSITION_NOTATION: ConcreteSyntax = {
  two_d: {
    shape: 'rectangle', fillColor: '#263238', strokeColor: '#263238', strokeWidth: 1,
    labelPosition: 'below', labelFormat: '[{Guard}] {Action}', fontSize: 11, defaultSize: { width: 12, height: 50 },
  },
};

export interface BehaviourKinds {
  stateMachines: boolean;
  petriNets: boolean;
}

export interface LanguageSetup extends BehaviourKinds {
  ownerClassIds: string[];
  guardWords: string[];
  actionWords: string[];
}

export interface TransitionLink {
  name: string;
  targetClassId: string;
}

/** The ID of a class of the Behaviour library. */
export function behaviourClassId(role: BehaviourRole): string {
  return getLibrary(BEHAVIOUR_LIBRARY, LIBRARY_VERSION)!.classes.find(metaClass => metaClass.name === role)!.id;
}

/** A name that is not taken. The server compares names without case and outer spaces, so this does too. */
export const uniqueName = (name: string, taken: string[], separator = ''): string => {
  const keys = taken.map(other => other.trim().toLowerCase());
  const isTaken = (candidate: string) => keys.indexOf(candidate.trim().toLowerCase()) >= 0;
  if (!isTaken(name)) return name;
  let number = 2;
  while (isTaken(`${name}${separator}${number}`)) number += 1;
  return `${name}${separator}${number}`;
};

const distinct = (values: string[]): string[] => values.filter((value, index) => values.indexOf(value) === index);

const importEntry = (metamodel: Metamodel) => importsOf(metamodel).find(entry => entry.library === BEHAVIOUR_LIBRARY);

/** A prefix for new names, such as `WaterPlant` for the language "Water plant". */
const languagePrefix = (metamodel: Metamodel): string => {
  const name = metamodel.name.split(/[^A-Za-z0-9]+/).filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1)).join('');
  return /^[A-Za-z]/.test(name) ? name : `Language${name}`;
};

const takenNames = (metamodel: Metamodel): string[] => (
  [...metamodel.classes, ...(metamodel.enums || [])].map(element => element.name)
);

const withSettings = (metamodel: Metamodel, changes: Record<string, string>): Metamodel => withImports({
  ...metamodel,
  imports: importsOf(metamodel).map(entry => (
    entry.library === BEHAVIOUR_LIBRARY ? { ...entry, settings: { ...entry.settings, ...changes } } : entry
  )),
});

const WORD_LISTS: Record<WordSetting, { suffix: string; description: string }> = {
  guardWords: { suffix: 'Guards', description: 'The guard words of the behaviours: what must be true or happen before a transition.' },
  actionWords: { suffix: 'Actions', description: 'The action words of the behaviours: what an owner does in a transition.' },
};

const cleanWords = (words: string[]): string[] => distinct(words.map(word => word.trim()).filter(Boolean));

const withNewWordList = (metamodel: Metamodel, setting: WordSetting, words: string[]): Metamodel => {
  const { suffix, description } = WORD_LISTS[setting];
  const added: MetaEnum = {
    id: uuidv4(), name: uniqueName(languagePrefix(metamodel) + suffix, takenNames(metamodel)), eClass: 'EEnum', description,
    literals: words.map((name, value) => ({ name, value })),
  };
  return withSettings({ ...metamodel, enums: [...(metamodel.enums || []), added] }, { [setting]: added.id });
};

/**
 * Adds words to a word list of the language. A language without the list
 * accepts any word, so a new list also gets the words that the rules and
 * `models` use already.
 */
export function addWords(metamodel: Metamodel, setting: WordSetting, words: string[], models: Model[] = []): Metamodel {
  const wanted = cleanWords(words);
  const wrong = wanted.find(word => !WORD.test(word));
  if (wrong !== undefined) {
    throw new Error(`"${wrong}" is not a word. Use letters, digits and _ without spaces, and start with a letter.`);
  }
  const enumId = importEntry(metamodel)?.settings?.[setting];
  const current = (metamodel.enums || []).find(metaEnum => metaEnum.id === enumId);
  const known = (current?.literals || []).map(literal => literal.name);
  const missing = wanted.filter(word => known.indexOf(word) < 0);
  if (missing.length === 0) return metamodel;
  if (!current) {
    const rules = rulesOf(metamodel);
    const present = [...usedWords(metamodel, models, setting), ...Object.keys(setting === 'guardWords' ? rules.guards : rules.actions)];
    return withNewWordList(metamodel, setting, distinct([...present.filter(word => WORD.test(word)), ...wanted]));
  }
  const nextValue = current.literals.reduce((most, literal, index) => Math.max(most, literal.value ?? index), -1) + 1;
  const literals = [...current.literals, ...missing.map((name, index) => ({ name, value: nextValue + index }))];
  return { ...metamodel, enums: (metamodel.enums || []).map(metaEnum => (metaEnum.id === current.id ? { ...current, literals } : metaEnum)) };
}

/** A class and the classes of the language that it extends, without library classes. */
const ownLineOf = (metamodel: Metamodel, metaClass: MetaClass): MetaClass[] => {
  const own = withoutImports(metamodel).classes;
  const line = [metaClass];
  for (let i = 0; i < line.length; i += 1) {
    line[i].superTypes.forEach(id => {
      const parent = own.find(candidate => candidate.id === id);
      if (parent && line.indexOf(parent) < 0) line.push(parent);
    });
  }
  return line;
};

/** The class of the language that declares a feature for `metaClass`: itself, or one that it extends. */
const declaring = (metamodel: Metamodel, metaClass: MetaClass, feature: string): MetaClass | undefined => (
  ownLineOf(metamodel, metaClass).find(candidate => [...candidate.attributes, ...candidate.references].some(({ name }) => name === feature))
);

/**
 * Gives a language its behaviours: the import of the Behaviour library, the
 * owner classes and the word lists. It only adds what is missing, so it can
 * run again on a language that already has behaviours. The kinds of behaviour
 * decide which diagrams `saveLanguage` adds. `models` are the models of the
 * language, see `addWords`.
 */
export function setUpLanguage(metamodel: Metamodel, setup: LanguageSetup, models: Model[] = []): Metamodel {
  const present = ownerClasses(metamodel).map(metaClass => metaClass.id);
  const imported: Metamodel = importEntry(metamodel) ? metamodel : {
    ...metamodel, imports: [...importsOf(metamodel), { library: BEHAVIOUR_LIBRARY, version: LIBRARY_VERSION }],
  };
  const ownerId = behaviourClassId('BehaviourOwner');
  const own = withoutImports(imported).classes;
  const owners = own.filter(metaClass => setup.ownerClassIds.indexOf(metaClass.id) >= 0);
  const extendsOneOf = (metaClass: MetaClass, ids: string[], seen: string[] = []): boolean => metaClass.superTypes.some(id => {
    if (ids.indexOf(id) >= 0) return true;
    const parent = own.find(candidate => candidate.id === id);
    return parent !== undefined && seen.indexOf(id) < 0 && extendsOneOf(parent, ids, [...seen, id]);
  });
  // A class that extends an owner class is an owner already.
  const roots = owners.filter(metaClass => (
    !extendsOneOf(metaClass, [ownerId, ...owners.map(owner => owner.id).filter(id => id !== metaClass.id)])
  )).map(metaClass => metaClass.id);
  const withOwners = withImports({
    ...imported,
    classes: imported.classes.map(metaClass => (
      roots.indexOf(metaClass.id) >= 0 ? { ...metaClass, superTypes: [...metaClass.superTypes, ownerId] } : metaClass
    )),
  });
  // The link of the library has the name "behaviour", so another feature with that name would share its values.
  ownerClasses(withOwners).filter(metaClass => present.indexOf(metaClass.id) < 0).forEach(metaClass => {
    const clash = declaring(withOwners, metaClass, 'behaviour');
    if (!clash) return;
    throw new Error(clash.id === metaClass.id
      ? `"${metaClass.name}" cannot have a behaviour, because it already has its own "behaviour". Rename that attribute or reference first.`
      : `"${metaClass.name}" cannot have a behaviour, because it gets another "behaviour" from "${clash.name}". Rename that attribute or reference first.`);
  });
  return (['guardWords', 'actionWords'] as const).reduce((language, setting) => {
    const words = setting === 'guardWords' ? setup.guardWords : setup.actionWords;
    // A language that has the library but no list accepts any word. An empty list would refuse every word.
    const listed = importEntry(metamodel) ? language : withNewWordList(language, setting, []);
    return addWords(listed, setting, words, models);
  }, withOwners);
}

/** The classes of the language itself that can follow a behaviour, also when a supertype makes them an owner. */
export function ownerClasses(metamodel: Metamodel): MetaClass[] {
  const { roles } = behaviourLanguage(metamodel);
  return withoutImports(metamodel).classes.filter(metaClass => (roles[metaClass.id] || []).indexOf('BehaviourOwner') >= 0);
}

/**
 * Gives the transitions of a language a link to an element, such as the one
 * whose value a guard reads. The library classes are read-only, so the first
 * link makes a class of the language for each kind of transition.
 */
export function addTransitionLink(metamodel: Metamodel, link: TransitionLink): Metamodel {
  const name = link.name.trim();
  if (!WORD.test(name)) throw new Error(`"${name}" is not a link name. Use letters, digits and _ without spaces, and start with a letter.`);
  const target = metamodel.classes.find(metaClass => metaClass.id === link.targetClassId);
  if (!target) throw new Error('Choose the class that the link names.');
  if (!importEntry(metamodel)) throw new Error('Set up behaviours first.');
  const library = getLibrary(BEHAVIOUR_LIBRARY, LIBRARY_VERSION)!;
  const sample = library.classes.find(metaClass => metaClass.name === 'Transition')!;
  if ([...sample.references, ...sample.attributes].some(feature => feature.name === name)) {
    throw new Error(`"${name}" already has a meaning on a transition. Use another name.`);
  }
  return (['Transition', 'NetTransition'] as const).reduce((language, role) => {
    const { roles, parameters } = behaviourLanguage(language);
    const mine = withoutImports(language).classes.filter(metaClass => (roles[metaClass.id] || []).indexOf(role) >= 0);
    const taken = mine.filter(metaClass => declaring(language, metaClass, name));
    const same = (metaClass: MetaClass) => parameters[metaClass.id].some(reference => reference.name === name && reference.target === target.id);
    if (taken.length > 0 && taken.length === mine.length && taken.every(same)) return language;
    if (taken.length > 0) {
      const owner = declaring(language, taken[0], name)!;
      throw new Error(`"${name}" already has another meaning on the transitions of the class "${owner.name}". Use another name.`);
    }
    const newReference = (): MetaReference => ({
      id: uuidv4(), name, eClass: sample.references[0].eClass, target: target.id, containment: false,
      cardinality: { lowerBound: 0, upperBound: 1 }, allowSelfReference: false, isMultiValued: false,
    });
    const roots = mine.filter(metaClass => metaClass.superTypes.every(id => !mine.some(other => other.id === id)))
      .map(metaClass => metaClass.id);
    if (roots.length > 0) {
      return {
        ...language,
        classes: language.classes.map(metaClass => (roots.indexOf(metaClass.id) < 0 ? metaClass : {
          ...metaClass, references: [...metaClass.references, newReference()],
        })),
      };
    }
    const lowest = Math.max(0, ...withoutImports(language).classes.map(metaClass => metaClass.position?.y ?? 0));
    const added: MetaClass = {
      id: uuidv4(), name: uniqueName(languagePrefix(language) + role, takenNames(language)), eClass: sample.eClass,
      description: 'A transition of a behaviour, with links to the elements that its guard and actions use.',
      abstract: false, superTypes: [behaviourClassId(role)], attributes: [], references: [newReference()], constraints: [],
      position: { x: role === 'Transition' ? 160 : 460, y: role === 'Transition' ? lowest + 200 : lowest },
      concreteSyntax: TRANSITION_NOTATION,
    };
    return withImports({ ...language, classes: [...language.classes, added] });
  }, metamodel);
}

/** The metamodel with other behaviour rules. */
export const withRules = (metamodel: Metamodel, rules: BehaviourRules): Metamodel => (
  withSettings(metamodel, { [RULES_SETTING]: rulesText(rules) })
);

export interface WordUses {
  /** The transitions that use the word, with the name of their model. */
  transitions: Array<{ model: string; name: string }>;
  rule: boolean;
  /** The rule outside the word lists that names the word. The word cannot go while it does. */
  blockedBy?: string;
}

const wordsOf = (setting: WordSetting, attributes: Record<string, unknown>): string[] => (
  setting === 'guardWords' ? [String(attributes.Guard ?? '').trim()].filter(Boolean) : parseActions(attributes.Action)
);

const transitionsOf = (metamodel: Metamodel, model: Model) => (
  behaviourElements(model.elements, behaviourLanguage(metamodel)).filter(isTransition)
);

/** The words of one kind that the transitions of some models use. */
export function usedWords(metamodel: Metamodel, models: Model[], setting: WordSetting): string[] {
  return distinct(models.flatMap(model => (
    transitionsOf(metamodel, model).flatMap(transition => wordsOf(setting, transition.attributes))
  )));
}

export interface UnusableWord {
  word: string;
  model: string;
  /** The transition that uses the word. */
  name: string;
}

/** The transitions with a word that no word list can hold, such as one with a space. */
export function unusableWords(metamodel: Metamodel, models: Model[], setting: WordSetting): UnusableWord[] {
  const language = behaviourLanguage(metamodel);
  const known = (setting === 'guardWords' ? language.guards : language.actions).words || [];
  return models.flatMap(model => transitionsOf(metamodel, model).flatMap(transition => (
    wordsOf(setting, transition.attributes).filter(word => !WORD.test(word) && known.indexOf(word) < 0)
      .map(word => ({ word, model: model.name, name: transition.name }))
  )));
}

/** What uses a word, so that a user can decide before it goes away. */
export function wordUses(metamodel: Metamodel, models: Model[], rules: BehaviourRules, setting: WordSetting, word: string): WordUses {
  const blockedBy = setting !== 'actionWords' ? undefined
    : rules.movement && rules.movement.start === word ? 'The movement rules use it as the start action.'
      : rules.jobs && rules.jobs.done === word ? 'The job rules use it as the action that ends a job.' : undefined;
  return {
    transitions: models.flatMap(model => transitionsOf(metamodel, model)
      .filter(transition => wordsOf(setting, transition.attributes).indexOf(word) >= 0)
      .map(transition => ({ model: model.name, name: transition.name }))),
    rule: word in (setting === 'guardWords' ? rules.guards : rules.actions),
    ...(blockedBy && { blockedBy }),
  };
}

const without = <T>(record: Record<string, T>, key: string): Record<string, T> => {
  const { [key]: _removed, ...rest } = record;
  return rest;
};

export const withoutWordRule = (rules: BehaviourRules, setting: WordSetting, word: string): BehaviourRules => (
  setting === 'guardWords' ? { ...rules, guards: without(rules.guards, word) } : { ...rules, actions: without(rules.actions, word) }
);

/** Takes a word and its rule out of the language. Transitions that use the word keep it, and validation reports them. */
export function removeWord(metamodel: Metamodel, setting: WordSetting, word: string): Metamodel {
  const rules = rulesOf(metamodel);
  const { blockedBy } = wordUses(metamodel, [], rules, setting, word);
  if (blockedBy) throw new Error(`Studio cannot remove "${word}". ${blockedBy}`);
  const enumId = importEntry(metamodel)?.settings?.[setting];
  const shorter: Metamodel = {
    ...metamodel,
    enums: (metamodel.enums || []).map(metaEnum => (
      metaEnum.id === enumId ? { ...metaEnum, literals: metaEnum.literals.filter(literal => literal.name !== word) } : metaEnum
    )),
  };
  const next = withoutWordRule(rules, setting, word);
  return rulesText(next) === rulesText(rules) ? shorter : withRules(shorter, next);
}
