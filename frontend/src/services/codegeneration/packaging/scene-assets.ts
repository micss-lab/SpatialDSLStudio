import { utf8Decode, utf8Encode } from './bytes';
import { MODEL_LIBRARY_PREFIX, ReadModelLibraryFile } from './ar-package';
import { glbToUsda } from './gltf-import';
import { resolveAssetPath } from './paths';
import { isTextUsdLayer, usdAssetPaths } from './usda';

/**
 * How one 3D asset file is placed in a generated scene: what the asset file
 * itself is (its path below the asset root, axes, joints, provenance) and how
 * it fits an element. Physical values of the thing modelled, such as mass,
 * belong to the model instead.
 */
export interface AssetBinding {
  asset: string;
  articulationAsset?: string;
  /** 'uniform' applies uniformScale; 'fit' stretches a 1 m asset to the element's modelled size. */
  scaleMode?: 'uniform' | 'fit';
  uniformScale?: number;
  rotateXDeg?: number;
  zOffsetM?: number;
  assetVersion?: string;
  sourceUri?: string;
  sourceRevision?: string;
  license?: string;
  metersPerUnit?: number;
  upAxis?: 'Y' | 'Z';
  forwardAxis?: '+X' | '-X' | '+Y' | '-Y';
  /** The asset's own wheel radius; generation warns when the model's differs. */
  wheelRadiusM?: number;
  /** The asset's own wheel separation; generation warns when the model's differs. */
  wheelSeparationM?: number;
  leftWheelJoint?: string;
  rightWheelJoint?: string;
}

/** A generator configuration's 3D assets, written to generated bundles as asset-manifest.json. */
export interface AssetBindings {
  version: number;
  /** Bindings by class name. */
  defaults: Record<string, AssetBinding>;
  /** Bindings by element name; they win over the element's class. */
  overrides?: Record<string, AssetBinding>;
}

export interface AssetBindingsValidation {
  valid: boolean;
  errors: string[];
}

/** The 3D asset an element is drawn with, as templates read it from {{sceneAsset}}. */
export interface SceneAsset extends Partial<AssetBinding> {
  found: boolean;
  /** Whether the asset is a 1 m unit asset that the scene stretches to the element's size. */
  fit: boolean;
  source: 'element' | 'class' | 'element-upload' | 'class-upload' | 'none';
  /** The asset relative to the generated bundle, for USD references. */
  path?: string;
  /** The articulation variant relative to the generated bundle. */
  articulationPath?: string;
  /** The uploaded 3D model the asset is converted from. */
  modelFileId?: string;
}

export interface SceneElementInput {
  id: string;
  name: string;
  className: string;
  /** Whether the element has a place in 3D; only placed elements need an asset. */
  placed: boolean;
  /** The 3D model uploaded as the element's own appearance. */
  modelFileId?: string;
  /** The 3D model uploaded for the element's class. */
  classModelFileId?: string;
  /** The element's attribute values, for checking them against the asset. */
  attributes: Record<string, unknown>;
}

export interface SceneAssetPlan {
  assets: Map<string, SceneAsset>;
  manifest: AssetBindings;
  /** Uploaded models the scene uses, by their path below the asset root. */
  uploads: Record<string, string>;
  warnings: string[];
}

export interface AssetBundleFile {
  /** Path in the generated bundle, below MODEL_LIBRARY_PREFIX. */
  path: string;
  bytes: Uint8Array;
}

export interface BundleSceneAssetsOptions {
  plan: SceneAssetPlan;
  /** The text files generated in the same run, by output filename. */
  generatedFiles: Record<string, string>;
  readModelLibraryFile: ReadModelLibraryFile;
  /** Reads an uploaded 3D model's .glb bytes by its file ID. */
  readUploadedModel?: (fileId: string) => Promise<Uint8Array | undefined>;
}

export const ASSET_MANIFEST_VERSION = 3;
export const ASSET_MANIFEST_PATH = `${MODEL_LIBRARY_PREFIX}asset-manifest.json`;
export const UPLOADED_MODELS_FOLDER = 'uploads';

/** Model attributes that describe the same thing as an asset's own values, in millimetres. */
const SHARED_VALUES: Array<{ attribute: string; binding: 'wheelRadiusM' | 'wheelSeparationM'; label: string }> = [
  { attribute: 'WheelRadiusMm', binding: 'wheelRadiusM', label: 'wheel radius' },
  { attribute: 'WheelSeparationMm', binding: 'wheelSeparationM', label: 'wheel separation' },
];
const SHARED_VALUE_TOLERANCE = 0.01;

