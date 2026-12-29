/**
 * A run notebook is a Jupyter notebook among the generated files that tells a
 * cloud service how to run them. Studio knows nothing about the code that it
 * runs. The notebook gives the settings that Studio asks the user for:
 *
 *   metadata.spatialdsl.settings: a list of RunSetting
 *   metadata.spatialdsl.timeoutMinutes: the longest time of a run
 *   metadata.kaggle: the GPU and internet settings that Kaggle itself writes
 *
 * A cell with the tag "parameters" holds the default values. Studio puts a
 * cell with the values of the user after it. Before the first cell, Studio puts
 * one that unpacks the generated files and sets two environment variables:
 * STUDIO_BUNDLE, the folder with the files, and STUDIO_RESULTS, the folder for
 * the results. Each observations.jsonl in the results becomes a report.
 */
export interface RunSettingOption {
  value: string;
  label: string;
}

export interface RunSetting {
  /** The name of the variable in the notebook. */
  name: string;
  label: string;
  /** consent: the user must accept it for each run. choices: more than one option. */
  type: 'consent' | 'number' | 'text' | 'choice' | 'choices';
  default?: unknown;
  help?: string;
  /** For example the text of a license. */
  url?: string;
  min?: number;
  max?: number;
  options?: RunSettingOption[];
}

export type RunValues = Record<string, boolean | number | string | string[]>;

export interface RunNotebook {
  filename: string;
  settings: RunSetting[];
  timeoutMinutes: number;
  gpu: boolean;
  /** The GPU type, in the words of the notebook. */
  accelerator?: string;
  internet: boolean;
}

export const BUNDLE_FILENAME = 'bundle.studio';
export const DEFAULT_TIMEOUT_MINUTES = 60;
export const MAX_TIMEOUT_MINUTES = 540;

const TYPES = ['consent', 'number', 'text', 'choice', 'choices'];

const record = (value: unknown): value is Record<string, any> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);
const isFinite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export const isNotebookFile = (filename: string): boolean => /\.ipynb$/i.test(filename);

const parse = (filename: string, content: string): Record<string, any> => {
  let notebook: unknown;
  try {
    notebook = JSON.parse(content);
  } catch {
    throw new Error(`${filename} is not a notebook: its text is not JSON.`);
  }
  if (!record(notebook) || !Array.isArray(notebook.cells) || !notebook.cells.every(record)) {
    throw new Error(`${filename} is not a notebook: it has no list of cells.`);
  }
  return notebook;
};

