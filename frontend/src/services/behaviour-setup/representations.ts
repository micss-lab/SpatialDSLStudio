import { v4 as uuidv4 } from 'uuid';
import {
  ConcreteSyntax, ConcreteSyntaxEdge, MetaClass, Metamodel, RepresentationDescription, RepresentationPropertySection, Viewpoint,
} from '../../models/types';
import { BehaviourRole, behaviourLanguage } from '../behaviour/behaviour-net';
import { BehaviourKinds, TRANSITION_NOTATION, behaviourClassId, uniqueName } from './language';

const NOTATION: Partial<Record<BehaviourRole, ConcreteSyntax>> = {
  State: {
    two_d: {
      shape: 'rounded-rectangle', fillColor: '#e3f2fd', strokeColor: '#1565c0', strokeWidth: 2,
      labelPosition: 'inside', fontColor: '#0d47a1', defaultSize: { width: 130, height: 50 },
    },
  },
  Place: {
    two_d: {
      shape: 'circle', fillColor: '#ffffff', strokeColor: '#2e7d32', strokeWidth: 2,
      labelPosition: 'below', labelFormat: '{name} ({InitialTokens})', defaultSize: { width: 60, height: 60 },
    },
  },
  Arc: {
    two_d: {
      shape: 'circle', fillColor: '#37474f', strokeColor: '#37474f', strokeWidth: 1,
      labelPosition: 'below', labelFormat: '{Weight}', fontSize: 10, defaultSize: { width: 10, height: 10 },
    },
  },
  Transition: TRANSITION_NOTATION,
  NetTransition: TRANSITION_NOTATION,
};

interface DiagramKind {
  key: keyof BehaviourKinds;
  name: string;
  description: string;
  roles: BehaviourRole[];
  /** The class that only this kind of diagram shows. */
  main: BehaviourRole;
  transition: 'Transition' | 'NetTransition';
  edges: Array<{ role: BehaviourRole; reference: string; arrow: boolean }>;
}

const DIAGRAMS: DiagramKind[] = [
  {
    key: 'stateMachines', name: 'State Machine', main: 'State', transition: 'Transition', roles: ['State', 'Transition'],
    description: 'States as rounded boxes. Each transition is a bar with its guard and actions. The arrow points to the next state.',
    edges: [{ role: 'Transition', reference: 'source', arrow: false }, { role: 'Transition', reference: 'target', arrow: true }],
  },
  {
    key: 'petriNets', name: 'Petri Net', main: 'Place', transition: 'NetTransition', roles: ['Place', 'NetTransition', 'Arc'],
    description: 'Places as circles with their token count, transitions as bars, and arcs as arrows with their weight.',
    edges: [
      { role: 'Arc', reference: 'fromPlace', arrow: false }, { role: 'Arc', reference: 'toTransition', arrow: true },
      { role: 'Arc', reference: 'fromTransition', arrow: false }, { role: 'Arc', reference: 'toPlace', arrow: true },
    ],
  },
];

const edgeNotation = (arrow: boolean): ConcreteSyntaxEdge => ({
  lineColor: '#37474f', lineWidth: 2, arrowHead: arrow ? 'filled' : 'none', labelFormat: '',
});

const spaced = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2');

const classesWithRole = (metamodel: Metamodel, role: BehaviourRole): MetaClass[] => {
  const { roles } = behaviourLanguage(metamodel);
  return metamodel.classes.filter(metaClass => !metaClass.abstract && (roles[metaClass.id] || []).indexOf(role) >= 0);
};

/** The class for new transitions: the first of the language itself that needs no link, else the library class. */
export function transitionClass(metamodel: Metamodel, role: 'Transition' | 'NetTransition'): MetaClass {
  const libraryId = behaviourClassId(role);
  const { parameters } = behaviourLanguage(metamodel);
  const needed = metamodel.classes.flatMap(metaClass => metaClass.references)
    .filter(reference => reference.cardinality.lowerBound > 0).map(reference => reference.id);
  return classesWithRole(metamodel, role).find(metaClass => (
    metaClass.id !== libraryId && !parameters[metaClass.id].some(parameter => needed.indexOf(parameter.id) >= 0)
  )) || metamodel.classes.find(metaClass => metaClass.id === libraryId)!;
}

const linksOf = (metamodel: Metamodel, role: BehaviourRole): string[] => {
  const { parameters } = behaviourLanguage(metamodel);
  return classesWithRole(metamodel, role).flatMap(metaClass => parameters[metaClass.id].map(({ name }) => name))
    .filter((name, index, all) => all.indexOf(name) === index);
};

