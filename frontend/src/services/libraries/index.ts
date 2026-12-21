import { LibraryMetamodel, LibraryRef, MetaClass, MetaEnum, Metamodel, MetamodelImport } from '../../models/types';
import { spatialRuleClassIds } from '../spatial/spatial-rules';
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

/** The library that Studio has under a namespace URI, for example the nsURI of an Ecore package. */
export function getLibraryByUri(uri: string): LibraryMetamodel | undefined {
  return LIBRARIES.find(candidate => candidate.uri === uri);
}

/** A library name and version as people read it, for example "Behaviour v1". */
export function libraryLabel(ref: LibraryRef): string {
  const library = getLibrary(ref.library, ref.version);
  return `${library ? library.name : ref.library} v${ref.version}`;
}

/** A model as `libraryUsages` reads it. */
export interface LibraryUsageModel {
  name?: string;
  elements?: Array<{ modelElementId?: string }>;
}

const distinct = (values: string[]): string[] => values.filter((value, index) => values.indexOf(value) === index);

/**
 * Why a metamodel must keep its import of a library: one reason for each own
 * class, reference, attribute or spatial rule that uses a class or enum of the
 * library, and for each model with elements of library classes. Empty when
 * nothing uses the library.
 */
export function libraryUsages(
  metamodel: ImportingMetamodel & Partial<Pick<Metamodel, 'spatialRules'>>,
  ref: LibraryRef,
  models: LibraryUsageModel[] = [],
): string[] {
  const library = getLibrary(ref.library, ref.version);
  if (!library) return [];
  const classNames: Record<string, string> = {};
  library.classes.forEach(metaClass => { classNames[metaClass.id] = metaClass.name; });
  const enumNames: Record<string, string> = {};
  library.enums.forEach(metaEnum => { enumNames[metaEnum.id] = metaEnum.name; });

  const reasons: string[] = [];
  const own = withoutImports(metamodel);
  (Array.isArray(own.classes) ? own.classes : []).forEach(metaClass => {
    (metaClass.superTypes || []).filter(id => classNames[id]).forEach(id => {
      reasons.push(`${metaClass.name} extends ${classNames[id]}`);
    });
    (metaClass.references || []).filter(reference => classNames[reference.target]).forEach(reference => {
      reasons.push(`${metaClass.name}.${reference.name} refers to ${classNames[reference.target]}`);
    });
    (metaClass.attributes || []).forEach(attribute => {
      const type = attribute.type;
      if (typeof type === 'object' && type !== null && enumNames[type.enumId]) {
        reasons.push(`${metaClass.name}.${attribute.name} uses the enumeration ${enumNames[type.enumId]}`);
      }
    });
  });
  (Array.isArray(metamodel.spatialRules) ? metamodel.spatialRules : []).forEach(rule => {
    const used = spatialRuleClassIds(rule).filter(id => classNames[id]);
    if (used.length > 0) {
      reasons.push(`The spatial rule ${rule.name} uses ${distinct(used.map(id => classNames[id])).join(', ')}`);
    }
  });
  models.forEach(model => {
    const used = (Array.isArray(model.elements) ? model.elements : [])
      .map(element => (element && typeof element.modelElementId === 'string' ? classNames[element.modelElementId] : undefined))
      .filter((name): name is string => name !== undefined);
    if (used.length > 0) {
      reasons.push(`The model ${model.name || 'without a name'} has ${used.length} element(s) of ${distinct(used).join(', ')}`);
    }
  });
  return reasons;
}

/** The file name of a library's package in an Ecore set, for example `behaviour-v1.ecore`. */
export function libraryEcoreFileName(library: LibraryRef & Pick<LibraryMetamodel, 'prefix'>): string {
  return `${library.prefix}-v${library.version}.ecore`;
}

/**
 * How a file of the metamodel's own Ecore package refers to a class or enum:
 * `#//Name` for its own, and `behaviour-v1.ecore#//Name` for one of an
 * imported library, the relative reference across files that EMF writes.
 * Undefined for an ID that the metamodel does not have.
 */
