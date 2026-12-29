import { OWNER, StuckSituation, SystemCheck, SystemNet, Token, evaluate, initialOwners } from '../system-net/timed-net';
import { NetNames, Named, Sentence } from './names';
import { Position, WaitReport, describeWait, endStates } from './waits';

export type Verdict = 'ok' | 'problem' | 'incomplete';

export interface CheckReport {
  verdict: Verdict;
  headline: string;
  waits: WaitReport[];
  /** What happens before the first problem, in order. */
  steps: Sentence[];
}

const count = (n: number, one: string, many: string): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export function checkReport(net: SystemNet, names: NetNames, check: SystemCheck): CheckReport {
  const seen = count(check.situations, 'situation', 'situations');
  const { assumed } = check;
  const condition = assumed.length === 0 ? ''
    : ` This is true only if ${assumed.join(', ')} can get every value that the conditions need.`;
  if (!check.firstStuck) {
    return check.complete
      ? { verdict: 'ok', headline: `No owner can get stuck. Studio looked at all ${seen}.${condition}`, waits: [], steps: [] }
      : {
        verdict: 'incomplete', waits: [], steps: [],
        headline: `Not finished. The check stopped after ${seen}. No owner is stuck in them, but Studio did not look at the others.`,
      };
  }
  const { steps, positions } = replay(net, names, check.firstStuck);
  return {
    verdict: 'problem',
    headline: `An owner can get stuck. In ${check.stuckSituations.toLocaleString('en-US')} of ${seen}, at least one owner can never move again.`
      + (check.complete ? '' : ' The check stopped at its limit, so there can be more.'),
    waits: check.firstStuck.waits.map(wait => describeWait(net, names, wait, positions)),
    steps,
  };
}

/** Follows the steps of a stuck situation again, because the check gives only the owners that are stuck. */
function replay(net: SystemNet, names: NetNames, { path, waits }: StuckSituation): { steps: Sentence[]; positions: Position[] } {
  // The check leaves out the fields that can have any value, and it leaves them out for every owner.
  const known = (token: Token): Token => Object.fromEntries(Object.entries(token).filter(([field]) => field in waits[0].token));
  const positions: Position[] = initialOwners(net)
    .map(owner => ({ owner: String(owner.token[OWNER]), place: owner.place, token: known(owner.token) }));
  const space = net.places.find(place => names.isSpace(place.id));
  const steps = path.map(({ owner, transition: id, chosen }): Sentence => {
    const position = positions.find(candidate => candidate.owner === owner)!;
    const transition = net.transitions.find(candidate => candidate.id === id)!;
    const before = position.token;
    const read = transition.choose ? { ...before, [transition.choose.as]: chosen! } : before;
    const from = position.place;
    position.token = { ...before };
    Object.keys(transition.set).filter(field => field in before)
      .forEach(field => { position.token[field] = evaluate(transition.set[field], read, net); });
    position.place = transition.to;
    if (chosen !== undefined) return [names.owner(owner), ' takes ', names.element(chosen), '.'];
    if (space && names.isMove(id) && before.at !== undefined) {
      const place = (area: Token[string]) => names.unit(space.id, String(area));
      const next = place(position.token.at);
      return [names.owner(owner), ' moves from ', place(before.at), next.id === undefined ? ' ' : ' to ', next, '.'];
    }
    const step: Sentence = [names.owner(owner), ': ', names.transition(id)];
    return from === transition.to
      ? [...step, '. It stays in state ', names.state(from), '.']
      : [...step, '. It goes from state ', names.state(from), ' to ', names.state(transition.to), '.'];
  });
  return { steps, positions };
}

export interface StateRow {
  behaviour: Named;
  state: Named;
  /** The most owners in the state at the same time. */
  most: number;
  owners: number;
}

export interface CoverageReport {
  states: StateRow[];
  neverFired: Array<{ behaviour: Named; transition: Named }>;
  /** States that owners reach and in which they have finished. */
  ends: Named[];
  complete: boolean;
}

/** What the owners can do when every outside event can happen. */
export function coverageReport(net: SystemNet, names: NetNames, { mostOwners, neverFired, complete }: SystemCheck): CoverageReport {
  const owners: Record<string, number> = {};
  net.places.forEach(place => {
    const behaviour = names.behaviourOf(place.id).name;
    const id = names.behaviourOf(place.id).id || behaviour;
    owners[id] = (owners[id] || 0) + place.tokens.filter(token => OWNER in token).length;
  });
  return {
    states: net.places.filter(place => place.tokenType.indexOf(OWNER) >= 0).map(place => {
      const behaviour = names.behaviourOf(place.id);
      return { behaviour, state: names.state(place.id), most: mostOwners[place.id] || 0, owners: owners[behaviour.id || behaviour.name] };
    }),
    // A state in which owners never drive is no news.
    neverFired: neverFired.filter(id => net.transitions.some(transition => transition.id === id) && !names.isMove(id))
      .map(id => ({ behaviour: names.behaviourOf(id), transition: names.transition(id) })),
    ends: endStates(net).filter(id => mostOwners[id] > 0).map(names.state),
    complete,
  };
}
