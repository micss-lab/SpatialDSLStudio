import { EPackage, MetaClass, Metamodel } from '../../models/types';
import { getLibrary, listLibraries, withImports } from '../../services/libraries';
import { metamodelService } from '../../services/metamodel/metamodel.service';
import { migrateMetamodels } from '../../services/metamodel/metamodel-migration.service';
import { validateMetamodel } from '../../services/metamodel/metamodel-validation.service';
import { modelInheritanceUtilsService } from '../../services/model/model-inheritance-utils.service';
import { apiClient } from '../../services/core';

jest.mock('../../services/metamodel/metamodel-api-sync.service', () => ({
  syncMetamodelToAPI: jest.fn(),
  saveMetamodelToAPI: jest.fn(),
  deleteMetamodelFromAPI: jest.fn(),
}));
const apiSync = jest.requireActual('../../services/metamodel/metamodel-api-sync.service');

const BEHAVIOUR = { library: 'spatialdsl.behaviour', version: 1 };
const OWNER_ID = 'b0000000-0000-4000-8000-000000000001';
const TRANSITION_ID = 'b0000000-0000-4000-8000-000000000005';
const LIBRARY_CLASS_NAMES = ['BehaviourOwner', 'Behaviour', 'StateMachine', 'State', 'Transition', 'PetriNet', 'Place', 'NetTransition', 'Arc'];

const robot = (): MetaClass => ({
  id: 'robot', name: 'Robot', eClass: 'EClass', abstract: false, superTypes: [OWNER_ID],
  attributes: [{ id: 'robot-name', name: 'name', eClass: 'EAttribute', type: 'string', required: true, many: false }],
  references: [],
});
const robotTransition = (): MetaClass => ({
  id: 'robot-transition', name: 'RobotTransition', eClass: 'EClass', abstract: false, superTypes: [TRANSITION_ID],
  attributes: [], references: [],
});
// conformsTo is set so importMetamodel does not fall back to the core EPackage, which this test does not load.
const fleet = (id: string, imports: Metamodel['imports'] = [BEHAVIOUR]): Metamodel => ({
  id, name: 'Fleet', eClass: 'EPackage', uri: 'urn:fleet', prefix: 'fleet', conformsTo: 'external-package',
  classes: [robot(), robotTransition()], enums: [], constraints: [], imports,
});
const names = (metamodel: Metamodel | undefined) => metamodel?.classes.map(metaClass => metaClass.name);

afterEach(() => jest.restoreAllMocks());

describe('the frontend library registry', () => {
  it('has the Behaviour library version 1', () => {
    expect(listLibraries().map(library => library.library)).toEqual(['spatialdsl.behaviour']);
    expect(getLibrary('spatialdsl.behaviour', 1)?.classes.map(metaClass => metaClass.name)).toEqual(LIBRARY_CLASS_NAMES);
  });
});

describe('metamodels that import a library in the frontend', () => {
  it('get the library classes when a file is imported', () => {
    metamodelService.importMetamodel(fleet('mm-lib-import'));

    const loaded = metamodelService.getMetamodelById('mm-lib-import');
    expect(names(loaded)).toEqual(['Robot', 'RobotTransition', ...LIBRARY_CLASS_NAMES]);
    expect(loaded?.classes.slice(2).every(metaClass => metaClass.importedFrom?.library === BEHAVIOUR.library)).toBe(true);
  });

  it('refuse a file that imports a library version that Studio does not have', () => {
    expect(() => metamodelService.importMetamodel(fleet('mm-lib-unknown', [{ library: 'spatialdsl.behaviour', version: 3 }])))
      .toThrow('imports[0] names library spatialdsl.behaviour version 3, which Studio does not have');
    expect(metamodelService.getMetamodelById('mm-lib-unknown')).toBeUndefined();
    expect(validateMetamodel(fleet('mm-lib-unknown', [{ library: 'spatialdsl.behaviour', version: 3 }])).issues)
      .toContain('imports[0] names library spatialdsl.behaviour version 3, which Studio does not have');
  });

  it('give an own class the features of the library classes that it extends', () => {
    const merged = withImports(fleet('mm-lib-inherit'));
    const own = merged.classes.find(metaClass => metaClass.id === 'robot-transition')!;

    expect(modelInheritanceUtilsService.getAllAttributes(own, merged).map(attribute => attribute.name))
      .toEqual(['name', 'Guard', 'Action']);
    expect(modelInheritanceUtilsService.getAllReferences(own, merged).map(reference => reference.name))
      .toEqual(['source', 'target']);
    expect(modelInheritanceUtilsService.getAllReferences(merged.classes[0], merged).map(reference => reference.name))
      .toEqual(['behaviour']);
  });

  it('send only the own classes and the imports when saved', async () => {
    const post = jest.spyOn(apiClient, 'post').mockResolvedValue({} as any);
    const pending = new Map<string, Promise<void>>();

    apiSync.saveMetamodelToAPI(withImports(fleet('mm-lib-save')), new Set<string>(), pending);
    await pending.get('mm-lib-save');

    expect(post).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      classes: [robot(), robotTransition()], enums: [], imports: [BEHAVIOUR],
    }));
  });

  it('keep library classes as they are when old metamodels are migrated', () => {
    const merged = withImports(fleet('mm-lib-migrate'));
    const corePackage = {
      id: 'core', name: 'Ecore', nsURI: 'urn:ecore', nsPrefix: 'ecore',
      classes: ['EPackage', 'EClass', 'EAttribute', 'EReference'].map(name => ({ id: `core-${name}`, name })),
    } as unknown as EPackage;
    jest.spyOn(console, 'log').mockImplementation(() => undefined);

    migrateMetamodels([merged], corePackage);

    expect(merged.classes.find(metaClass => metaClass.id === 'robot-transition')!.attributes.map(a => a.name)).toEqual(['name']);
    expect(merged.classes.find(metaClass => metaClass.id === OWNER_ID)).toEqual(
      withImports(fleet('mm-lib-migrate')).classes.find(metaClass => metaClass.id === OWNER_ID)
    );
  });

  it('download as the stored form: own classes and imports', () => {
    metamodelService.importMetamodel(fleet('mm-lib-download'));
    const parts: string[] = [];
    const OriginalBlob = window.Blob;
    (window as any).Blob = function Blob(content: string[]) { parts.push(...content); };
    (window.URL as any).createObjectURL = jest.fn(() => 'blob:metamodel');
    (window.URL as any).revokeObjectURL = jest.fn();
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    try {
      expect(metamodelService.downloadMetamodelAsJson('mm-lib-download')).toBe(true);
    } finally {
      window.Blob = OriginalBlob;
    }

    const file = JSON.parse(parts.join(''));
    expect(file.classes.map((metaClass: MetaClass) => metaClass.name)).toEqual(['Robot', 'RobotTransition']);
    expect(file.imports).toEqual([BEHAVIOUR]);
  });
});
