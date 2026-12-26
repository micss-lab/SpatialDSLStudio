import { codegenHandlebarsService } from '../../services/codegeneration/codegen-handlebars.service';
import { inspectTemplate } from '../../services/codegeneration/template-inspection';

beforeAll(() => codegenHandlebarsService.registerAllHelpers());

const context = {
  model: { name: 'Warehouse A' },
  settings: { scale: '0.01' },
  elementsByClassName: {
    MobileRobot: [
      { name: 'Robot 1', X: 100, BatteryLevel: 80, tasks: [{ name: 'Pick' }] },
      { name: 'Robot 2', X: 200, tasks: [] },
    ],
  },
};

const find = (template: string, path: string) => inspectTemplate(template, context).filter(entry => entry.path === path);

describe('inspectTemplate', () => {
  it('reads top-level values and settings once', () => {
    const values = inspectTemplate('# {{model.name}} at scale {{settings.scale}} {{model.name}}', context);
    expect(values).toEqual([
      { path: 'model.name', blocks: [], uses: ['value'], values: ['Warehouse A'] },
      { path: 'settings.scale', blocks: [], uses: ['value'], values: ['0.01'] },
    ]);
  });

  it('reads values inside a loop once per item, and marks the loop and conditions', () => {
    const template = '{{#each elementsByClassName.MobileRobot}}{{name}} {{#if BatteryLevel}}{{BatteryLevel}}{{else}}100{{/if}} {{@index}}{{/each}}';
    const values = inspectTemplate(template, context);

    expect(values.map(entry => [entry.path, entry.uses])).toEqual([
      ['elementsByClassName.MobileRobot', ['loop']],
      ['name', ['value']],
      ['BatteryLevel', ['condition', 'value']],
    ]);
    expect(values[0].values).toEqual([context.elementsByClassName.MobileRobot]);
    expect(values[1]).toMatchObject({ blocks: ['#each elementsByClassName.MobileRobot'], values: ['Robot 1', 'Robot 2'] });
    expect(values[2].values).toEqual([80, undefined]);
  });

  it('reads the arguments of helpers, not the helper names', () => {
    const values = inspectTemplate('{{meters X}} {{commaIfNeeded "list"}} {{uppercase (concat model.name "-x")}}', context);
    expect(values.map(entry => entry.path)).toEqual(['X', 'model.name']);
  });

  it('reads nothing in a raw block', () => {
    const values = inspectTemplate('{{model.name}}\n{{{{raw}}}}\nf"{{{x}}} {{{{y"\n{{{{/raw}}}}\n', context);
    expect(values.map(entry => entry.path)).toEqual(['model.name']);
  });

  it('follows nested loops and parent paths', () => {
    const template = '{{#each elementsByClassName.MobileRobot}}{{#each tasks}}{{name}} for {{../name}}{{/each}}{{/each}}';
    expect(find(template, 'name')[0].values).toEqual(['Pick']);
    expect(find(template, '../name')[0].values).toEqual(['Robot 1']);
    expect(find(template, 'tasks')[0].values).toEqual([[{ name: 'Pick' }], []]);
  });

  it('cannot know the values inside a custom block helper', () => {
    const template = '{{#range 1 3}}{{this}}{{/range}}';
    expect(inspectTemplate(template, context)).toEqual([
      { path: 'this', blocks: ['#range 1 3'], uses: ['value'], values: undefined },
    ]);
  });
});
