import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { CodeGenerationTemplate, Metamodel, Model } from '../../../../shared/types';
import { codeGenerationEngine } from '../../services/pipeline/code-generation.engine';

const repoRoot = path.resolve(__dirname, '../../../..');
const readJson = (relativePath: string): any => JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));
const sampleDir = path.join(repoRoot, 'examples/unity-warehouse/Assets/StreamingAssets');
const sha256 = (text: string) => crypto.createHash('sha256').update(text).digest('hex');

describe('Unity warehouse sample data', () => {
  it('is the layout and authored snapshot of the current Smart Warehouse starter generation', async () => {
    const project = readJson('examples/codegen-projects/smart-warehouse-omniverse-project.json');
    const files = await codeGenerationEngine.generate(
      readJson('frontend/src/examples/data/smart-warehouse-model.json') as Model,
      readJson('frontend/src/examples/data/smart-warehouse-metamodel.json') as Metamodel,
      project.templates as CodeGenerationTemplate[],
      { assets: project.assets },
    );
    const generated = new Map(files.map(file => [file.filename, file.content]));
    const layout = fs.readFileSync(path.join(sampleDir, 'warehouse_layout.json'), 'utf8');
    const [header] = fs.readFileSync(path.join(sampleDir, 'authored.jsonl'), 'utf8').split('\n').map(line => JSON.parse(line || '{}'));

    expect(layout).toBe(generated.get('warehouse_layout.json'));
    expect(Object.entries(header.bundleFiles)).toEqual(Object.keys(header.bundleFiles).map(name => [name, sha256(generated.get(name)!)]));
  });
});
