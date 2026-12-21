import fs from 'fs';
import path from 'path';
import {
  getLibrary,
  importedLibraryOf,
  importsOf,
  listLibraries,
  validateImports,
  withImports,
  withoutImports,
} from '../../../../shared/libraries';
import { MetaClass, Metamodel, Model, Viewpoint } from '../../../../shared/types';
import { inheritedFeatures, isSubtype, modelValidationEngine } from '../../services/pipeline/model-validation.engine';

// Example files are read at run time: the backend image has no frontend/ folder.
const repoRoot = path.resolve(__dirname, '../../../..');
const readJson = <T>(relativePath: string): T => JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));

const BEHAVIOUR = { library: 'spatialdsl.behaviour', version: 1 };
const behaviour = getLibrary(BEHAVIOUR.library, BEHAVIOUR.version)!;
const libraryClass = (name: string): MetaClass => behaviour.classes.find(metaClass => metaClass.name === name)!;
const OWNER_ID = libraryClass('BehaviourOwner').id;

const robot: MetaClass = {
  id: 'robot', name: 'Robot', eClass: 'EClass', abstract: false, superTypes: [OWNER_ID],
  attributes: [{ id: 'robot-name', name: 'name', eClass: 'EAttribute', type: 'string', required: true, many: false }],
  references: [],
};
const robotTransition: MetaClass = {
  id: 'robot-transition', name: 'RobotTransition', eClass: 'EClass', abstract: false, superTypes: [libraryClass('Transition').id],
  attributes: [], references: [{
    id: 'robot-transition-dock', name: 'dock', eClass: 'EReference', target: 'robot', containment: false,
    cardinality: { lowerBound: 0, upperBound: 1 },
  }],
};
const ownMetamodel = (imports: Metamodel['imports'] = [BEHAVIOUR]): Metamodel => ({
  id: 'fleet', name: 'Fleet', eClass: 'EPackage', uri: 'urn:fleet', prefix: 'fleet', conformsTo: 'ecore',
  classes: [robot, robotTransition], enums: [], imports,
});

