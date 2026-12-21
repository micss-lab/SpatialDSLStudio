import fs from 'fs';
import path from 'path';
import * as sharedLibraries from '../../../../shared/libraries';
import { Metamodel } from '../../../../shared/types';

// The frontend cannot import shared/, so the library folder is mirrored. The
// JSON files are identical, and index.ts is identical below its import block.
// Frontend files are loaded at run time: the backend image has no frontend/ folder.
const repoRoot = path.resolve(__dirname, '../../../..');
const sharedDir = path.join(repoRoot, 'shared/libraries');
const frontendDir = path.join(repoRoot, 'frontend/src/services/libraries');
const frontendLibraries: typeof sharedLibraries = jest.requireActual(path.join(frontendDir, 'index'));

const filesOf = (directory: string): string[] => fs.readdirSync(directory).sort();
const bodyOf = (file: string): string => {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  return lines.slice(lines.findIndex(line => !line.startsWith('import '))).join('\n');
};

describe('parity between shared/libraries and the frontend mirror', () => {
  it('mirrors the same files', () => {
    expect(filesOf(frontendDir)).toEqual(filesOf(sharedDir));
    expect(filesOf(sharedDir)).toEqual(expect.arrayContaining(['index.ts', 'behaviour-v1.json']));
  });

  it.each(filesOf(sharedDir).filter(name => name.endsWith('.json')))('keeps %s identical', name => {
    expect(fs.readFileSync(path.join(frontendDir, name), 'utf8')).toBe(fs.readFileSync(path.join(sharedDir, name), 'utf8'));
  });

  it('keeps index.ts identical below the import block', () => {
    expect(bodyOf(path.join(frontendDir, 'index.ts'))).toBe(bodyOf(path.join(sharedDir, 'index.ts')));
  });

  it('exports the same functions, with the same results', () => {
    expect(Object.keys(frontendLibraries).sort()).toEqual(Object.keys(sharedLibraries).sort());
    const metamodel: Metamodel = {
      id: 'fleet', name: 'Fleet', eClass: 'EPackage', uri: 'urn:fleet', prefix: 'fleet', conformsTo: 'ecore',
      classes: [{
        id: 'robot', name: 'Robot', eClass: 'EClass', abstract: false, superTypes: ['b0000000-0000-4000-8000-000000000001'],
        attributes: [], references: [],
      }],
      imports: [{ library: 'spatialdsl.behaviour', version: 1 }],
    };
    const merged = sharedLibraries.withImports(metamodel);
    expect(frontendLibraries.withImports(metamodel)).toEqual(merged);
    expect(frontendLibraries.withoutImports(merged)).toEqual(sharedLibraries.withoutImports(merged));
    expect(frontendLibraries.listLibraries()).toEqual(sharedLibraries.listLibraries());
    expect(frontendLibraries.validateImports([{ library: 'x', version: 1 }, 7]))
      .toEqual(sharedLibraries.validateImports([{ library: 'x', version: 1 }, 7]));
    const models = [{ name: 'Yard', elements: [{ modelElementId: 'b0000000-0000-4000-8000-000000000003' }] }];
    expect(frontendLibraries.libraryUsages(merged, metamodel.imports![0], models))
      .toEqual(sharedLibraries.libraryUsages(merged, metamodel.imports![0], models));
    expect(frontendLibraries.ecoreClassifierHref(merged, 'b0000000-0000-4000-8000-000000000001'))
      .toBe(sharedLibraries.ecoreClassifierHref(merged, 'b0000000-0000-4000-8000-000000000001'));
    expect(frontendLibraries.importsAnnotationDetails(merged)).toEqual(sharedLibraries.importsAnnotationDetails(merged));
  });
});