/** The properties of one kind of element, for the library class and each class that extends it. The panel shows the name itself. */
const propertySection = (metamodel: Metamodel, role: BehaviourRole): RepresentationPropertySection => ({
  id: uuidv4(), name: spaced(role), metaClassIds: [behaviourClassId(role)],
  attributeNames: [metamodel.classes.find(({ id }) => id === behaviourClassId(role))!, ...classesWithRole(metamodel, role)]
    .flatMap(metaClass => metaClass.attributes.map(({ name }) => name))
    .filter((name, index, all) => name !== 'name' && all.indexOf(name) === index),
  referenceNames: linksOf(metamodel, role),
});

/**
 * The property forms of a diagram with each link that they lack. Everything
 * else in them stays, because a user can have changed it. The panel hides all
 * links when a diagram has no form.
 */
const extendedSections = (metamodel: Metamodel, kind: DiagramKind, present: RepresentationPropertySection[]): RepresentationPropertySection[] => {
  if (present.length === 0) return kind.roles.map(role => propertySection(metamodel, role));
  return kind.roles.reduce((sections, role) => {
    const ids = [behaviourClassId(role), ...classesWithRole(metamodel, role).map(({ id }) => id)];
    const mine = sections.filter(({ metaClassIds }) => !metaClassIds?.length || metaClassIds.some(id => ids.indexOf(id) >= 0));
    const lacking = linksOf(metamodel, role).filter(name => !mine.some(({ referenceNames }) => (referenceNames || []).indexOf(name) >= 0));
    if (mine.length === 0) return role === kind.transition || lacking.length > 0 ? [...sections, propertySection(metamodel, role)] : sections;
    if (lacking.length === 0) return sections;
    const target = mine.find(({ metaClassIds }) => (metaClassIds || []).indexOf(ids[0]) >= 0);
    if (!target) return [...sections, { ...propertySection(metamodel, role), attributeNames: [], name: `${spaced(role)} links`, referenceNames: lacking }];
    return sections.map(section => (
      section === target ? { ...section, referenceNames: [...(section.referenceNames || []), ...lacking] } : section
    ));
  }, present);
};

const describe = (metamodel: Metamodel, kind: DiagramKind): RepresentationDescription => {
  const visible = kind.roles.flatMap(role => classesWithRole(metamodel, role).map(metaClass => ({ metaClass, role })));
  const libraryTransition = behaviourClassId(kind.transition);
  const ownTransitions = visible.some(({ metaClass, role }) => role === kind.transition && metaClass.id !== libraryTransition);
  const creatable = visible.map(({ metaClass }) => metaClass).filter(metaClass => !ownTransitions || metaClass.id !== libraryTransition);
  const edges = kind.edges.map(({ role, reference, arrow }) => ({
    reference: metamodel.classes.find(metaClass => metaClass.id === behaviourClassId(role))!.references.find(({ name }) => name === reference)!,
    concreteSyntax: edgeNotation(arrow),
  }));
  return {
    id: uuidv4(), name: kind.name, description: kind.description, viewpointId: '', kind: 'diagram',
    visibleMetaClassIds: visible.map(({ metaClass }) => metaClass.id),
    creatableMetaClassIds: creatable.map(metaClass => metaClass.id),
    concreteSyntaxByMetaClassId: Object.fromEntries(visible.map(({ metaClass, role }) => [metaClass.id, metaClass.concreteSyntax || NOTATION[role]!])),
    concreteSyntaxByReferenceId: Object.fromEntries(edges.map(({ reference, concreteSyntax }) => [reference.id, concreteSyntax])),
    edgeMappings: edges.map(({ reference, concreteSyntax }) => ({
      id: uuidv4(), referenceId: reference.id, referenceName: reference.name, concreteSyntax,
    })),
    toolDefinitions: creatable.map(metaClass => ({ id: uuidv4(), name: spaced(metaClass.name), type: 'create-node', metaClassId: metaClass.id })),
    propertySections: kind.roles.map(role => propertySection(metamodel, role)),
    isDefault: false,
  };
};

const ALL_KINDS: BehaviourKinds = { stateMachines: true, petriNets: true };

/** The diagrams for the behaviours of a language: one for state machines and one for Petri nets. */
export function behaviourRepresentations(metamodel: Metamodel, kinds: BehaviourKinds = ALL_KINDS): RepresentationDescription[] {
  return DIAGRAMS.filter(kind => kinds[kind.key]).map(kind => describe(metamodel, kind));
}

