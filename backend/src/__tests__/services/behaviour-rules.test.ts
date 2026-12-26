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
      'actions.TurnOn', 'jobs.class', 'jobs.done',
    ]);
  });

  it('refuses text that is not a set of rules', () => {
    expect(parseRules('')).toEqual({ variables: [], guards: {}, actions: {} });
    expect(() => parseRules('[]')).toThrow('cannot read');
    expect(() => parseRules('{"variables":[{"name":"a"}],"guards":{},"actions":{}}')).toThrow('cannot read');
  });
});
