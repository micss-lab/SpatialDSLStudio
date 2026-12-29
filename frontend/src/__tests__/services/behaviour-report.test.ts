import homeMetamodel from '../../examples/data/smart-home-metamodel.json';
import homeModel from '../../examples/data/smart-home-model.json';
import warehouseMetamodel from '../../examples/data/smart-warehouse-metamodel.json';
import warehouseModel from '../../examples/data/smart-warehouse-model.json';
import { Metamodel, Model } from '../../models/types';
import { withImports } from '../../services/libraries';
import {
  checkCsv, checkReport, comparePrediction, coverageReport, csvOf, errorText, namesOf, runCsv, runReport, textOf, timelineCsv,
} from '../../services/behaviour-report';
import { runJob } from '../../services/behaviour-report/analysis-jobs';
import { intervalAt, marksOf, segmentsOf, ticksOf, timeText } from '../../services/behaviour-report/timeline';
import { describeWait, heldInStates } from '../../services/behaviour-report/waits';
import { sharedResourcePool } from '../../services/system-net/patterns';
import { SystemModel } from '../../services/system-net/generate';
import { systemNetOf } from '../../services/system-net/system-net';
import { checkSystemNet, Stay, SystemNet, SystemTransition, simulateSystemNet } from '../../services/system-net/timed-net';

/** The warehouse with robots that are too wide to pass each other on a walkway. */
const wideRobots = {
  ...warehouseModel,
  elements: warehouseModel.elements.map(element => (element.modelElementId === '10000000-0000-4000-8000-000000000102'
    ? { ...element, placement: { ...element.placement, size: { extentXMm: 3000, extentYMm: 3000, extentZMm: 310 } } } : element)),
};

const starter = (metamodel: unknown, model: unknown) => {
  const net = systemNetOf(model as Model, withImports(metamodel as Metamodel), { eventSeconds: 60 }).net!;
  return { net, names: namesOf(net, model as Model) };
};

/** Owners without a space: each takes one unit, then finishes with or without giving it back. */
const queueNet = (givesBack: boolean): { net: SystemNet; model: SystemModel } => {
  const net: SystemNet = { id: 'n', name: 'n', places: [], transitions: [], tables: {}, trace: [] };
  const pool = sharedResourcePool(net, 'pool', 'Pool', [{ id: 'pump', sources: ['pump'], tokens: 1, capacity: 1 }]);
  [['wait', [{ owner: 'a' }, { owner: 'b' }]], ['use', []], ['end', []]].forEach(([id, tokens]) => {
    net.places.push({ id: id as string, name: id as string, tokenType: ['owner'], capacity: null, tokens: tokens as SystemNet['places'][0]['tokens'] });
    net.trace.push({ target: id as string, sources: ['b1', id as string], rule: 'behaviourPlace' });
  });
  const step = (id: string, from: string, to: string, arcs: Partial<SystemTransition>) => net.transitions.push({
    id, name: id, from, to, guard: [], takes: [], gives: [], set: {}, delay: 5, ...arcs,
  });
  step('Take', 'wait', 'use', { takes: [pool.arc('pump', 1)] });
  step('Finish', 'use', 'end', givesBack ? { gives: [pool.arc('pump', 1)] } : {});
  const elements = [['a', 'Tank'], ['b', 'Tank'], ['pump', 'Pump 1'], ['b1', 'Watering']]
    .map(([id, name]) => ({ id, name, modelElementId: 'c', style: { name } }));
  return { net, model: { id: 'm', name: 'M', elements } };
};