const BINDING_KEYS = [
  'asset', 'articulationAsset', 'scaleMode', 'uniformScale', 'rotateXDeg', 'zOffsetM',
  'assetVersion', 'sourceUri', 'sourceRevision', 'license', 'metersPerUnit',
  'upAxis', 'forwardAxis', 'wheelRadiusM', 'wheelSeparationM', 'leftWheelJoint', 'rightWheelJoint',
] as const;
const SCALE_MODES = ['uniform', 'fit'];
const UP_AXES = ['Y', 'Z'];
const FORWARD_AXES = ['+X', '-X', '+Y', '-Y'];
const MANIFEST_KEYS = ['version', 'defaults', 'overrides'];

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

const isSafeAssetPath = (value: unknown): boolean => (
  typeof value === 'string'
  && value.trim() !== ''
  && !value.startsWith('/')
  && !value.includes('\\')
  && !value.split('/').includes('..')
);

const validateBinding = (value: unknown, label: string, errors: string[]): void => {
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return;
  }
  if (!isSafeAssetPath(value.asset)) errors.push(`${label}.asset must be a path inside the asset folder, such as warehouse-kit/conveyor.usda`);
  if ('articulationAsset' in value && !isSafeAssetPath(value.articulationAsset)) {
    errors.push(`${label}.articulationAsset must be a path inside the asset folder`);
  }
  if ('scaleMode' in value && !SCALE_MODES.includes(value.scaleMode as string)) {
    errors.push(`${label}.scaleMode must be one of ${SCALE_MODES.join(', ')}`);
  }
  (['uniformScale', 'rotateXDeg', 'zOffsetM'] as const).forEach(field => {
    if (field in value && (typeof value[field] !== 'number' || !Number.isFinite(value[field]))) {
      errors.push(`${label}.${field} must be a number`);
    }
  });
  (['metersPerUnit', 'wheelRadiusM', 'wheelSeparationM'] as const).forEach(field => {
    const fieldValue = value[field];
    if (field in value && (typeof fieldValue !== 'number' || !Number.isFinite(fieldValue) || fieldValue <= 0)) {
      errors.push(`${label}.${field} must be a positive number`);
    }
  });
  (['assetVersion', 'sourceUri', 'sourceRevision', 'license', 'leftWheelJoint', 'rightWheelJoint'] as const).forEach(field => {
    const fieldValue = value[field];
    if (field in value && (typeof fieldValue !== 'string' || fieldValue.trim() === '')) {
      errors.push(`${label}.${field} must be a non-empty string`);
    }
  });
  if ('upAxis' in value && !UP_AXES.includes(value.upAxis as string)) errors.push(`${label}.upAxis must be one of ${UP_AXES.join(', ')}`);
  if ('forwardAxis' in value && !FORWARD_AXES.includes(value.forwardAxis as string)) {
    errors.push(`${label}.forwardAxis must be one of ${FORWARD_AXES.join(', ')}`);
  }
  Object.keys(value).forEach(key => {
    if (!(BINDING_KEYS as readonly string[]).includes(key)) errors.push(`${label} has unexpected property "${key}"`);
  });
};

/** Checks a configuration's 3D assets against the shape of asset-manifest.schema.json. */
export const validateAssetBindings = (value: unknown): AssetBindingsValidation => {
  if (!isRecord(value)) return { valid: false, errors: ['the 3D assets must be an object'] };
  const errors: string[] = [];
  if (typeof value.version !== 'number' || !Number.isInteger(value.version)) errors.push('version must be an integer');
  (['defaults', 'overrides'] as const).forEach(group => {
    if (group === 'overrides' && value.overrides === undefined) return;
    const mappings = value[group];
    if (!isRecord(mappings)) {
      errors.push(`${group} must be an object`);
      return;
    }
    Object.entries(mappings).forEach(([key, binding]) => validateBinding(binding, `${group}.${key}`, errors));
  });
  Object.keys(value).forEach(key => {
    if (!MANIFEST_KEYS.includes(key)) errors.push(`unexpected property "${key}"`);
  });
  return { valid: errors.length === 0, errors };
};

export const uploadedModelAssetPath = (fileId: string): string => (
  `${UPLOADED_MODELS_FOLDER}/${fileId.replace(/[^A-Za-z0-9_-]/g, '_')}.usda`
);

