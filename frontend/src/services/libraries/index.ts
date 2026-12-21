import { LibraryMetamodel, LibraryRef, MetaClass, MetaEnum, Metamodel, MetamodelImport } from '../../models/types';
import behaviourV1 from './behaviour-v1.json';

// Mirrored by shared/libraries/ (backend) and frontend/src/services/libraries/.
// Keep the JSON files identical, and this file identical below the import
// block; a backend parity test enforces it.

/**
 * Library metamodels are built into Studio, read-only and versioned. A
 * metamodel imports a library by name and version. Studio stores only the
 * metamodel's own classes and enums, and adds copies of the library classes
 * and enums each time it loads the metamodel.
 */

/** The part of a metamodel that imports touch. */
export type ImportingMetamodel = Pick<Metamodel, 'classes'> & Partial<Pick<Metamodel, 'enums' | 'imports'>>;

const isRecord = (value: unknown): value is Record<string, unknown> => (
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
);

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    Object.values(value as Record<string, unknown>).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

const LIBRARIES: LibraryMetamodel[] = [behaviourV1 as LibraryMetamodel].map(deepFreeze);

/** Every library metamodel built into Studio. Do not change the returned objects. */
export function listLibraries(): LibraryMetamodel[] {
  return LIBRARIES.slice();
}

/** One library metamodel by name and version. Do not change the returned object. */
export function getLibrary(library: string, version: number): LibraryMetamodel | undefined {
  return LIBRARIES.find(candidate => candidate.library === library && candidate.version === version);
}

const isImport = (value: unknown): value is MetamodelImport => (
  isRecord(value) && typeof value.library === 'string' && value.library.length > 0 && Number.isInteger(value.version)
);

/** The well-formed imports of a metamodel, each with only its library, version and settings. */
export function importsOf(metamodel: { imports?: unknown }): MetamodelImport[] {
  if (!Array.isArray(metamodel.imports)) return [];
  return metamodel.imports.filter(isImport).map(({ library, version, settings }) => ({
    library,
    version,
    ...(settings !== undefined && { settings }),
  }));
}

/** The libraries that a metamodel imports and that Studio has. */
export function importedLibraries(metamodel: { imports?: unknown }): LibraryMetamodel[] {
  return importsOf(metamodel)
    .map(entry => getLibrary(entry.library, entry.version))
    .filter((library): library is LibraryMetamodel => library !== undefined);
}

/** The library, among those the metamodel imports, that a class or enum ID comes from. */
export function importedLibraryOf(metamodel: { imports?: unknown }, elementId: string): LibraryMetamodel | undefined {
  return importedLibraries(metamodel).find(library => (
    library.classes.some(metaClass => metaClass.id === elementId)
    || library.enums.some(metaEnum => metaEnum.id === elementId)
  ));
}

/** Problems with a metamodel's `imports` value, one message for each. */
export function validateImports(imports: unknown, path = 'imports'): string[] {
  if (imports === undefined) return [];
  if (!Array.isArray(imports)) return [`${path} must be a list`];
  const errors: string[] = [];
  const seen: Record<string, boolean> = {};
  imports.forEach((entry, index) => {
    const at = `${path}[${index}]`;
    if (!isImport(entry)) {
      errors.push(`${at} must give a library name and a whole-number version`);
      return;
    }
    if (!getLibrary(entry.library, entry.version)) {
      errors.push(`${at} names library ${entry.library} version ${entry.version}, which Studio does not have`);
    }
    if (seen[entry.library]) errors.push(`${at} imports library ${entry.library} a second time`);
    seen[entry.library] = true;
    const { settings } = entry as { settings?: unknown };
    if (settings !== undefined && !(isRecord(settings) && Object.values(settings).every(value => typeof value === 'string'))) {
      errors.push(`${at}.settings must give a text value for each name`);
    }
  });
  return errors;
}

/**
 * The metamodel with only its own classes and enums: without each one that is
 * marked `importedFrom` or whose ID belongs to a library that it imports.
 * Gives the same object back when there is nothing to remove.
 */
export function withoutImports<T extends ImportingMetamodel>(metamodel: T): T {
  const libraryIds: Record<string, boolean> = {};
  importedLibraries(metamodel).forEach(library => {
    [...library.classes, ...library.enums].forEach(element => { libraryIds[element.id] = true; });
  });
  const isOwn = (element: unknown): boolean => !(
    isRecord(element) && (Boolean(element.importedFrom) || (typeof element.id === 'string' && libraryIds[element.id]))
  );
  const classes = Array.isArray(metamodel.classes) ? metamodel.classes : [];
  const enums = Array.isArray(metamodel.enums) ? metamodel.enums : [];
  if (classes.every(isOwn) && enums.every(isOwn)) return metamodel;
  return {
    ...metamodel,
    classes: classes.filter(isOwn),
    ...(Array.isArray(metamodel.enums) && { enums: enums.filter(isOwn) }),
  };
}

const importedCopy = <E extends MetaClass | MetaEnum>(element: E, library: LibraryRef): E => ({
  ...JSON.parse(JSON.stringify(element)),
  importedFrom: { library: library.library, version: library.version },
});

/**
 * The metamodel as Studio uses it: its own classes and enums, then a copy of
 * the classes and enums of each library that it imports, marked
 * `importedFrom`. Imports of a library that Studio does not have add nothing;
 * `validateImports` reports them. Gives the same object back for a metamodel
 * without imports.
 */
export function withImports<T extends ImportingMetamodel>(metamodel: T): T {
  const own = withoutImports(metamodel);
  const libraries = importedLibraries(metamodel);
  if (libraries.length === 0) return own;
  return {
    ...own,
    classes: [
      ...(Array.isArray(own.classes) ? own.classes : []),
      ...libraries.flatMap(library => library.classes.map(metaClass => importedCopy(metaClass, library))),
    ],
    enums: [
      ...(Array.isArray(own.enums) ? own.enums : []),
      ...libraries.flatMap(library => library.enums.map(metaEnum => importedCopy(metaEnum, library))),
    ],
  };
}
