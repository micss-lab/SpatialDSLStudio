import fs from 'fs';
import path from 'path';
import { Diagram, DiagramElement, Metamodel, Model, ModelElement, Viewpoint } from '../../models/types';
import metamodelData from '../../examples/data/smart-warehouse-metamodel.json';
import modelData from '../../examples/data/smart-warehouse-model.json';
import viewpointsData from '../../examples/data/smart-warehouse-viewpoints.json';
import viewsData from '../../examples/data/smart-warehouse-views.json';
import omniverseProject from '../../examples/data/smart-warehouse-omniverse-project.json';
import { metamodelService } from '../../services/metamodel';
import { withImports } from '../../services/libraries';
import { exampleDataService } from '../../services/metamodel/exampleData.service';
import { modelService } from '../../services/model';
import { jsService } from '../../services/constraint';
import { modelValidationService } from '../../services/model/model-validation.service';
import { concreteSyntaxResolver, isDrawnIn3D } from '../../services/diagram/concrete-syntax.resolver';
import { viewProjectionService } from '../../services/diagram/view-projection.service';
import viewpointService from '../../services/viewpoint.service';
import { codegenContextBuilderService } from '../../services/codegeneration/codegen-context-builder.service';
import { AssetBindings } from '../../services/codegeneration/packaging/scene-assets';
import { getElementLabel } from '../../components/diagram/2d/utils/appearanceUtils';

const metamodel = withImports(metamodelData as unknown as Metamodel);
const model = modelData as unknown as Model;
const viewpoints = viewpointsData as unknown as Viewpoint[];
const views = viewsData as unknown as Diagram[];

const BEHAVIOUR_CLASSES = ['StateMachine', 'State', 'RobotTransition', 'PetriNet', 'WarehousePlace', 'RobotNetTransition', 'Arc'];
const classId = (name: string, target: Metamodel = metamodel) => target.classes.find(cls => cls.name === name)!.id;
const named = (name: string, target: Model = model) => target.elements.find(element => element.style.name === name)!;
const nameOf = (id: string | undefined) => model.elements.find(element => element.id === id)?.style.name;
const isBehaviour = (target: Metamodel) => {
  const ids = new Set(BEHAVIOUR_CLASSES.map(name => classId(name, target)));
  return (element: ModelElement) => ids.has(element.modelElementId);
};

const validate = (target: Model, targetMetamodel: Metamodel) => {
  jest.spyOn(metamodelService, 'getMetamodelById').mockReturnValue(targetMetamodel);
  return modelValidationService.validateModel(target).issues;
};

/** The names of the constraints, the locations of the behaviour checks and the other messages that fail, for each element ID. */
const failedChecksByElement = (target: Model, targetMetamodel: Metamodel) => {
  const constraints = targetMetamodel.classes.flatMap(cls => cls.constraints || []);
  const checks = new Map<string, string[]>();
  validate(target, targetMetamodel).forEach(issue => {
    const name = constraints.find(constraint => constraint.id === issue.constraintId)?.name
      || (issue.location?.startsWith('behaviour') ? issue.location : issue.message);
    const elementId = issue.elementId || '';
    checks.set(elementId, [...(checks.get(elementId) || []), name]);
  });
  return checks;
};

const failedChecks = (target: Model, targetMetamodel: Metamodel, element: ModelElement) =>
  failedChecksByElement(target, targetMetamodel).get(element.id) || [];

const behaviourIssues = (target: Model, targetMetamodel: Metamodel) => {
  const robotClass = classId('MobileRobot', targetMetamodel);
  const checks = failedChecksByElement(target, targetMetamodel);
  return target.elements
    .filter(element => isBehaviour(targetMetamodel)(element) || element.modelElementId === robotClass)
    .flatMap(element => (checks.get(element.id) || [])
      .filter(check => element.modelElementId !== robotClass || check.startsWith('behaviour'))
      .map(check => `${element.style.name}: ${check}`));
};

beforeAll(() => jsService.setModelService(modelService));
afterEach(() => jest.restoreAllMocks());