const parseAppearance = (value: unknown): Record<string, unknown> => {
  if (isRecord(value)) return value;
  if (typeof value !== 'string' || !value) return {};
  try {
    const parsed = JSON.parse(value);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

/** The 3D model uploaded as an element's own appearance, if any. */
export const elementModelFileId = (element: { style?: Record<string, any>; presentation?: Record<string, any> }): string | undefined => {
  const appearance = { ...parseAppearance(element.style?.appearance), ...parseAppearance(element.presentation?.appearance) };
  return typeof appearance.modelFileId === 'string' && appearance.modelFileId ? appearance.modelFileId : undefined;
};

interface MetaClassLike {
  id: string;
  superTypes?: string[];
  concreteSyntax?: { three_d?: { modelFileId?: string } };
}

/** The 3D model uploaded for a class in the metamodel, inherited from the first superclass that has one. */
export const classModelFileId = (classes: MetaClassLike[], classId: string, seen = new Set<string>()): string | undefined => {
  const metaClass = classes.find(candidate => candidate.id === classId);
  if (!metaClass || seen.has(classId)) return undefined;
  seen.add(classId);
  if (metaClass.concreteSyntax?.three_d?.modelFileId) return metaClass.concreteSyntax.three_d.modelFileId;
  for (const superTypeId of metaClass.superTypes || []) {
    const inherited = classModelFileId(classes, superTypeId, seen);
    if (inherited) return inherited;
  }
  return undefined;
};

const sceneAsset = (binding: AssetBinding, source: SceneAsset['source'], modelFileId?: string): SceneAsset => ({
  ...binding,
  found: true,
  fit: binding.scaleMode === 'fit',
  source,
  path: `${MODEL_LIBRARY_PREFIX}${binding.asset}`,
  ...(binding.articulationAsset && { articulationPath: `${MODEL_LIBRARY_PREFIX}${binding.articulationAsset}` }),
  ...(modelFileId && { modelFileId }),
});

const uploadBinding = (fileId: string): AssetBinding => ({
  asset: uploadedModelAssetPath(fileId),
  scaleMode: 'fit',
  metersPerUnit: 1,
  upAxis: 'Z',
});

/**
 * Picks the 3D asset of every element. The configuration's binding for the
 * element wins, then its binding for the class, then a 3D model uploaded for
 * the element, then one uploaded for the class. Elements with none are drawn
 * as boxes. Also builds the asset manifest of the scene and, when the
 * configuration has 3D assets, warns about boxes and about model values that
 * disagree with the asset.
 */
export const planSceneAssets = (bindings: AssetBindings | undefined, elements: SceneElementInput[]): SceneAssetPlan => {
  const assets = new Map<string, SceneAsset>();
  const manifest: AssetBindings = { version: ASSET_MANIFEST_VERSION, defaults: {}, overrides: {} };
  const uploads: Record<string, string> = {};
  const warnings: string[] = [];
  const boxes = new Map<string, string[]>();

  elements.forEach(element => {
    const override = bindings?.overrides?.[element.name];
    const classBinding = bindings?.defaults?.[element.className];
    let asset: SceneAsset;
    if (override) {
      asset = sceneAsset(override, 'element');
      manifest.overrides![element.name] = override;
    } else if (classBinding) {
      asset = sceneAsset(classBinding, 'class');
      manifest.defaults[element.className] = classBinding;
    } else if (element.modelFileId) {
      const binding = uploadBinding(element.modelFileId);
      asset = sceneAsset(binding, 'element-upload', element.modelFileId);
      uploads[binding.asset] = element.modelFileId;
      manifest.overrides![element.name] = binding;
    } else if (element.classModelFileId) {
      const binding = uploadBinding(element.classModelFileId);
      asset = sceneAsset(binding, 'class-upload', element.classModelFileId);
      uploads[binding.asset] = element.classModelFileId;
      manifest.defaults[element.className] = binding;
    } else {
      asset = { found: false, fit: true, source: 'none' };
      if (element.placed) boxes.set(element.className, [...(boxes.get(element.className) || []), element.name]);
    }
    assets.set(element.id, asset);

    if (!bindings || !element.placed) return;
    SHARED_VALUES.forEach(({ attribute, binding, label }) => {
      const assetValue = asset[binding];
      const modelValue = Number(element.attributes[attribute]);
      if (assetValue === undefined || element.attributes[attribute] === undefined || !Number.isFinite(modelValue)) return;
      if (Math.abs(modelValue / 1000 - assetValue) > SHARED_VALUE_TOLERANCE * assetValue) {
        warnings.push(`${element.name}: the model's ${label} is ${modelValue} mm but its 3D asset ${asset.asset} is built for ${assetValue * 1000} mm.`);
      }
    });
  });

  if (bindings) {
    boxes.forEach((names, className) => {
      const which = names.length === 1 ? names[0] : `${names.length} elements`;
      warnings.push(`${className} has no 3D asset in this configuration and no uploaded 3D model, so ${which} ${names.length === 1 ? 'is drawn as a box' : 'are drawn as boxes'}.`);
    });
  }
  return { assets, manifest, uploads, warnings };
};

/**
 * Collects every 3D asset file a generated scene needs, so the bundle opens
 * on its own: the files the generated USD layers refer to, the files the
 * asset manifest names, and every file those refer to in turn. Library files
 * are copied from Studio's 3D model library; uploaded models are converted to
 * USD. Files that cannot be found are reported as warnings.
 */
export const bundleSceneAssets = async (options: BundleSceneAssetsOptions): Promise<{ files: AssetBundleFile[]; warnings: string[] }> => {
  const { plan, generatedFiles } = options;
  const warnings: string[] = [];
  const files = new Map<string, Uint8Array>();
  const visited = new Set<string>();
  const queue: Array<{ path: string; from: string }> = [];

  const follow = (from: string, assetPath: string): void => {
    let resolved: string;
    try {
      resolved = resolveAssetPath(from, assetPath);
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : String(error));
      return;
    }
    if (resolved.startsWith(MODEL_LIBRARY_PREFIX)) {
      queue.push({ path: resolved, from });
    } else if (generatedFiles[resolved] === undefined) {
      warnings.push(`${from} refers to ${assetPath}, which this configuration does not generate.`);
    }
  };

  Object.entries(generatedFiles)
    .filter(([filename]) => filename.endsWith('.usda'))
    .forEach(([filename, text]) => {
      try {
        usdAssetPaths(text, filename).forEach(assetPath => follow(filename, assetPath));
      } catch (error) {
        warnings.push(`${filename} could not be read for asset references: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  const manifestBindings = [...Object.values(plan.manifest.defaults), ...Object.values(plan.manifest.overrides || {})];
  manifestBindings.forEach(binding => {
    [binding.asset, binding.articulationAsset].filter((path): path is string => Boolean(path)).forEach(path => {
      queue.push({ path: `${MODEL_LIBRARY_PREFIX}${path}`, from: ASSET_MANIFEST_PATH });
    });
  });

  while (queue.length > 0) {
    const { path, from } = queue.shift()!;
    if (visited.has(path)) continue;
    visited.add(path);
    const libraryPath = path.slice(MODEL_LIBRARY_PREFIX.length);
    let data: Uint8Array | undefined;
    const fileId = plan.uploads[libraryPath];
    if (fileId) {
      try {
        const glb = options.readUploadedModel ? await options.readUploadedModel(fileId) : undefined;
        if (!glb) throw new Error('the file could not be read');
        const converted = glbToUsda(glb, `uploaded model ${fileId}`);
        warnings.push(...converted.warnings);
        data = utf8Encode(converted.text);
      } catch (error) {
        warnings.push(`The uploaded 3D model ${fileId} could not be converted: ${error instanceof Error ? error.message : String(error)}.`);
        continue;
      }
    } else {
      try {
        data = await options.readModelLibraryFile(libraryPath);
      } catch (error) {
        warnings.push(error instanceof Error ? error.message : String(error));
        continue;
      }
      if (!data) {
        warnings.push(`Studio's 3D model library has no ${libraryPath} (named in ${from}).`);
        continue;
      }
    }
    files.set(path, data);
    if (isTextUsdLayer(data)) {
      try {
        usdAssetPaths(utf8Decode(data), path).forEach(assetPath => follow(path, assetPath));
      } catch (error) {
        warnings.push(`${path} could not be read for asset references: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  return {
    files: Array.from(files, ([path, bytes]) => ({ path, bytes })).sort((left, right) => (left.path < right.path ? -1 : 1)),
    warnings,
  };
};

export const assetManifestText = (manifest: AssetBindings): string => `${JSON.stringify(manifest, null, 2)}\n`;
