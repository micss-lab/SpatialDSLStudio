import fs from 'fs';
import path from 'path';
import { evaluate } from '../../../../shared/system-net/timed-net';
import { expressionText, javascriptExpression, parseExpression, pythonExpression } from '../../../../shared/behaviour/expression';
import { BehaviourRules, parseRules, ruleFindings, rulesOf, rulesText } from '../../../../shared/behaviour/rules';
import { withImports } from '../../../../shared/libraries';

const net: any = { tables: {} };
const value = (text: string, token: any = {}) => evaluate(parseExpression(text), token, net);

describe('expressions of behaviour rules', () => {
  it.each<[string, unknown]>([
    ['1 + 2 * 3', 7], ['(1 + 2) * 3', 9], ['10 - 2 - 3', 5], ['-2 + 5', 3], ['8 / 2 / 2', 2], ['min(4, max(1, 2), 3)', 2],
    ['not a and b', true], ['a or b and a', false], ["mode = 'eco'", true], ['mode != "eco"', false], ['1 < 2', true], ['2 >= 3', false],
  ])('%s is %s', (text, expected) => {
    expect(value(text, { a: false, b: true, mode: 'eco' })).toBe(expected);
  });

  it.each([
    ['', 'ends too early'], ['1 +', 'ends too early'], ['(1', '")" is missing at the end'], ['a b', 'does not fit here'], ['a # b', 'not part of an expression'],
    ['<= 3', 'missing before "<="'], ['max(1, 2', '")" is missing'],
  ])('explains what is wrong with "%s"', (text, message) => {
    expect(() => parseExpression(text)).toThrow(message);
  });

  it('asks for two values in min and max', () => {
    expect(() => parseExpression('max(level)')).toThrow('max needs two or more values');
    expect(parseExpression('max(level, 2)')).toEqual({ op: 'max', args: [{ field: 'level' }, 2] });
  });

  it('writes the same expression as rule text, Python and JavaScript', () => {
    const expr = parseExpression("not (level <= low - 1) and (mode = 'eco' or on != true) and min(a, b) > 0 - (1 - 2)");
    expect(parseExpression(expressionText(expr))).toEqual(expr);
    const token = { level: 5, low: 2, mode: 'eco', on: false, a: 3, b: 9 };
    expect(evaluate(expr, token, net)).toBe(true);
    // eslint-disable-next-line no-new-func
    expect(new Function('owner', `return ${javascriptExpression(expr)}`)(token)).toBe(true);
    expect(pythonExpression(expr)).toContain('owner["mode"] == "eco"');
    expect(pythonExpression(parseExpression('not on or on = false'))).toBe('(not owner["on"]) or (owner["on"] == False)');
  });
});

const root = path.resolve(__dirname, '../../../..');
const metamodelOf = (name: string) => withImports(JSON.parse(fs.readFileSync(path.join(root, `frontend/src/examples/data/${name}-metamodel.json`), 'utf8'))) as any;

describe('behaviour rules', () => {
  it.each(['smart-home', 'smart-warehouse'])('finds no problem in the rules of %s', name => {
    const metamodel = metamodelOf(name);
    expect(ruleFindings(metamodel, rulesOf(metamodel))).toEqual([]);
    expect(parseRules(rulesText(rulesOf(metamodel)))).toEqual(rulesOf(metamodel));
  });

  it('names each problem and where it is', () => {
    const rules: BehaviourRules = {
      variables: [{ name: 'max', default: 1 }, { name: 'level', attribute: 'Nope', default: 1 }, { name: 'level', default: 1 }, { name: 'heat', default: 1, source: 'sensor' }, { name: 'on', default: true }],
      guards: { Nothing: {}, TooCold: { condition: 'level' }, WarmEnough: { condition: 'on > 1' }, NoMotion: { condition: 'arrived', after: "'a'" }, MotionDetected: { condition: 'pump.x = 1' } },
      actions: { TurnOn: { set: { heat: '1', level: 'on', other: '1' }, leave: true } },
      movement: undefined, jobs: { class: 'Job', owner: 'by', done: 'Done' },
    };
    const paths = ruleFindings(metamodelOf('smart-home'), rules).map(finding => finding.path);
    expect(paths).toEqual([
      'variables.0.name', 'variables.1.attribute', 'variables.2.name', 'guards.Nothing', 'guards.TooCold.condition', 'guards.WarmEnough.condition',
      'guards.NoMotion.condition', 'guards.NoMotion.after', 'guards.MotionDetected.condition', 'actions.TurnOn.set.heat', 'actions.TurnOn.set.level', 'actions.TurnOn.set.other',
      'actions.TurnOn', 'jobs.class', 'jobs.done', 'jobs.owner',
    ]);
  });

  it('checks how a free owner gets a job', () => {
    const metamodel = metamodelOf('smart-warehouse');
    const rules = rulesOf(metamodel);
    const pathsWith = (changes: object) => ruleFindings(metamodel, { ...rules, jobs: { ...rules.jobs!, ...changes } }).map(finding => finding.path);
    expect(pathsWith({})).toEqual([]);
    expect(pathsWith({ policyClass: 'Nobody' })).toEqual(['jobs.policyClass', 'jobs.policyAttribute']);
    expect(pathsWith({ policyAttribute: undefined })).toEqual(['jobs.policyAttribute']);
    expect(pathsWith({ priority: 'Urgency' })).toEqual(['jobs.priority']);
    expect(pathsWith({ policyClass: undefined, policyAttribute: undefined, policy: 'priority-first', priority: undefined })).toEqual(['jobs.priority']);
    expect(pathsWith({ policyClass: undefined, policyAttribute: undefined, policy: 'fifo', priority: undefined })).toEqual([]);
    expect(() => parseRules(rulesText({ ...rules, jobs: { ...rules.jobs!, policy: 'cheapest' as 'fifo' } }))).toThrow('cannot read');
  });

  it('checks the attribute behind a link, and its type', () => {
    const metamodel = metamodelOf('smart-home');
    const owner = metamodel.classes.find((metaClass: any) => metaClass.name === 'Light' || metaClass.name === 'Thermostat');
    metamodel.classes.push({ id: 'gate', name: 'Gate', superTypes: [], attributes: [{ name: 'Limit', type: 'number' }], references: [] });
    owner.references = [...(owner.references || []), { id: 'gate-link', name: 'gate', target: 'gate' }];
    const messagesFor = (condition: string) => ruleFindings(metamodel, { variables: [], guards: { NoMotion: { condition } }, actions: {} }).map(finding => finding.message);
    expect(messagesFor('gate.Limit > 3')).toEqual([]);
    expect(messagesFor('gate.Limt > 3')).toEqual(['The elements of the link "gate" have no attribute "Limt".']);
    expect(messagesFor("gate.Limit = 'high'")).toHaveLength(1);
    expect(messagesFor('constructor = constructor')).toEqual(['"constructor" is not a variable. Add it to the variables, or write text in quotes.']);
  });

  it('refuses text that is not a set of rules', () => {
    expect(parseRules('')).toEqual({ variables: [], guards: {}, actions: {} });
    expect(() => parseRules('[]')).toThrow('cannot read');
    expect(() => parseRules('{"variables":[{"name":"a"}],"guards":{},"actions":{}}')).toThrow('cannot read');
  });
});
