import fs from 'fs';
import path from 'path';
import { usdNameWarnings } from '../../services/codegeneration/packaging/usd-names';

const assetRoot = path.resolve(process.cwd(), '..', 'examples', 'omniverse-assets');
const usdFiles = (folder: string): string[] => fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
  const file = path.join(folder, entry.name);
  return entry.isDirectory() ? usdFiles(file) : entry.name.endsWith('.usda') ? [file] : [];
});

describe('the physics names in USD text', () => {
  it('reports a name that a simulator ignores, with the name to use', () => {
    const text = [
      'rel physics:material:binding = </World/Floor>',
      '    float physics:drive:angular:maxForce = 1',
      '    float physics:drive:angular:maxForce = 1',
      'float physics:weight = 3',
    ].join('\n');
    expect(usdNameWarnings('scene.usda', text)).toEqual([
      'scene.usda, line 1: USD has no physics property "physics:material:binding", so a simulator ignores it. Use "material:binding:physics".',
      'scene.usda, line 2 and 1 more: USD has no physics property "physics:drive:angular:maxForce", so a simulator ignores it. Use "drive:angular:physics:maxForce".',
      'scene.usda, line 4: USD has no physics property "physics:weight", so a simulator ignores it.',
    ]);
  });

  it('accepts the names of USD, custom properties and other namespaces', () => {
    const text = [
      'prepend rel material:binding:physics = </World/Floor>',
      'rel material:binding = </World/Paint>',
      'uniform token drive:angular:physics:type = "force"',
      'float limit:rotX:physics:high = 30',
      'point3f physics:localPos0 = (0, 0, 0)',
      'custom float physics:myOwn = 1',
      'double3 xformOp:translate = (0, 0, 0)',
      'uniform token physxMaterial:frictionCombineMode = "min"',
    ].join('\n');
    expect(usdNameWarnings('scene.usda', text)).toEqual([]);
  });

  it('finds no unknown name in the scene files of this repository', () => {
    const files = usdFiles(assetRoot);
    expect(files.length).toBeGreaterThan(10);
    expect(files.flatMap(file => usdNameWarnings(path.relative(assetRoot, file), fs.readFileSync(file, 'utf8')))).toEqual([]);
  });
});
