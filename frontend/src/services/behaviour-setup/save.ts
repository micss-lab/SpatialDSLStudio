import { Diagram, Metamodel, Model, Viewpoint } from '../../models/types';
import {
  BehaviourNet, behaviourElements, behaviourLanguage, behaviourNet, isBehaviour,
} from '../behaviour/behaviour-net';
import { diagramService } from '../diagram/diagram.service';
import { metamodelService } from '../metamodel';
import { PendingSaves, SavedChange, queueSave } from '../metamodel/save-queue';
import { modelService } from '../model';
import { viewpointService } from '../viewpoint.service';
import { PatternChoice, addPatternToLanguage, applyPattern } from './apply';
import { BehaviourKinds } from './language';
import { placeMissing } from './layout';
import { BehaviourPattern } from './patterns';
import { behaviourDiagram, viewpointChanges } from './representations';

export const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** A language and its diagrams are saved together, so two tabs of the page take turns. */
const languageSaves: PendingSaves = new Map();

const currentLanguage = (id: string): Metamodel => {
  const metamodel = metamodelService.getMetamodelById(id);
  if (!metamodel) throw new Error('Studio cannot find the metamodel any more. Open the page again.');
  return metamodel;
};

/** Takes a saved change of the language back after a later save failed, and tells the user what happened. */
async function undoLanguage({ before, after }: SavedChange<Metamodel>, failed: string, error: unknown): Promise<never> {
  const saved = JSON.stringify(after);
  try {
    if (after !== before) {
      await metamodelService.saveMetamodel(after.id, current => {
        if (JSON.stringify(current) !== saved) throw new Error('The language has newer changes.');
        return before;
      });
    }
  } catch (undoError) {
    throw new Error(`Studio saved the language, but it could not save ${failed}: ${reasonOf(error)}`
      + ` It also could not undo the change of the language: ${reasonOf(undoError)}`);
  }
  throw new Error(`Studio could not save ${failed}, so it changed nothing: ${reasonOf(error)}`);
}

/** Saves the diagrams that are missing. When one save fails, it puts the viewpoints back that it saved before. */
async function saveDiagrams(metamodel: Metamodel, viewpoints: Viewpoint[], kinds?: BehaviourKinds): Promise<void> {
  const saved: Viewpoint[] = [];
  for (const { viewpointId, representationDescriptions } of viewpointChanges(metamodel, viewpoints, kinds)) {
    try {
      await viewpointService.updateViewpoint(viewpointId, { representationDescriptions });
      saved.push(viewpoints.find(({ id }) => id === viewpointId)!);
    } catch (error) {
      for (const viewpoint of saved) {
        try {
          await viewpointService.updateViewpoint(viewpoint.id, { representationDescriptions: viewpoint.representationDescriptions });
        } catch (undoError) {
          throw new Error(`${reasonOf(error)} The viewpoint "${viewpoint.name}" keeps its new diagram: ${reasonOf(undoError)}`);
        }
      }
      throw error;
    }
  }
}

/** The viewpoints on the server. A language without one gets the generated viewpoint. */
async function loadViewpoints(metamodelId: string): Promise<Viewpoint[]> {
  const viewpoints = await viewpointService.loadViewpoints(metamodelId);
  return viewpoints.length > 0 ? viewpoints : [await viewpointService.createDefaultViewpoint(metamodelId)];
}

/**
 * Saves a change of a language, and the diagrams for its behaviours when
 * `kinds` is set. When a save fails, it rejects and the language is as before.
 */
export function saveLanguage(metamodelId: string, change: (current: Metamodel) => Metamodel, kinds?: BehaviourKinds): Promise<void> {
  return queueSave(languageSaves, metamodelId, async () => {
    // The generated viewpoint shows the classes of the language, so it comes before the behaviour classes.
    if (kinds) await loadViewpoints(metamodelId);
    const saved = await metamodelService.saveMetamodel(metamodelId, change);
    if (!kinds) return;
    try {
      await saveDiagrams(saved.after, await loadViewpoints(metamodelId), kinds);
    } catch (error) {
      await undoLanguage(saved, 'the diagrams', error);
    }
  });
}

/** Adds a pattern to the language and to the model, and saves both. When a save fails, both are as before. */
export function savePattern(metamodelId: string, modelId: string, pattern: BehaviourPattern, choice: PatternChoice): Promise<void> {
  return queueSave(languageSaves, metamodelId, async () => {
    const saved = await metamodelService.saveMetamodel(metamodelId, current => addPatternToLanguage(current, pattern));
    try {
      await modelService.saveModel(modelId, current => applyPattern(currentLanguage(metamodelId), current, pattern, choice).model);
    } catch (error) {
      await undoLanguage(saved, 'the model', error);
    }
  });
}

