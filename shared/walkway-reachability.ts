export interface FloorPoint {
  x: number;
  y: number;
}

export interface FloorSite extends FloorPoint {
  id: string;
  name: string;
}

export interface FloorArea extends FloorPoint {
  length: number;
  width: number;
  yaw: number;
}

interface Walkway extends FloorArea {
  direction: string;
}

export interface NavigationLayout {
  robots: FloorSite[];
  pickups: FloorSite[];
  dropoffs: FloorSite[];
  chargers: FloorSite[];
  walkways: Walkway[];
  obstacles: FloorArea[];
  noGoAreas: FloorArea[];
}

interface ReachabilityFinding {
  site: FloorSite;
  message: string;
  related: FloorSite[];
}

const CELL = 0.5;
const ROBOT_RADIUS = 0.7;
const MARGIN = 5;
const MAX_CELLS = 2_000_000;
const NEIGHBORS = [
  [-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1],
];

function areaGeometry(area: FloorArea) {
  const angle = area.yaw * Math.PI / 180;
  return { ...area, hx: area.length / 2, hy: area.width / 2, cosine: Math.cos(angle), sine: Math.sin(angle) };
}

function contains(area: ReturnType<typeof areaGeometry>, point: FloorPoint, margin = 0): boolean {
  const dx = point.x - area.x, dy = point.y - area.y;
  return Math.abs(dx * area.cosine + dy * area.sine) <= area.hx + margin
    && Math.abs(-dx * area.sine + dy * area.cosine) <= area.hy + margin;
}

class FloorGrid {
  private readonly nx: number;
  private readonly ny: number;
  private readonly minX: number;
  private readonly minY: number;
  private readonly blocked: Uint8Array;
  private readonly noGo = new Set<number>();
  private readonly headings = new Map<number, FloorPoint[]>();
  private readonly walkways: ReturnType<typeof areaGeometry>[];

