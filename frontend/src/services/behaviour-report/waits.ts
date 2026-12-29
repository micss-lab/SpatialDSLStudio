import { isCompound } from '../behaviour/expression';
import { OWNER, ResourceArc, SystemNet, Token, Wait, evaluate } from '../system-net/timed-net';
import { NO_ZONE } from '../system-net/patterns';
import { NetNames, Sentence, listOf } from './names';

/** Where an owner is, with the fields of its token. */
export interface Position {
  owner: string;
  place: string;
  token: Token;
}

export type WaitKind =
  /** Another owner or a full place blocks it. */
  | 'blocked'
  /** No condition of its state is true. */
  | 'condition'
  /** Its state is an end: there is nothing left to do. */
  | 'finished';

export interface WaitReport {
  owner: string;
  kind: WaitKind;
  sentences: Sentence[];
}

/** The states without a transition of the behaviour. An owner in one of them has finished, and only moves to its goal. */
export function endStates(net: SystemNet): string[] {
  const left = new Set(net.transitions.filter(transition => !transition.move).map(transition => transition.from));
  return net.places.filter(place => place.tokenType.indexOf(OWNER) >= 0 && !left.has(place.id)).map(place => place.id);
}

/**
 * How many tokens of a unit an owner holds in each state, or undefined when
 * the states do not say it: two ways to a state give a different number, or
 * the owners make tokens, such as messages in a queue.
 */
export function heldInStates(net: SystemNet, placeId: string, unit: string): Record<string, number> | undefined {
  const field = net.places.find(place => place.id === placeId)?.capacityBy?.field;
  if (!field) return undefined;
  const held: Record<string, number> = {};
  const queue = net.places.filter(place => place.tokens.some(token => OWNER in token)).map(place => place.id);
  queue.forEach(id => { held[id] = 0; });
  const arcsOf = (arcs: ResourceArc[]): ResourceArc[] => arcs.filter(arc => arc.place === placeId);
  let known = net.transitions.every(({ takes, gives }) => [...arcsOf(takes), ...arcsOf(gives)].every(arc => !isCompound(arc.token[field])));
  const count = (arcs: ResourceArc[]): number => (
    arcsOf(arcs).filter(arc => String(arc.token[field]) === unit).reduce((sum, arc) => sum + arc.count, 0)
  );
  for (let i = 0; i < queue.length; i += 1) {
    const from = queue[i];
    for (const transition of net.transitions.filter(candidate => candidate.from === from)) {
      const next = held[from] + count(transition.takes) - count(transition.gives);
      if (held[transition.to] === undefined) {
        held[transition.to] = next;
        queue.push(transition.to);
      } else if (held[transition.to] !== next) {
        known = false;
      }
    }
  }
  return known && Object.keys(held).every(id => held[id] >= 0) ? held : undefined;
}

/** Why an owner does not move, in sentences. `positions` are all owners in the same situation. */
export function describeWait(net: SystemNet, names: NetNames, wait: Wait, positions: Position[]): WaitReport {
  const { owner, place, token } = wait;
  const others = positions.filter(position => position.owner !== owner);
  const state = names.state(place);
  const space = net.places.find(candidate => names.isSpace(candidate.id));
  const at = space && token.at !== undefined ? names.unit(space.id, String(token.at)) : undefined;
  const goal = space && token.goal !== undefined && token.goal !== NO_ZONE && token.goal !== token.at ? names.unit(space.id, String(token.goal)) : undefined;
  const outside = at !== undefined && at.id === undefined;
  const where: Sentence = [
    ...(at ? [outside ? ' ' : ' at ', at] : []),
    ...(goal ? [goal.id === undefined ? ', on the way ' : ', on the way to ', goal] : []),
  ];

  if (wait.needs.length === 0) {
    if (endStates(net).indexOf(place) >= 0) {
      return {
        owner, kind: 'finished',
        sentences: [[names.owner(owner), ' has finished in state ', state, ...where, '. It has nothing left to do.']],
      };
    }
    const ways = net.transitions.filter(transition => transition.from === place && !names.isMove(transition.id))
      .map(transition => names.transition(transition.id));
    return {
      owner, kind: 'condition',
      sentences: [
        [names.owner(owner), ' stays in state ', state, ...where, '.'],
        ['It can leave this state only with ', ...listOf(ways), '. No condition of these transitions is true.'],
      ],
    };
  }

  const sentences: Sentence[] = [[names.owner(owner), ' waits in state ', state, ...where, '.']];
  const seen: Record<string, true> = {};
  wait.needs.forEach(need => {
    const key = JSON.stringify(need);
    if (seen[key]) return;
    seen[key] = true;
    const transition = net.transitions.find(candidate => candidate.id === need.transition)!;
    if (transition.choose) {
      const unit = String(need.token[net.places.find(candidate => candidate.id === need.place)!.capacityBy!.field]);
      sentences.push([
        'It has no job, and ', names.unit(need.place, unit), ' is not free.',
        ...others.filter(other => other.token.job === unit).flatMap((other): Sentence => [' ', names.owner(other.owner), ' has it.']),
      ]);
      return;
    }
    const purpose: Sentence = names.isMove(transition.id) ? ['To move on, '] : ['For ', names.transition(transition.id), ', '];
    const inOrNothing = (holders: Position[], end: string): Sentence => (
      holders.length > 0 ? [' ', ...listOf(holders.map(holder => names.owner(holder.owner))), holders.length > 1 ? ' are ' : ' is ', end] : []
    );
    const by = net.places.find(candidate => candidate.id === need.place)?.capacityBy;
    if (!by) {
      sentences.push([
        ...purpose, 'it needs room in state ', names.state(need.place), '.',
        ...inOrNothing(others.filter(other => other.place === need.place), 'in this state.'),
      ]);
      return;
    }
    const unit = String(need.token[by.field]);
    const name = names.unit(need.place, unit);
    if (names.isSpace(need.place) && unit === NO_ZONE) {
      sentences.push(['There is no route', ...(at ? [' from ', at] : []), ' to the element that it must go to.']);
      return;
    }
    if (names.isSpace(need.place)) {
      sentences.push([...purpose, 'it needs room in ', name, '.', ...inOrNothing(others.filter(other => String(other.token.at) === unit), 'there.')]);
      return;
    }
    const takesIt = transition.takes.some(arc => arc.place === need.place && String(evaluate(arc.token[by.field], token, net)) === unit);
    if (!takesIt) {
      sentences.push([...purpose, 'it must put a token in ', name, ', but there is no room for one more.']);
      return;
    }
    const held = heldInStates(net, need.place, unit);
    const holders = held ? others.filter(other => held[other.place] > 0) : [];
    sentences.push([
      ...purpose, 'it needs ', name, ', and there are not enough free.',
      ...(holders.length > 0 ? [' ', ...listOf(holders.map(holder => names.owner(holder.owner))), holders.length > 1 ? ' hold it.' : ' holds it.'] : []),
    ]);
  });
  return { owner, kind: 'blocked', sentences };
}