describe('check report', () => {
  it('names the owners, the areas and the holders of the blockage of robots that are too wide', () => {
    const { net, names } = starter(warehouseMetamodel, wideRobots);
    const check = checkSystemNet(net, { trustOutside: false });
    const report = checkReport(net, names, check);

    expect(report.verdict).toBe('problem');
    expect(report.waits).toHaveLength(2);
    report.waits.forEach(({ kind, sentences }, index) => {
      expect(kind).toBe('blocked');
      const other = names.owner(report.waits[1 - index].owner).name;
      expect(textOf(sentences[0])).toMatch(/ waits in state to_\w+ at /);
      expect(textOf(sentences[1])).toContain(`${other} is there.`);
    });
    expect(report.steps).toHaveLength(check.firstStuck!.path.length);
    const text = [...report.steps, ...report.waits.flatMap(({ sentences }) => sentences)].map(textOf).join('\n');
    expect(text).toMatch(/moves from .+ to .+\./);
    expect(text).not.toMatch(/[0-9a-f]{8}-/);
  });

  it('finds no stuck owner in the home starter', () => {
    const { net, names } = starter(homeMetamodel, homeModel);
    [true, false].forEach(trust => {
      const report = checkReport(net, names, checkSystemNet(net, { trustOutside: trust }));
      expect(report.verdict).toBe('ok');
      expect(report.headline).toContain('only if temperature can get every value');
    });
    expect(coverageReport(net, names, checkSystemNet(net))).toMatchObject({ neverFired: [], ends: [], complete: true });
  });

  it('names the owner in an error', () => {
    const { net, model } = queueNet(true);
    const id = String(net.places.flatMap(place => place.tokens)[0].owner);
    const name = namesOf(net, model).owner(id).name;
    expect(errorText(net, namesOf(net, model), `A rule divides by zero for ${id}.`)).toBe(`A rule divides by zero for "${name}".`);
  });

  it('never says that all is well when the check stopped at its limit', () => {
    const { net, names } = starter(homeMetamodel, homeModel);
    const report = checkReport(net, names, { situations: 100000, complete: false, deadlocks: 0, stuckSituations: 0, mostOwners: {}, neverFired: [], assumed: [] });
    expect(report.verdict).toBe('incomplete');
    expect(report.headline).toContain('100,000 situations');
  });

  it('does not call finished owners stuck', () => {
    const { net, model } = queueNet(true);
    const names = namesOf(net, model);
    const check = checkSystemNet(net);
    expect(checkReport(net, names, check).verdict).toBe('ok');
    expect(coverageReport(net, names, check).ends.map(({ name }) => name)).toEqual(['end']);
  });

  it('says that a finished owner still holds what another owner needs, and tells owners with one name apart', () => {
    const { net, model } = queueNet(false);
    const report = checkReport(net, namesOf(net, model), checkSystemNet(net));
    expect(report.waits.map(({ sentences }) => sentences.map(textOf).join(' '))).toEqual([
      'Tank (2) waits in state wait. For Take, it needs Pump 1, and there are not enough free. Tank (1) holds it.',
    ]);
    expect(report.steps.map(textOf)).toEqual(['Tank (1): Take. It goes from state wait to use.']);
  });

  it('reports an owner whose conditions are never true', () => {
    const { net, model } = queueNet(true);
    net.transitions[0].guard = [false];
    const { waits } = checkReport(net, namesOf(net, model), checkSystemNet(net));
    expect(waits.map(({ kind }) => kind)).toEqual(['condition', 'condition']);
    expect(textOf(waits[0].sentences[1])).toBe('It can leave this state only with Take. No condition of these transitions is true.');
  });

  it('does not name a holder when owners make the tokens', () => {
    const { net } = queueNet(true);
    expect(heldInStates(net, 'pool', 'pump')).toEqual({ wait: 0, use: 1, end: 0 });
    net.transitions[0].takes = [];
    expect(heldInStates(net, 'pool', 'pump')).toBeUndefined();
  });
});

describe('run report', () => {
  it('shows the blocked time of the home starter', () => {
    const { net, names } = starter(homeMetamodel, homeModel);
    const report = runReport(net, names, simulateSystemNet(net, 3600));
    expect(report.stopped).toBeUndefined();
    expect(report.behaviours).toHaveLength(2);
    const owners = report.behaviours.flatMap(behaviour => behaviour.owners);
    expect(owners.reduce((sum, { blockedSeconds }) => sum + blockedSeconds, 0)).toBe(900);
    owners.forEach(({ seconds }) => expect(Object.values(seconds).reduce((a, b) => a + b, 0)).toBe(3600));
    expect(report.use).toMatchObject([{ space: false, use: 0.5 }]);
  });

  it('goes on in the warehouse, and says why a run with robots that are too wide stops', () => {
    const free = starter(warehouseMetamodel, warehouseModel);
    expect(runReport(free.net, free.names, simulateSystemNet(free.net, 600)).stopped).toBeUndefined();

    const { net, names } = starter(warehouseMetamodel, wideRobots);
    const report = runReport(net, names, simulateSystemNet(net, 3600));
    expect(report.stopped!.map(({ kind }) => kind)).toEqual(['blocked', 'blocked']);
    expect(report.use.filter(({ space }) => !space).map(({ unit }) => unit.name).sort()).toEqual(['Task 1', 'Task 2']);
  });

  it('says that an owner waits for a job, and who has it', () => {
    const { net, names } = starter(warehouseMetamodel, {
      ...warehouseModel, elements: warehouseModel.elements.filter(element => element.style.name !== 'Task 1'),
    });
    const positions = net.places.flatMap(place => place.tokens.map(token => ({ owner: String(token.owner), place: place.id, token })));
    const [busy, idle] = [...positions].sort(({ token }) => (token.job === '' ? 1 : -1));
    const take = net.transitions.find(transition => transition.choose && transition.from === idle.place)!;
    const needs = [{ transition: take.id, place: take.choose!.place, token: { unit: String(busy.token.job) } }];

    const text = describeWait(net, names, { ...idle, needs }, positions).sentences.map(textOf);

    expect(text[1]).toBe(`It has no job, and Task 2 is not free. ${names.owner(busy.owner).name} has it.`);
    expect(names.transition(take.id).name).toBe('Take a job, in to_pickup');
  });

  it('tells an end from a blockage when a run stops', () => {
    const kinds = (givesBack: boolean) => {
      const { net, model } = queueNet(givesBack);
      return runReport(net, namesOf(net, model), simulateSystemNet(net, 100)).stopped!.map(({ kind }) => kind);
    };
    expect(kinds(true)).toEqual(['finished', 'finished']);
    expect(kinds(false)).toEqual(['finished', 'blocked']);
  });

  it('gives a job that fails its message', () => {
    const { net } = queueNet(true);
    net.transitions = [{ ...net.transitions[0], takes: [], to: 'wait', delay: 0 }];
    expect(runJob({ kind: 'run', net, seconds: 5 })).toEqual({ error: expect.stringContaining('never gets past 0 s') });
  });
});

