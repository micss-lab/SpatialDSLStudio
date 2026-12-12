import { resolveAssetPath } from './paths';
import { UsdLayerSpec, UsdPrimSpec, UsdTimeSample, UsdValue, parseUsda } from './usda';

export interface ComposedProperty {
  name: string;
  typeName: string;
  relationship: boolean;
  interpolation?: string;
  sourceLayer?: string;
  value?: UsdValue;
  timeSamples?: UsdTimeSample[];
  targets?: string[];
}

export interface ComposedPrim {
  path: string;
  name: string;
  typeName?: string;
  /** False for prims that only have `over` opinions; USD does not show those. */
  defined: boolean;
  abstract: boolean;
  metadata: Record<string, UsdValue>;
  properties: Record<string, ComposedProperty>;
  children: ComposedPrim[];
}

export interface ComposedStage {
  rootLayer: UsdLayerSpec;
  /** Every layer read while composing, in the order first read. */
  layers: UsdLayerSpec[];
  prims: ComposedPrim[];
  upAxis: 'Y' | 'Z';
  metersPerUnit: number;
  timeCodesPerSecond: number;
  defaultPrim?: string;
}

interface Opinion {
  spec: UsdPrimSpec;
  layer: UsdLayerSpec;
  /** Path of the spec in its own layer. */
  sourcePath: string;
  /** Prefix mapping from the layer's namespace to the stage's, set by references. */
  from: string;
  to: string;
}

const childPath = (parent: string, name: string): string => (parent === '/' ? `/${name}` : `${parent}/${name}`);

const mapPath = (opinion: Opinion, path: string): string => {
  let absolute = path;
  if (!path.startsWith('/')) {
    const base = opinion.sourcePath.split('/').filter(Boolean);
    path.split('/').forEach(part => {
      if (part === '..') base.pop();
      else if (part && part !== '.') base.push(part);
    });
    absolute = `/${base.join('/')}`;
  }
  if (opinion.from === opinion.to) return absolute;
  const { from, to } = opinion;
  if (absolute === from || absolute.startsWith(`${from}/`) || absolute.startsWith(`${from}.`)) {
    return `${to}${absolute.slice(from.length)}`;
  }
  return absolute;
};

const findSpec = (layer: UsdLayerSpec, primPath: string): UsdPrimSpec | undefined => {
  let candidates = layer.prims;
  let found: UsdPrimSpec | undefined;
  for (const name of primPath.split('/').filter(Boolean)) {
    found = candidates.find(prim => prim.name === name);
    if (!found) return undefined;
    candidates = found.children;
  }
  return found;
};

/**
 * Composes a text USD stage: sublayers, references (to a default prim or an
 * explicit prim), `over` opinions, and relationship targets remapped through
 * references. Stronger opinions win per property, as in USD; payloads,
 * inherits, specializes and variants are refused by the reader.
 */
