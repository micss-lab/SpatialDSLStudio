import metamodelData from '../../examples/data/smart-home-metamodel.json';
import modelData from '../../examples/data/smart-home-model.json';
import viewsData from '../../examples/data/smart-home-views.json';
import viewpointsData from '../../examples/data/smart-home-viewpoints.json';
import { Diagram, DiagramElement, Metamodel, Model, Viewpoint } from '../../models/types';
import { getLibrary, withImports } from '../../services/libraries';
import { metamodelService } from '../../services/metamodel';
import { modelService } from '../../services/model';
import viewpointService from '../../services/viewpoint.service';
import { viewProjectionService } from '../../services/diagram/view-projection.service';
import { concreteSyntaxResolver, isDrawnIn3D } from '../../services/diagram/concrete-syntax.resolver';
import { getElementLabel } from '../../components/diagram/2d/utils/appearanceUtils';
import { exampleDataService } from '../../services/metamodel/exampleData.service';
import { modelValidationService } from '../../services/model/model-validation.service';
import { ModelMigrationService } from '../../services/model/model-migration.service';
import { ModelElementCrudService } from '../../services/model/model-element-crud.service';
import { behaviourElements, behaviourLanguage, modelBehaviours, ownerBehaviours } from '../../services/behaviour/behaviour-net';
import { behaviourFindings, reachabilityGraph } from '../../services/behaviour/behaviour-analysis';
import { ruleFindings, rulesOf, rulesText } from '../../services/behaviour/rules';

const metamodel = withImports(metamodelData as unknown as Metamodel);
const model = modelData as unknown as Model;
const views = viewsData as unknown as Diagram[];
const viewpoint = (viewpointsData as unknown as Viewpoint[])[0];
const library = getLibrary('spatialdsl.behaviour', 1)!;

const classId = (name: string, target: Metamodel = metamodel) => target.classes.find(metaClass => metaClass.name === name)!.id;
const enumId = (name: string, target: Metamodel = metamodel) => target.enums!.find(metaEnum => metaEnum.name === name)!.id;
const named = (name: string, target: Model = model) => target.elements.find(element => element.style.name === name)!;
const nameOf = (id: string, target: Model = model) => target.elements.find(element => element.id === id)!.style.name;

const behavioursOf = (target: Model, targetMetamodel: Metamodel) => {
  const language = behaviourLanguage(targetMetamodel);
  return { language, elements: behaviourElements(target.elements, language) };
};

const validate = (target: Model, targetMetamodel: Metamodel) => {
  jest.spyOn(metamodelService, 'getMetamodelById').mockReturnValue(targetMetamodel);
  return modelValidationService.validateModel(target).issues;
};

afterEach(() => jest.restoreAllMocks());