describe('timeline', () => {
  const stays = (...edges: Array<[string, number]>): Stay[] => (
    edges.slice(0, -1).map(([place, from], index) => ({ place, from, to: edges[index + 1][1] }))
  );

  it('covers the whole row, and draws many short stays as one part', () => {
    const many = Array.from({ length: 5000 }, (_, i): [string, number] => [i % 2 ? 'a' : 'b', 100 + i / 100]);
    const parts = segmentsOf(stays(['a', 0], ...many, ['a', 150], ['', 200]), 200, 200);
    expect(parts).toEqual([{ place: 'a', x: 0, width: 100 }, { place: null, x: 100, width: 50 }, { place: 'a', x: 150, width: 50 }]);
  });

  it('leaves no gap for a stay that is too short to see', () => {
    expect(segmentsOf(stays(['a', 0], ['b', 50], ['c', 50.1], ['', 100]), 100, 100)).toEqual([
      { place: 'a', x: 0, width: 50 }, { place: 'c', x: 50, width: 50 },
    ]);
    expect(segmentsOf([], 0, 100)).toEqual([]);
  });

  it('keeps short blocked time visible and inside the row', () => {
    expect(marksOf([{ from: 10, to: 10.01 }, { from: 10.02, to: 10.03 }, { from: 100, to: 100 }], 100, 100)).toEqual([
      { x: 10, width: 1.0199999999999996 }, { x: 99, width: 1 },
    ]);
  });

  it('finds the stay at a time', () => {
    const row = stays(['a', 0], ['b', 10], ['c', 10], ['', 20]);
    expect([0, 9, 10, 20].map(time => intervalAt(row, time)!.place)).toEqual(['a', 'a', 'c', 'c']);
    expect(intervalAt(row, 21)).toBeUndefined();
  });

  it('writes round times', () => {
    expect(ticksOf(3600).map(({ label }) => label)).toEqual(['0 min', '10 min', '20 min', '30 min', '40 min', '50 min', '60 min']);
    expect(ticksOf(1e9).length).toBeLessThan(8);
    expect([20.84, 3600, 5430, 59.99].map(timeText)).toEqual(['20.8 s', '1 h', '1 h 30 min 30 s', '60 s']);
  });
});

describe('CSV', () => {
  it('quotes names and keeps a spreadsheet from reading a name as a formula', () => {
    expect(csvOf([['a,b', 'say "x"', '=1+1', 1.23456]])).toBe('"a,b","say ""x""",\'=1+1,1.235\r\n');
  });

  it('has the stays, the totals and the check', () => {
    const { net, names } = starter(homeMetamodel, homeModel);
    const report = runReport(net, names, simulateSystemNet(net, 3600));
    expect(timelineCsv(report)).toMatch(/,blocked,,\d+,\d+,\d+\r\n/);
    expect(runCsv(report)).toMatch(/time blocked,.+,.+,,900,s\r\n/);
    const check = checkSystemNet(net);
    const csv = checkCsv([{ name: 'First', report: checkReport(net, names, check) }], coverageReport(net, names, check));
    expect(csv).toContain('First,result,,,No owner can get stuck.');
  });
});

describe('the prediction next to a recorded run', () => {
  it('compares the order, the counts and the times of the steps of each owner', () => {
    const { net, model } = queueNet(true);
    const run = simulateSystemNet(net, 100);
    const [value, ...others] = comparePrediction(net, namesOf(net, model), run, [
      { owner: 'a', steps: [{ t: 2, transition: 'Take' }, { t: 9, transition: 'Finish' }, { t: 12, transition: 'Take' }] },
      { owner: 'not in the net', steps: [] },
    ]);
    expect(others).toEqual([]);
    expect(value).toEqual({
      owner: { id: 'a', name: 'Tank (1)' }, recorded: 3, predicted: 2, sameFromStart: 2,
      steps: [
        { transition: { name: 'Take' }, recorded: { times: 2, seconds: 2.5 }, predicted: { times: 1, seconds: 0 } },
        { transition: { name: 'Finish' }, recorded: { times: 1, seconds: 7 }, predicted: { times: 1, seconds: 5 } },
      ],
    });
  });
});