describe('library registry', () => {
  it('ships the Behaviour library version 1', () => {
    expect(listLibraries().map(library => `${library.library}@${library.version}`)).toEqual(['spatialdsl.behaviour@1']);
    expect(behaviour.name).toBe('Behaviour');
    expect(getLibrary('spatialdsl.behaviour', 2)).toBeUndefined();
    expect(getLibrary('spatialdsl.unknown', 1)).toBeUndefined();
  });

  it('keeps library metamodels read-only', () => {
    expect(() => { (behaviour.classes[0] as any).name = 'Changed'; }).toThrow(TypeError);
    expect(() => { behaviour.classes.push(robot); }).toThrow(TypeError);
    expect(behaviour.classes[0].name).toBe('BehaviourOwner');
  });

  it('gives every class, enum and feature a fixed ID with the library prefix, unique across Studio', () => {
    const ids = listLibraries().flatMap(library => [
      ...library.classes.flatMap(metaClass => [metaClass.id, ...metaClass.attributes.map(a => a.id), ...metaClass.references.map(r => r.id)]),
      ...library.enums.map(metaEnum => metaEnum.id),
    ]);
    expect(new Set(ids).size).toBe(ids.length);
    ids.forEach(id => expect(id).toMatch(/^b0000000-0000-4000-8000-[0-9]{12}$/));
  });

  it('defines the behaviour classes, with supertypes and targets inside the library', () => {
    const byId = new Map(behaviour.classes.map(metaClass => [metaClass.id, metaClass]));
    const summary = Object.fromEntries(behaviour.classes.map(metaClass => [metaClass.name, {
      abstract: metaClass.abstract,
      superTypes: metaClass.superTypes.map(id => byId.get(id)!.name),
      attributes: metaClass.attributes.map(attribute => `${attribute.name}:${attribute.type}`),
      references: metaClass.references.map(reference => (
        `${reference.name}${reference.containment ? '<>' : ''}->${byId.get(reference.target)!.name}`
        + ` ${reference.cardinality.lowerBound}..${reference.cardinality.upperBound}`
      )),
    }]));
    expect(summary).toEqual({
      BehaviourOwner: { abstract: true, superTypes: [], attributes: [], references: ['behaviour->Behaviour 0..1'] },
      Behaviour: { abstract: true, superTypes: [], attributes: ['name:string', 'Default:boolean'], references: [] },
      StateMachine: {
        abstract: false, superTypes: ['Behaviour'], attributes: [],
        references: ['states<>->State 0..*', 'transitions<>->Transition 0..*'],
      },
      State: { abstract: false, superTypes: [], attributes: ['name:string', 'Initial:boolean'], references: [] },
      Transition: {
        abstract: false, superTypes: [], attributes: ['name:string', 'Guard:string', 'Action:string'],
        references: ['source->State 1..1', 'target->State 1..1'],
      },
      PetriNet: {
        abstract: false, superTypes: ['Behaviour'], attributes: [],
        references: ['places<>->Place 0..*', 'transitions<>->NetTransition 0..*', 'arcs<>->Arc 0..*'],
      },
      Place: {
        abstract: false, superTypes: [],
        attributes: ['name:string', 'Initial:boolean', 'InitialTokens:number', 'Capacity:number'], references: [],
      },
      NetTransition: { abstract: false, superTypes: [], attributes: ['name:string', 'Guard:string', 'Action:string'], references: [] },
      Arc: {
        abstract: false, superTypes: [], attributes: ['name:string', 'Weight:number'],
        references: ['fromPlace->Place 0..1', 'toTransition->NetTransition 0..1', 'fromTransition->NetTransition 0..1', 'toPlace->Place 0..1'],
      },
    });
  });

  it('matches the attributes, links and diagram notation of the Smart Warehouse behaviour classes', () => {
    const warehouse = readJson<Metamodel>('frontend/src/examples/data/smart-warehouse-metamodel.json');
    const viewpoints = readJson<Viewpoint[]>('frontend/src/examples/data/smart-warehouse-viewpoints.json');
    const diagrams = viewpoints.flatMap(viewpoint => viewpoint.representationDescriptions);
    const nodeSyntax = Object.assign({}, ...diagrams.map(diagram => diagram.concreteSyntaxByMetaClassId || {}));
    const edgeSyntax = Object.assign({}, ...diagrams.map(diagram => diagram.concreteSyntaxByReferenceId || {}));
    const pairs: Array<[string, string]> = [
      ['StateMachine', 'StateMachine'], ['State', 'State'], ['Transition', 'StateTransition'],
      ['PetriNet', 'PetriNet'], ['Place', 'Place'], ['NetTransition', 'NetTransition'], ['Arc', 'Arc'],
    ];
    const aliases: Record<string, string> = { Default: 'DefaultForMobileRobots' };
    const featureShape = (feature: any) => ({
      type: feature.type, defaultValue: feature.defaultValue, required: feature.required, many: feature.many,
      target: feature.target === undefined ? undefined : 'class',
      containment: feature.containment, cardinality: feature.cardinality,
    });

    pairs.forEach(([libraryName, warehouseName]) => {
      const library = withImports(ownMetamodel()).classes.find(metaClass => metaClass.name === libraryName)!;
      const ownFeatures = [...library.attributes, ...library.references];
      const inherited = [
        ...inheritedFeatures(withImports(ownMetamodel()), library, 'attributes'),
        ...inheritedFeatures(withImports(ownMetamodel()), library, 'references'),
      ];
      const original = warehouse.classes.find(metaClass => metaClass.name === warehouseName)!;
      const originalFeatures = [...original.attributes, ...original.references];
      inherited.forEach(feature => {
        const match = originalFeatures.find(candidate => candidate.name === (aliases[feature.name] || feature.name));
        expect({ class: libraryName, feature: feature.name, ...featureShape(feature) })
          .toEqual({ class: libraryName, feature: feature.name, ...featureShape(match) });
      });
      expect(library.concreteSyntax?.two_d).toEqual(nodeSyntax[original.id]?.two_d);
      expect(library.concreteSyntax?.three_d).toEqual(original.concreteSyntax?.three_d);
      library.references.forEach(reference => {
        const originalReference = original.references.find(candidate => candidate.name === reference.name)!;
        expect(reference.concreteSyntax).toEqual(edgeSyntax[originalReference.id]);
      });
      expect(ownFeatures.length).toBeLessThanOrEqual(inherited.length);
    });
  });
});

