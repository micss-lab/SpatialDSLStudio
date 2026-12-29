import path from 'path';
import Handlebars from 'handlebars';
import { OwnFile, outputClash } from '../../../../shared/own-files';
import { compileTemplate } from '../../../../shared/raw-blocks';
import {
  CodeGenerationResult,
  CodeGenerationTemplate,
  MetaClassPlacement,
  Metamodel,
  Model,
  ModelElement,
} from '../../../../shared/types';
import { ApiError } from '../../middleware';
import { base64Encode } from '../../../../shared/packaging/bytes';
import { MODEL_LIBRARY_PREFIX, ReadModelLibraryFile, packScene } from '../../../../shared/packaging/ar-package';
import {
  ASSET_MANIFEST_PATH,
  AssetBindings,
  PlanSceneAssetsOptions,
  SceneAssetChoice,
  SceneAssetPlan,
  SceneElementInput,
  assetManifestText,
  bundleSceneAssets,
  classModelFileId,
  elementModelFileId,
  isTextBundleFile,
  ReadUploadedModel,
  planSceneAssets,
  readSceneUploads,
} from '../../../../shared/packaging/scene-assets';
import { utf8Decode } from '../../../../shared/packaging/bytes';
import { behaviourElements, behaviourLanguage, ownerBehaviours } from '../../../../shared/behaviour/behaviour-net';
import { behaviourCode } from '../../../../shared/behaviour/behaviour-code';
import { modelData } from '../../../../shared/model-data';
import { SystemNetResult, systemNetOf } from '../../../../shared/system-net/system-net';
import { PlacementReadTracker } from '../../../../shared/packaging/placement-reads';
import { usdNameWarnings } from '../../../../shared/packaging/usd-names';
import { elementPlacement, isPlaced, placementLookup } from '../../../../shared/placement';
import { contentHash } from '../lifecycle/canonical';
import { modelLibraryService } from '../model-library.service';

export interface GeneratedFile extends CodeGenerationResult {
  contentHash: string;
}

export interface GenerationOptions {
  /** The configuration's 3D assets; when given, the referenced asset files are bundled with the output. */
  assets?: AssetBindings;
  /** Reads a 3D model uploaded to Studio by its file ID. */
  readUploadedModel?: ReadUploadedModel;
  /** The user's own files, which come with the output as they are. */
  ownFiles?: OwnFile[];
}

export interface GenerationRun {
  files: GeneratedFile[];
  warnings: string[];
  /** The 3D asset of every class, and of every element with an asset of its own, and where it came from. */
  assets: SceneAssetChoice[];
}

const RUNTIME_IDS: Array<[className: string, key: string, prefix: string]> = [
  ['MobileRobot', 'opcNodeId', 'Robot'],
  ['Conveyor', 'opcNodeId', 'Conveyor'],
  ['WarehouseController', 'controlId', 'Controller'],
  ['Task', 'taskId', 'Task'],
  ['Product', 'productId', 'Product'],
];

const safeFilename = (value: string): string => {
  const normalized = path.posix.normalize(value.replace(/\\/g, '/'));
  if (!normalized || normalized === '.' || path.posix.isAbsolute(normalized) || normalized.startsWith('../')) {
    throw new ApiError(400, `Generated output path is unsafe: ${value}`);
  }
  return normalized;
};

/** Placement fields are present only for elements of classes with placement 2D or 3D. */
const elementContext = (element: ModelElement, className: string, placement: MetaClassPlacement): Record<string, any> => {
  const context: Record<string, any> = {
    id: element.id,
    modelElementId: element.modelElementId,
    metaClassName: className,
    name: element.name || element.style?.name || element.id,
    ...element.style,
    references: element.references || {},
    presentation: element.presentation || {},
  };
  if (!isPlaced(placement)) return context;
  const fields = elementPlacement(element, placement);
  return {
    ...context,
    placement: fields,
    X: fields.position?.x,
    Y: fields.position?.y,
    Z: fields.position?.z,
    RZ: fields.rotationZ,
    Length: fields.size?.extentXMm,
    Width: fields.size?.extentYMm,
    Height: placement === '2d' ? 0 : fields.size?.extentZMm,
  };
};