describe('Smart Home behaviours', () => {
  it('imports the Behaviour library with the home guard and action words and their rules', () => {
    const own = metamodelData as unknown as Metamodel;
    expect(own.imports).toEqual([{
      library: 'spatialdsl.behaviour',
      version: 1,
      settings: { guardWords: enumId('HomeGuards', own), actionWords: enumId('HomeActions', own), rules: rulesText(rulesOf(own)) },
    }]);
    expect(metamodel.classes.filter(metaClass => metaClass.importedFrom).map(metaClass => metaClass.name))
      .toEqual(library.classes.map(metaClass => metaClass.name));

    const rules = rulesOf(metamodel);
    expect(ruleFindings(metamodel, rules)).toEqual([]);
    expect(rules.movement).toBeUndefined();

    const { language } = behavioursOf(model, metamodel);
    expect(Object.keys(rules.guards)).toEqual(language.guards.words);
    expect(Object.keys(rules.actions)).toEqual(language.actions.words);
    expect(language.guards.words).toEqual(['MotionDetected', 'NoMotion', 'TooCold', 'WarmEnough']);
    expect(language.actions.words).toEqual(['TurnOn', 'TurnOff', 'StartHeating', 'StopHeating']);
    expect(language.roles[classId('SmartPlug')]).toEqual(['BehaviourOwner']);
    expect(language.roles[classId('Thermostat')]).toEqual(['BehaviourOwner']);
    expect(language.roles[classId('MotionSensor')]).toEqual([]);
    expect(language.roles[classId('DeviceTransition')]).toEqual(['Transition']);
    expect(language.roles[classId('DeviceNetTransition')]).toEqual(['NetTransition']);
    expect(language.parameters[classId('DeviceTransition')].map(reference => [reference.name, reference.target]))
      .toEqual([['sensor', classId('MotionSensor')]]);
  });

  it('validates with no issues, spatial rules and behaviour checks included, also in a remapped starter', () => {
    expect(validate(model, metamodel)).toEqual([]);

    const starter = exampleDataService.getStarterBundle('smart-home', 'home-behaviour-test');
    expect(starter.metamodels[0].classes.filter(metaClass => metaClass.importedFrom)).toHaveLength(library.classes.length);
    expect(validate(starter.models[0], starter.metamodels[0])).toEqual([]);
    const { language, elements } = behavioursOf(starter.models[0], starter.metamodels[0]);
    expect(behaviourFindings(elements, language)).toEqual([]);
  });

  it('keeps a place without a Capacity when Studio loads the model or adds a place, so the places have no limit', () => {
    jest.spyOn(metamodelService, 'getMetamodelById').mockReturnValue(metamodel);
    const loaded: Model = JSON.parse(JSON.stringify(model));
    new ModelMigrationService().migrateNewAttributesOnLoad([loaded]);
    const added = new ModelElementCrudService().addModelElement(loaded, classId('Place'), jest.fn(), { name: 'Spare' })!;

    expect(['Idle', 'Heating', 'Spare'].map(name => named(name, loaded).style.Capacity)).toEqual([undefined, undefined, undefined]);
    expect(added.style.InitialTokens).toBe(0);
    const { language, elements } = behavioursOf(loaded, metamodel);
    expect(behaviourFindings(elements.filter(element => element.id !== added.id), language)).toEqual([]);
  });

  it('gives Plug logic to the three smart plugs and Heating budget to the two thermostats, and no token to other devices', () => {
    const { elements } = behavioursOf(model, metamodel);
    const { netIdByOwner } = ownerBehaviours(elements);

    expect(Object.fromEntries(Object.entries(netIdByOwner).map(([owner, net]) => [nameOf(owner), nameOf(net)]))).toEqual({
      'PLUG-LIV': 'Plug logic',
      'PLUG-KIT': 'Plug logic',
      'PLUG-BED': 'Plug logic',
      'TH-LIV': 'Heating budget',
      'TH-BED': 'Heating budget',
    });
    expect(modelBehaviours(elements).map(({ net, owners }) => [net.name, net.source, owners])).toEqual([
      ['Plug logic', 'StateMachine', 3],
      ['Heating budget', 'PetriNet', 2],
    ]);
  });

  it('passes the motion sensor of each plug transition to the runtime as a parameter', () => {
    const { elements } = behavioursOf(model, metamodel);
    const plugLogic = modelBehaviours(elements).find(({ net }) => net.name === 'Plug logic')!.net;

    expect(plugLogic.transitions.map(transition => [transition.name, transition.guard, transition.actions, transition.params]))
      .toEqual([
        ['Motion seen', 'MotionDetected', ['TurnOn'], { sensor: named('MS-HALL').id }],
        ['No motion', 'NoMotion', ['TurnOff'], { sensor: named('MS-HALL').id }],
      ]);
  });

  it.each([2, 3])('never lets two of %i thermostats heat at the same time', thermostats => {
    const { elements } = behavioursOf(model, metamodel);
    const net = modelBehaviours(elements).find(({ net: candidate }) => candidate.name === 'Heating budget')!.net;
    const heating = net.places.findIndex(place => place.name === 'Heating');
    const powerFree = net.places.findIndex(place => place.name === 'Power free');

    const graph = reachabilityGraph(net, thermostats);

    expect(graph.complete).toBe(true);
    expect(Math.max(...graph.markings.map(marking => marking[heating]))).toBe(1);
    expect(graph.markings.every(marking => marking[heating] + marking[powerFree] === 1)).toBe(true);
    expect(graph.markings).toHaveLength(2);
  });

  it('reports a deadlock when Stop heating does not give the power token back', () => {
    const copy = JSON.parse(JSON.stringify(model)) as Model;
    const giveBack = named('Arc 6', copy);
    expect([nameOf(giveBack.references.fromTransition as string), nameOf(giveBack.references.toPlace as string)])
      .toEqual(['Stop heating', 'Power free']);
    copy.elements = copy.elements.filter(element => element !== giveBack);
    const net = named('Heating budget', copy);
    net.references.arcs = (net.references.arcs as string[]).filter(id => id !== giveBack.id);
    const { language, elements } = behavioursOf(copy, metamodel);

    const findings = behaviourFindings(elements, language);

    expect(findings.map(finding => [finding.location, nameOf(finding.elementId!, copy)]))
      .toEqual([['behaviourAnalysis.deadlock', 'Heating budget']]);
    expect(findings[0].message).toContain('no transition can fire when there is 2 owners in "Idle"');
  });
});

