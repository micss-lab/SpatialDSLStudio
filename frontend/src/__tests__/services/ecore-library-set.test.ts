import JSZip from 'jszip';
import smartHomeMetamodel from '../../examples/data/smart-home-metamodel.json';
import { Metamodel } from '../../models/types';
import { getLibrary } from '../../services/libraries';
import { ecoreService } from '../../services/metamodel/ecore.service';
import { metamodelService } from '../../services/metamodel/metamodel.service';
import { metaMetamodelService } from '../../services/metametamodel';

jest.mock('../../services/metamodel/metamodel-api-sync.service', () => ({
  syncMetamodelToAPI: jest.fn(),
  saveMetamodelToAPI: jest.fn(),
  deleteMetamodelFromAPI: jest.fn(),
}));

beforeEach(() => {
  const coreClasses = ['EPackage', 'EClass', 'EAttribute', 'EReference'].map(name => ({ id: name, name, attributes: [], references: [] }));
  jest.spyOn(metaMetamodelService, 'getCoreEPackage').mockReturnValue({ id: 'core', classes: coreClasses } as any);
});
afterEach(() => jest.restoreAllMocks());

const behaviour = getLibrary('spatialdsl.behaviour', 1)!;
const libraryClassId = (name: string) => behaviour.classes.find(metaClass => metaClass.name === name)!.id;
const OWNER_ID = libraryClassId('BehaviourOwner');
const STATE_MACHINE_ID = libraryClassId('StateMachine');

const home = (): Metamodel => ({
  id: 'mm-home', name: 'Home', eClass: 'EPackage', uri: 'http://example.com/home', prefix: 'home', conformsTo: 'external-package',
  constraints: [],
  enums: [{ id: 'enum-words', name: 'LampWords', eClass: 'EEnum', literals: [{ name: 'on' }, { name: 'off' }] }],
  imports: [{ library: 'spatialdsl.behaviour', version: 1, settings: { guardWords: 'enum-words', note: 'kitchen' } }],
  classes: [
    {
      id: 'lamp', name: 'Lamp', eClass: 'EClass', abstract: false, superTypes: [OWNER_ID],
      attributes: [{ id: 'lamp-word', name: 'word', eClass: 'EAttribute', type: { enumId: 'enum-words' }, required: false, many: false }],
      references: [{
        id: 'lamp-fallback', name: 'fallback', eClass: 'EReference', target: STATE_MACHINE_ID, containment: false,
        cardinality: { lowerBound: 0, upperBound: 1 },
      }],
    },
    { id: 'switch', name: 'Switch', eClass: 'EClass', abstract: false, superTypes: ['lamp'], attributes: [], references: [] },
  ],
});

const parse = (xml: string): Document => {
  const document = new DOMParser().parseFromString(xml, 'text/xml');
  expect(document.querySelector('parsererror')).toBeNull();
  return document;
};
const classifierNames = (document: Document) => Array.from(document.documentElement.children)
  .filter(child => child.localName === 'eClassifiers')
  .map(child => child.getAttribute('name'));
const own = (metamodel: Metamodel) => metamodel.classes.filter(metaClass => !metaClass.importedFrom);