export class CodeGenerationEngine {
  private createHandlebars(): typeof Handlebars {
    const engine = Handlebars.create() as typeof Handlebars;
    engine.registerHelper('capitalize', (value: unknown) => {
      const text = String(value ?? '');
      return text.charAt(0).toUpperCase() + text.slice(1);
    });
    engine.registerHelper('lowercase', (value: unknown) => String(value ?? '').toLowerCase());
    engine.registerHelper('uppercase', (value: unknown) => String(value ?? '').toUpperCase());
    engine.registerHelper('camelCase', (value: unknown) => String(value ?? '')
      .replace(/(?:^\w|[A-Z]|\b\w)/g, (letter, index) => index === 0 ? letter.toLowerCase() : letter.toUpperCase())
      .replace(/\s+/g, ''));
    engine.registerHelper('snakeCase', (value: unknown) => String(value ?? '').trim().replace(/\s+/g, '_').toLowerCase());
    engine.registerHelper('eq', (left: unknown, right: unknown) => left === right);
    engine.registerHelper('ne', (left: unknown, right: unknown) => left !== right);
    engine.registerHelper('and', (...args: unknown[]) => args.slice(0, -1).every(Boolean));
    engine.registerHelper('or', (...args: unknown[]) => args.slice(0, -1).some(Boolean));
    engine.registerHelper('not', (value: unknown) => !value);
    engine.registerHelper('concat', (...args: unknown[]) => args.slice(0, -1).join(''));
    engine.registerHelper('json', (value: unknown) => JSON.stringify(value === undefined ? null : value));
    engine.registerHelper('quote', (value: unknown) => typeof value === 'string' ? JSON.stringify(value) : value);
    engine.registerHelper('javaString', (value: unknown) => JSON.stringify(String(value ?? '')));
    engine.registerHelper('meters', (value: unknown) => Number.isFinite(Number(value)) ? Number(value) / 1000 : 0);
    engine.registerHelper('halfMeters', (value: unknown) => Number.isFinite(Number(value)) ? Number(value) / 2000 : 0);
    engine.registerHelper('baseCenterMeters', (base: unknown, extent: unknown) => (
      Number.isFinite(Number(base)) && Number.isFinite(Number(extent))
        ? (Number(base) + Number(extent) / 2) / 1000
        : 0
    ));
    engine.registerHelper('usdIdentifier', (value: unknown) => {
      const cleaned = String(value ?? '').trim().replace(/[^A-Za-z0-9_]/g, '_')
        .replace(/_+/g, '_').replace(/^_+|_+$/g, '');
      if (!cleaned) return 'Prim';
      return /^\d/.test(cleaned) ? `_${cleaned}` : cleaned;
    });
    engine.registerHelper('range', (start: number, end: number, options: Handlebars.HelperOptions) => {
      let output = '';
      for (let index = Number(start); index <= Number(end); index += 1) {
        output += options.fn(index, { data: { ...(options.data || {}), index } });
      }
      return output;
    });
    engine.registerHelper('getElementsByClass', (elements: any[], className: string) => (
      Array.isArray(elements) ? elements.filter(element => element.metaClassName === className) : []
    ));
    engine.registerHelper('countByClassName', (className: string, options: Handlebars.HelperOptions) => (
      options.data?.root?.countByClassName?.[className] || 0
    ));
    engine.registerHelper('countByClassId', (classId: string, options: Handlebars.HelperOptions) => (
      options.data?.root?.countByClassId?.[classId] || 0
    ));
    engine.registerHelper('resetListComma', (listName: string, options: Handlebars.HelperOptions) => {
      const root = options.data?.root || {};
      root.__listComma = root.__listComma || {};
      root.__listComma[listName] = false;
      return '';
    });
    engine.registerHelper('commaIfNeeded', (listName: string, options: Handlebars.HelperOptions) => {
      const root = options.data?.root || {};
      root.__listComma = root.__listComma || {};
      const comma = root.__listComma[listName] ? ',' : '';
      root.__listComma[listName] = true;
      return comma;
    });
    return engine;
  }

  planSceneAssets(model: Model, metamodel: Metamodel, assets?: AssetBindings, options?: PlanSceneAssetsOptions): SceneAssetPlan {
    return planSceneAssets(assets, this.sceneElementInputs(model, metamodel), options);
  }

  private sceneElementInputs(model: Model, metamodel: Metamodel): SceneElementInput[] {
    const classById = new Map(metamodel.classes.map(metaClass => [metaClass.id, metaClass]));
    const placementOf = placementLookup(metamodel);
    return model.elements.map(element => ({
      id: element.id,
      name: element.name || element.style?.name || element.id,
      className: classById.get(element.modelElementId)?.name || element.modelElementId,
      placed: isPlaced(placementOf(element.modelElementId)) && Boolean(element.placement?.position),
      modelFileId: elementModelFileId(element),
      classModelFileId: classModelFileId(metamodel.classes, element.modelElementId),
      attributes: element.style || {},
    }));
  }

