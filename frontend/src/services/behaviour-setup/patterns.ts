import { v4 as uuidv4 } from 'uuid';
import { MetaAttribute, MetaClass, Metamodel, ModelElement } from '../../models/types';
import { BehaviourRole, behaviourElements, behaviourLanguage, behaviourNet, isBehaviour } from '../behaviour/behaviour-net';
import { BehaviourRules } from '../behaviour/rules';
import { behaviourClassId } from './language';
import { layoutBehaviours } from './layout';
import { transitionClass } from './representations';

/** A number that the user chooses when a pattern is added to a model. */
export interface PatternOption {
  key: string;
  label: string;
  help: string;
  default: number;
  min: number;
}

/** The owners that follow one behaviour of a pattern. */
export interface PatternGroup {
  key: string;
  label: string;
}

export interface BehaviourPattern {
  id: string;
  name: string;
  description: string;
  guardWords: string[];
  actionWords: string[];
  rules: BehaviourRules;
  options: PatternOption[];
  groups: PatternGroup[];
  /** The behaviours, one for each group. A later behaviour can use the shared places of an earlier one. */
  behaviours: (options: Record<string, number>) => PatternBehaviour[];
}

interface PatternStep {
  name: string;
  from: string;
  to: string;
  guard?: string;
  actions?: string[];
  /** Shared places that lose or get one token. Only for a Petri net. */
  takes?: string[];
  gives?: string[];
}

interface PatternBehaviour {
  group: string;
  /** Comes after the name that the user gives. Not set for a pattern with one behaviour. */
  suffix?: string;
  kind: 'StateMachine' | 'PetriNet';
  /** States or places. Owners start in the first one. */
  places: string[];
  shared?: Array<{ name: string; tokens: number; capacity: number }>;
  steps: PatternStep[];
}

const OWNERS: PatternGroup[] = [{ key: 'owners', label: 'Elements that follow it' }];

