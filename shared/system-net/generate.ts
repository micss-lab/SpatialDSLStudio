import { BehaviourNet, NetPlace, behaviourElements, behaviourLanguage, ownerBehaviours } from '../behaviour/behaviour-net';
import { Metamodel, Model, ModelElement } from '../types';
import { ResourceUnit, sharedResourcePool, Zone, zoneWithCapacity, ZoneTables } from './patterns';
import { evaluate, Expr, OWNER, SystemNet, SystemTransition, tableKey, Token } from './timed-net';
import { contains, hopsOf, metresBetween, RouteArea, routesTo } from './zone-routes';

/**
 * Generates one system net from a model: every owner, every behaviour that an
 * owner follows, the resources that they share, and the space they move in.
 * The binding is the only part that knows the words of a language.
 */

export interface SpaceBinding {
  class: string;
  /** A number, or `footprint`: how many of the largest owner fit in the area. */
  capacity: number | 'footprint';
  /** The attributes with the one-way direction and the speed limit in mm/s. */
  direction?: string;
  speedLimit?: string;
}

export interface ActionBinding {
  /**
   * The owner goes to an element: the one that the reference `link` names on
   * the transition, else on the job of the owner, else on the owner, else the
   * nearest element of `classes` by route.
   */
  goTo?: { link: string; classes: string[] };
  /** The owner leaves the space. Only for a language with `startOutside`. */
  leave?: boolean;
  set?: Record<string, Expr>;
  /** Seconds. */
  delay?: Expr;
}

export interface SystemNetBinding {
  /** Extra token fields: the number in an attribute of the owner. */
  fields: Record<string, { attribute: string; default: number }>;
  /** A guard word without an entry is an event from outside, and counts as true. */
  guards: Record<string, Expr>;
  actions: Record<string, ActionBinding>;
  /** Areas that owners drive through, and sites where a route ends. */
  areas: SpaceBinding[];
  sites: SpaceBinding[];
  /** Owners start outside the space and can enter each site from there. */
  startOutside?: boolean;
  /** The action that gives an owner its first goal. */
  start?: string;
  /** Elements that give an owner its goals in turn. The action `done` goes on to the next one. */
  jobs?: { class: string; owner: string; done: string };
  /** The owner field with the speed in mm/s, and what a move changes. `metres` is the distance. */
  move?: { speed: string; set: Record<string, Expr> };
}

const OUTSIDE = 'outside';
const POOL = 'system/resources';
const SPACE = 'system/space';
const AT: Expr = { field: 'at' };

/** Puts the values in `values` in the place of the fields they name. */
const substitute = (expr: Expr, values: Record<string, Expr>): Expr => {
  if (typeof expr !== 'object') return expr;
  if ('field' in expr) return expr.field in values ? values[expr.field] : expr;
  if ('table' in expr) return { ...expr, key: expr.key.map(part => substitute(part, values)) };
  return { ...expr, args: expr.args.map(part => substitute(part, values)) };
};

const add = (a: Expr, b: Expr): Expr => (a === 0 ? b : b === 0 ? a : { op: 'add', args: [a, b] });

const linkOf = (references: Record<string, unknown> | undefined, name: string): string | undefined => {
  const value = references?.[name];
  return typeof value === 'string' && value ? value : undefined;
};