  buildContext(
    model: Model,
    metamodel: Metamodel,
    plan = this.planSceneAssets(model, metamodel),
    placementReads?: PlacementReadTracker
  ): Record<string, any> {
    const classById = new Map(metamodel.classes.map(metaClass => [metaClass.id, metaClass]));
    const placementOf = placementLookup(metamodel);
    const placedIds = new Set<string>();
    const elements = [...model.elements]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((element): Record<string, any> => {
        const className = classById.get(element.modelElementId)?.name || element.modelElementId;
        const placement = placementOf(element.modelElementId);
        const context = { ...elementContext(element, className, placement), sceneAsset: plan.assets.get(element.id) };
        if (!isPlaced(placement)) placementReads?.watch(context, className);
        else if (element.placement?.position) placedIds.add(element.id);
        return context;
      });
    // The same stable runtime identifiers as the browser generator, so the
    // Visual Components MAS config and the OPC UA nodes name the same robots.
    RUNTIME_IDS.forEach(([className, key, prefix]) => elements
      .filter(element => element.metaClassName === className)
      .forEach((element, index) => { element[key] = `${prefix}${index + 1}`; }));
    // Like the browser generator, expose reference targets by name so
    // templates do not need hard-coded element IDs.
    const contextById = new Map(elements.map(element => [element.id, element]));
    const targetSummary = (targetId: string): Record<string, any> => {
      const target = contextById.get(targetId);
      return target
        ? {
          id: target.id, name: target.name, className: target.metaClassName,
          opcNodeId: target.opcNodeId, controlId: target.controlId, taskId: target.taskId, productId: target.productId,
        }
        : { id: targetId, unresolved: true };
    };
    elements.forEach(element => {
      element.resolvedReferences = Object.fromEntries(Object.entries(element.references || {}).map(([name, value]) => [
        name,
        Array.isArray(value)
          ? value.map(item => targetSummary(String(item)))
          : typeof value === 'string' ? targetSummary(value) : value,
      ]));
    });
    const language = behaviourLanguage(metamodel);
    const behaviourInputs = behaviourElements(model.elements, language);
    const behaviours = ownerBehaviours(behaviourInputs);
    elements.forEach(element => {
      if (behaviours.netIdByOwner[element.id]) element.behaviourNetId = behaviours.netIdByOwner[element.id];
    });
    const byClassId: Record<string, any[]> = {};
    const byClassName: Record<string, any[]> = {};
    const placedByClassName: Record<string, any[]> = {};
    elements.forEach(element => {
      (byClassId[element.modelElementId] ||= []).push(element);
      (byClassName[element.metaClassName] ||= []).push(element);
      if (placedIds.has(element.id)) (placedByClassName[element.metaClassName] ||= []).push(element);
    });
    const countByClassId = Object.fromEntries(Object.entries(byClassId).map(([key, value]) => [key, value.length]));
    const countByClassName = Object.fromEntries(Object.entries(byClassName).map(([key, value]) => [key, value.length]));
    const classAliases = Object.fromEntries(Object.entries(byClassName));
    return {
      model: { ...model, elements },
      currentModel: { ...model, elements },
      metamodel,
      elements,
      elementsByClassId: byClassId,
      elementsByClassName: byClassName,
      placedElementsByClassName: placedByClassName,
      assetManifest: plan.manifest,
      modelElements: modelData(model.elements, metamodel),
      behaviourNets: behaviours.nets,
      behaviourCode: behaviourCode(behaviours.nets, behaviourInputs, language, metamodel),
      countByClassId,
      countByClassName,
      ...classAliases,
    };
  }

  async generate(
    model: Model,
    metamodel: Metamodel,
    templates: CodeGenerationTemplate[],
    options: GenerationOptions = {}
  ): Promise<GeneratedFile[]> {
    return (await this.generateRun(model, metamodel, templates, options)).files;
  }