export const BEHAVIOUR_PATTERNS: BehaviourPattern[] = [
  {
    id: 'switch-on-event',
    name: 'Switch on an event',
    description: 'An element is off until an event turns it on, and stays on until another event turns it off.',
    guardWords: ['OnRequested', 'OffRequested'],
    actionWords: ['SwitchOn', 'SwitchOff'],
    rules: {
      variables: [],
      guards: { OnRequested: { expected: '60' }, OffRequested: { expected: '120' } },
      actions: {},
    },
    options: [],
    groups: OWNERS,
    behaviours: () => [{
      group: 'owners', kind: 'StateMachine', places: ['Off', 'On'],
      steps: [
        { name: 'Turn on', from: 'Off', to: 'On', guard: 'OnRequested', actions: ['SwitchOn'] },
        { name: 'Turn off', from: 'On', to: 'Off', guard: 'OffRequested', actions: ['SwitchOff'] },
      ],
    }],
  },
  {
    id: 'shared-resource',
    name: 'Shared resource',
    description: 'Elements share a number of units, and an element waits when all units are in use.',
    guardWords: ['UnitNeeded', 'UseTimeOver'],
    actionWords: ['TakeUnit', 'ReturnUnit'],
    rules: {
      variables: [{ name: 'useTime', default: 60 }],
      guards: { UnitNeeded: { expected: '30' }, UseTimeOver: { after: 'useTime' } },
      actions: {},
    },
    options: [{ key: 'units', label: 'Units', help: 'How many elements can use the resource at the same time.', default: 1, min: 1 }],
    groups: OWNERS,
    behaviours: ({ units }) => [{
      group: 'owners', kind: 'PetriNet', places: ['Idle', 'Using'], shared: [{ name: 'Free units', tokens: units, capacity: units }],
      steps: [
        { name: 'Start to use', from: 'Idle', to: 'Using', guard: 'UnitNeeded', actions: ['TakeUnit'], takes: ['Free units'] },
        { name: 'Stop to use', from: 'Using', to: 'Idle', guard: 'UseTimeOver', actions: ['ReturnUnit'], gives: ['Free units'] },
      ],
    }],
  },
  {
    id: 'timed-job',
    name: 'Timed job',
    description: 'An element gets a job, works for a fixed time, reports that it is done, and waits for the next job.',
    guardWords: ['JobRequested', 'JobTimeOver'],
    actionWords: ['StartJob', 'FinishJob', 'ReportJob'],
    rules: {
      variables: [{ name: 'jobTime', default: 120 }],
      guards: { JobRequested: { expected: '30' }, JobTimeOver: { after: 'jobTime' } },
      actions: {},
    },
    options: [],
    groups: OWNERS,
    behaviours: () => [{
      group: 'owners', kind: 'StateMachine', places: ['Idle', 'Working', 'Done'],
      steps: [
        { name: 'Start the job', from: 'Idle', to: 'Working', guard: 'JobRequested', actions: ['StartJob'] },
        { name: 'Finish the job', from: 'Working', to: 'Done', guard: 'JobTimeOver', actions: ['FinishJob'] },
        { name: 'Report the job', from: 'Done', to: 'Idle', actions: ['ReportJob'] },
      ],
    }],
  },
  {
    id: 'level-and-refill',
    name: 'Level and refill',
    description: 'An element uses up a level step by step, and stops to refill when the level is low.',
    guardWords: ['LevelEnough', 'LevelLow', 'RefillTimeOver'],
    actionWords: ['UseLevel', 'StartRefill', 'FinishRefill'],
    rules: {
      variables: [
        { name: 'level', default: 100, source: 'estimate' },
        { name: 'fullLevel', default: 100 },
        { name: 'lowLevel', default: 20 },
        { name: 'levelPerStep', default: 10 },
        { name: 'stepTime', default: 30 },
        { name: 'refillTime', default: 120 },
      ],
      guards: {
        LevelEnough: { condition: 'level > lowLevel' },
        LevelLow: { condition: 'level <= lowLevel' },
        RefillTimeOver: { after: 'refillTime' },
      },
      actions: {
        UseLevel: { set: { level: 'max(0, level - levelPerStep)' }, seconds: 'stepTime' },
        FinishRefill: { set: { level: 'fullLevel' } },
      },
    },
    options: [],
    groups: OWNERS,
    behaviours: () => [{
      group: 'owners', kind: 'StateMachine', places: ['Working', 'Refilling'],
      steps: [
        { name: 'Work one step', from: 'Working', to: 'Working', guard: 'LevelEnough', actions: ['UseLevel'] },
        { name: 'Start to refill', from: 'Working', to: 'Refilling', guard: 'LevelLow', actions: ['StartRefill'] },
        { name: 'Finish the refill', from: 'Refilling', to: 'Working', guard: 'RefillTimeOver', actions: ['FinishRefill'] },
      ],
    }],
  },
  {
    id: 'connection-with-retry',
    name: 'Connection with retry',
    description: 'An element that loses its connection tries again, and waits before the next try when a try takes too long.',
    guardWords: ['ConnectionLost', 'ConnectionBack', 'RetryWaitOver', 'RetryTimeOut'],
    actionWords: ['ReportOffline', 'TryConnection', 'StopTry', 'ReportOnline'],
    rules: {
      variables: [{ name: 'retryWait', default: 30 }, { name: 'retryTimeOut', default: 10 }],
      guards: {
        ConnectionLost: { expected: '300' },
        ConnectionBack: { expected: '5' },
        RetryWaitOver: { after: 'retryWait' },
        RetryTimeOut: { after: 'retryTimeOut' },
      },
      actions: {},
    },
    options: [],
    groups: OWNERS,
    behaviours: () => [{
      group: 'owners', kind: 'StateMachine', places: ['Online', 'Offline', 'Retrying'],
      steps: [
        { name: 'Lose the connection', from: 'Online', to: 'Offline', guard: 'ConnectionLost', actions: ['ReportOffline'] },
        { name: 'Try again', from: 'Offline', to: 'Retrying', guard: 'RetryWaitOver', actions: ['TryConnection'] },
        { name: 'Connect again', from: 'Retrying', to: 'Online', guard: 'ConnectionBack', actions: ['ReportOnline'] },
        { name: 'Stop the try', from: 'Retrying', to: 'Offline', guard: 'RetryTimeOut', actions: ['StopTry'] },
      ],
    }],
  },
  {
    id: 'message-queue',
    name: 'Message queue',
    description: 'Some elements put messages in a queue with limited room, and other elements take them out and handle them.',
    guardWords: ['MessageReady', 'HandleTimeOver'],
    actionWords: ['PrepareMessage', 'SendMessage', 'ReceiveMessage', 'FinishMessage'],
    rules: {
      variables: [{ name: 'handleTime', default: 20 }],
      guards: { MessageReady: { expected: '30' }, HandleTimeOver: { after: 'handleTime' } },
      actions: {},
    },
    options: [{ key: 'capacity', label: 'Room in the queue', help: 'The most messages that can wait at the same time.', default: 5, min: 1 }],
    groups: [{ key: 'producers', label: 'Elements that send messages' }, { key: 'consumers', label: 'Elements that handle messages' }],
    behaviours: ({ capacity }) => [
      {
        group: 'producers', suffix: 'send', kind: 'PetriNet', places: ['Waiting', 'Sending'], shared: [{ name: 'Queue', tokens: 0, capacity }],
        steps: [
          { name: 'Prepare a message', from: 'Waiting', to: 'Sending', guard: 'MessageReady', actions: ['PrepareMessage'] },
          { name: 'Send the message', from: 'Sending', to: 'Waiting', actions: ['SendMessage'], gives: ['Queue'] },
        ],
      },
      {
        group: 'consumers', suffix: 'handle', kind: 'PetriNet', places: ['Free', 'Handling'],
        steps: [
          { name: 'Receive a message', from: 'Free', to: 'Handling', actions: ['ReceiveMessage'], takes: ['Queue'] },
          { name: 'Finish the message', from: 'Handling', to: 'Free', guard: 'HandleTimeOver', actions: ['FinishMessage'] },
        ],
      },
    ],
  },
];