const netsOf = (metamodel: Metamodel, model: Model): BehaviourNet[] => {
  const elements = behaviourElements(model.elements, behaviourLanguage(metamodel));
  return elements.filter(isBehaviour).map(behaviour => behaviourNet(behaviour, elements));
};

const nodeIds = (net: BehaviourNet): string[] => [
  ...net.places.map(place => place.id),
  ...net.transitions.map(transition => transition.id),
  ...net.arcs.flatMap(arc => (arc.id ? [arc.id] : [])),
];

/** The view that shows the most of a behaviour, when it shows more than half of it. */
export function findBehaviourView(metamodel: Metamodel, model: Model, behaviourId: string): Diagram | undefined {
  const net = netsOf(metamodel, model).find(candidate => candidate.id === behaviourId);
  if (!net) return undefined;
  const nodes = nodeIds(net);
  let best: Diagram | undefined;
  let most = nodes.length / 2;
  diagramService.getDiagramsByModelId(model.id).forEach(view => {
    const { representationDescription } = viewpointService.resolveRepresentationDescription(view);
    if (representationDescription && representationDescription.kind !== 'diagram') return;
    const shown = view.elements.filter(element => element.type === 'node' && nodes.indexOf(element.id) >= 0).length;
    if (shown > most) {
      best = view;
      most = shown;
    }
  });
  return best;
}

/** The nets that hang together with a net through shared places. */
const groupOf = (nets: BehaviourNet[], first: BehaviourNet): BehaviourNet[] => {
  const group = [first];
  for (let i = 0; i < group.length; i += 1) {
    const places = group[i].places.map(place => place.id);
    nets.forEach(net => {
      if (!group.some(({ id }) => id === net.id) && net.places.some(place => places.indexOf(place.id) >= 0)) group.push(net);
    });
  }
  return group;
};

/**
 * The model with a position for each element of a behaviour. An element that
 * has a position keeps it. Gives the same object back when none is missing.
 */
export function withBehaviourLayout(metamodel: Metamodel, model: Model, behaviourId: string): Model {
  const nets = netsOf(metamodel, model);
  const net = nets.find(candidate => candidate.id === behaviourId);
  if (!net) return model;
  const known: Record<string, { x: number; y: number } | undefined> = {};
  // The same order of sources as in the projection of a view.
  model.elements.forEach(element => { known[element.id] = element.presentation?.position2D || element.style?.position; });
  const group = groupOf(nets, net);
  const positions = placeMissing(nets.filter(candidate => group.indexOf(candidate) >= 0), known);
  if (Object.keys(positions).length === 0) return model;
  return {
    ...model,
    elements: model.elements.map(element => (
      positions[element.id] ? { ...element, presentation: { ...element.presentation, position2D: positions[element.id] } } : element
    )),
  };
}

/**
 * Opens the diagram of a behaviour: gives the ID of a view that shows it, or
 * makes that view. A language without the diagram gets it first, which only a
 * user who can change the language may do.
 */
export function openBehaviourView(metamodelId: string, modelId: string, behaviourId: string, canEditLanguage: boolean): Promise<string> {
  return queueSave(languageSaves, metamodelId, async () => {
    const metamodel = currentLanguage(metamodelId);
    const model = modelService.getModelById(modelId);
    const net = model && netsOf(metamodel, model).find(candidate => candidate.id === behaviourId);
    if (!model || !net) throw new Error('The model does not have this behaviour any more.');
    const present = findBehaviourView(metamodel, model, behaviourId);
    if (present) return present.id;
    if (net.places.length === 0) throw new Error(`"${net.name}" has no states or places to show.`);
    const key = net.source === 'StateMachine' ? 'stateMachines' : 'petriNets';
    const classIds = nodeIds(net).map(id => model.elements.find(element => element.id === id)!.modelElementId);
    const diagram = () => behaviourDiagram(metamodel, viewpointService.getCachedViewpoints(metamodelId), key);
    let found = diagram();
    if ((!found || classIds.some(id => found!.representation.visibleMetaClassIds.indexOf(id) < 0)) && canEditLanguage) {
      const kinds = { stateMachines: key === 'stateMachines', petriNets: key === 'petriNets' };
      // Another person can have changed the viewpoints, and a save replaces all diagrams of a viewpoint.
      await saveDiagrams(metamodel, await loadViewpoints(metamodelId), kinds);
      found = diagram();
    }
    if (!found) {
      throw new Error('The language has no diagram for this kind of behaviour. Ask a person who can change the language to open it once.');
    }
    await modelService.saveModel(modelId, current => withBehaviourLayout(metamodel, current, behaviourId));
    const view = await diagramService.createViewOfElements(net.name, modelId, {
      viewpointId: found.viewpoint.id, representationDescriptionId: found.representation.id,
      description: `The behaviour "${net.name}".`, includedElementIds: nodeIds(net),
    });
    return view.id;
  });
}