  constructor(layout: NavigationLayout) {
    const points: FloorPoint[] = [...layout.robots, ...layout.pickups, ...layout.dropoffs, ...layout.chargers, ...layout.obstacles];
    layout.walkways.forEach(area => {
      const reach = Math.hypot(area.length, area.width) / 2;
      points.push({ x: area.x - reach, y: area.y - reach }, { x: area.x + reach, y: area.y + reach });
    });
    const bounds = points.reduce((extent, point) => ({
      minX: Math.min(extent.minX, point.x), minY: Math.min(extent.minY, point.y),
      maxX: Math.max(extent.maxX, point.x), maxY: Math.max(extent.maxY, point.y),
    }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
    this.minX = bounds.minX - MARGIN;
    this.minY = bounds.minY - MARGIN;
    this.nx = Math.max(1, Math.ceil((bounds.maxX + MARGIN - this.minX) / CELL));
    this.ny = Math.max(1, Math.ceil((bounds.maxY + MARGIN - this.minY) / CELL));
    if (this.nx * this.ny > MAX_CELLS) throw new RangeError('The floor area is too large to check routes.');
    this.blocked = new Uint8Array(this.nx * this.ny);
    this.walkways = layout.walkways.map(areaGeometry);

    if (this.walkways.length) {
      const inside = this.blocked.map((_, cell) => {
        const point = this.center(cell);
        return Number(this.walkways.some(area => contains(area, point)));
      });
      const inset = Math.ceil(ROBOT_RADIUS / CELL);
      const offsets: number[][] = [];
      for (let x = -inset; x <= inset; x += 1) {
        for (let y = -inset; y <= inset; y += 1) {
          if (Math.hypot(x, y) * CELL <= ROBOT_RADIUS) offsets.push([x, y]);
        }
      }
      for (let cell = 0; cell < inside.length; cell += 1) {
        const x = cell % this.nx, y = Math.floor(cell / this.nx);
        this.blocked[cell] = Number(offsets.some(([dx, dy]) => !inside[this.index(x + dx, y + dy)]));
      }
    }

    layout.obstacles.forEach(area => {
      const hx = area.length / 2 + ROBOT_RADIUS, hy = area.width / 2 + ROBOT_RADIUS;
      this.eachCellIn(area, hx, hy, cell => { this.blocked[cell] = 1; });
    });
    layout.noGoAreas.map(areaGeometry).forEach(area => {
      const hx = area.hx + ROBOT_RADIUS, hy = area.hy + ROBOT_RADIUS;
      const cosine = Math.abs(area.cosine), sine = Math.abs(area.sine);
      const halfCell = CELL / 2;
      const xLimit = hx * cosine + hy * sine + halfCell;
      const yLimit = hx * sine + hy * cosine + halfCell;
      const projected = halfCell * (cosine + sine);
      const expanded = { ...area, hx, hy };
      this.eachCellIn(area, xLimit, yLimit, cell => {
        const point = this.center(cell);
        if (Math.abs(point.x - area.x) <= xLimit && Math.abs(point.y - area.y) <= yLimit
            && contains(expanded, point, projected)) {
          this.blocked[cell] = 1;
          this.noGo.add(cell);
        }
      });
    });
    layout.walkways.forEach((lane, index) => {
      const direction = lane.direction;
      if (direction !== 'forward' && direction !== 'backward') return;
      const area = this.walkways[index];
      const sign = direction === 'forward' ? 1 : -1;
      const heading = { x: area.cosine * sign, y: area.sine * sign };
      const reach = Math.hypot(area.hx + CELL / 2, area.hy + CELL / 2);
      this.eachCellIn(area, reach, reach, cell => {
        if (!contains(area, this.center(cell), CELL / 2)) return;
        const headings = this.headings.get(cell) || [];
        headings.push(heading);
        this.headings.set(cell, headings);
      });
    });
  }

  private index(x: number, y: number): number {
    return x >= 0 && y >= 0 && x < this.nx && y < this.ny ? x + y * this.nx : -1;
  }

  private coordinates(point: FloorPoint): number[] {
    return [Math.trunc((point.x - this.minX) / CELL), Math.trunc((point.y - this.minY) / CELL)];
  }

  private center(cell: number): FloorPoint {
    return {
      x: this.minX + (cell % this.nx + 0.5) * CELL,
      y: this.minY + (Math.floor(cell / this.nx) + 0.5) * CELL,
    };
  }

  private eachCellIn(area: FloorPoint, hx: number, hy: number, visit: (cell: number) => void): void {
    const [x0, y0] = this.coordinates({ x: area.x - hx, y: area.y - hy });
    const [x1, y1] = this.coordinates({ x: area.x + hx, y: area.y + hy });
    for (let x = Math.max(0, x0); x <= Math.min(this.nx - 1, x1); x += 1) {
      for (let y = Math.max(0, y0); y <= Math.min(this.ny - 1, y1); y += 1) visit(this.index(x, y));
    }
  }

  private isFree(cell: number): boolean {
    return this.blocked[cell] === 0;
  }

  onWalkway(point: FloorPoint): boolean {
    return this.walkways.length === 0 || this.walkways.some(area => contains(area, point));
  }

  cellFor(point: FloorPoint): number {
    if (!this.onWalkway(point)) return -1;
    const [px, py] = this.coordinates(point);
    if (this.noGo.has(this.index(px, py))) return -1;
    const x = Math.max(0, Math.min(px, this.nx - 1)), y = Math.max(0, Math.min(py, this.ny - 1));
    if (this.isFree(this.index(x, y))) return this.index(x, y);

    // Use the same search order as the brain when a physical obstacle covers a goal.
    for (let radius = 1; radius <= Math.max(this.nx, this.ny); radius += 1) {
      for (let dx = Math.max(-radius, -x); dx <= Math.min(radius, this.nx - 1 - x); dx += 1) {
        for (let dy = Math.max(-radius, -y); dy <= Math.min(radius, this.ny - 1 - y); dy += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
          const cell = this.index(x + dx, y + dy);
          if (this.isFree(cell)) return cell;
        }
      }
    }
    return -1;
  }

  routesFrom(start: number): Uint8Array {
    const reached = new Uint8Array(this.blocked.length);
    const queue = [start];
    reached[start] = 1;
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const cell = queue[cursor];
      const x = cell % this.nx, y = Math.floor(cell / this.nx);
      for (const [dx, dy] of NEIGHBORS) {
        const next = this.index(x + dx, y + dy);
        if (!this.isFree(next) || reached[next]) continue;
        if (dx && dy && (!this.isFree(this.index(x + dx, y)) || !this.isFree(this.index(x, y + dy)))) continue;
        const keepsDirection = (heading: FloorPoint) => dx * heading.x + dy * heading.y > -1e-9;
        if (this.headings.get(cell)?.some(heading => !keepsDirection(heading))
          || this.headings.get(next)?.some(heading => !keepsDirection(heading))) continue;
        reached[next] = 1;
        queue.push(next);
      }
    }
    return reached;
  }
}

export function checkWalkwayReachability(layout: NavigationLayout): ReachabilityFinding[] {
  const { robots, pickups, dropoffs, chargers } = layout;
  const goals = [...pickups, ...dropoffs, ...chargers];
  const sites = [...robots, ...goals];
  if (sites.length === 0) return [];
  const grid = new FloorGrid(layout);
  const cells = new Map(sites.map(site => [site.id, grid.cellFor(site)]));
  const goalCells = new Set(goals.map(goal => cells.get(goal.id)!).filter(cell => cell >= 0));
  const routes = new Map<number, Set<number>>();
  const reaches = (from: FloorSite, to: FloorSite): boolean => {
    const source = cells.get(from.id)!;
    const target = cells.get(to.id)!;
    if (source < 0 || target < 0) return false;
    if (!routes.has(source)) {
      const reached = grid.routesFrom(source);
      routes.set(source, new Set(Array.from(goalCells).filter(cell => reached[cell])));
    }
    return routes.get(source)!.has(target);
  };

  const siteFindings = new Map<string, ReachabilityFinding>();
  sites.filter(site => !grid.onWalkway(site)).forEach(site => {
    siteFindings.set(site.id, { site, message: site.name + ' is not on a walkway.', related: [] });
  });
  goals.filter(goal => !siteFindings.has(goal.id) && robots.length > 0 && !robots.some(robot => reaches(robot, goal)))
    .forEach(site => siteFindings.set(site.id, { site, message: 'No robot can reach ' + site.name + '.', related: [] }));

  const trips: ReachabilityFinding[] = [];
  const inspectTrips = (starts: FloorSite[], ends: FloorSite[]) => {
    for (const from of starts) {
      for (const to of ends) {
        if (reaches(from, to)) continue;
        const message = 'No route from ' + from.name + ' to ' + to.name + '.';
        const finding = siteFindings.get(to.id) || siteFindings.get(from.id);
        if (finding) {
          finding.message += ' ' + message;
          const related = finding.site.id === to.id ? from : to;
          if (related.id !== finding.site.id && !finding.related.some(site => site.id === related.id)) finding.related.push(related);
        } else {
          trips.push({ site: to, message, related: from.id === to.id ? [] : [from] });
        }
      }
    }
  };

  inspectTrips(robots, pickups);
  inspectTrips(pickups, dropoffs);
  inspectTrips(dropoffs, pickups);
  inspectTrips([...pickups, ...dropoffs], chargers);
  inspectTrips(chargers, pickups);
  return [...Array.from(siteFindings.values()), ...trips];
}
