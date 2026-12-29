import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { MAX_OWN_FILE_BYTES, MAX_OWN_FILES, OwnFile, outputClash, ownFilesProblem, textBytes } from '../../../../shared/own-files';
import { CodeGenerationTemplate } from '../../../../shared/types';
import { codeGenerationEngine } from '../../services/pipeline/code-generation.engine';

const root = path.resolve(__dirname, '../../../..');
const file = (name: string, content = 'x'): OwnFile => ({ path: name, content });
const template = (outputPattern: string, templateContent: string): CodeGenerationTemplate => ({
  id: outputPattern, name: outputPattern, language: 'java', templateContent, targetMetamodelId: 'mm', outputPattern,
});
const metamodel: any = { id: 'mm', name: 'Lamps', classes: [{ id: 'lamp', name: 'Lamp', superTypes: [], attributes: [], references: [] }], enums: [] };
const model: any = { id: 'm', name: 'Hall', conformsTo: 'mm', elements: [{ id: 'one', modelElementId: 'lamp', style: { name: 'One' }, references: {} }] };

describe('the files of a user', () => {
  it('accepts text files in folders', () => {
    expect(ownFilesProblem([])).toBeUndefined();
    expect(ownFilesProblem([file('brain.py', ''), file('lib/Größe é.java', '{{name}} 😀'), file('lib/b.txt'), file('.config')])).toBeUndefined();
  });

  it.each([
    ['../brain.py', 'not a possible'], ['/etc/x', 'not a possible'], ['a\\b', 'not a possible'], ['C:x', 'not a possible'], ['a//b', 'not a possible'],
    ['a/./b', 'not a possible'], [' ', 'Give the file a name'], ['a /b', 'not a possible'], ['a\nb', 'not a possible'],
  ])('refuses the name %j', (name, problem) => {
    expect(ownFilesProblem([file(name)])).toContain(problem);
  });

  it('refuses names that cannot be together, files that are not text, and too much', () => {
    expect(ownFilesProblem([file('A.py'), file('a.py')])).toBe('"a.py" and "A.py" cannot be in the same folder.');
    expect(ownFilesProblem([file('lib'), file('lib/a.py')])).toContain('cannot be in the same folder');
    expect(ownFilesProblem([file('a.png', 'a\u0000b')])).toBe('"a.png" is not a text file.');
    expect(ownFilesProblem([file('a.txt', 'é'.repeat(MAX_OWN_FILE_BYTES / 2 + 1))])).toBe('"a.txt" is larger than 1 MB.');
    expect(ownFilesProblem(Array.from({ length: 6 }, (_, i) => file(`${i}.txt`, 'x'.repeat(MAX_OWN_FILE_BYTES))))).toBe('Your files are larger than 5 MB together.');
    expect(ownFilesProblem(Array.from({ length: MAX_OWN_FILES + 1 }, (_, i) => file(`${i}.txt`)))).toContain('200 files');
    expect(ownFilesProblem({})).toBeDefined();
    expect(ownFilesProblem([{ path: 'a' }])).toBeDefined();
  });

  it('counts the bytes of a text', () => {
    ['', 'abc', 'é', '漢字', '😀 a'].forEach(text => expect(textBytes(text)).toBe(Buffer.byteLength(text)));
  });

  it('is the same code in the frontend', () => {
    const read = (name: string) => fs.readFileSync(path.join(root, name), 'utf8');
    expect(read('frontend/src/services/codegeneration/own-files.ts')).toBe(read('shared/own-files.ts'));
  });
});

describe('generation with the files of a user', () => {
  it('copies them byte for byte and marks them', async () => {
    const content = `print(f'{{"id": "{owner}"}}', "{{{{raw}}}}", "{{/if}}")\r\n`;
    const files = await codeGenerationEngine.generate(model, metamodel, [template('a.txt', '{{model.name}}')], { ownFiles: [file('lib/mine.py', content)] });
    expect(files.map(({ filename, content: text, own }) => [filename, text, own])).toEqual([['a.txt', 'Hall', undefined], ['lib/mine.py', content, true]]);
  });

  it('does not replace a generated file', async () => {
    const message = 'My files has "main.JAVA", but Studio also generates "Main.java". Rename one of them.';
    expect(outputClash([file('main.JAVA')], ['Main.java'])).toBe(message);
    await expect(codeGenerationEngine.generate(model, metamodel, [template('Main.java', 'x')], { ownFiles: [file('main.JAVA')] })).rejects.toThrow(message);
  });

  // macOS has a javac that only says that there is no Java.
  const hasJava = spawnSync('javac', ['-version']).status === 0;
  (hasJava ? it : it.skip)('lets a Java program of the user use a generated class', async () => {
    const files = await codeGenerationEngine.generate(model, metamodel, [
      template('Lamps.java', 'class Lamps { static final String[] NAMES = { {{#each elements}}"{{name}}"{{#unless @last}}, {{/unless}}{{/each}} }; }\n'),
    ], { ownFiles: [file('Main.java', 'public class Main { public static void main(String[] a) { System.out.print("lamp " + Lamps.NAMES[0]); } }\n')] });
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'own-files-'));
    try {
      files.forEach(({ filename, content }) => fs.writeFileSync(path.join(folder, filename), content));
      const run = spawnSync('bash', ['-c', 'javac *.java && java Main'], { cwd: folder, encoding: 'utf8' });
      expect([run.stdout, run.stderr]).toEqual(['lamp One', '']);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  }, 60000);
});