describe('Smart Warehouse behaviour models', () => {
  it('gives the starter the brain cycle as the default state machine', () => {
    const stateMachine = named('Default robot cycle');
    const states = (stateMachine.references.states as string[]).map(id => model.elements.find(element => element.id === id)!);
    const transitions = (stateMachine.references.transitions as string[])
      .map(id => model.elements.find(element => element.id === id)!)
      .map(transition => [
        nameOf(transition.references.source as string),
        nameOf(transition.references.target as string),
        transition.style.Guard,
        transition.style.Action,
      ]);

    expect(stateMachine.style.Default).toBe(true);
    expect(states.map(state => [state.style.name, state.style.Initial])).toEqual([
      ['to_pickup', true], ['to_dropoff', false], ['to_charge', false], ['charging', false],
    ]);
    expect(transitions).toEqual([
      ['to_pickup', 'to_dropoff', 'Arrived', 'Pick, GoToDropoff'],
      ['to_dropoff', 'to_pickup', 'Arrived', 'Drop, GoToPickup'],
      ['to_pickup', 'to_charge', 'BatteryLow', 'GoToCharger'],
      ['to_dropoff', 'to_charge', 'BatteryLow', 'GoToCharger'],
      ['to_charge', 'charging', 'Arrived', 'Charge'],
      ['charging', 'to_pickup', 'BatteryFull', 'GoToPickup'],
    ]);
    model.elements
      .filter(element => element.modelElementId === classId('MobileRobot'))
      .forEach(robot => expect(robot.references.behaviour).toBeUndefined());
  });

  it('gives the starter a Petri net in which robots share one charger of capacity 1', () => {
    const net = named('Shared charger');
    const charger = named('Charger free');
    const arcs = (net.references.arcs as string[]).map(id => model.elements.find(element => element.id === id)!);
    const claims = (net.references.transitions as string[])
      .filter(id => arcs.some(arc => arc.references.fromPlace === charger.id && arc.references.toTransition === id))
      .map(nameOf);

    expect(net.style.Default).toBe(false);
    expect(charger.style).toEqual(expect.objectContaining({ InitialTokens: 1, Capacity: 1 }));
    expect(nameOf(charger.references.charger as string)).toBe('Idle Location');
    expect(claims).toEqual([
      'Claim the charger on the way to a pickup',
      'Claim the charger on the way to a drop-off',
    ]);
    expect(arcs.filter(arc => arc.references.toPlace === charger.id).map(arc => nameOf(arc.references.fromTransition as string)))
      .toEqual(['Release the charger']);
  });

  it('validates both starter behaviours with no issues, also in a remapped starter', () => {
    expect(behaviourIssues(model, metamodel)).toEqual([]);

    const starter = exampleDataService.getStarterBundle('smart-warehouse', 'behaviour-test');
    expect(behaviourIssues(starter.models[0], starter.metamodels[0])).toEqual([]);
  });

  it.each([
    ['two initial states', 'to_dropoff', (state: ModelElement) => { state.style.Initial = true; }, 'Default robot cycle', 'behaviourStructure.start'],
    ['a second default behaviour', 'Shared charger', (net: ModelElement) => { net.style.Default = true; }, 'Shared charger', 'behaviourStructure.default'],
    ['a guard outside the language', 'Charged', (transition: ModelElement) => { transition.style.Guard = 'Sometimes'; }, 'Charged', 'behaviourWords.unknown'],
    ['an action outside the language', 'Pick', (transition: ModelElement) => { transition.style.Action = 'Pick, Fly'; }, 'Pick', 'behaviourWords.unknown'],
    ['a charger with a pickup action', 'Claim the charger on the way to a pickup', (transition: ModelElement) => { transition.style.Action = 'GoToPickup'; }, 'Claim the charger on the way to a pickup', 'Destination fits the action'],
    ['more tokens than the capacity', 'Charger free', (place: ModelElement) => { place.style.InitialTokens = 2; }, 'Charger free', 'behaviourStructure.tokens'],
    ['a place for a charger and a walkway', 'Charger free', (place: ModelElement) => {
      place.references.walkway = named('Pathway Area').id;
    }, 'Charger free', 'One charger or walkway'],
    ['an arc between two places', 'Arc 1', (arc: ModelElement) => { arc.references = { fromPlace: arc.references.fromPlace, toPlace: arc.references.fromPlace }; }, 'Arc 1', 'behaviourStructure.arcEnds'],
  ])('reports %s', (_case, elementName, change, reportedOn, constraintName) => {
    const copy = JSON.parse(JSON.stringify(model)) as Model;
    change(named(elementName, copy));
    expect(failedChecks(copy, metamodel, named(reportedOn, copy))).toEqual([constraintName]);
  });

  it('has the guard and action words that the robot brain runs', () => {
    const brain = fs.readFileSync(path.resolve(process.cwd(), '../examples/omniverse-assets/warehouse_sim/behaviour.py'), 'utf8');
    const brainWords = (name: string) => Array.from(brain.match(new RegExp(`^${name} = \\((.*)\\)$`, 'm'))![1].matchAll(/"([^"]*)"/g), ([, word]) => word)
      .filter(Boolean);
    const words = (setting: string) => (metamodel.enums || []).find(metaEnum => metaEnum.id === metamodel.imports![0].settings![setting])!
      .literals.map(literal => literal.name);

    expect(words('guardWords')).toEqual(brainWords('GUARDS'));
    expect(words('actionWords')).toEqual(brainWords('ACTIONS'));
  });

  it('accepts only the dispatch policies that the robot brain accepts', () => {
    const dispatch = fs.readFileSync(path.resolve(process.cwd(), '../examples/omniverse-assets/warehouse_sim/dispatch.py'), 'utf8');
    const policies = Array.from(dispatch.match(/^POLICIES = \((.*)\)$/m)![1].matchAll(/"([^"]+)"/g), ([, policy]) => policy);
    expect(policies).toEqual(['nearest-first', 'priority-first', 'fifo']);

    const copy = JSON.parse(JSON.stringify(model)) as Model;
    const controller = named('Main Controller', copy);
    const checksFor = (policy: string) => {
      controller.style.DispatchPolicy = policy;
      return failedChecks(copy, metamodel, controller);
    };
    [...policies, ' FIFO ', ''].forEach(policy => expect(checksFor(policy)).toEqual([]));
    ['round-robin', 'nearest first', ' '].forEach(policy => expect(checksFor(policy)).toEqual(['Dispatch policy']));
  });

  it('reports the deadlock and the transitions that never fire on the behaviour elements', () => {
    const copy = JSON.parse(JSON.stringify(model)) as Model;
    named('Charging', copy).style.Capacity = 0;
    const issues = validate(copy, metamodel).filter(issue => issue.location?.startsWith('behaviourAnalysis'));

    expect(issues.map(issue => [issue.severity, nameOf(issue.elementId), issue.location])).toEqual([
      ['error', 'Shared charger', 'behaviourAnalysis.deadlock'],
      ['error', 'Start charging', 'behaviourAnalysis.deadTransition'],
      ['error', 'Release the charger', 'behaviourAnalysis.deadTransition'],
    ]);
    expect(issues[0].message).toContain('1 owner in "To charger"');
    expect(issues[0].message).toContain('This check treats every guard as possibly true.');
  });

  it('reports a net transition without an output arc and a state transition without a target', () => {
    const outputArc = model.elements.find(element => element.references.fromTransition === named('Start charging').id)!;
    const withoutOutput = JSON.parse(JSON.stringify(model)) as Model;
    withoutOutput.elements = withoutOutput.elements.filter(element => element.id !== outputArc.id);
    const net = named('Shared charger', withoutOutput);
    net.references.arcs = (net.references.arcs as string[]).filter(id => id !== outputArc.id);

    const withoutTarget = JSON.parse(JSON.stringify(model)) as Model;
    delete named('Charged', withoutTarget).references.target;

    expect(failedChecks(withoutOutput, metamodel, named('Start charging'))).toEqual(['behaviourStructure.transitionArcs']);
    expect(failedChecks(withoutTarget, metamodel, named('Charged'))).toEqual(["Required reference 'target' is missing"]);
  });
});

