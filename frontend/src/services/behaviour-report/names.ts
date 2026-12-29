import { OWNER, SystemNet, initialOwners } from '../system-net/timed-net';
import { SystemModel } from '../system-net/generate';

/** A name to show. `id` is set when the name is a model element, so that a page can link to it. */
export interface Named {
  id?: string;
  name: string;
}

export type Sentence = Array<string | Named>;

export const textOf = (sentence: Sentence): string => sentence.map(part => (typeof part === 'string' ? part : part.name)).join('');

/** The parts with commas between them. */
export const listOf = (parts: Named[]): Sentence => parts.flatMap((part, index) => (index === 0 ? [part] : [', ', part]));

/** The names of the parts of a system net, from the elements of its model. */
export interface NetNames {
  element: (id: string) => Named;
  /** Owners with the same name get a number. */
  owner: (id: string) => Named;
  /** A place that owners are in: a state, or a place of a Petri net. */
  state: (placeId: string) => Named;
  transition: (id: string) => Named;
  /** One unit or area of a resource place. */
  unit: (placeId: string, unit: string) => Named;
  behaviourOf: (id: string) => Named;
  /** The transition only moves an owner to the next area, or gives it a job. It is not a step of a behaviour. */
  isMove: (transitionId: string) => boolean;
  /** The resource place holds the free room of areas. */
  isSpace: (placeId: string) => boolean;
}

const MOVE_RULE = 'zoneWithCapacity';

export function namesOf(net: SystemNet, model: SystemModel): NetNames {
  const elements = new Map(model.elements.map(element => [element.id, element]));
  const links = new Map(net.trace.map(link => [link.target, link]));
  const places = new Map(net.places.map(place => [place.id, place]));
  const transitions = new Map(net.transitions.map(transition => [transition.id, transition]));
  const spaces = new Set(net.places
    .filter(place => Object.keys(place.units || {}).some(unit => links.get(`${place.id}/${unit}`)?.rule === MOVE_RULE))
    .map(place => place.id));

  const element = (id: string): Named => {
    const found = elements.get(id);
    return found ? { id, name: String(found.style?.name || found.name || id) } : { name: id };
  };
  const isMove = (id: string): boolean => transitions.get(id)?.move === true;

  const owners: Record<string, Named> = {};
  const ownerIds = new Set(initialOwners(net).map(owner => String(owner.token[OWNER])));
  const byName: Record<string, Named[]> = {};
  model.elements.filter(({ id }) => ownerIds.has(id)).forEach(({ id }) => {
    owners[id] = element(id);
    (byName[owners[id].name] = byName[owners[id].name] || []).push(owners[id]);
  });
  Object.keys(byName).filter(name => byName[name].length > 1).forEach(name => {
    byName[name].forEach((owner, index) => { owner.name = `${name} (${index + 1})`; });
  });

  const partOfNet = (id: string, name: string | undefined): Named => ({ ...(elements.has(id) && { id }), name: name || element(id).name });
  return {
    element,
    owner: id => owners[id] || element(id),
    state: id => partOfNet(id, places.get(id)?.name),
    transition: id => {
      const transition = transitions.get(id);
      if (transition && isMove(id)) return { name: `${transition.choose ? 'Take a job' : 'Move on'}, in ${partOfNet(transition.from, places.get(transition.from)?.name).name}` };
      return partOfNet(id, transition?.name);
    },
    unit: (placeId, unit) => {
      if (elements.has(unit)) return element(unit);
      const sources = links.get(`${placeId}/${unit}`)?.sources.filter(id => elements.has(id)) || [];
      if (sources.length > 0) return { name: sources.map(id => element(id).name).join(' + ') };
      return { name: spaces.has(placeId) ? 'outside the space' : unit };
    },
    behaviourOf: id => element(links.get(id)?.sources[0] || id),
    isMove,
    isSpace: id => spaces.has(id),
  };
}

/** An error of the check or the run, with the name of each owner in the place of its ID. */
export function errorText(net: SystemNet, names: NetNames, message: string): string {
  const ids = initialOwners(net).map(owner => String(owner.token[OWNER]));
  return message.replace(/[\w-]+/g, word => (ids.indexOf(word) >= 0 ? `"${names.owner(word).name}"` : word));
}