export interface PatternElements {
  elements: ModelElement[];
  /** The behaviour that the owners of each group follow, by group. */
  behaviourByGroup: Record<string, string>;
}

const attributesOf = (metamodel: Metamodel, metaClass: MetaClass, seen: string[] = []): MetaAttribute[] => [
  ...metaClass.superTypes.filter(id => seen.indexOf(id) < 0).flatMap(id => {
    const parent = metamodel.classes.find(candidate => candidate.id === id);
    return parent ? attributesOf(metamodel, parent, [...seen, metaClass.id]) : [];
  }),
  ...metaClass.attributes,
];

const newElement = (
  metamodel: Metamodel, metaClass: MetaClass, values: Record<string, unknown>, references: ModelElement['references'] = {}
): ModelElement => {
  const style: Record<string, unknown> = {};
  attributesOf(metamodel, metaClass).forEach(attribute => {
    if (attribute.defaultValue !== undefined) style[attribute.name] = attribute.defaultValue;
  });
  return { id: uuidv4(), modelElementId: metaClass.id, style: { ...style, ...values }, references };
};

/** The model elements of a pattern, with a readable layout. `name` is the name of the behaviour. */
export function makePatternElements(
  metamodel: Metamodel, pattern: BehaviourPattern, name: string, options: Record<string, number> = {}
): PatternElements {
  const libraryClass = (role: BehaviourRole) => metamodel.classes.find(metaClass => metaClass.id === behaviourClassId(role))!;
  const values: Record<string, number> = {};
  pattern.options.forEach(option => {
    const value = options[option.key] ?? option.default;
    if (!Number.isInteger(value) || value < option.min) throw new Error(`${option.label} must be a whole number of ${option.min} or more.`);
    values[option.key] = value;
  });
  const elements: ModelElement[] = [];
  const behaviourByGroup: Record<string, string> = {};
  const sharedByName: Record<string, string> = {};
  const add = (metaClass: MetaClass, attributes: Record<string, unknown>, references?: ModelElement['references']): string => {
    const element = newElement(metamodel, metaClass, attributes, references);
    elements.push(element);
    return element.id;
  };

  pattern.behaviours(values).forEach(behaviour => {
    const machine = behaviour.kind === 'StateMachine';
    const placeByName: Record<string, string> = {};
    behaviour.places.forEach((place, index) => {
      placeByName[place] = add(libraryClass(machine ? 'State' : 'Place'), { name: place, Initial: index === 0 });
    });
    const shared = (behaviour.shared || []).map(({ name: place, tokens, capacity }) => {
      sharedByName[place] = add(libraryClass('Place'), { name: place, Shared: true, InitialTokens: tokens, Capacity: capacity });
      return sharedByName[place];
    });
    const arcs: string[] = [];
    const arc = (references: ModelElement['references']) => {
      arcs.push(add(libraryClass('Arc'), { name: `Arc ${arcs.length + 1}`, Weight: 1 }, references));
    };
    const transitions = behaviour.steps.map(step => {
      const attributes = { name: step.name, Guard: step.guard || '', Action: (step.actions || []).join(', ') };
      const from = placeByName[step.from], to = placeByName[step.to];
      if (machine) return add(transitionClass(metamodel, 'Transition'), attributes, { source: from, target: to });
      const id = add(transitionClass(metamodel, 'NetTransition'), attributes);
      [from, ...(step.takes || []).map(place => sharedByName[place])].forEach(fromPlace => arc({ fromPlace, toTransition: id }));
      [to, ...(step.gives || []).map(place => sharedByName[place])].forEach(toPlace => arc({ fromTransition: id, toPlace }));
      return id;
    });
    const places = behaviour.places.map(place => placeByName[place]);
    behaviourByGroup[behaviour.group] = add(
      libraryClass(behaviour.kind),
      { name: behaviour.suffix ? `${name}: ${behaviour.suffix}` : name, Default: false },
      machine ? { states: places, transitions } : { places: [...places, ...shared], transitions, arcs }
    );
  });

  const read = behaviourElements(elements, behaviourLanguage(metamodel));
  const positions = layoutBehaviours(read.filter(isBehaviour).map(behaviour => behaviourNet(behaviour, read)));
  elements.forEach(element => { if (positions[element.id]) element.presentation = { position2D: positions[element.id] }; });
  return { elements, behaviourByGroup };
}