const settingOf = (filename: string, value: unknown, index: number): RunSetting => {
  const wrong = (reason: string) => new Error(`Setting ${index + 1} of ${filename} ${reason}.`);
  if (!record(value) || typeof value.name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(value.name)) {
    throw wrong('needs a name that is a Python variable');
  }
  if (TYPES.indexOf(value.type) < 0) throw wrong(`needs a type: ${TYPES.join(', ')}`);
  if (value.url !== undefined && !/^https?:\/\//.test(String(value.url))) throw wrong('has a url that is not a web address');
  const options = Array.isArray(value.options) ? value.options : [];
  if ((value.type === 'choice' || value.type === 'choices') && (options.length === 0 || !options.every(option => (
    record(option) && typeof option.value === 'string' && typeof option.label === 'string'
  )))) {
    throw wrong('needs options with a value and a label');
  }
  return { ...(value as RunSetting), label: typeof value.label === 'string' ? value.label : value.name };
};

/** Reads what a run notebook asks for. Throws an error in words for its author. */
export function readRunNotebook(filename: string, content: string): RunNotebook {
  const { metadata, cells } = parse(filename, content);
  const studio = record(metadata) && record(metadata.spatialdsl) ? metadata.spatialdsl : {};
  const kaggle = record(metadata) && record(metadata.kaggle) ? metadata.kaggle : {};
  const settings = (Array.isArray(studio.settings) ? studio.settings : []).map((item, index) => settingOf(filename, item, index));
  if (settings.length > 0 && !cells.some(isParameterCell)) {
    throw new Error(`${filename} has settings, but no cell with the tag "parameters" for their default values.`);
  }
  const gpu = kaggle.isGpuEnabled === true;
  return {
    filename,
    settings,
    timeoutMinutes: isFinite(studio.timeoutMinutes) && studio.timeoutMinutes > 0
      ? Math.min(Math.round(studio.timeoutMinutes), MAX_TIMEOUT_MINUTES) : DEFAULT_TIMEOUT_MINUTES,
    gpu,
    ...(gpu && typeof kaggle.accelerator === 'string' && kaggle.accelerator !== '' ? { accelerator: kaggle.accelerator } : {}),
    internet: kaggle.isInternetEnabled === true,
  };
}

/** The run notebook of the generated files, or undefined when they have none. */
export function findRunNotebook(files: Array<{ filename: string; content: string }>): RunNotebook | undefined {
  const notebooks = files.filter(file => isNotebookFile(file.filename));
  if (notebooks.length > 1) {
    throw new Error(`The generated files have ${notebooks.length} notebooks (${notebooks.map(file => file.filename).join(', ')}). A run needs one.`);
  }
  return notebooks.length === 1 ? readRunNotebook(notebooks[0].filename, notebooks[0].content) : undefined;
}

export function defaultRunValues(settings: RunSetting[]): RunValues {
  const values: RunValues = {};
  settings.forEach(setting => {
    const given = setting.default;
    if (setting.type === 'consent') values[setting.name] = false;
    else if (setting.type === 'number') values[setting.name] = isFinite(given) ? given : setting.min ?? 0;
    else if (setting.type === 'choices') values[setting.name] = Array.isArray(given) ? given.map(String) : [];
    else if (setting.type === 'choice') values[setting.name] = typeof given === 'string' ? given : setting.options![0].value;
    else values[setting.name] = typeof given === 'string' ? given : '';
  });
  return values;
}

/** Why a value is not valid for its setting, or undefined when it is. */
export function runValueProblem(setting: RunSetting, value: unknown): string | undefined {
  const allowed = (setting.options || []).map(option => option.value);
  switch (setting.type) {
    case 'consent':
      return value === true ? undefined : `Accept "${setting.label}" to start the run.`;
    case 'number':
      if (!isFinite(value)) return `${setting.label}: enter a number.`;
      if (setting.min !== undefined && value < setting.min) return `${setting.label}: the lowest value is ${setting.min}.`;
      if (setting.max !== undefined && value > setting.max) return `${setting.label}: the highest value is ${setting.max}.`;
      return undefined;
    case 'choice':
      return typeof value === 'string' && allowed.indexOf(value) >= 0 ? undefined : `${setting.label}: select one option.`;
    case 'choices':
      return Array.isArray(value) && value.length > 0 && value.every(item => allowed.indexOf(item) >= 0)
        ? undefined : `${setting.label}: select at least one option.`;
    default:
      return typeof value === 'string' ? undefined : `${setting.label}: enter a text.`;
  }
}

function isParameterCell(cell: Record<string, any>): boolean {
  return cell.cell_type === 'code' && record(cell.metadata) && Array.isArray(cell.metadata.tags)
    && cell.metadata.tags.indexOf('parameters') >= 0;
}

const codeCell = (source: string) => ({ cell_type: 'code', execution_count: null, metadata: {}, outputs: [], source });

const unpackCell = (inputFolder: string, resultsFolder: string): string => [
  '# Added by SpatialDSL Studio: the generated files and the folder for the results.',
  'import glob, os, zipfile',
  'os.environ["STUDIO_BUNDLE"] = "/tmp/studio-bundle"',
  `os.environ["STUDIO_RESULTS"] = ${JSON.stringify(resultsFolder)}`,
  'for folder in (os.environ["STUDIO_BUNDLE"], os.environ["STUDIO_RESULTS"]):',
  '    os.makedirs(folder, exist_ok=True)',
  `zipfile.ZipFile(glob.glob(${JSON.stringify(`${inputFolder}/**/${BUNDLE_FILENAME}`)}, recursive=True)[0]).extractall(os.environ["STUDIO_BUNDLE"])`,
].join('\n');

/** Finds the ZIP file of Studio, or its unpacked folder, by the notebook in it. Kaggle unpacks an uploaded ZIP file itself. */
const findCell = (filename: string): string => [
  '# Added by SpatialDSL Studio: finds the generated files and makes the folder for the results.',
  'import glob, os, shutil, tempfile, zipfile',
  `name = ${JSON.stringify(filename)}`,
  'found = []',
  'for root in ("/kaggle/input", os.getcwd()):',
  '    for path in glob.glob(glob.escape(root) + "/**/*.zip", recursive=True):',
  '        if zipfile.is_zipfile(path) and name in zipfile.ZipFile(path).namelist():',
  '            found.append(path)',
  '    for path in glob.glob(glob.escape(root) + "/**/" + glob.escape(name), recursive=True):',
  '        found.append(path[:-len(name)])',
  'if not found:',
  '    raise SystemExit("Add the ZIP file of Studio: at Kaggle as a dataset, elsewhere in the folder of this notebook.")',
  'if len(found) > 1:',
  '    raise SystemExit("Keep only one of these, and run again: " + ", ".join(found))',
  'os.environ["STUDIO_BUNDLE"] = os.path.join(tempfile.mkdtemp(), "bundle")',
  'os.environ["STUDIO_RESULTS"] = os.path.join(os.getcwd(), "results")',
  'os.makedirs(os.environ["STUDIO_RESULTS"], exist_ok=True)',
  'if os.path.isdir(found[0]):',
  '    shutil.copytree(found[0], os.environ["STUDIO_BUNDLE"])',
  'else:',
  '    zipfile.ZipFile(found[0]).extractall(os.environ["STUDIO_BUNDLE"])',
].join('\n');

/**
 * The notebook that a service runs: the user's, with the cells that Studio adds.
 * Without folders, it is for a user who starts it by hand.
 */
export function prepareRunNotebook(
  filename: string, content: string, values: RunValues, folders?: { input: string; results: string }
): string {
  const notebook = parse(filename, content);
  const { settings } = readRunNotebook(filename, content);
  // JSON inside a Python string, because JSON and Python write true, false and null in different ways.
  const assignments = settings.map(setting => `${setting.name} = json.loads(${JSON.stringify(JSON.stringify(values[setting.name]))})`);
  const parameters = codeCell(['# Added by SpatialDSL Studio: the settings of this run.', 'import json', ...assignments].join('\n'));
  let given = settings.length === 0;
  const cells = notebook.cells.flatMap((cell: Record<string, any>) => {
    const copy = {
      ...cell,
      source: Array.isArray(cell.source) ? cell.source.join('') : cell.source,
      ...(cell.cell_type === 'code' ? { outputs: [], execution_count: null } : {}),
    };
    if (given || !isParameterCell(cell)) return [copy];
    given = true;
    return [copy, parameters];
  });
  return JSON.stringify({ ...notebook, cells: [codeCell(folders ? unpackCell(folders.input, folders.results) : findCell(filename)), ...cells] });
}
