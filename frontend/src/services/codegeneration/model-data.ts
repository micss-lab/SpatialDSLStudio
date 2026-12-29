import { Metamodel, ModelElement } from '../../models/types';
import { attributeValue } from '../behaviour/rules';
import { elementPlacement, placementLookup } from '../spatial';

// Mirrored by shared/model-data.ts (backend) and
// frontend/src/services/codegeneration/model-data.ts. Keep both copies identical
// below the import block; a parity test enforces it.

/** An element of a model as plain data for generated code: names of the language, and metres. */
export interface ElementData {
  id: string;
  name: string;
  class: string;
  /** The names of the classes that its class extends. */
  superClasses: string[];
  /** The attributes that have a value. */
  attributes: Record<string, unknown>;
  /** The ID of the linked element, or a list of IDs if the reference can have more than one. */
  links: Record<string, string | string[]>;
  /** X, Y and Z of the middle of its base. Null for an element without a place. */
  position: number[] | null;
  /** The size along its own X, Y and Z axes. */
  size: number[] | null;
  /** Degrees around the vertical axis. */
  yaw: number | null;
}

const metres = (mm: number): number => mm / 1000;

export function modelData(elements: ModelElement[], metamodel: Metamodel): ElementData[] {
  const classById = new Map(metamodel.classes.map(metaClass => [metaClass.id, metaClass]));
  const placementOf = placementLookup(metamodel);
  return elements.map(element => {
    const line = [element.modelElementId];
    for (let i = 0; i < line.length; i += 1) {
      (classById.get(line[i])?.superTypes || []).forEach(id => { if (line.indexOf(id) < 0) line.push(id); });
    }
    const classes = line.map(id => classById.get(id)).filter((metaClass): metaClass is Metamodel['classes'][number] => metaClass !== undefined);
    const style: Record<string, unknown> = element.style || {};
    const references: Record<string, unknown> = element.references || {};
    const attributes: ElementData['attributes'] = {};
    const links: ElementData['links'] = {};
    classes.forEach(metaClass => {
      (metaClass.attributes || []).forEach(({ name }) => {
        const value = attributeValue(metamodel, element.modelElementId, name, style[name]);
        if (value !== undefined) attributes[name] = value;
      });
      (metaClass.references || []).forEach(({ name }) => {
        const value = references[name];
        if (Array.isArray(value)) links[name] = value.map(String);
        else if (typeof value === 'string' && value) links[name] = value;
      });
    });
    const { position, size, rotationZ } = elementPlacement(element, placementOf(element.modelElementId));
    return {
      id: element.id,
      name: String(style.name || element.id),
      class: classes[0]?.name || element.modelElementId,
      superClasses: classes.slice(1).map(metaClass => metaClass.name),
      attributes,
      links,
      position: position ? [position.x, position.y, position.z].map(metres) : null,
      size: size ? [size.extentXMm, size.extentYMm, size.extentZMm].map(metres) : null,
      yaw: position ? rotationZ || 0 : null,
    };
  });
}