describe('Smart Warehouse behaviour views', () => {
  const operations = viewpoints.find(viewpoint => viewpoint.name === 'Warehouse Operations')!;
  const behaviour = viewpoints.find(viewpoint => viewpoint.name === 'Robot Behaviour')!;

  const materialize = (view: Diagram) => {
    const representation = behaviour.representationDescriptions.find(candidate => candidate.id === view.representationDescriptionId)!;
    jest.spyOn(modelService, 'getModelById').mockReturnValue(model);
    jest.spyOn(metamodelService, 'getMetamodelById').mockReturnValue(metamodel);
    jest.spyOn(viewpointService, 'resolveRepresentationDescription').mockReturnValue({ viewpoint: behaviour, representationDescription: representation });
    const elements = viewProjectionService.materializeDiagram(view).elements;
    const nodes = elements.filter(element => element.type === 'node');
    const edges = elements.filter(element => element.type === 'edge');
    return { representation, nodes, edges };
  };

  const crossesBox = (from: DiagramElement, to: DiagramElement, box: DiagramElement) => {
    const centre = (node: DiagramElement) => ({ x: node.x! + node.width! / 2, y: node.y! + node.height! / 2 });
    const [a, b] = [centre(from), centre(to)];
    return Array.from({ length: 99 }, (_, step) => (step + 1) / 100).some(t => {
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      return x > box.x! && x < box.x! + box.width! && y > box.y! && y < box.y! + box.height!;
    });
  };

  it.each([
    ['Default Robot Cycle View', 10, 12],
    ['Shared Charger Net View', 26, 30],
  ])('shows %s in 2D with every element, its arrows, and clear lines', (viewName, nodeCount, edgeCount) => {
    const view = views.find(candidate => candidate.name === viewName)!;
    const { nodes, edges } = materialize(view);
    const byId = new Map(nodes.map(node => [node.id, node]));
    const blocked = edges.flatMap(edge => nodes
      .filter(node => node.id !== edge.sourceId && node.id !== edge.targetId)
      .filter(node => crossesBox(byId.get(edge.sourceId!)!, byId.get(edge.targetId!)!, node))
      .map(node => `${edge.id} through ${node.style.name}`));

    expect(nodes).toHaveLength(nodeCount);
    expect(nodes.map(node => node.id).sort()).toEqual([...view.includedElementIds!].sort());
    expect(edges).toHaveLength(edgeCount);
    expect(blocked).toEqual([]);
  });

  it('draws states as rounded boxes, places with their token count, and transitions with their guard and actions', () => {
    const cycle = materialize(views.find(view => view.name === 'Default Robot Cycle View')!);
    const net = materialize(views.find(view => view.name === 'Shared Charger Net View')!);
    const appearance = (representation: typeof cycle.representation, name: string) => (
      concreteSyntaxResolver.resolve2D(named(name), metamodel, representation, behaviour)
    );
    const label = (nodes: DiagramElement[], representation: typeof cycle.representation, name: string) => (
      getElementLabel(nodes.find(node => node.id === named(name).id)!, model, appearance(representation, name).labelFormat)
    );

    expect(appearance(cycle.representation, 'to_pickup').shape).toBe('rounded-rectangle');
    expect(label(cycle.nodes, cycle.representation, 'Picked up')).toBe('[Arrived] Pick, GoToDropoff');
    expect(appearance(net.representation, 'Charger free').shape).toBe('circle');
    expect(label(net.nodes, net.representation, 'Charger free')).toBe('Charger free (1)');
    expect(label(net.nodes, net.representation, 'Arc 1')).toBe('1');
  });

  it('never draws a behaviour element in 3D, and still draws the floor plan', () => {
    const drawn = (className: string, viewpoint: Viewpoint) => viewpoint.representationDescriptions
      .filter(representation => representation.kind === 'diagram' && representation.visibleMetaClassIds.includes(classId(className)))
      .map(representation => isDrawnIn3D(concreteSyntaxResolver.resolve3D(
        { id: 'probe', modelElementId: classId(className), style: {}, references: {} },
        metamodel,
        representation,
        viewpoint
      )));

    BEHAVIOUR_CLASSES.filter(name => !['StateMachine', 'PetriNet'].includes(name))
      .forEach(name => {
        expect(drawn(name, behaviour).length).toBeGreaterThan(0);
        expect([name, drawn(name, behaviour).some(Boolean)]).toEqual([name, false]);
      });
    ['MobileRobot', 'PathwayArea', 'NoGoArea'].forEach(name => expect(drawn(name, operations).every(Boolean)).toBe(true));
  });

  it('leaves behaviour elements out of the placed elements that generators draw', () => {
    const context = codegenContextBuilderService.prepareMultiElementContext(
      model.elements,
      { id: 'diagram', name: 'Diagram', modelId: model.id, elements: [] } as Diagram,
      metamodel
    );
    const plan = codegenContextBuilderService.planSceneAssets(
      model.elements,
      metamodel,
      omniverseProject.assets as unknown as AssetBindings
    );

    expect(Object.keys(context.placedElementsByClassName).filter(name => BEHAVIOUR_CLASSES.includes(name))).toEqual([]);
    expect(Object.keys(context.elementsByClassName)).toEqual(expect.arrayContaining(BEHAVIOUR_CLASSES));
    expect(plan.warnings.filter(warning => BEHAVIOUR_CLASSES.some(name => warning.includes(name)))).toEqual([]);
  });
});
