/** Routes over the floor areas of a model: areas that touch are joined, and a route is a list of areas. */

export interface RouteArea {
  id: string;
  /** Millimetres. */
  x: number;
  y: number;
  length: number;
  width: number;
  /** Degrees. */
  yaw: number;
  /** A site is an end of a route. Routes do not pass through it. */
  site: boolean;
  /** `forward` or `backward` along the local X axis; anything else is two-way. */
  direction?: string;
}

export interface Point { x: number; y: number }

export interface Hop {
  to: string;
  /** The middle of the border with the next area. */
  border: Point;
  /** From the middle of one area to the middle of the next, by the border. */
  metres: number;
}

const axes = (area: RouteArea): Point[] => {
  const angle = area.yaw * Math.PI / 180;
  const x = { x: Math.cos(angle), y: Math.sin(angle) };
  return [x, { x: -x.y, y: x.x }];
};

const corners = (area: RouteArea): Point[] => {
  const [u, v] = axes(area);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({
    x: area.x + (u.x * a * area.length + v.x * b * area.width) / 2,
    y: area.y + (u.y * a * area.length + v.y * b * area.width) / 2,
  }));
};

export const contains = (area: RouteArea, point: Point): boolean => {
  const [u, v] = axes(area);
  const dx = point.x - area.x, dy = point.y - area.y;
  return Math.abs(dx * u.x + dy * u.y) <= area.length / 2 + 1e-6 && Math.abs(dx * v.x + dy * v.y) <= area.width / 2 + 1e-6;
};

/** The middle of the part that two areas share, or undefined when they do not touch. */
export function border(a: RouteArea, b: RouteArea): Point | undefined {
  let shape = corners(a);
  const clip = corners(b);
  for (let edge = 0; edge < 4 && shape.length > 0; edge += 1) {
    const from = clip[edge], to = clip[(edge + 1) % 4];
    const side = (p: Point) => (to.x - from.x) * (p.y - from.y) - (to.y - from.y) * (p.x - from.x);
    const kept: Point[] = [];
    shape.forEach((point, i) => {
      const next = shape[(i + 1) % shape.length];
      const here = side(point), there = side(next);
      if (here >= -1e-6) kept.push(point);
      if ((here > 1e-6 && there < -1e-6) || (here < -1e-6 && there > 1e-6)) {
        const part = here / (here - there);
        kept.push({ x: point.x + (next.x - point.x) * part, y: point.y + (next.y - point.y) * part });
      }
    });
    shape = kept;
  }
  if (shape.length === 0) return undefined;
  const xs = shape.map(p => p.x), ys = shape.map(p => p.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

const allows = (area: RouteArea, from: Point, to: Point): boolean => {
  const direction = (area.direction || '').trim().toLowerCase();
  if (direction !== 'forward' && direction !== 'backward') return true;
  const [u] = axes(area);
  const along = (to.x - from.x) * u.x + (to.y - from.y) * u.y;
  return (direction === 'forward' ? along : -along) >= -1e-6;
};

export const metresBetween = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y) / 1000;

export function hopsOf(areas: RouteArea[]): Record<string, Hop[]> {
  return Object.fromEntries(areas.map(area => [area.id, areas.flatMap(other => {
    if (other.id === area.id || (area.site && other.site)) return [];
    const middle = border(area, other);
    if (!middle || !allows(area, area, middle) || !allows(other, middle, other)) return [];
    return [{ to: other.id, border: middle, metres: metresBetween(area, middle) + metresBetween(middle, other) }];
  })]));
}

/** For each area that can reach the goal: the next area on the shortest way, and the metres left. */
export function routesTo(goal: string, areas: RouteArea[], hops: Record<string, Hop[]>): Record<string, { next: string; metres: number }> {
  const site = new Set(areas.filter(area => area.site).map(area => area.id));
  const best: Record<string, { next: string; metres: number }> = { [goal]: { next: goal, metres: 0 } };
  const open = new Set([goal]);
  while (open.size > 0) {
    const current = Array.from(open).reduce((a, b) => (best[b].metres < best[a].metres ? b : a));
    open.delete(current);
    if (current !== goal && site.has(current)) continue;
    areas.forEach(area => (hops[area.id] || []).forEach(hop => {
      if (hop.to !== current) return;
      const metres = best[current].metres + hop.metres;
      if (best[area.id] !== undefined && best[area.id].metres <= metres) return;
      best[area.id] = { next: current, metres };
      open.add(area.id);
    }));
  }
  return best;
}