describe('validateImports', () => {
  it('accepts no imports and the Behaviour library', () => {
    expect(validateImports(undefined)).toEqual([]);
    expect(validateImports([])).toEqual([]);
    expect(validateImports([{ ...BEHAVIOUR, settings: { mode: 'robot' } }])).toEqual([]);
  });

  it('names each problem', () => {
    expect(validateImports('spatialdsl.behaviour')).toEqual(['imports must be a list']);
    expect(validateImports([{ library: 'spatialdsl.behaviour' }, { library: '', version: 1 }])).toEqual([
      'imports[0] must give a library name and a whole-number version',
      'imports[1] must give a library name and a whole-number version',
    ]);
    expect(validateImports([{ library: 'spatialdsl.behaviour', version: 9 }])).toEqual([
      'imports[0] names library spatialdsl.behaviour version 9, which Studio does not have',
    ]);
    expect(validateImports([BEHAVIOUR, BEHAVIOUR], 'nextMetamodel.imports')).toEqual([
      'nextMetamodel.imports[1] imports library spatialdsl.behaviour a second time',
    ]);
    expect(validateImports([{ ...BEHAVIOUR, settings: { mode: 3 } }])).toEqual([
      'imports[0].settings must give a text value for each name',
    ]);
  });

  it('keeps only the library, version and settings of an import', () => {
    expect(importsOf({ imports: [{ ...BEHAVIOUR, extra: true }, 'junk'] })).toEqual([BEHAVIOUR]);
    expect(importsOf({})).toEqual([]);
  });
});

describe('withImports and withoutImports', () => {
  it('give the same object back for a metamodel without imports', () => {
    const { imports: _none, ...plain } = ownMetamodel();
    expect(withImports(plain)).toBe(plain);
    expect(withoutImports(plain)).toBe(plain);
    const empty = ownMetamodel([]);
    expect(withImports(empty)).toBe(empty);
  });

  it('add a marked copy of each library class after the own classes', () => {
    const merged = withImports(ownMetamodel());
    expect(merged.classes.map(metaClass => metaClass.name)).toEqual([
      'Robot', 'RobotTransition',
      'BehaviourOwner', 'Behaviour', 'StateMachine', 'State', 'Transition', 'PetriNet', 'Place', 'NetTransition', 'Arc',
    ]);
    expect(merged.classes.slice(0, 2).every(metaClass => metaClass.importedFrom === undefined)).toBe(true);
    expect(merged.classes.slice(2).every(metaClass => (
      metaClass.importedFrom?.library === BEHAVIOUR.library && metaClass.importedFrom.version === BEHAVIOUR.version
    ))).toBe(true);
    expect(merged.enums).toEqual([]);
    expect(importedLibraryOf(merged, libraryClass('State').id)).toBe(behaviour);
    expect(importedLibraryOf(merged, 'robot')).toBeUndefined();
  });

  it('copy the library classes, so a change to a copy leaves the library as it is', () => {
    const merged = withImports(ownMetamodel());
    const copy = merged.classes.find(metaClass => metaClass.name === 'State')!;
    copy.name = 'Changed';
    copy.attributes.push({ ...copy.attributes[0], id: 'extra' });
    expect(libraryClass('State').attributes).toHaveLength(2);
    expect(withImports(ownMetamodel()).classes.find(metaClass => metaClass.id === copy.id)!.name).toBe('State');
  });

  it('are idempotent and reverse each other', () => {
    const merged = withImports(ownMetamodel());
    expect(withImports(merged)).toEqual(merged);
    expect(withoutImports(merged)).toEqual(ownMetamodel());
  });

  it('replace a changed library copy with the library class', () => {
    const merged = withImports(ownMetamodel());
    const edited = {
      ...merged,
      classes: merged.classes.map(metaClass => (metaClass.name === 'State' ? { ...metaClass, abstract: true } : metaClass)),
    };
    expect(withImports(edited)).toEqual(merged);
  });

  it('remove copies marked as imported and own classes that use the ID of an imported library class', () => {
    const stray: MetaClass = { ...libraryClass('Place'), importedFrom: { library: 'spatialdsl.removed', version: 1 } };
    const sameId: MetaClass = { ...libraryClass('Arc'), name: 'MyArc' };
    expect(withoutImports({ ...ownMetamodel(), classes: [robot, stray, sameId] }).classes).toEqual([robot]);
    expect(withoutImports({ ...ownMetamodel([]), classes: [robot, stray, sameId] }).classes).toEqual([robot, sameId]);
  });

  it('add nothing for a library that Studio does not have', () => {
    const unknown = ownMetamodel([{ library: 'spatialdsl.behaviour', version: 99 }]);
    expect(withImports(unknown).classes).toEqual([robot, robotTransition]);
  });
});

