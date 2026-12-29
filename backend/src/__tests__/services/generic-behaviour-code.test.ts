import fs from 'fs';
import path from 'path';

// Files outside backend/ and shared/ are read at run time: the backend image has no frontend/ or examples/ folder.
const root = path.resolve(__dirname, '../../../..');

/** Code that must work for any language. */
const GENERIC = [
  'shared/behaviour',
  'shared/system-net',
  'shared/libraries/behaviour-v1.json',
  'shared/model-data.ts',
  'frontend/src/services/behaviour-setup',
  'frontend/src/services/behaviour-report',
  'frontend/src/components/behaviours',
  'frontend/src/services/codegeneration/behaviour-controller.service.ts',
  'frontend/src/components/codegeneration/components/AddBehaviourControllerButton.tsx',
  'frontend/src/examples/data/behaviour-controller-project.json',
];

/** Words of the starter languages. */
const STARTER_WORDS = [
  'warehouse', 'robot', 'conveyor', 'charger', 'charging', 'pickup', 'drop-?off', 'pallet', 'pathway', 'walkway', 'storage ?rack',
  'thermostat', 'smart ?(?:home|plug)', 'heating', 'motion ?(?:sensor|detected)',
  'smart ?farm', 'farm(?:er|ing)?\\b', '\\bvalve', '\\bpump', 'soil', 'moisture', '\\bcrop', 'inspection ?job',
];

/** Starter words that may stay, each with the reason. */
const ACCEPTED: Array<{ text: RegExp; reason: string }> = [
  { text: /for example a pump/g, reason: 'an example in the description of a class of the Behaviour library' },
  { text: /\brobotStart\b/g, reason: 'the field name in the layout file that the brain of the Smart Warehouse already reads' },
  { text: /'(?:Robot|RobotBehaviourAgent|RobotBehaviours)'/g, reason: 'names of the Java classes of the Visual Components templates, which a generated name must not repeat' },
];

const filesOf = (target: string): string[] => {
  const full = path.join(root, target);
  if (!fs.existsSync(full)) return [];
  if (fs.statSync(full).isFile()) return [target];
  return fs.readdirSync(full).flatMap(name => filesOf(path.join(target, name)));
};

/** The code without its comments: a comment may name a starter as an example. */
const withoutComments = (source: string): string => source
  .replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ''))
  .replace(/(^|\s)\/\/.*$/gm, '$1');

const starterWordsIn = (source: string): string[] => {
  const code = ACCEPTED.reduce((rest, { text }) => rest.replace(text, ''), withoutComments(source));
  const words = new RegExp(STARTER_WORDS.join('|'), 'i');
  return code.split('\n').flatMap((line, index) => (words.test(line) ? [`${index + 1}: ${line.trim().slice(0, 300)}`] : []));
};

describe('behaviour code for any language', () => {
  it('holds no word of the starter languages', () => {
    const files = GENERIC.flatMap(filesOf);
    expect(files.length).toBeGreaterThan(5);
    const hits = files.flatMap(file => starterWordsIn(fs.readFileSync(path.join(root, file), 'utf8')).map(hit => `${file}:${hit}`));
    expect(hits).toEqual([]);
  });

  it('finds a starter word in code and skips it in a comment', () => {
    expect(starterWordsIn("// a robot\nconst place = 'Charger free'; /* robot */")).toEqual(["2: const place = 'Charger free';"]);
    expect(starterWordsIn('robotStart: true')).toEqual([]);
  });
});