export function ecoreClassifierHref(metamodel: ImportingMetamodel, elementId: string): string | undefined {
  const library = importedLibraryOf(metamodel, elementId);
  if (library) {
    const element = [...library.classes, ...library.enums].find(candidate => candidate.id === elementId);
    return element && `${libraryEcoreFileName(library)}#//${element.name}`;
  }
  const own = withoutImports(metamodel);
  const ownElements: Array<MetaClass | MetaEnum> = [
    ...(Array.isArray(own.classes) ? own.classes : []),
    ...(Array.isArray(own.enums) ? own.enums : []),
  ];
  const element = ownElements.find(candidate => candidate.id === elementId);
  return element && `#//${element.name}`;
}

/**
 * The EPackage annotation of an Ecore set that keeps the version and the
 * settings of each import, which Ecore has no place for.
 */
export const IMPORTS_ANNOTATION_SOURCE = 'spatialdsl/imports';

/** One detail of an Ecore annotation. */
export interface AnnotationDetail {
  key: string;
  value: string;
}

const enumSettingKeys = (ref: LibraryRef): string[] => (
  (getLibrary(ref.library, ref.version)?.settings || []).filter(setting => setting.kind === 'enum').map(setting => setting.key)
);

/**
 * The details of the imports annotation: one for each import, keyed by library
 * name, whose value is a JSON object with the version and the settings. An
 * enumeration setting gives the enumeration name, because IDs change on import.
 */
export function importsAnnotationDetails(metamodel: ImportingMetamodel): AnnotationDetail[] {
  const own = withoutImports(metamodel);
  const enums = Array.isArray(own.enums) ? own.enums : [];
  return importsOf(metamodel).map(entry => {
    const enumKeys = enumSettingKeys(entry);
    const settings: Record<string, string> = {};
    Object.entries(entry.settings || {}).forEach(([key, value]) => {
      settings[key] = enumKeys.includes(key) ? (enums.find(metaEnum => metaEnum.id === value)?.name ?? value) : value;
    });
    return {
      key: entry.library,
      value: JSON.stringify({ version: entry.version, ...(entry.settings && { settings }) }),
    };
  });
}

/**
 * The imports that the details of an imports annotation give, with each
 * enumeration setting resolved against `enums`, the metamodel's own enums.
 * `problems` gets one message for each detail or setting that Studio cannot use.
 */
export function importsFromAnnotationDetails(details: AnnotationDetail[], enums: MetaEnum[], problems: string[]): MetamodelImport[] {
  const imports: MetamodelImport[] = [];
  details.forEach(({ key, value }) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      problems.push(`The import of ${key} is not valid JSON`);
      return;
    }
    const version = isRecord(parsed) ? parsed.version : undefined;
    if (typeof version !== 'number' || !getLibrary(key, version)) {
      problems.push(`Studio does not have library ${key} version ${String(version)}`);
      return;
    }
    const entry: MetamodelImport = { library: key, version };
    const rawSettings = isRecord(parsed) && isRecord(parsed.settings) ? parsed.settings : undefined;
    if (rawSettings) {
      const enumKeys = enumSettingKeys(entry);
      const settings: Record<string, string> = {};
      Object.entries(rawSettings).forEach(([name, raw]) => {
        if (typeof raw !== 'string') {
          problems.push(`The setting ${name} of ${key} is not text`);
          return;
        }
        if (!enumKeys.includes(name)) {
          settings[name] = raw;
          return;
        }
        const metaEnum = enums.find(candidate => candidate.name === raw);
        if (metaEnum) settings[name] = metaEnum.id;
        else problems.push(`The setting ${name} of ${key} names the enumeration ${raw}, which the metamodel does not have`);
      });
      entry.settings = settings;
    }
    imports.push(entry);
  });
  return imports;
}
