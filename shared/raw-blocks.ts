/**
 * Raw blocks keep code out of the template language:
 *
 *   {{{{raw}}}}
 *   print(f"{{{name}}}")
 *   {{{{/raw}}}}
 *
 * Handlebars has raw blocks of its own, but it reads each `{{{{` inside one as
 * the start of another block, and Python writes `{{{{` in f-strings. So the
 * content is taken out before Handlebars reads the template.
 */

const RAW_BLOCK = /\{\{\{\{raw\}\}\}\}(?:\r?\n)?([\s\S]*?)\{\{\{\{\/raw\}\}\}\}(\r?\n)?/g;

export interface TemplateParts {
  /** The template, with a data variable such as `@rawBlock0` in the place of each raw block. */
  source: string;
  /** The content of each raw block, by the name of its data variable. */
  data: Record<string, string>;
}

/** Tags that stand alone on their line leave no empty line in the output. */
export function takeRawBlocks(template: string): TemplateParts {
  const data: Record<string, string> = {};
  const source = template.replace(RAW_BLOCK, (_block, content: string, lineEnd: string | undefined) => {
    const name = `rawBlock${Object.keys(data).length}`;
    data[name] = content;
    return `{{{@${name}}}}${content === '' || /\n$/.test(content) ? '' : lineEnd || ''}`;
  });
  return { source, data };
}

interface TemplateEngine {
  compile(source: string, options: { noEscape: boolean }): (context: any, options?: { data?: any }) => string;
}

/** Compiles a template for text files, with raw blocks and without HTML escapes. */
export function compileTemplate(engine: TemplateEngine, template: string): (context: unknown) => string {
  const { source, data } = takeRawBlocks(template);
  const render = engine.compile(source, { noEscape: true });
  return context => render(context, { data });
}

/** True when the position is in a raw block, its tags included. */
export const isInRawBlock = (template: string, position: number): boolean => (
  template.lastIndexOf('{{{{raw}}}}', position) > (position > 0 ? template.lastIndexOf('{{{{/raw}}}}', position - 1) : -1)
);