describe('an Ecore set of a metamodel that imports the Behaviour library', () => {
  it('writes the library as its own EPackage, refers to it across files, and imports back with the same imports', () => {
    const source = metamodelService.importMetamodel(home());

    const set = ecoreService.exportMetamodelToEcoreSet(source.id)!;

    expect(set.warnings).toEqual([]);
    expect(set.files.map(file => file.filename)).toEqual(['Home.ecore', 'behaviour-v1.ecore']);
    const [ownFile, libraryFile] = set.files;
    expect(classifierNames(parse(ownFile.xml))).toEqual(['Lamp', 'Switch', 'LampWords']);
    expect(ownFile.xml).toContain('eSuperTypes="behaviour-v1.ecore#//BehaviourOwner"');
    expect(ownFile.xml).toContain('name="fallback" eType="ecore:EClass behaviour-v1.ecore#//StateMachine"');
    expect(ownFile.xml).toContain('<eAnnotations source="spatialdsl/imports">');
    const libraryDocument = parse(libraryFile.xml);
    expect(libraryDocument.documentElement.getAttribute('nsURI')).toBe(behaviour.uri);
    expect(classifierNames(libraryDocument)).toEqual(behaviour.classes.map(metaClass => metaClass.name));

    const result = ecoreService.importEcoreSetWithReport(set.files);

    expect(result.warnings).toEqual([]);
    const imported = metamodelService.getMetamodelById(result.metamodelId!)!;
    const words = imported.enums!.find(metaEnum => metaEnum.name === 'LampWords')!;
    expect(imported.imports).toEqual([{ library: 'spatialdsl.behaviour', version: 1, settings: { guardWords: words.id, note: 'kitchen' } }]);
    expect(imported.uri).toBe('http://example.com/home');
    expect(own(imported).map(metaClass => metaClass.name)).toEqual(['Lamp', 'Switch']);
    expect(imported.classes.filter(metaClass => metaClass.importedFrom).map(metaClass => metaClass.name))
      .toEqual(behaviour.classes.map(metaClass => metaClass.name));
    const lamp = own(imported).find(metaClass => metaClass.name === 'Lamp')!;
    const lampSwitch = own(imported).find(metaClass => metaClass.name === 'Switch')!;
    expect(lamp.superTypes).toEqual([OWNER_ID]);
    expect(lamp.references).toEqual([expect.objectContaining({ name: 'fallback', target: STATE_MACHINE_ID })]);
    expect(lamp.attributes).toEqual([expect.objectContaining({ name: 'word', type: { enumId: words.id } })]);
    expect(lampSwitch.superTypes).toEqual([lamp.id]);
  });

  it('finds the library from a cross-file href alone, and reports what it cannot map', () => {
    const ecore = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="garden" nsURI="http://example.com/garden" nsPrefix="garden">
  <eClassifiers xsi:type="ecore:EClass" name="Sprinkler" eSuperTypes="behaviour-v1.ecore#//BehaviourOwner behaviour-v1.ecore#//Valve">
    <eStructuralFeatures xsi:type="ecore:EReference" name="pump" eType="ecore:EClass pumps.ecore#//Pump"/>
  </eClassifiers>
</ecore:EPackage>`;
    const library = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="Behaviour" nsURI="${behaviour.uri}" nsPrefix="behaviour">
  <eClassifiers xsi:type="ecore:EClass" name="BehaviourOwner" abstract="true"/>
  <eClassifiers xsi:type="ecore:EClass" name="Valve"/>
</ecore:EPackage>`;
    const pumps = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="pumps" nsURI="http://example.com/pumps" nsPrefix="pumps">
  <eClassifiers xsi:type="ecore:EClass" name="Pump"/>
</ecore:EPackage>`;

    const result = ecoreService.importEcoreSetWithReport([
      { filename: 'garden.ecore', xml: ecore },
      { filename: 'behaviour-v1.ecore', xml: library },
      { filename: 'pumps.ecore', xml: pumps },
    ]);

    const imported = metamodelService.getMetamodelById(result.metamodelId!)!;
    expect(imported.imports).toEqual([{ library: 'spatialdsl.behaviour', version: 1 }]);
    expect(own(imported)[0].superTypes).toEqual([OWNER_ID]);
    expect(own(imported)[0].references).toEqual([]);
    expect(result.warnings).toEqual([
      expect.objectContaining({ type: 'skipped-package', details: ['pumps.ecore'] }),
      expect.objectContaining({ type: 'library-mismatch', details: ['Valve'] }),
      expect.objectContaining({ type: 'cross-package-reference', details: ['ecore:EClass pumps.ecore#//Pump'] }),
      expect.objectContaining({ type: 'cross-package-reference', details: ['behaviour-v1.ecore#//Valve'] }),
    ]);
  });

  it('exports the Smart Home example as its own package next to the Behaviour library, and imports it back', () => {
    const smartHome = smartHomeMetamodel as unknown as Metamodel;
    const source = metamodelService.importMetamodel(smartHome);

    const set = ecoreService.exportMetamodelToEcoreSet(source.id)!;

    expect(set.warnings).toEqual([]);
    expect(set.files.map(file => file.filename)).toEqual(['Smart_Home.ecore', 'behaviour-v1.ecore']);
    const [ownFile, libraryFile] = set.files;
    expect(classifierNames(parse(ownFile.xml))).toEqual([...smartHome.classes.map(metaClass => metaClass.name), 'HomeGuards', 'HomeActions']);
    expect(ownFile.xml).toContain('name="SmartPlug" eSuperTypes="#//Device behaviour-v1.ecore#//BehaviourOwner"');
    expect(ownFile.xml).toContain('name="Thermostat" eSuperTypes="#//Device behaviour-v1.ecore#//BehaviourOwner"');
    expect(ownFile.xml).toContain('name="DeviceTransition" eSuperTypes="behaviour-v1.ecore#//Transition"');
    expect(ownFile.xml).toContain('name="DeviceNetTransition" eSuperTypes="behaviour-v1.ecore#//NetTransition"');
    expect(classifierNames(parse(libraryFile.xml))).toEqual(behaviour.classes.map(metaClass => metaClass.name));

    const result = ecoreService.importEcoreSetWithReport(set.files);

    expect(result.warnings).toEqual([]);
    const imported = metamodelService.getMetamodelById(result.metamodelId!)!;
    const enumId = (name: string) => imported.enums!.find(metaEnum => metaEnum.name === name)!.id;
    expect(imported.imports).toEqual([{
      library: 'spatialdsl.behaviour', version: 1,
      settings: {
        guardWords: enumId('HomeGuards'), actionWords: enumId('HomeActions'),
        rules: smartHome.imports![0].settings!.rules,
      },
    }]);
    expect(own(imported).map(metaClass => metaClass.name)).toEqual(smartHome.classes.map(metaClass => metaClass.name));
    expect(own(imported).find(metaClass => metaClass.name === 'SmartPlug')!.superTypes).toContain(OWNER_ID);
  });

  it('downloads the set as a ZIP that the import reads back', async () => {
    const source = metamodelService.importMetamodel({ ...home(), id: 'mm-home-zip' });
    let blob: Blob | undefined;
    (URL as any).createObjectURL = jest.fn((value: Blob) => { blob = value; return 'blob:ecore'; });
    (URL as any).revokeObjectURL = jest.fn();
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    expect(await ecoreService.downloadAsEcore(source.id)).toBe(true);

    const data = await new Promise<ArrayBuffer>(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.readAsArrayBuffer(blob!);
    });
    const files = await ecoreService.ecoreFilesFromZip(data);
    expect(files.map(file => file.filename).sort()).toEqual(['Home.ecore', 'behaviour-v1.ecore']);
    expect(Object.keys((await JSZip.loadAsync(data)).files)).toHaveLength(2);
  });
});