/** The diagram of a language for one kind of behaviour, with its viewpoint. */
export function behaviourDiagram(metamodel: Metamodel, viewpoints: Viewpoint[], key: keyof BehaviourKinds) {
  const { roles } = behaviourLanguage(metamodel);
  const mainId = behaviourClassId(DIAGRAMS.find(kind => kind.key === key)!.main);
  const containers = [behaviourClassId('StateMachine'), behaviourClassId('PetriNet')];
  const candidates = viewpoints.filter(viewpoint => viewpoint.metamodelId === metamodel.id)
    .flatMap(viewpoint => viewpoint.representationDescriptions.map(representation => ({ viewpoint, representation })))
    .filter(({ representation }) => representation.kind === 'diagram' && representation.visibleMetaClassIds.indexOf(mainId) >= 0);
  const known = (ids: string[]) => ids.filter(id => roles[id] !== undefined);
  return candidates.find(({ representation }) => known(representation.visibleMetaClassIds).every(id => roles[id].length > 0))
    // A generated default diagram shows every class, so also the state machines and Petri nets themselves.
    || candidates.find(({ representation }) => representation.visibleMetaClassIds.every(id => containers.indexOf(id) < 0));
}

export interface ViewpointChange {
  viewpointId: string;
  representationDescriptions: RepresentationDescription[];
}

/**
 * The viewpoints to save, so that each kind of behaviour has a diagram that
 * shows the transition classes of the language. A diagram that is there stays
 * as it is, apart from the transition classes and the links that it lacks.
 * It makes new transitions only with the classes of the language, when there are any.
 */
export function viewpointChanges(metamodel: Metamodel, viewpoints: Viewpoint[], kinds: BehaviourKinds = ALL_KINDS): ViewpointChange[] {
  const changed: Record<string, RepresentationDescription[]> = {};
  const current = (viewpoint: Viewpoint) => changed[viewpoint.id] || viewpoint.representationDescriptions;
  const mine = viewpoints.filter(viewpoint => viewpoint.metamodelId === metamodel.id);
  const home = mine.find(viewpoint => viewpoint.isDefault) || mine[0];
  DIAGRAMS.forEach(kind => {
    const found = behaviourDiagram(metamodel, mine, kind.key);
    if (found) {
      const { representation, viewpoint } = found;
      const isKnown = (id: string) => metamodel.classes.some(metaClass => metaClass.id === id);
      const visible = representation.visibleMetaClassIds.filter(isKnown);
      const lacking = [transitionClass(metamodel, kind.transition), ...classesWithRole(metamodel, kind.transition)]
        .map(metaClass => metaClass.id)
        .filter((id, index, all) => all.indexOf(id) === index && visible.indexOf(id) < 0
          && (index === 0 || id !== behaviourClassId(kind.transition)));
      const transitionIds = classesWithRole(metamodel, kind.transition).map(metaClass => metaClass.id);
      // The class that the diagram made transitions with is gone, so it needs another one.
      const lostTool = !representation.creatableMetaClassIds.every(isKnown)
        && !representation.creatableMetaClassIds.some(id => transitionIds.indexOf(id) >= 0);
      const wanted = describe(metamodel, kind);
      const isOffered = (id: string) => isKnown(id)
        && (id !== behaviourClassId(kind.transition) || wanted.creatableMetaClassIds.indexOf(id) >= 0);
      const plainTool = representation.creatableMetaClassIds.some(id => isKnown(id) && !isOffered(id));
      const sections = representation.propertySections || [];
      const propertySections = extendedSections(metamodel, kind, sections);
      if (lacking.length === 0 && !lostTool && !plainTool && propertySections === sections) return;
      const creatable = (lostTool || plainTool ? transitionIds : lacking)
        .filter(id => wanted.creatableMetaClassIds.indexOf(id) >= 0 && representation.creatableMetaClassIds.indexOf(id) < 0);
      changed[viewpoint.id] = current(viewpoint).map(candidate => (candidate.id !== representation.id ? candidate : {
        ...candidate,
        visibleMetaClassIds: [...visible, ...lacking],
        creatableMetaClassIds: [...candidate.creatableMetaClassIds.filter(isOffered), ...creatable],
        concreteSyntaxByMetaClassId: {
          ...Object.fromEntries(lacking.map(id => [id, wanted.concreteSyntaxByMetaClassId![id]])),
          ...candidate.concreteSyntaxByMetaClassId,
        },
        propertySections,
        toolDefinitions: [
          ...(candidate.toolDefinitions || []).filter(tool => !tool.metaClassId || isOffered(tool.metaClassId)),
          ...wanted.toolDefinitions!.filter(tool => creatable.indexOf(tool.metaClassId!) >= 0),
        ],
      }));
    } else if (kinds[kind.key] && home) {
      const description = describe(metamodel, kind);
      changed[home.id] = [...current(home), {
        ...description, viewpointId: home.id, name: uniqueName(description.name, current(home).map(({ name }) => name), ' '),
      }];
    }
  });
  return Object.keys(changed).map(viewpointId => ({ viewpointId, representationDescriptions: changed[viewpointId] }));
}
