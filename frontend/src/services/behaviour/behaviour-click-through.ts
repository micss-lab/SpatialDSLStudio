import { Marking, enabledTransitions, fireTransition, initialMarking } from './behaviour-analysis';
import { BehaviourNet, NetTransition } from './behaviour-net';

/**
 * A click-through of a behaviour net: the user fires one transition at a
 * time, with no simulator. It uses the firing rule of the checks, so every
 * guard counts as true.
 */

export interface FiredTransition {
  transition: string;
  from: string[];
  to: string[];
}

export interface ClickThrough {
  net: BehaviourNet;
  /** The owner tokens in the start place at the start. */
  tokens: number;
  /** The start marking, then the marking after each fired transition. */
  markings: Marking[];
  fired: FiredTransition[];
}

export function startClickThrough(net: BehaviourNet, tokens: number): ClickThrough {
  return { net, tokens, markings: [initialMarking(net, tokens)], fired: [] };
}

export const currentMarking = (run: ClickThrough): Marking => run.markings[run.markings.length - 1];

/** The transitions that can fire now. An empty list is a deadlock. */
export function canFireNow(run: ClickThrough): NetTransition[] {
  const enabled = new Set(enabledTransitions(run.net, currentMarking(run)));
  return run.net.transitions.filter(transition => enabled.has(transition.id));
}

/** The places that a transition takes tokens from and puts tokens in. */
export function transitionPlaces(net: BehaviourNet, transitionId: string): { from: string[]; to: string[] } {
  return {
    from: net.arcs.filter(arc => arc.to === transitionId).map(arc => arc.from),
    to: net.arcs.filter(arc => arc.from === transitionId).map(arc => arc.to),
  };
}

export function fire(run: ClickThrough, transitionId: string): ClickThrough {
  const next = fireTransition(run.net, currentMarking(run), transitionId);
  const fired: FiredTransition = { transition: transitionId, ...transitionPlaces(run.net, transitionId) };
  return { ...run, markings: [...run.markings, next], fired: [...run.fired, fired] };
}

/** Fires one of the transitions that can fire now; `random` gives a number from 0 up to 1. */
export function fireRandom(run: ClickThrough, random: () => number = Math.random): ClickThrough {
  const enabled = canFireNow(run);
  if (enabled.length === 0) return run;
  return fire(run, enabled[Math.min(enabled.length - 1, Math.floor(random() * enabled.length))].id);
}

export function back(run: ClickThrough): ClickThrough {
  if (run.fired.length === 0) return run;
  return { ...run, markings: run.markings.slice(0, -1), fired: run.fired.slice(0, -1) };
}

export function reset(run: ClickThrough): ClickThrough {
  return { ...run, markings: run.markings.slice(0, 1), fired: [] };
}

/** The tokens of each place or state now, by its ID. */
export function tokensByPlace(run: ClickThrough): Record<string, number> {
  const marking = currentMarking(run);
  const tokens: Record<string, number> = {};
  run.net.places.forEach((place, index) => { tokens[place.id] = marking[index]; });
  return tokens;
}
