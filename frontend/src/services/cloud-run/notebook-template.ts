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