export const composeStage = (rootPath: string, readLayer: (path: string) => string): ComposedStage => {
  const cache = new Map<string, UsdLayerSpec>();
  const layers: UsdLayerSpec[] = [];
  const loadLayer = (path: string): UsdLayerSpec => {
    let layer = cache.get(path);
    if (!layer) {
      layer = parseUsda(readLayer(path), path);
      cache.set(path, layer);
      layers.push(layer);
    }
    return layer;
  };
  const layerStack = (path: string, visiting: string[] = []): UsdLayerSpec[] => {
    if (visiting.includes(path)) throw new Error(`${path} is its own sublayer through ${visiting.join(' -> ')}`);
    const layer = loadLayer(path);
    return [layer, ...layer.subLayers.flatMap(sub => layerStack(resolveAssetPath(path, sub), [...visiting, path]))];
  };

  const expandReferences = (opinions: Opinion[], stagePath: string, depth: number): Opinion[] => {
    if (depth > 32) throw new Error(`References nest too deeply at ${stagePath}`);
    const expanded = [...opinions];
    opinions.forEach(opinion => {
      opinion.spec.references.forEach(reference => {
        if (!reference.asset) throw new Error(`${opinion.layer.path}: internal references are not supported (${stagePath})`);
        const assetPath = resolveAssetPath(opinion.layer.path, reference.asset);
        const stack = layerStack(assetPath);
        const defaultPrim = stack[0].metadata.defaultPrim;
        const target = reference.primPath || (typeof defaultPrim === 'string' ? `/${defaultPrim}` : '');
        if (!target) throw new Error(`${assetPath} has no defaultPrim, so ${stagePath} cannot reference it`);
        const referenced = stack.flatMap(layer => {
          const spec = findSpec(layer, target);
          return spec ? [{ spec, layer, sourcePath: target, from: target, to: stagePath }] : [];
        });
        if (referenced.length === 0) throw new Error(`${assetPath} has no prim ${target} for ${stagePath}`);
        expanded.push(...expandReferences(referenced, stagePath, depth + 1));
      });
    });
    return expanded;
  };

  const composeChildren = (parentPath: string, opinions: Opinion[], depth: number): ComposedPrim[] => {
    const names: string[] = [];
    opinions.forEach(opinion => opinion.spec.children.forEach(child => {
      if (!names.includes(child.name)) names.push(child.name);
    }));
    return names.map(name => {
      const path = childPath(parentPath, name);
      const childOpinions = opinions.flatMap(opinion => opinion.spec.children
        .filter(child => child.name === name)
        .map(spec => ({ ...opinion, spec, sourcePath: childPath(opinion.sourcePath, name) })));
      return composePrim(path, childOpinions, depth);
    });
  };

  const composePrim = (path: string, localOpinions: Opinion[], depth: number): ComposedPrim => {
    const opinions = expandReferences(localOpinions, path, depth);
    const metadata: Record<string, UsdValue> = {};
    const properties: Record<string, ComposedProperty> = {};
    let typeName: string | undefined;
    opinions.forEach(opinion => {
      typeName = typeName || opinion.spec.typeName;
      Object.entries(opinion.spec.metadata).forEach(([key, value]) => {
        if (!(key in metadata)) metadata[key] = value;
      });
      Object.values(opinion.spec.properties).forEach(spec => {
        const property = properties[spec.name] || (properties[spec.name] = {
          name: spec.name,
          typeName: spec.typeName,
          relationship: spec.relationship,
        });
        if (property.interpolation === undefined && spec.interpolation !== undefined) property.interpolation = spec.interpolation;
        const resolved = property.value !== undefined || property.timeSamples || property.targets;
        if (resolved) return;
        if (spec.value !== undefined) {
          property.value = spec.value;
          if (spec.value && typeof spec.value === 'object' && !Array.isArray(spec.value) && spec.value.kind === 'asset') {
            property.sourceLayer = opinion.layer.path;
          }
        }
        if (spec.timeSamples) property.timeSamples = spec.timeSamples;
        if (spec.targets) property.targets = spec.targets.map(target => mapPath(opinion, target));
      });
    });
    const specifiers = opinions.map(opinion => opinion.spec.specifier);
    return {
      path,
      name: path.slice(path.lastIndexOf('/') + 1),
      ...(typeName ? { typeName } : {}),
      defined: specifiers.includes('def'),
      abstract: !specifiers.includes('def') && specifiers.includes('class'),
      metadata,
      properties,
      children: composeChildren(path, opinions, depth),
    };
  };

  const stack = layerStack(rootPath);
  const rootLayer = stack[0];
  // Stage metadata such as upAxis comes from the root layer only, as in USD.
  const prims = composeChildren('/', stack.map(layer => ({
    spec: { specifier: 'over', name: '', metadata: {}, references: [], properties: {}, children: layer.prims },
    layer,
    sourcePath: '/',
    from: '/',
    to: '/',
  })), 0);
  const { upAxis, metersPerUnit, timeCodesPerSecond, defaultPrim } = rootLayer.metadata;
  return {
    rootLayer,
    layers,
    prims,
    upAxis: upAxis === 'Z' ? 'Z' : 'Y',
    metersPerUnit: typeof metersPerUnit === 'number' ? metersPerUnit : 0.01,
    timeCodesPerSecond: typeof timeCodesPerSecond === 'number' && timeCodesPerSecond > 0 ? timeCodesPerSecond : 24,
    ...(typeof defaultPrim === 'string' ? { defaultPrim } : {}),
  };
};

export const findPrim = (stage: ComposedStage, path: string): ComposedPrim | undefined => {
  let candidates = stage.prims;
  let found: ComposedPrim | undefined;
  for (const name of path.split('/').filter(Boolean)) {
    found = candidates.find(prim => prim.name === name);
    if (!found) return undefined;
    candidates = found.children;
  }
  return found;
};
