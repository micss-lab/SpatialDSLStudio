import { codeGenerationEngine } from '../../services/pipeline/code-generation.engine';
import { modelData } from '../../../../shared/model-data';
import { Metamodel, Model } from '../../../../shared/types';

const attribute = (name: string) => ({ id: `a-${name}`, name, eClass: 'EAttribute', type: 'number', many: false });
const reference = (name: string, target: string, upperBound: 1 | '*') => ({ id: `r-${name}`, name, eClass: 'EReference', target, cardinality: { lowerBound: 0, upperBound } });
const metamodel = {
  id: 'boats', name: 'Boats', classes: [
    { id: 'thing', name: 'Thing', placement: '3d', superTypes: [], attributes: [attribute('Weight')], references: [reference('next to', 'thing', '*')] },
    { id: 'boat', name: 'Boat', superTypes: ['thing'], attributes: [attribute('Seats')], references: [reference('berth', 'berth', 1)] },
    { id: 'berth', name: 'Berth', superTypes: ['thing'], attributes: [], references: [] },
  ],
} as unknown as Metamodel;
const model = {
  id: 'm', name: 'Harbour', metamodelId: 'boats', conformsTo: 'boats', elements: [
    {
      id: 'b1', modelElementId: 'boat', style: { name: 'Anna', Seats: '4', Weight: 7, color: 'red' }, references: { berth: 'p1', 'next to': ['b2'], other: 'x' },
      placement: { position: { x: 1500, y: -2000, z: 100 }, size: { extentXMm: 6000, extentYMm: 2500, extentZMm: 1200 }, rotationZ: 90 },
    },
    { id: 'b2', modelElementId: 'boat', style: {}, references: {} },
    { id: 'p1', modelElementId: 'berth', style: { name: 'Berth 1', Weight: 0 }, references: {} },
  ],
} as unknown as Model;

describe('the elements of a model as data', () => {
  it('has the names of the language, all inherited features and metres, and leaves out what the language does not have', () => {
    expect(modelData(model.elements, metamodel)).toEqual([
      {
        id: 'b1', name: 'Anna', class: 'Boat', superClasses: ['Thing'], attributes: { Seats: 4, Weight: 7 }, links: { berth: 'p1', 'next to': ['b2'] },
        position: [1.5, -2, 0.1], size: [6, 2.5, 1.2], yaw: 90,
      },
      { id: 'b2', name: 'b2', class: 'Boat', superClasses: ['Thing'], attributes: {}, links: {}, position: null, size: null, yaw: null },
      { id: 'p1', name: 'Berth 1', class: 'Berth', superClasses: ['Thing'], attributes: { Weight: 0 }, links: {}, position: null, size: null, yaw: null },
    ]);
  });

  it('is in the templates as modelElements', async () => {
    const [file] = await codeGenerationEngine.generate(model, metamodel, [{
      id: 't', name: 'List', language: 'text', targetMetamodelId: 'boats', outputPattern: 'list.txt',
      templateContent: '{{#each modelElements}}{{name}}:{{class}}:{{attributes.Weight}} {{/each}}',
    }] as any);
    expect(file.content).toBe('Anna:Boat:7 b2:Boat: Berth 1:Berth:0 ');
  });
});
