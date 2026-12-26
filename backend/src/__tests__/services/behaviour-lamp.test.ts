import { behaviourFindings } from '../../../../shared/behaviour/behaviour-analysis';
import { canFireNow, fire, startClickThrough, tokensByPlace } from '../../../../shared/behaviour/behaviour-click-through';
import { behaviourCode } from '../../../../shared/behaviour/behaviour-code';
import {
  BEHAVIOUR_LIBRARY, behaviourElements, behaviourLanguage, modelBehaviours, ownerBehaviours,
} from '../../../../shared/behaviour/behaviour-net';
import { getLibrary, withImports } from '../../../../shared/libraries';
import { Metamodel, Model, ModelElement } from '../../../../shared/types';
import { modelValidationEngine } from '../../services/pipeline/model-validation.engine';

// A small language that is not a warehouse: lamps that switch on and off by a schedule.
const libraryClassId = (name: string) => getLibrary(BEHAVIOUR_LIBRARY, 1)!.classes.find(metaClass => metaClass.name === name)!.id;
const reference = (id: string, name: string, target: string) => ({
  id, name, eClass: 'EReference', target, containment: false, cardinality: { lowerBound: 0, upperBound: 1 as const },
  allowSelfReference: false, attributes: [],
});
const metaClass = (id: string, name: string, superTypes: string[] = [], references: ReturnType<typeof reference>[] = []) => ({
  id, name, eClass: 'EClass', abstract: false, superTypes, attributes: [], references,
});
const words = (id: string, name: string, literals: string[]) => ({
  id, name, eClass: 'EEnum', literals: literals.map((literal, value) => ({ name: literal, value })),
});

const lampLanguage = (settings: Record<string, string> | null = { guardWords: 'lamp-guards', actionWords: 'lamp-actions' }): Metamodel => withImports({
  id: 'lamps', name: 'Lamps', eClass: 'EPackage', uri: 'http://example.org/lamps', prefix: 'lamps',
  classes: [
    metaClass('lamp', 'Lamp', [libraryClassId('BehaviourOwner')]),
    metaClass('switch', 'Switch'),
    metaClass('lamp-transition', 'LampTransition', [libraryClassId('Transition')], [reference('lamp-transition-switch', 'switch', 'switch')]),
  ],
  enums: [words('lamp-guards', 'LampGuards', ['Dark', 'Bright']), words('lamp-actions', 'LampActions', ['TurnOn', 'TurnOff', 'Blink'])],
  imports: [{ library: BEHAVIOUR_LIBRARY, version: 1, ...(settings && { settings }) }],
} as unknown as Metamodel);

const element = (id: string, classId: string, style: Record<string, unknown>, references: Record<string, unknown> = {}): ModelElement => (
  { id, modelElementId: classId, style: { name: id, ...style }, references } as ModelElement
);
/** Two lamps that use the default day cycle: off until it is dark, on until it is bright. */
const lampModel = (transitionStyle: Record<string, Record<string, unknown>> = {}): Model => ({
  id: 'street', name: 'Street', metamodelId: 'lamps', conformsTo: 'lamps',
  elements: [
    element('lamp-1', 'lamp', {}),
    element('lamp-2', 'lamp', {}),
    element('switch-1', 'switch', {}),
    element('day', libraryClassId('StateMachine'), { Default: true }, { states: ['off', 'on'], transitions: ['dusk', 'dawn'] }),
    element('off', libraryClassId('State'), { Initial: true }),
    element('on', libraryClassId('State'), { Initial: false }),
    element('dusk', 'lamp-transition', { Guard: 'Dark', Action: 'TurnOn', ...transitionStyle.dusk }, { source: 'off', target: 'on', switch: 'switch-1' }),
    element('dawn', libraryClassId('Transition'), { Guard: 'Bright', Action: 'TurnOff', ...transitionStyle.dawn }, { source: 'on', target: 'off' }),
  ],
} as Model);

const behaviourIssues = (model: Model, metamodel = lampLanguage()) => modelValidationEngine.validate(model, metamodel).issues
  .filter(issue => issue.location?.startsWith('behaviour'))
  .map(issue => ({ elementId: issue.elementId, location: issue.location, severity: issue.severity, message: issue.message }));