describe('Smart Home behaviour views', () => {
  const materialize = (view: Diagram) => {
    const representation = viewpoint.representationDescriptions.find(candidate => candidate.id === view.representationDescriptionId)!;
    jest.spyOn(modelService, 'getModelById').mockReturnValue(model);
    jest.spyOn(metamodelService, 'getMetamodelById').mockReturnValue(metamodel);
    jest.spyOn(viewpointService, 'resolveRepresentationDescription').mockReturnValue({ viewpoint, representationDescription: representation });
    const elements = viewProjectionService.materializeDiagram(view).elements;
    return {
      representation,
      nodes: elements.filter(element => element.type === 'node'),
      edges: elements.filter(element => element.type === 'edge'),
    };
  };
  const partsOf = (name: string) => {
    const references = named(name).references;
    return [references.states, references.transitions, references.places, references.arcs]
      .flatMap(value => (Array.isArray(value) ? value as string[] : []));
  };
  const crossesBox = (from: DiagramElement, to: DiagramElement, box: DiagramElement) => {
    const centre = (item: DiagramElement) => ({ x: item.x! + item.width! / 2, y: item.y! + item.height! / 2 });
    const [a, b] = [centre(from), centre(to)];
    return Array.from({ length: 99 }, (_, step) => (step + 1) / 100).some(t => {
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      return x > box.x! && x < box.x! + box.width! && y > box.y! && y < box.y! + box.height!;
    });
  };

  it.each([
    ['Plug Logic', 'State Machine', 'Plug logic', 4, 4],
    ['Heating Budget', 'Petri Net', 'Heating budget', 11, 12],
  ])('shows %s in the %s diagram with every part of the behaviour, its arrows, and clear lines', (viewName, diagram, behaviour, nodeCount, edgeCount) => {
    const view = views.find(candidate => candidate.name === viewName)!;
    const { representation, nodes, edges } = materialize(view);
    const byId = new Map(nodes.map(item => [item.id, item]));
    const blocked = edges.flatMap(edge => nodes
      .filter(item => item.id !== edge.sourceId && item.id !== edge.targetId)
      .filter(item => crossesBox(byId.get(edge.sourceId!)!, byId.get(edge.targetId!)!, item))
      .map(item => `${edge.id} through ${item.style.name}`));

    expect(representation.name).toBe(diagram);
    expect([...view.includedElementIds!].sort()).toEqual(partsOf(behaviour).sort());
    expect(nodes.map(item => item.id).sort()).toEqual([...view.includedElementIds!].sort());
    expect(edges).toHaveLength(edgeCount);
    expect(nodes).toHaveLength(nodeCount);
    expect(blocked).toEqual([]);
  });

  it('draws states as rounded boxes, places with their token count, and transitions with their guard and actions', () => {
    const plug = materialize(views.find(view => view.name === 'Plug Logic')!);
    const heating = materialize(views.find(view => view.name === 'Heating Budget')!);
    const label = (drawn: typeof plug, name: string) => getElementLabel(
      drawn.nodes.find(item => item.id === named(name).id)!,
      model,
      concreteSyntaxResolver.resolve2D(named(name), metamodel, drawn.representation, viewpoint).labelFormat
    );

    expect(concreteSyntaxResolver.resolve2D(named('Off'), metamodel, plug.representation, viewpoint).shape).toBe('rounded-rectangle');
    expect(label(plug, 'Motion seen')).toBe('[MotionDetected] TurnOn');
    expect(concreteSyntaxResolver.resolve2D(named('Power free'), metamodel, heating.representation, viewpoint).shape).toBe('circle');
    expect(label(heating, 'Power free')).toBe('Power free (1)');
    expect(label(heating, 'Start heating')).toBe('[TooCold] StartHeating');
    expect(label(heating, 'Arc 1')).toBe('1');
  });

  it('never draws a behaviour element in 3D', () => {
    ['State', 'DeviceTransition', 'Place', 'DeviceNetTransition', 'Arc'].forEach(name => {
      const representations = viewpoint.representationDescriptions
        .filter(representation => representation.kind === 'diagram' && representation.visibleMetaClassIds.includes(classId(name)));
      expect([name, representations.length]).toEqual([name, 1]);
      expect([name, isDrawnIn3D(concreteSyntaxResolver.resolve3D(
        { id: 'probe', modelElementId: classId(name), style: {}, references: {} },
        metamodel,
        representations[0],
        viewpoint
      ))]).toEqual([name, false]);
    });
  });
});
