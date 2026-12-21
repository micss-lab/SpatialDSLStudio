import { useMemo, useState } from 'react';
import { Metamodel, Model } from '../../../../models/types';
import { ModelBehaviour, NetTransition, behaviourElements, modelBehaviours } from '../../../../services/behaviour/behaviour-net';
import {
  ClickThrough,
  back,
  canFireNow,
  fire,
  fireRandom,
  reset,
  startClickThrough,
  tokensByPlace,
} from '../../../../services/behaviour/behaviour-click-through';

export interface BehaviourClickThrough {
  /** The behaviours that have a place, state or transition on the diagram. */
  behaviours: ModelBehaviour[];
  selected?: ModelBehaviour;
  select: (behaviourId: string) => void;
  tokens: number;
  setTokens: (tokens: number) => void;
  run?: ClickThrough;
  enabled: NetTransition[];
  tokensByPlace: Record<string, number>;
  fire: (transitionId: string) => void;
  fireRandom: () => void;
  back: () => void;
  reset: () => void;
}

/** The click-through state of the behaviours on a diagram, given the model element IDs that the diagram shows. */
export function useBehaviourClickThrough(
  model: Model | null,
  metamodel: Metamodel | null,
  shownElementIds: string[]
): BehaviourClickThrough {
  const shownKey = shownElementIds.join('\n');
  const behaviours = useMemo(() => {
    if (!model || !metamodel) return [];
    const shown = new Set(shownKey.split('\n'));
    const classNames = Object.fromEntries(metamodel.classes.map(metaClass => [metaClass.id, metaClass.name]));
    return modelBehaviours(behaviourElements(model.elements, classNames))
      .filter(({ net }) => [...net.places, ...net.transitions].some(item => shown.has(item.id)));
  }, [model, metamodel, shownKey]);

  const [selectedId, select] = useState('');
  const [tokensByBehaviour, setTokensByBehaviour] = useState<Record<string, number>>({});
  const [state, setState] = useState<{ key: string; run: ClickThrough } | null>(null);

  const selected = behaviours.find(behaviour => behaviour.net.id === selectedId) || behaviours[0];
  const tokens = selected ? tokensByBehaviour[selected.net.id] ?? selected.robots : 0;
  // A changed net or token count starts a new click-through.
  const key = selected ? `${tokens}:${JSON.stringify(selected.net)}` : '';
  const run = selected ? (state?.key === key ? state.run : startClickThrough(selected.net, tokens)) : undefined;
  const update = (change: (current: ClickThrough) => ClickThrough) => {
    if (run) setState({ key, run: change(run) });
  };

  return {
    behaviours,
    selected,
    select,
    tokens,
    setTokens: value => {
      if (selected) setTokensByBehaviour(current => ({ ...current, [selected.net.id]: value }));
    },
    run,
    enabled: run ? canFireNow(run) : [],
    tokensByPlace: run ? tokensByPlace(run) : {},
    fire: transitionId => update(current => fire(current, transitionId)),
    fireRandom: () => update(current => fireRandom(current)),
    back: () => update(back),
    reset: () => update(reset),
  };
}
