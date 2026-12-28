import Handlebars from 'handlebars';
import { runTimes, sceneNodes, sceneNotation, trackPoseAt } from '../../services/cloud-run/run-player';
import { commandNotebook, notebookTemplate } from '../../services/cloud-run/notebook-template';
import { readRunNotebook } from '../../services/cloud-run/run-notebook';
import { compileTemplate } from '../../services/codegeneration/raw-blocks';
import { parseSimulationReport, SimulationReport } from '../../services/simulation-results.service';
import { Metamodel, Model, Viewpoint } from '../../models/types';

const track = { elementId: 'a', t: [0, 1, 3], x: [0, 100, 300], y: [0, 0, 0], z: [0, 0, 0], rotationZ: [170, -170, -170] };
const step = { elementId: 'go', elementName: 'go', className: 'Step' };
const report: SimulationReport = {
  provenance: { modelId: 'm', modelHash: 'h', observation: { source: 'mine', durationS: 3, samples: 3 } },
  ruleFindings: [], deviations: [], tracks: [track],
  behaviour: [{ robot: { elementId: 'a', elementName: 'A', className: 'Pump' }, steps: [{ t: 4, transition: step, behaviour: step }] }],
};

describe('playing a run', () => {
  it('puts an element between two records, over the short way for the angle', () => {
    expect(trackPoseAt(track, 0.5)).toEqual({ x: 50, y: 0, z: 0, rotationZ: 180 });
    expect(trackPoseAt(track, 2)).toMatchObject({ x: 200, rotationZ: -170 });
    expect(trackPoseAt(track, -1).x).toBe(0);
    expect(trackPoseAt(track, 9).x).toBe(300);
  });

  it('lasts until the last pose or step', () => {
    expect(runTimes(report)).toEqual({ start: 0, end: 4 });
  });

  it('draws the elements of each language that have a place', () => {
    const metamodel = {
      id: 'mm', classes: [
        { id: 'pump', name: 'Pump', superTypes: [], attributes: [], references: [], placement: '3d' },
        { id: 'plan', name: 'Plan', superTypes: [], attributes: [], references: [], placement: 'none' },
      ],
    } as unknown as Metamodel;
    const element = (id: string, modelElementId: string, placement?: object) => ({ id, modelElementId, style: { name: id }, references: {}, placement });
    const model = {
      id: 'm', elements: [element('a', 'pump', { position: { x: 1, y: 2, z: 3 } }), element('b', 'pump'), element('c', 'plan')],
    } as unknown as Model;

    expect(sceneNodes(model, metamodel)).toMatchObject([{ id: 'a', type: 'node', placement: { position: { x: 1, y: 2, z: 3 } } }]);

    const diagram = (name: string, visibleMetaClassIds: string[], isDefault = false) => ({ id: name, name, kind: 'diagram', visibleMetaClassIds, isDefault });
    const viewpoints = [
      { id: 'behaviour', metamodelId: 'mm', isDefault: true, representationDescriptions: [diagram('states', ['plan'], true), diagram('site', ['pump'])] },
      { id: 'strange', metamodelId: 'other', representationDescriptions: [diagram('all', [])] },
    ] as unknown as Viewpoint[];
    expect(sceneNotation(metamodel, viewpoints)).toMatchObject({ viewpoint: { id: 'behaviour' }, representationDescription: { id: 'site' } });
    expect(sceneNotation(metamodel, viewpoints.slice(1))).toEqual({});
    const states = { representationDescription: viewpoints[0].representationDescriptions[0] };
    const site = {
      representationDescription: { ...viewpoints[0].representationDescriptions[1], concreteSyntaxByMetaClassId: { pump: { two_d: { fillColor: '#16A34A' } } } },
    };
    expect(JSON.parse(sceneNodes(model, metamodel, site)[0].style.appearance)).toMatchObject({ fillColor: '#16A34A' });
    expect(sceneNodes(model, metamodel, states)).toEqual([]);
    expect(sceneNodes(model, metamodel, states, new Set(['a']))).toHaveLength(1);
  });

  it('reads reports with and without paths, and of runs without positions', () => {
    expect(parseSimulationReport(JSON.stringify(report))).toEqual(report);
    expect(parseSimulationReport(JSON.stringify({ ...report, tracks: undefined })).tracks).toBeUndefined();
    const software = { ...report, tracks: [], provenance: { ...report.provenance, observation: { source: 'mine', durationS: 4, samples: 0 } } };
    expect(parseSimulationReport(JSON.stringify(software)).provenance.observation.samples).toBe(0);
    expect(() => parseSimulationReport(JSON.stringify({ ...software, behaviour: [] }))).toThrow();
    expect(() => parseSimulationReport(JSON.stringify({ ...report, tracks: [{ ...track, x: [1] }] }))).toThrow();
  });
});

describe('a notebook of the user', () => {
  it('runs any command and asks for it before each run', () => {
    const content = commandNotebook('java -jar "a b.jar" > {{x}}', true);

    expect(readRunNotebook('run.ipynb', content)).toMatchObject({
      gpu: true, accelerator: 'nvidiaTeslaT4', settings: [{ name: 'COMMAND', default: 'java -jar "a b.jar" > {{x}}' }],
    });
  });

  it('comes out of the template as it went in', () => {
    const content = commandNotebook('echo "{{name}} {{{{raw}}}} {{{{/raw}}}} {{/if}}"', false);
    const template = notebookTemplate('my {{x}}/run.ipynb', content);

    expect(template.outputPattern).toBe('my __x___run.ipynb');
    expect(JSON.parse(compileTemplate(Handlebars, template.templateContent)({}))).toEqual(JSON.parse(content));
  });

  it('refuses a file that is not a notebook', () => {
    expect(() => notebookTemplate('run.py', '{}')).toThrow('Choose a notebook');
    expect(() => notebookTemplate('run.ipynb', '{}')).toThrow('no list of cells');
  });
});