  async generateRun(
    model: Model,
    metamodel: Metamodel,
    templates: CodeGenerationTemplate[],
    options: GenerationOptions = {}
  ): Promise<GenerationRun> {
    const engine = this.createHandlebars();
    const uploads = await readSceneUploads(this.sceneElementInputs(model, metamodel), options.readUploadedModel);
    const plan = this.planSceneAssets(model, metamodel, options.assets, { readableUploads: new Set(uploads.keys()) });
    const placementReads = new PlacementReadTracker();
    const context = this.buildContext(model, metamodel, plan, placementReads);
    let systemNet: SystemNetResult | undefined;
    const templateWarnings: string[] = [];
    const filenames = new Set<string>();
    const claim = (filename: string): string => {
      if (filenames.has(filename)) throw new ApiError(409, `Multiple templates generate ${filename}`);
      filenames.add(filename);
      return filename;
    };
    const rendered = templates.map(template => {
      if (template.targetMetamodelId && template.targetMetamodelId !== metamodel.id) {
        throw new ApiError(409, `Template ${template.name} targets a different metamodel`);
      }
      const templateContext = { ...context, settings: template.settings || {} };
      // A getter on the last copy of the context, because a copy would read it and few templates need the net.
      Object.defineProperty(templateContext, 'systemNet', { enumerable: true, get: () => (systemNet ||= systemNetOf(model, metamodel)) });
      const { value: [content, outputName], warnings } = placementReads.track(template.name, () => [
        compileTemplate(engine, template.templateContent)(templateContext),
        compileTemplate(engine, template.outputPattern)(templateContext),
      ]);
      templateWarnings.push(...warnings);
      const filename = claim(safeFilename(outputName));
      if (/\.usda?$/i.test(filename)) templateWarnings.push(...usdNameWarnings(filename, content));
      return { template, filename, content };
    });
    const textFiles = Object.fromEntries(rendered.map(({ filename, content }) => [filename, content]));
    const bundle = await bundleSceneAssets({
      plan,
      generatedFiles: textFiles,
      readModelLibraryFile: this.readModelLibraryFile,
      listModelLibraryFolder: folder => modelLibraryService.list(folder),
      readUploadedModel: async fileId => uploads.get(fileId),
    });
    const bundled = new Map(bundle.files.map(file => [file.path, file.bytes]));
    const readForPacking: ReadModelLibraryFile = async relativePath => (
      bundled.get(`${MODEL_LIBRARY_PREFIX}${relativePath}`) ?? this.readModelLibraryFile(relativePath)
    );

    const files: GeneratedFile[] = [];
    for (const { template, filename, content } of rendered) {
      files.push({ filename, content, contentHash: contentHash({ filename, content }) });
      if (!template.packages?.length) continue;
      let packed;
      try {
        packed = await packScene({
          rootFilename: filename,
          rootText: content,
          formats: template.packages,
          generatedFiles: textFiles,
          readModelLibraryFile: readForPacking,
        });
      } catch (error) {
        throw new ApiError(422, `Template ${template.name}: ${error instanceof Error ? error.message : String(error)}`);
      }
      packed.forEach(file => {
        const packedContent = base64Encode(file.bytes);
        files.push({
          filename: claim(file.filename),
          content: packedContent,
          kind: 'packed',
          entries: file.entries,
          contentHash: contentHash({ filename: file.filename, content: packedContent }),
        });
      });
    }

    if (options.assets || bundle.files.length > 0) {
      const manifest = assetManifestText(plan.manifest);
      files.push({ filename: claim(ASSET_MANIFEST_PATH), content: manifest, contentHash: contentHash({ filename: ASSET_MANIFEST_PATH, content: manifest }) });
      bundle.files.forEach(file => {
        const text = isTextBundleFile(file);
        const content = text ? utf8Decode(file.bytes) : base64Encode(file.bytes);
        const kind = text ? undefined : 'packed' as const;
        files.push({ filename: claim(file.path), content, ...(kind && { kind }), contentHash: contentHash({ filename: file.path, content }) });
      });
    }
    const clash = outputClash(options.ownFiles || [], files.map(file => file.filename));
    if (clash) throw new ApiError(409, clash);
    (options.ownFiles || []).forEach(({ path: filename, content }) => {
      files.push({ filename, content, own: true, contentHash: contentHash({ filename, content }) });
    });
    return { files, warnings: [...templateWarnings, ...plan.warnings, ...bundle.warnings], assets: plan.choices };
  }

  private readonly readModelLibraryFile: ReadModelLibraryFile = async relativePath => (
    (await modelLibraryService.read(relativePath))?.data
  );
}

export const codeGenerationEngine = new CodeGenerationEngine();

