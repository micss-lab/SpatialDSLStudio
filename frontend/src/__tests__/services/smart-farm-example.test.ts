import fs from 'fs';
import path from 'path';
import controllerProject from '../../examples/data/behaviour-controller-project.json';
import { Model } from '../../models/types';
import { behaviourFindings } from '../../services/behaviour/behaviour-analysis';
import { behaviourElements, behaviourLanguage } from '../../services/behaviour/behaviour-net';
import { ruleFindings, rulesOf } from '../../services/behaviour/rules';
import { exampleDataService } from '../../services/metamodel/exampleData.service';
import { evaluateSpatialRules, validateConcreteSyntaxMapVerticalPlacements, validateSpatialRules } from '../../services/spatial';
import { systemNetOf } from '../../services/system-net/system-net';
import { checkSystemNet, simulateSystemNet } from '../../services/system-net/timed-net';

const starter = exampleDataService.getStarterBundle('smart-farm');
const [metamodel] = starter.metamodels;
const [model] = starter.models;
const copy = (): Model => JSON.parse(JSON.stringify(model));
const byName = (target: Model, name: string) => target.elements.find(element => element.style.name === name)!;
const nameOf = (id: string) => model.elements.find(element => element.id === id)!.style.name as string;
const messages = (target: Model) => evaluateSpatialRules(metamodel, target).map(issue => issue.message);

describe('Smart Farm starter', () => {
  it('has rules, views and a model that agree', () => {
    expect(validateSpatialRules(metamodel.spatialRules, metamodel)).toEqual([]);
    expect(ruleFindings(metamodel, rulesOf(metamodel))).toEqual([]);
    expect(messages(model)).toEqual([]);
    const [viewpoint] = starter.viewpoints;
    viewpoint.representationDescriptions.forEach(({ concreteSyntaxByMetaClassId }) => {
      expect(validateConcreteSyntaxMapVerticalPlacements(concreteSyntaxByMetaClassId || {})).toEqual([]);
    });
    const kinds = new Set(viewpoint.representationDescriptions.map(({ id }) => id));
    expect(starter.views).toHaveLength(6);
    starter.views.forEach(view => {
      expect(kinds.has(view.representationDescriptionId!)).toBe(true);
      expect(view.includedElementIds!.every(id => model.elements.some(element => element.id === id))).toBe(true);
    });
  });

  it('reports a sensor on a path, a valve far from its field, and a field that no robot reaches', () => {
    const moved = copy();
    byName(moved, 'Soil NW').placement!.position = { x: -13400, y: 9000, z: 0 };
    byName(moved, 'Valve NE').placement!.position = { x: 0, y: 14500, z: 0 };
    byName(moved, 'East lane').placement!.position = { x: 40000, y: 0, z: 0 };
    const found = messages(moved);
    expect(found.some(message => message.includes('Soil NW') && message.includes('a robot can hit it'))).toBe(true);
    expect(found.some(message => message.includes('Valve NE'))).toBe(true);
    expect(found.some(message => message.includes('North-east field'))).toBe(true);
  });

  it('has behaviours without a problem, together also', () => {
    const language = behaviourLanguage(metamodel);
    expect(behaviourFindings(behaviourElements(model.elements, language), language)).toEqual([]);
    const { net, problems } = systemNetOf(model, metamodel);
    expect(problems).toEqual([]);
    const check = checkSystemNet(net!);
    expect(check).toMatchObject({ complete: true, deadlocks: 0, stuckSituations: 0 });
    expect(check.neverFired.filter(id => model.elements.some(element => element.id === id))).toEqual([]);
  });

  it('gives the pump to one valve at a time, and a job to each free robot', () => {
    const { net } = systemNetOf(model, metamodel);
    const steps = simulateSystemNet(net!, 3600).firings.filter(({ transition }) => model.elements.some(({ id }) => id === transition))
      .map(({ t, owner, transition }) => [t, nameOf(owner), nameOf(transition)] as const);
    const of = (owner: string) => steps.filter(step => step[1] === owner).map(([t, , step]) => [t, step]);
    // The three fields are dry at the same time. The IDs of the valves decide the order, and they are new in each project.
    const turns = ['Valve NW', 'Valve NE', 'Valve SW'].map(valve => of(valve).slice(0, 3)).sort((a, b) => Number(a[1][0]) - Number(b[1][0]));
    expect(turns).toEqual([900, 1100, 1300].map(start => [[900, 'Soil is dry'], [start, 'Start watering'], [start + 200, 'Stop watering']]));
    expect(of('Valve garden').slice(0, 2)).toEqual([[900, 'Soil is dry'], [1100, 'Soil is wet']]);
    ['Robot 1', 'Robot 2'].forEach(robot => {
      expect(of(robot).filter(([, step]) => step === 'At the field').length).toBeGreaterThan(10);
      expect(of(robot).filter(([, step]) => step === 'Charged').length).toBeGreaterThan(1);
    });
  });

  it('brings the behaviour controller with a pretend farm in My Files', () => {
    expect(starter.projects.map(project => [project.name, project.targetMetamodelId])).toEqual([['Smart Farm brain (Python)', metamodel.id]]);
    const [brain] = starter.projects;
    expect(brain.templates.map(template => template.templateContent)).toEqual(controllerProject.templates.map(template => template.templateContent));
    expect(brain.files).toEqual([{
      path: 'my_devices.py',
      content: fs.readFileSync(path.resolve(process.cwd(), '..', 'examples/own-brain/smart-farm/my_devices.py'), 'utf8'),
    }]);
  });
});