describe('behaviour of a language that imports the Behaviour library', () => {
  const language = behaviourLanguage(lampLanguage());
  const elements = behaviourElements(lampModel().elements, language);

  it('reads the owners, the nets and the parameter links by library class', () => {
    const { nets, netIdByOwner } = ownerBehaviours(elements);

    expect(netIdByOwner).toEqual({ 'lamp-1': 'day', 'lamp-2': 'day' });
    expect(nets).toEqual([{
      id: 'day',
      name: 'day',
      source: 'StateMachine',
      places: [
        { id: 'off', name: 'off', robotStart: true, initialTokens: 0, capacity: null },
        { id: 'on', name: 'on', robotStart: false, initialTokens: 0, capacity: null },
      ],
      transitions: [
        { id: 'dusk', name: 'dusk', guard: 'Dark', actions: ['TurnOn'], params: { switch: 'switch-1' } },
        { id: 'dawn', name: 'dawn', guard: 'Bright', actions: ['TurnOff'] },
      ],
      arcs: [
        { from: 'off', to: 'dusk', weight: 1 }, { from: 'dusk', to: 'on', weight: 1 },
        { from: 'on', to: 'dawn', weight: 1 }, { from: 'dawn', to: 'off', weight: 1 },
      ],
    }]);
  });

  it('finds no issue in a correct model, and reports words that the language does not have', () => {
    expect(behaviourIssues(lampModel())).toEqual([]);
    expect(behaviourIssues(lampModel({ dusk: { Guard: 'Arrived', Action: 'TurnOn, GoToPickup' } }))).toEqual([{
      elementId: 'dusk',
      location: 'behaviourWords.unknown',
      severity: 'error',
      message: 'Transition "dusk" uses words that the language does not have. It has the guard "Arrived", which is not a word of LampGuards.'
        + ' Use Dark or Bright, or leave the guard empty. It has the action "GoToPickup", which is not a word of LampActions.'
        + ' Use TurnOn, TurnOff or Blink.',
    }]);
  });

  it('reads the word settings that the Behaviour library declares', () => {
    const settings = getLibrary(BEHAVIOUR_LIBRARY, 1)!.settings || [];

    expect(settings.map(setting => [setting.key, setting.kind])).toEqual([['guardWords', 'enum'], ['actionWords', 'enum'], ['rules', 'rules']]);
    expect([language.guards.description, language.actions.description]).toEqual(settings.slice(0, 2).map(setting => setting.description));
  });

  it('accepts any word with one warning when the import names no word enumerations', () => {
    expect(behaviourIssues(lampModel({ dusk: { Guard: 'Sometimes' } }), lampLanguage(null))).toEqual([{
      elementId: undefined,
      location: 'behaviourWords.setting',
      severity: 'warning',
      message: 'The import of the Behaviour library has no setting guardWords. Set it to the enumeration that lists the guard words'
        + ' of this language. Until then, any guard word is accepted. The import of the Behaviour library has no setting actionWords.'
        + ' Set it to the enumeration that lists the action words of this language. Until then, any action word is accepted.',
    }]);
  });

  it('checks the structure and the reachability of the nets', () => {
    const noStart = lampModel();
    noStart.elements.find(item => item.id === 'off')!.style.Initial = false;
    const stuck = lampModel();
    stuck.elements.find(item => item.id === 'day')!.references.transitions = ['dusk'];

    expect(behaviourIssues(noStart).map(issue => [issue.elementId, issue.location])).toEqual([['day', 'behaviourStructure.start']]);
    expect(behaviourIssues(stuck).map(issue => [issue.elementId, issue.location])).toEqual([['day', 'behaviourAnalysis.deadlock']]);
  });

  it('runs a click-through with one token for each lamp', () => {
    const [{ net, owners }] = modelBehaviours(elements);
    const run = fire(startClickThrough(net, owners), 'dusk');

    expect(owners).toBe(2);
    expect(tokensByPlace(run)).toEqual({ off: 1, on: 1 });
    expect(canFireNow(run).map(transition => transition.id)).toEqual(['dusk', 'dawn']);
  });

  it('names the words and the parameter links for generated code', () => {
    const code = behaviourCode(ownerBehaviours(elements).nets, elements, language);

    expect(code.guards.map(guard => guard.method)).toEqual(['dark', 'bright']);
    expect(code.actions.map(action => action.method)).toEqual(['turnOn', 'turnOff']);
    expect(code.parameters).toEqual({ switch: { name: 'switch', className: 'Switch', variable: 'switch' } });
    expect(code.nets[0].transitions[0].params).toEqual({ switch: { id: 'switch-1', name: 'switch-1' } });
  });
});
