import {
  ecoreClassifierHref,
  getLibrary,
  getLibraryByUri,
  importsAnnotationDetails,
  importsFromAnnotationDetails,
  libraryEcoreFileName,
  libraryLabel,
  libraryUsages,
  withImports,
} from '../../../../shared/libraries';
import { MetaClass, MetaEnum, Metamodel } from '../../../../shared/types';

const BEHAVIOUR = { library: 'spatialdsl.behaviour', version: 1 };
const behaviour = getLibrary(BEHAVIOUR.library, BEHAVIOUR.version)!;
const libraryClassId = (name: string): string => behaviour.classes.find(metaClass => metaClass.name === name)!.id;

const guards: MetaEnum = { id: 'guards', name: 'LampGuards', eClass: 'EEnum', literals: [{ name: 'Dark' }] };
const lamp: MetaClass = {
  id: 'lamp', name: 'Lamp', eClass: 'EClass', abstract: false, superTypes: [libraryClassId('BehaviourOwner')],
  attributes: [], references: [{
    id: 'lamp-fallback', name: 'fallback', eClass: 'EReference', target: libraryClassId('StateMachine'), containment: false,
    cardinality: { lowerBound: 0, upperBound: 1 },
  }],
};
const room: MetaClass = {
  id: 'room', name: 'Room', eClass: 'EClass', abstract: false, superTypes: [], attributes: [], references: [{
    id: 'room-lamps', name: 'lamps', eClass: 'EReference', target: 'lamp', containment: true,
    cardinality: { lowerBound: 0, upperBound: '*' },
  }],
};
const home = (classes: MetaClass[] = [lamp, room]): Metamodel => withImports({
  id: 'home', name: 'Home', eClass: 'EPackage', uri: 'urn:home', prefix: 'home', conformsTo: 'ecore',
  classes, enums: [guards],
  imports: [{ ...BEHAVIOUR, settings: { guardWords: 'guards', note: 'kept as text' } }],
});

describe('library settings', () => {
  it('declares the word enumerations and the rules of Behaviour v1', () => {
    expect(behaviour.description).toEqual(expect.any(String));
    expect(behaviour.settings).toEqual([
      { key: 'guardWords', label: 'Guard words', description: 'The enumeration that lists the guard words of this language', kind: 'enum' },
      { key: 'actionWords', label: 'Action words', description: 'The enumeration that lists the action words of this language', kind: 'enum' },
      { key: 'rules', label: 'Behaviour rules', description: 'What the guard and action words mean. Change the rules on the Behaviours page', kind: 'rules' },
    ]);
  });

  it('names a library for people and finds it by its namespace URI', () => {
    expect(libraryLabel(BEHAVIOUR)).toBe('Behaviour v1');
    expect(libraryLabel({ library: 'spatialdsl.unknown', version: 3 })).toBe('spatialdsl.unknown v3');
    expect(getLibraryByUri(behaviour.uri)).toBe(behaviour);
    expect(getLibraryByUri('urn:unknown')).toBeUndefined();
  });
});

describe('libraryUsages', () => {
  it('names each own class, reference and model that uses the library', () => {
    const models = [
      { name: 'Kitchen', elements: [{ modelElementId: 'room' }, { modelElementId: libraryClassId('StateMachine') }, { modelElementId: libraryClassId('State') }] },
      { name: 'Hall', elements: [{ modelElementId: 'room' }] },
    ];
    expect(libraryUsages(home(), BEHAVIOUR, models)).toEqual([
      'Lamp extends BehaviourOwner',
      'Lamp.fallback refers to StateMachine',
      'The model Kitchen has 2 element(s) of StateMachine, State',
    ]);
  });

  it('names spatial rules over library classes', () => {
    const metamodel = {
      ...home([room]),
      spatialRules: [{
        id: 'rule', name: 'Machines apart', kind: 'minClearance' as const, sourceClassId: libraryClassId('StateMachine'),
        targetClassId: 'room', distanceMm: 10, severity: 'error' as const,
      }],
    };
    expect(libraryUsages(metamodel, BEHAVIOUR)).toEqual(['The spatial rule Machines apart uses StateMachine']);
  });

  it('finds nothing when only library classes use the library', () => {
    expect(libraryUsages(home([room]), BEHAVIOUR, [{ name: 'Hall', elements: [{ modelElementId: 'room' }] }])).toEqual([]);
  });
});

describe('Ecore references across the library boundary', () => {
  it('refers to own classifiers in the same file and to library classes in the library file', () => {
    expect(libraryEcoreFileName(behaviour)).toBe('behaviour-v1.ecore');
    const metamodel = home();
    expect(ecoreClassifierHref(metamodel, 'room')).toBe('#//Room');
    expect(ecoreClassifierHref(metamodel, 'guards')).toBe('#//LampGuards');
    expect(ecoreClassifierHref(metamodel, libraryClassId('BehaviourOwner'))).toBe('behaviour-v1.ecore#//BehaviourOwner');
    expect(ecoreClassifierHref(metamodel, 'missing')).toBeUndefined();
  });

  it('keeps import versions and settings in an annotation, with enumeration settings by name', () => {
    const details = importsAnnotationDetails(home());
    expect(details).toEqual([{
      key: 'spatialdsl.behaviour',
      value: JSON.stringify({ version: 1, settings: { guardWords: 'LampGuards', note: 'kept as text' } }),
    }]);

    const reimportedGuards = { ...guards, id: 'new-guards' };
    const problems: string[] = [];
    expect(importsFromAnnotationDetails(details, [reimportedGuards], problems)).toEqual([
      { ...BEHAVIOUR, settings: { guardWords: 'new-guards', note: 'kept as text' } },
    ]);
    expect(problems).toEqual([]);
  });

  it('reports annotation details that Studio cannot use', () => {
    const problems: string[] = [];
    const imports = importsFromAnnotationDetails([
      { key: 'spatialdsl.behaviour', value: JSON.stringify({ version: 1, settings: { guardWords: 'Missing' } }) },
      { key: 'spatialdsl.unknown', value: JSON.stringify({ version: 1 }) },
      { key: 'broken', value: '{' },
    ], [], problems);
    expect(imports).toEqual([{ ...BEHAVIOUR, settings: {} }]);
    expect(problems).toEqual([
      'The setting guardWords of spatialdsl.behaviour names the enumeration Missing, which the metamodel does not have',
      'Studio does not have library spatialdsl.unknown version 1',
      'The import of broken is not valid JSON',
    ]);
  });
});