export function generateSystemNet(model: Model, metamodel: Metamodel, binding: SystemNetBinding): SystemNet {
  const classes = new Map(metamodel.classes.map(metaClass => [metaClass.id, metaClass]));
  const isA = (element: ModelElement, className: string): boolean => {
    const line = [element.modelElementId];
    for (let i = 0; i < line.length; i += 1) {
      if (classes.get(line[i])?.name === className) return true;
      line.push(...(classes.get(line[i])?.superTypes || []).filter(id => !line.includes(id)));
    }
    return false;
  };
  const nameOf = (element: ModelElement): string => String(element.style?.name || element.name || element.id);
  const elements = new Map(model.elements.map(element => [element.id, element]));
  const { nets, netIdByOwner } = ownerBehaviours(behaviourElements(model.elements, behaviourLanguage(metamodel)));
  const owners = Object.keys(netIdByOwner).sort().map(id => elements.get(id)!);
  if (owners.length === 0) throw new Error(`Model "${model.name}" has no owner with a behaviour.`);

  const net: SystemNet = { id: `${model.id}/system-net`, name: model.name, places: [], transitions: [], tables: {}, trace: [] };

  // The space: areas, sites, routes.
  const sizeOf = (element: ModelElement) => {
    const size = element.placement?.size;
    return size ? { length: size.extentXMm, width: size.extentYMm } : undefined;
  };
  const ownerSides = owners.map(sizeOf).filter(size => size !== undefined).map(size => [size.length, size.width].sort((a, b) => b - a));
  const ownerLength = Math.max(1, ...ownerSides.map(sides => sides[0]));
  const ownerWidth = Math.max(1, ...ownerSides.map(sides => sides[1]));
  const areas: RouteArea[] = [];
  const zones: Zone[] = [];
  const limits: Record<string, number> = {};
  const addSpace = (space: SpaceBinding, site: boolean) => model.elements.filter(element => isA(element, space.class)).forEach(element => {
    const position = element.placement?.position;
    const size = sizeOf(element);
    if (!position || !size) throw new Error(`${space.class} "${nameOf(element)}" has no 3D position and size.`);
    const direction = space.direction ? String(element.style?.[space.direction] ?? '') : '';
    const oneWay = ['forward', 'backward'].includes(direction.trim().toLowerCase());
    // Owners that cannot pass each other in a two-way area need the area for themselves.
    const across = Math.floor(Math.min(size.length, size.width) / ownerWidth);
    const along = Math.floor(Math.max(size.length, size.width) / ownerLength);
    const footprint = across < 2 && !oneWay ? 1 : Math.max(1, across) * Math.max(1, along);
    areas.push({ id: element.id, x: position.x, y: position.y, ...size, yaw: element.placement?.rotationZ || 0, site, direction });
    zones.push({ id: element.id, capacity: space.capacity === 'footprint' ? footprint : space.capacity, occupied: 0 });
    const limit = space.speedLimit ? Number(element.style?.[space.speedLimit]) : 0;
    if (limit > 0) limits[element.id] = limit;
  });
  binding.areas.forEach(space => addSpace(space, false));
  binding.sites.forEach(space => addSpace(space, true));

  const hops = hopsOf(areas);
  if (binding.startOutside) {
    hops[OUTSIDE] = areas.filter(area => area.site).map(area => ({ to: area.id, border: area, metres: 0 }));
    hops[OUTSIDE].forEach(hop => hops[hop.to].push({ to: OUTSIDE, border: hop.border, metres: 0 }));
    areas.push({ id: OUTSIDE, x: 0, y: 0, length: 0, width: 0, yaw: 0, site: false });
    zones.push({ id: OUTSIDE, capacity: owners.length, occupied: 0 });
  }
  const goals = areas.filter(area => area.site || area.id === OUTSIDE);
  const routes = Object.fromEntries(goals.map(goal => [goal.id, routesTo(goal.id, areas, hops)]));
  const tables: ZoneTables = { next: {}, cross: {} };
  goals.forEach(goal => areas.forEach(area => {
    const route = routes[goal.id][area.id];
    if (route) tables.next[tableKey(area.id, goal.id)] = route.next;
  }));
  areas.forEach(before => hops[before.id].forEach(into => {
    // An owner stops at the border of its goal.
    tables.cross[tableKey(before.id, into.to, into.to)] = 0;
    hops[into.to].forEach(out => {
      tables.cross[tableKey(before.id, into.to, out.to)] = into.to === OUTSIDE ? 0 : metresBetween(into.border, out.border);
    });
  }));

  // The jobs of each owner, in model order.
  const jobs = binding.jobs;
  const jobsOf: Record<string, ModelElement[]> = Object.fromEntries(owners.map(owner => [owner.id, []]));
  const jobElements = jobs ? model.elements.filter(element => isA(element, jobs.class)) : [];
  jobElements.forEach(job => {
    const owner = linkOf(job.references, jobs!.owner);
    if (!owner || !jobsOf[owner]) throw new Error(`${jobs!.class} "${nameOf(job)}" needs an owner in ${jobs!.owner}.`);
    jobsOf[owner].push(job);
  });
  const usesJobs = jobElements.length > 0;
  if (usesJobs) {
    net.tables.nextJob = {};
    owners.forEach(owner => {
      const own = jobsOf[owner.id];
      if (own.length === 0) throw new Error(`"${nameOf(owner)}" has no ${jobs!.class}. Give each owner one, or remove them all.`);
      own.forEach((job, i) => { net.tables.nextJob[job.id] = own[(i + 1) % own.length].id; });
    });
  }

  /** Where an action sends the owners, as an expression. It fills the tables that the expression reads. */
  const goalOf = (word: string, params: Record<string, string>, users: ModelElement[]): Expr => {
    const { link, classes: kinds } = binding.actions[word].goTo!;
    const known = (id: string, from: string): string => {
      if (!routes[id]) throw new Error(`${from} goes to ${nameOf(elements.get(id) || { id } as ModelElement)}, which is not a site of the space.`);
      return id;
    };
    if (params[link]) return known(params[link], `Action ${word}`);
    const goalTable = `goal/${word}`;
    const rows = net.tables[goalTable] || (net.tables[goalTable] = {});
    const byJob = users.flatMap(user => jobsOf[user.id]).map(job => [job, linkOf(job.references, link)] as const);
    if (byJob.length > 0 && byJob.every(([, target]) => target)) {
      byJob.forEach(([job, target]) => { rows[job.id] = known(target!, `"${nameOf(job)}"`); });
      return { table: goalTable, key: [{ field: 'job' }] };
    }
    if (users.every(user => linkOf(user.references, link))) {
      users.forEach(user => { rows[user.id] = known(linkOf(user.references, link)!, `"${nameOf(user)}"`); });
      return { table: goalTable, key: [{ field: OWNER }] };
    }
    const sites = model.elements.filter(element => routes[element.id] && kinds.some(kind => isA(element, kind)));
    const nearest = `nearest/${word}`;
    net.tables[nearest] = {};
    areas.forEach(area => {
      const reachable = sites.filter(site => routes[site.id][area.id]);
      if (reachable.length === 0) return;
      net.tables[nearest][area.id] = reachable
        .reduce((a, b) => (routes[b.id][area.id].metres < routes[a.id][area.id].metres ? b : a)).id;
    });
    return { table: nearest, key: [AT] };
  };

  // Shared places of different behaviours that link to the same element are the same resource.
  const isShared = (place: NetPlace): boolean => place.initialTokens > 0;
  const linked = (place: NetPlace): string => Object.values(place.params || {}).sort().join('+');
  const unitOf = new Map<string, string>();
  const units = new Map<string, ResourceUnit>();
  nets.forEach(behaviour => behaviour.places.filter(isShared).forEach(place => {
    const link = linked(place);
    const alone = link !== '' && behaviour.places.filter(other => isShared(other) && linked(other) === link).length === 1;
    const id = alone ? link : place.id;
    const same = units.get(id);
    if (same && (same.tokens !== place.initialTokens || same.capacity !== place.capacity)) {
      throw new Error(`Place "${place.name}" of behaviour "${behaviour.name}" and a place of another behaviour stand for the`
        + ' same element, but their InitialTokens or Capacity differ.');
    }
    unitOf.set(place.id, id);
    units.set(id, {
      id, tokens: place.initialTokens, capacity: place.capacity,
      sources: [...(same ? same.sources : Object.values(place.params || {})), place.id],
    });
  }));

  // Owners and their start.
  const speeds = binding.move ? owners.map(owner => numberOf(owner, binding.fields[binding.move!.speed])) : [];
  const usersOf = (behaviour: BehaviourNet) => owners.filter(owner => netIdByOwner[owner.id] === behaviour.id);
  const zoneById = new Map(zones.map(zone => [zone.id, zone]));
  const startToken = (owner: ModelElement): Token => {
    const token: Token = { [OWNER]: owner.id };
    if (usesJobs) token.job = jobsOf[owner.id][0].id;
    Object.entries(binding.fields).forEach(([field, source]) => { token[field] = numberOf(owner, source); });
    const position = owner.placement?.position;
    const at = binding.startOutside ? OUTSIDE : position && areas.find(area => !area.site && contains(area, position))?.id;
    if (!at) throw new Error(`"${nameOf(owner)}" does not start in an area of the space.`);
    const zone = zoneById.get(at)!;
    zone.occupied += 1;
    if (zone.occupied > zone.capacity) {
      throw new Error(`"${nameOf(elements.get(at)!)}" has room for ${zone.capacity}, but more owners start in it.`);
    }
    return { ...token, at, goal: at };
  };
  const starts = new Map(owners.map(owner => [owner.id, startToken(owner)]));

  const pool = units.size > 0 ? sharedResourcePool(net, POOL, 'Free shared resources', [...units.values()]) : undefined;
  if (speeds.length > 0) {
    const fastest = Math.max(...speeds);
    net.tables.speedLimit = Object.fromEntries(areas.map(area => [area.id, limits[area.id] ?? fastest]));
  }
  const space = zoneWithCapacity(net, SPACE, 'Free room', zones, tables, { at: 'at', goal: 'goal' }, {
    seconds: (distance, zone) => (binding.move
      ? { op: 'div', args: [{ op: 'mul', args: [distance, 1000] }, { op: 'min', args: [{ field: binding.move.speed }, { table: 'speedLimit', key: [zone] }] }] }
      : 0),
    set: distance => Object.fromEntries(Object.entries(binding.move?.set || {})
      .map(([field, expr]) => [field, substitute(expr, { metres: distance })])),
  });

  nets.forEach(behaviour => {
    const users = usersOf(behaviour);
    const ownerPlaces = behaviour.places.filter(place => !isShared(place));
    if (behaviour.places.filter(place => place.robotStart && !isShared(place)).length !== 1) {
      throw new Error(`Behaviour "${behaviour.name}" needs one place where owners start.`);
    }
    ownerPlaces.forEach(place => {
      const tokens = place.robotStart ? users.map(user => {
        const token = starts.get(user.id)!;
        if (!binding.start) return token;
        const goal = String(evaluate(goalOf(binding.start, {}, users), token, net));
        if (!routes[goal][String(token.at)]) {
          throw new Error(`"${nameOf(user)}" has no route to "${nameOf(elements.get(goal)!)}".`);
        }
        return { ...token, goal };
      }) : [];
      net.places.push({
        id: place.id, name: place.name, capacity: place.capacity, tokens,
        tokenType: Object.keys(starts.get(users[0].id)!),
      });
      net.trace.push({ target: place.id, sources: [behaviour.id, place.id], rule: 'behaviourPlace' });
    });

    behaviour.transitions.forEach(transition => {
      const arcs = (direction: 'from' | 'to', shared: boolean) => behaviour.arcs.filter(arc => (
        arc[direction === 'from' ? 'to' : 'from'] === transition.id && unitOf.has(arc[direction]) === shared
      ));
      const into = arcs('from', false), out = arcs('to', false);
      if (into.length !== 1 || out.length !== 1 || into[0].weight !== 1 || out[0].weight !== 1) {
        throw new Error(`Transition "${transition.name}" of behaviour "${behaviour.name}" must move one owner token.`);
      }
      const set: Record<string, Expr> = {};
      let delay: Expr = 0;
      transition.actions.forEach(word => {
        const action = binding.actions[word];
        if (!action) return;
        delay = add(delay, substitute(action.delay ?? 0, set));
        const changes: Record<string, Expr> = { ...action.set };
        if (action.goTo) changes.goal = goalOf(word, transition.params || {}, users);
        if (action.leave) changes.goal = OUTSIDE;
        if (usesJobs && word === jobs!.done) changes.job = { table: 'nextJob', key: [{ field: 'job' }] };
        const values = Object.entries(changes).map(([field, expr]) => [field, substitute(expr, set)] as const);
        values.forEach(([field, expr]) => { set[field] = expr; });
      });
      const guard = binding.guards[transition.guard];
      const system: SystemTransition = {
        id: transition.id, name: transition.name, from: into[0].from, to: out[0].to,
        guard: guard === undefined ? [] : [guard],
        takes: arcs('from', true).map(arc => pool!.arc(unitOf.get(arc.from)!, arc.weight)),
        // The owner holds what it took until the action ends.
        gives: arcs('to', true).map(arc => ({ ...pool!.arc(unitOf.get(arc.to)!, arc.weight), delay })),
        set, delay,
      };
      net.transitions.push(system);
      net.trace.push({
        target: transition.id, sources: [behaviour.id, transition.id, ...Object.values(transition.params || {})], rule: 'behaviourTransition',
      });
    });
    ownerPlaces.forEach(place => {
      const id = `${place.id}/advance`;
      net.transitions.push(space.advance(id, `Go on, in ${place.name}`, place.id));
      net.trace.push({ target: id, sources: [behaviour.id, place.id], rule: 'zoneWithCapacity' });
    });
  });
  return net;
}

function numberOf(element: ModelElement, source: { attribute: string; default: number }): number {
  const value = element.style?.[source.attribute];
  if (value === undefined || value === null || value === '') return source.default;
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`${source.attribute} of "${element.style?.name || element.id}" is not a number.`);
  return number;
}
