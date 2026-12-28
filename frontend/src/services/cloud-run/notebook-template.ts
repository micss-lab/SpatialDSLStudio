import { CodeGenerationTemplate } from '../../models/types';
import { isNotebookFile, readRunNotebook } from './run-notebook';

type NewTemplate = Pick<CodeGenerationTemplate, 'name' | 'language' | 'templateContent' | 'outputPattern'>;

/** A run notebook for code in any language: it runs one command in the folder with the generated files. */
export function commandNotebook(command: string, gpu: boolean): string {
  const code = (source: string, tags?: string[]) => ({
    cell_type: 'code', execution_count: null, metadata: tags ? { tags } : {}, outputs: [], source,
  });
  return JSON.stringify({
    cells: [
      {
        cell_type: 'markdown',
        metadata: {},
        source: '# Run the generated files\n\n'
          + '- `STUDIO_BUNDLE` is the folder with the generated files. The command starts in it.\n'
          + '- `STUDIO_RESULTS` is the folder for the results. Studio makes a report from each `observations.jsonl` in it.',
      },
      code(`COMMAND = ${JSON.stringify(command)}`, ['parameters']),
      code('import os, subprocess\n\nsubprocess.run(["bash", "-c", COMMAND], cwd=os.environ["STUDIO_BUNDLE"], check=True)'),
    ],
    metadata: {
      kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' },
      language_info: { name: 'python' },
      kaggle: { accelerator: gpu ? 'nvidiaTeslaT4' : 'none', isGpuEnabled: gpu, isInternetEnabled: true, language: 'python', sourceType: 'notebook' },
      spatialdsl: { timeoutMinutes: 60, settings: [{ name: 'COMMAND', type: 'text', label: 'Command', default: command }] },
    },
    nbformat: 4,
    nbformat_minor: 4,
  }, null, 1);
}

/** The template that puts a notebook in the generated files as it is. Throws an error when the file is not a notebook. */
export function notebookTemplate(filename: string, content: string): NewTemplate {
  if (!isNotebookFile(filename)) throw new Error('Choose a notebook file (.ipynb).');
  readRunNotebook(filename, content);
  // The end tag of a raw block can only be in a text of the notebook, where JSON lets a brace have its code.
  const safe = content.replace(/\{\{\{\{\/raw\}\}\}\}/g, '\\u007b{{{/raw}}}}');
  return {
    name: 'Run notebook',
    language: 'json',
    templateContent: `{{{{raw}}}}\n${safe}\n{{{{/raw}}}}`,
    outputPattern: filename.replace(/[{}/\\]/g, '_'),
  };
}
