import { BehaviourNet, NetArc, isSharedPlace } from '../behaviour/behaviour-net';

export interface Point {
  x: number;
  y: number;
}

interface Box extends Point {
  width: number;
  height: number;
}

/** The toolbar and the panels of the view editor cover the top left corner of a new diagram. */
const START: Point = { x: 60, y: 200 };
const NET_GAP = 200;
const TRANSITION = { width: 12, height: 50 };
const ARC = { width: 10, height: 10 };

const PLACE_SIZE = { StateMachine: { width: 130, height: 50 }, PetriNet: { width: 60, height: 60 } };

/** The order in which an owner meets the places, from its start. */
const placeOrder = (net: BehaviourNet): string[] => {
  const own = net.places.filter(place => !isSharedPlace(place)).map(place => place.id);
  const order = net.places.filter(place => place.robotStart && own.indexOf(place.id) >= 0).map(place => place.id);
  for (let i = 0; i < order.length; i += 1) {
    net.arcs.filter(arc => arc.from === order[i]).forEach(({ to }) => net.arcs.forEach(arc => {
      if (arc.from === to && own.indexOf(arc.to) >= 0 && order.indexOf(arc.to) < 0) order.push(arc.to);
    }));
  }
  return [...order, ...own.filter(id => order.indexOf(id) < 0)];
};

/** The centres of the places and transitions of one net, around 0, 0. Places in `common` have none. */
const centresOf = (net: BehaviourNet, common: string[]): Record<string, Point> => {
  const centres: Record<string, Point> = {};
  const order = placeOrder(net);
  const count = order.length;
  order.forEach((id, index) => {
    if (count === 1) centres[id] = { x: 0, y: 0 };
    else if (count === 2) centres[id] = { x: index === 0 ? -200 : 200, y: 0 };
    else {
      const angle = Math.PI + (2 * Math.PI * index) / count;
      centres[id] = { x: Math.cos(angle) * Math.max(240, count * 75), y: Math.sin(angle) * Math.max(180, count * 55) };
    }
  });
  const shared = net.places.filter(place => isSharedPlace(place) && common.indexOf(place.id) < 0);
  shared.forEach((place, index) => { centres[place.id] = { x: (index - (shared.length - 1) / 2) * 110, y: 0 }; });

  const perPair: Record<string, number> = {};
  net.transitions.forEach(({ id }) => {
    const source = net.arcs.filter(arc => arc.to === id).map(arc => arc.from).find(place => order.indexOf(place) >= 0);
    const target = net.arcs.filter(arc => arc.from === id).map(arc => arc.to).find(place => order.indexOf(place) >= 0);
    const key = `${source}|${target}`;
    const nth = perPair[key] || 0;
    perPair[key] = nth + 1;
    const a = centres[source || target || ''] || { x: 0, y: 0 };
    const b = centres[target || source || ''] || a;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length === 0) {
      const out = Math.hypot(a.x, a.y);
      const away = out === 0 ? { x: 0, y: -1 } : { x: a.x / out, y: a.y / out };
      centres[id] = { x: a.x + away.x * 150, y: a.y + away.y * 150 - nth * 90 };
      return;
    }
    // Transitions there and back lie on the two sides of the line between the places.
    const side = (count === 2 ? 115 : 70) + nth * 90;
    centres[id] = { x: (a.x + b.x) / 2 + ((b.y - a.y) / length) * side, y: (a.y + b.y) / 2 - ((b.x - a.x) / length) * side };
  });
  return centres;
};

const GAP = 20;
const overlap = (a: Box, b: Box): boolean => (
  a.x < b.x + b.width + GAP && b.x < a.x + a.width + GAP && a.y < b.y + b.height + GAP && b.y < a.y + a.height + GAP
);

/** An arc lies between its ends. Two arcs between the same place and transition lie next to each other. */
const arcBox = (net: BehaviourNet, arc: NetArc, boxes: Record<string, Box>): Box => {
  const a = boxes[arc.from], b = boxes[arc.to];
  const both = net.arcs.some(other => other.from === arc.to && other.to === arc.from);
  const aside = !both ? 0 : arc.from < arc.to ? 12 : -12;
  return {
    x: Math.round((a.x + a.width / 2 + b.x + b.width / 2) / 2 + aside - ARC.width / 2),
    y: Math.round((a.y + a.height / 2 + b.y + b.height / 2) / 2 - aside - ARC.height / 2),
    ...ARC,
  };
};

/**
 * A readable layout for behaviours: the places of each net in a loop, in the
 * order an owner meets them, and a place that nets share between those nets.
 * It gives the top left corner of each state, place, transition and arc.
 */
