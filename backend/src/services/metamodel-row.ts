import { Constraint, MetaClass, MetaEnum, Metamodel, SpatialRule } from '../../../shared/types';
import { importsOf, withImports } from '../../../shared/libraries';

const asArray = <T>(value: unknown): T[] => (Array.isArray(value) ? value as T[] : []);

/**
 * A stored metamodel row as every server consumer reads it: its own classes
 * and enums, then those of each library that it imports.
 */
export function metamodelFromRow(row: any): Metamodel {
  return withImports({
    id: row.id,
    projectId: row.projectId || undefined,
    name: row.name,
    description: row.description || undefined,
    eClass: row.eClass || '',
    uri: row.uri,
    prefix: row.prefix,
    classes: asArray<MetaClass>(row.classes),
    enums: asArray<MetaEnum>(row.enums),
    constraints: asArray<Constraint>(row.constraints),
    spatialRules: asArray<SpatialRule>(row.spatialRules),
    imports: importsOf(row),
    conformsTo: row.conformsToId,
  });
}