describe('inheritance across the library boundary', () => {
  const merged = withImports(ownMetamodel());

  it('gives an own class the features of the library classes that it extends', () => {
    expect(inheritedFeatures(merged, robot, 'references').map(reference => reference.name)).toEqual(['behaviour']);
    expect(inheritedFeatures(merged, robotTransition, 'attributes').map(attribute => attribute.name))
      .toEqual(['name', 'Guard', 'Action']);
    expect(inheritedFeatures(merged, robotTransition, 'references').map(reference => reference.name))
      .toEqual(['source', 'target', 'dock']);
    expect(isSubtype(merged, robot.id, OWNER_ID)).toBe(true);
    expect(isSubtype(merged, libraryClass('StateMachine').id, libraryClass('Behaviour').id)).toBe(true);
  });

  it('validates a model with an own class that extends BehaviourOwner and a library state machine', () => {
    const ids = Object.fromEntries(['StateMachine', 'State', 'Transition'].map(name => [name, libraryClass(name).id]));
    const model: Model = {
      id: 'fleet-model', name: 'Fleet model', metamodelId: 'fleet', conformsTo: 'fleet',
      elements: [
        { id: 'r1', modelElementId: robot.id, style: { name: 'R1' }, references: { behaviour: 'sm' } },
        {
          id: 'sm', modelElementId: ids.StateMachine, style: { name: 'Patrol', Default: true },
          references: { states: ['idle', 'busy'], transitions: ['go'] },
        },
        { id: 'idle', modelElementId: ids.State, style: { name: 'Idle', Initial: true }, references: {} },
        { id: 'busy', modelElementId: ids.State, style: { name: 'Busy', Initial: false }, references: {} },
        { id: 'go', modelElementId: ids.Transition, style: { name: 'Go', Guard: '', Action: '' }, references: { source: 'idle', target: 'busy' } },
      ],
    };
    // Conformance only: the behaviour analysis still finds behaviour by the Smart Warehouse class names.
    const conformance = (candidate: Model) => modelValidationEngine.validate(candidate, merged).issues
      .filter(issue => !issue.location?.startsWith('behaviourAnalysis'));
    expect(conformance(model)).toEqual([]);

    const wrongTarget = { ...model, elements: model.elements.map(element => (
      element.id === 'r1' ? { ...element, references: { behaviour: 'idle' } } : element
    )) };
    expect(conformance(wrongTarget).map(issue => issue.message)).toEqual([
      `Robot.behaviour targets incompatible metaclass ${libraryClass('State').id}`,
    ]);
  });

  it('reports an import of a library that Studio does not have as a validation error', () => {
    const unknown = withImports(ownMetamodel([{ library: 'spatialdsl.behaviour', version: 99 }]));
    const model: Model = { id: 'm', name: 'M', metamodelId: 'fleet', conformsTo: 'fleet', elements: [] };
    expect(modelValidationEngine.validate(model, unknown).issues).toEqual([{
      severity: 'error',
      message: 'metamodel.imports[0] names library spatialdsl.behaviour version 99, which Studio does not have',
      location: 'metamodel.imports',
    }]);
  });
});
