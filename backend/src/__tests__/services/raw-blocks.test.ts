import fs from 'fs';
import path from 'path';
import { Metamodel, Model } from '../../../../shared/types';
import { isInRawBlock, takeRawBlocks } from '../../../../shared/raw-blocks';
import { codeGenerationEngine } from '../../services/pipeline/code-generation.engine';

const root = path.resolve(__dirname, '../../../..');
const metamodel = { id: 'mm', name: 'L', classes: [], enums: [] } as unknown as Metamodel;
const model = { id: 'm', name: 'M', conformsTo: 'mm', elements: [], connections: [] } as unknown as Model;
const render = async (templateContent: string): Promise<string> => (
  (await codeGenerationEngine.generate(model, metamodel, [
    { id: 't', name: 't', language: 'python', targetMetamodelId: 'mm', outputPattern: 'out.py', templateContent },
  ]))[0].content
);

const USER_CODE = [
  `print(f'{{"device": "{owner.id}"}}', f"{{{owner.id}}}", f"{{{{{x}}}}}", "{{{{", "}}}}")`,
  '{{#each x}} {{! no comment }} \\{{name}} \\\\ $& $1 \'"é漢',
  '\r\n\t  trailing  ', '', '{{{{/other}}}}', '',
].join('\n');

describe('raw blocks', () => {
  it('keeps code byte for byte, and reads the template around it', async () => {
    expect(await render(`# {{model.name}}\n{{{{raw}}}}\n${USER_CODE}{{{{/raw}}}}\n# {{model.name}}\n`)).toBe(`# M\n${USER_CODE}# M\n`);
    expect(await render('a {{{{raw}}}}{{b}}{{{{/raw}}}}\n{{{{raw}}}}{{{{/raw}}}}\nc {{{{raw}}}}{{d}}{{{{/raw}}}}')).toBe('a {{b}}\nc {{d}}');
  });

  it('tells which part of a template is raw', () => {
    const template = '{{a}}{{{{raw}}}}{{b}}{{{{/raw}}}}{{c}}';
    expect(['{{a}}', '{{b}}', '{{c}}'].map(part => isInRawBlock(template, template.indexOf(part)))).toEqual([false, true, false]);
    expect(takeRawBlocks('{{a}}')).toEqual({ source: '{{a}}', data: {} });
  });

  it('has the same code in the browser', () => {
    expect(fs.readFileSync(path.join(root, 'frontend/src/services/codegeneration/raw-blocks.ts'), 'utf8'))
      .toBe(fs.readFileSync(path.join(root, 'shared/raw-blocks.ts'), 'utf8'));
  });
});
