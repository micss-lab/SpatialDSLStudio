import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import JSZip from 'jszip';
import {
  defaultRunValues, findRunNotebook, prepareRunNotebook, readRunNotebook, runValueProblem,
} from '../../../../shared/run-notebook';

const root = path.resolve(__dirname, '../../../..');
const read = (file: string): string => fs.readFileSync(path.join(root, file), 'utf8');
const folders = { input: '/in', results: '/out' };
const cell = (source: string, tags?: string[]) => ({ cell_type: 'code', metadata: tags ? { tags } : {}, outputs: ['old'], source: [source] });
const notebook = (metadata: unknown, cells = [cell('SPEED = 1', ['parameters']), cell('print(SPEED)')]) => JSON.stringify({ cells, metadata, nbformat: 4, nbformat_minor: 5 });

describe('run notebook', () => {
  const settings = [
    { name: 'OK', type: 'consent', label: 'I agree', url: 'https://example.org/license' },
    { name: 'SPEED', type: 'number', default: 2, min: 1, max: 5 },
    { name: 'NAME', type: 'text', default: 'a "b"' },
    { name: 'PLAN', type: 'choice', options: [{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }] },
    { name: 'MODES', type: 'choices', default: ['x'], options: [{ value: 'x', label: 'X' }] },
  ];

  it('reads the settings and the machine of the notebook', () => {
    const content = notebook({ spatialdsl: { settings, timeoutMinutes: 9999 }, kaggle: { isGpuEnabled: true, accelerator: 'nvidiaTeslaT4', isInternetEnabled: true } });
    const result = readRunNotebook('run.ipynb', content);

    expect(result).toMatchObject({ timeoutMinutes: 540, gpu: true, accelerator: 'nvidiaTeslaT4', internet: true });
    expect(result.settings[1].label).toBe('SPEED');
    expect(defaultRunValues(result.settings)).toEqual({ OK: false, SPEED: 2, NAME: 'a "b"', PLAN: 'x', MODES: ['x'] });
  });

  it('runs any notebook, also one that says nothing to Studio', () => {
    const files = [{ filename: 'Main.java', content: 'class Main {}' }, { filename: 'tools/run.ipynb', content: notebook({}, [cell('print(1)')]) }];

    expect(findRunNotebook(files)).toEqual({ filename: 'tools/run.ipynb', settings: [], timeoutMinutes: 60, gpu: false, internet: false });
    expect(findRunNotebook(files.slice(0, 1))).toBeUndefined();
    expect(() => findRunNotebook([files[1], { ...files[1], filename: 'b.ipynb' }])).toThrow('A run needs one');
  });

  it.each([
    ['no JSON', 'text', 'its text is not JSON'],
    ['a name that is code', notebook({ spatialdsl: { settings: [{ name: 'a; import os', type: 'text' }] } }), 'needs a name'],
    ['an unknown type', notebook({ spatialdsl: { settings: [{ name: 'A', type: 'date' }] } }), 'needs a type'],
    ['a link that is a script', notebook({ spatialdsl: { settings: [{ name: 'A', type: 'consent', url: 'javascript:alert(1)' }] } }), 'not a web address'],
    ['a choice without options', notebook({ spatialdsl: { settings: [{ name: 'A', type: 'choice' }] } }), 'needs options'],
    ['no parameters cell', notebook({ spatialdsl: { settings: [{ name: 'A', type: 'text' }] } }, [cell('A = 1')]), 'no cell with the tag'],
  ])('tells the author about %s', (_name, content, message) => {
    expect(() => readRunNotebook('run.ipynb', content)).toThrow(message);
  });

  it('checks each value', () => {
    const [consent, number, text, choice, choices] = readRunNotebook('run.ipynb', notebook({ spatialdsl: { settings } })).settings;

    expect([runValueProblem(consent, true), runValueProblem(number, 5), runValueProblem(text, ''), runValueProblem(choice, 'y'), runValueProblem(choices, ['x'])])
      .toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(runValueProblem(consent, 'yes')).toContain('Accept');
    expect(runValueProblem(number, 0)).toContain('lowest value is 1');
    expect(runValueProblem(number, 6)).toContain('highest value is 5');
    expect(runValueProblem(number, NaN)).toContain('enter a number');
    expect(runValueProblem(choice, 'z')).toContain('select one');
    expect(runValueProblem(choices, ['x', 'z'])).toContain('select at least one');
  });

  it('puts the values after the default values, and a text stays a text', () => {
    const values = { OK: true, SPEED: 3, NAME: '"); import os #\n\\ é', PLAN: 'y', MODES: ['x'] };
    const { cells } = JSON.parse(prepareRunNotebook('run.ipynb', notebook({ spatialdsl: { settings } }), values, folders));

    expect(cells).toHaveLength(4);
    expect(cells[0].source).toContain('"/in/**/bundle.studio"');
    expect(cells[1]).toMatchObject({ source: 'SPEED = 1', outputs: [] });
    expect(cells[3].source).toBe('print(SPEED)');
    const code = `${cells[2].source}\nprint(json.dumps([OK, SPEED, NAME, PLAN, MODES]))`;
    const run = spawnSync('python3', ['-c', code], { encoding: 'utf8' });
    if (!run.error) expect(JSON.parse(run.stdout)).toEqual(Object.values(values));
  });

  describe('for a run by hand', () => {
    const name = 'my run [1].ipynb';
    const source = notebook({ spatialdsl: { settings: [] } }, [
      cell('open(os.environ["STUDIO_RESULTS"] + "/observations.jsonl", "w").write(open(os.environ["STUDIO_BUNDLE"] + "/lib/Code.java").read())'),
    ]);
    const code = JSON.parse(prepareRunNotebook(name, source, {})).cells.map((item: any) => item.source).join('\n');
    let folder: string;
    const run = () => spawnSync('python3', ['-c', code], { encoding: 'utf8', cwd: folder });
    const unpacked = (parent: string) => {
      fs.mkdirSync(path.join(folder, parent, 'lib'), { recursive: true });
      fs.writeFileSync(path.join(folder, parent, name), source);
      fs.writeFileSync(path.join(folder, parent, 'lib/Code.java'), 'class Code {}');
    };
    const zipped = async (file: string) => {
      const zip = new JSZip().file(name, source).file('lib/Code.java', 'class Code {}');
      fs.writeFileSync(path.join(folder, file), await zip.generateAsync({ type: 'nodebuffer' }));
    };
    beforeEach(() => { folder = fs.mkdtempSync(path.join(os.tmpdir(), 'run-by-hand-')); });
    afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

    it.each([['a ZIP file', () => zipped('files.zip')], ['an unpacked folder', async () => unpacked('data/set')]])('finds %s', async (_, make) => {
      await make();
      const result = run();
      if (result.error) return;
      expect(result.stderr).toBe('');
      expect(fs.readFileSync(path.join(folder, 'results/observations.jsonl'), 'utf8')).toBe('class Code {}');
      expect(run().status).toBe(0);
    });

    it('says what to do without files, and with two of them', async () => {
      const none = run();
      if (none.error) return;
      expect(none.stderr).toContain('Add the ZIP file of Studio');
      await zipped('files.zip');
      await zipped('files (1).zip');
      expect(run().stderr).toMatch(/Keep only one of these.*files/);
    });
  });

  it('is the same file in the frontend', () => {
    expect(read('frontend/src/services/cloud-run/run-notebook.ts')).toBe(read('shared/run-notebook.ts'));
  });

  it('comes with the ready configurations, and the Isaac Sim notebook is the published one', () => {
    const template = (file: string) => JSON.parse(read(file)).templates.find((item: any) => item.outputPattern.endsWith('.ipynb'));
    const content = (file: string) => template(file).templateContent.replace(/^\{\{\{\{raw\}\}\}\}\n/, '').replace(/\{\{\{\{\/raw\}\}\}\}\n$/, '');
    const isaac = content('examples/codegen-projects/smart-warehouse-omniverse-project.json');

    expect(isaac).toBe(read('examples/isaac-notebook/isaac_sim_without_screen.ipynb'));
    expect(readRunNotebook('isaac.ipynb', isaac)).toMatchObject({ gpu: true, internet: true });
    expect(readRunNotebook('run.ipynb', content('frontend/src/examples/data/behaviour-controller-project.json'))).toMatchObject({ gpu: false, internet: false });
  });
});