export function layoutBehaviours(nets: BehaviourNet[]): Record<string, Point> {
  const uses: Record<string, number> = {};
  nets.forEach(net => net.places.forEach(place => { uses[place.id] = (uses[place.id] || 0) + 1; }));
  const common = Object.keys(uses).filter(id => uses[id] > 1);
  const boxes: Record<string, Box> = {};
  const put = (id: string, centre: Point, size: { width: number; height: number }) => {
    const box = { x: centre.x - size.width / 2, y: centre.y - size.height / 2, ...size };
    const others = Object.keys(boxes).map(other => boxes[other]);
    while (others.some(other => overlap(box, other))) box.y += 60;
    boxes[id] = box;
  };
  let top = 0;
  nets.forEach(net => {
    const placeSize = PLACE_SIZE[net.source];
    const centres = centresOf(net, common);
    const ids = Object.keys(centres);
    const shift = top - Math.min(0, ...ids.map(id => centres[id].y));
    const isPlace = (id: string) => net.places.some(place => place.id === id);
    ids.forEach(id => put(id, { x: centres[id].x, y: centres[id].y + shift }, isPlace(id) ? placeSize : TRANSITION));
    const bottom = Math.max(top, ...ids.map(id => boxes[id].y + boxes[id].height));
    const between = net.places.filter(place => common.indexOf(place.id) >= 0 && !boxes[place.id]);
    between.forEach((place, index) => (
      put(place.id, { x: (index - (between.length - 1) / 2) * 110, y: bottom + NET_GAP / 2 }, placeSize)
    ));
    top = bottom + NET_GAP;
  });
  nets.forEach(net => net.arcs.forEach(arc => { if (arc.id) boxes[arc.id] = arcBox(net, arc, boxes); }));
  const all = Object.keys(boxes);
  const left = Math.min(...all.map(id => boxes[id].x));
  const upper = Math.min(...all.map(id => boxes[id].y));
  return Object.fromEntries(all.map(id => [id, {
    x: Math.round(boxes[id].x - left) + START.x, y: Math.round(boxes[id].y - upper) + START.y,
  }]));
}

const overlaps = (a: Box, b: Box): boolean => (
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
);

/**
 * A layout that keeps `known` positions, and finds a place for each element
 * without one. Studio puts a new element at 0, 0, so an element there that
 * covers another one has no position yet. It gives only the new positions.
 */
export function placeMissing(nets: BehaviourNet[], known: Record<string, Point | undefined>): Record<string, Point> {
  const sizes: Record<string, { width: number; height: number }> = {};
  nets.forEach(net => {
    net.places.forEach(place => { sizes[place.id] = PLACE_SIZE[net.source]; });
    net.transitions.forEach(transition => { sizes[transition.id] = TRANSITION; });
    net.arcs.forEach(arc => { if (arc.id) sizes[arc.id] = ARC; });
  });
  const ids = Object.keys(sizes);
  const boxOf = (id: string, { x, y }: Point): Box => ({ x, y, ...sizes[id] });
  const boxes: Record<string, Box> = {};
  ids.forEach(id => {
    const point = known[id];
    if (!point) return;
    const atOrigin = point.x === 0 && point.y === 0;
    const covers = atOrigin && ids.some(other => other !== id && known[other] && overlaps(boxOf(id, point), boxOf(other, known[other]!)));
    if (!covers) boxes[id] = boxOf(id, point);
  });
  const placed = Object.keys(boxes);
  const missing = ids.filter(id => !boxes[id]);
  if (missing.length === 0) return {};
  const automatic = layoutBehaviours(nets);
  if (placed.length === 0) return automatic;

  const mean = (value: (id: string) => number) => placed.reduce((sum, id) => sum + value(id), 0) / placed.length;
  const shift = { x: mean(id => boxes[id].x - automatic[id].x), y: mean(id => boxes[id].y - automatic[id].y) };
  const put = (id: string, { x, y }: Point) => {
    const box = boxOf(id, { x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) });
    while (Object.keys(boxes).some(other => overlap(box, boxes[other]))) box.y += GAP;
    boxes[id] = box;
  };
  missing.filter(id => sizes[id] !== ARC).forEach(id => put(id, { x: automatic[id].x + shift.x, y: automatic[id].y + shift.y }));
  nets.forEach(net => net.arcs.forEach(arc => { if (arc.id && !boxes[arc.id]) boxes[arc.id] = arcBox(net, arc, boxes); }));
  return Object.fromEntries(missing.map(id => [id, { x: boxes[id].x, y: boxes[id].y }]));
}
