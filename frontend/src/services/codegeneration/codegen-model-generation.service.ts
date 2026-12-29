import { Diagram, CodeGenerationResult, CodeGenerationTemplate, Model } from '../../models/types';
import Handlebars from 'handlebars';
import { outputClash } from './own-files';
import { compileTemplate } from './raw-blocks';
import { metamodelService } from '../metamodel';
import { modelService } from '../model';
import { codegenContextBuilderService } from './codegen-context-builder.service';
import { codegenInheritanceUtilsService } from './codegen-inheritance-utils.service';
import { codegenProjectCrudService } from './codegen-project-crud.service';
import { codegenTemplateCrudService } from './codegen-template-crud.service';
import { listModelLibraryFolder, readModelLibraryFile, readUploadedModel } from './model-library.service';
import { base64Encode, utf8Decode } from './packaging/bytes';
import { MODEL_LIBRARY_PREFIX, ReadModelLibraryFile, packScene } from './packaging/ar-package';
import {
  ASSET_MANIFEST_PATH,
  AssetBindings,
  ListModelLibraryFolder,
  PlanSceneAssetsOptions,
  ReadUploadedModel,
  SceneAssetChoice,
  SceneAssetPlan,
  assetManifestText,
  bundleSceneAssets,
  isTextBundleFile,
  readSceneUploads,
} from './packaging/scene-assets';
import { SystemNetResult, systemNetOf } from '../system-net/system-net';
import { PlacementReadTracker } from './packaging/placement-reads';
import { TemplateValue, inspectTemplate } from './template-inspection';

export class TemplateGenerationError extends Error {
  constructor(readonly templateName: string, cause: unknown) {
    super(`Template ${templateName}: ${cause instanceof Error ? cause.message : String(cause)}`);
  }
}

/** Its message is for the user. */
export class OwnFileClashError extends Error {}

export interface CodeGenerationRun {
  files: CodeGenerationResult[];
  /** Things the user should know about the output, such as elements drawn as boxes for want of a 3D asset. */
  warnings: string[];
  /** The 3D asset of every class, and of every element with an asset of its own, and where it came from. */
  assets: SceneAssetChoice[];
}

export interface TemplatePreview {
  filename: string;
  content: string;
  values: TemplateValue[];
  error?: string;
}

/**
 * Service for generating code from models (without diagrams)
 */
export class CodegenModelGenerationService {
  /**
   * Generate code from a model using a template (no diagram required)
   */
  generateCodeFromModel(
    modelId: string,
    templateId: string,
    assets?: AssetBindings,
    sceneOptions?: PlanSceneAssetsOptions
  ): CodeGenerationResult[] {
    return this.renderModelTemplate(modelId, templateId, assets, sceneOptions).files;
  }

  /** Renders one template, with a warning for each unplaced class whose placement fields it reads. */
  private renderModelTemplate(
    modelId: string,
    templateId: string,
    assets?: AssetBindings,
    sceneOptions?: PlanSceneAssetsOptions
  ): { files: CodeGenerationResult[]; warnings: string[] } {
    console.log('Generating code with template:', templateId, 'for model:', modelId);
    
    const template = codegenTemplateCrudService.getTemplateById(templateId)
      ?? codegenProjectCrudService
        .getAllProjects()
        .flatMap(project => project.templates)
        .find(projectTemplate => projectTemplate.id === templateId);
    if (!template) {
      throw new Error('Template not found');
    }

    // Get the model
    const model = modelService.getModelById(modelId);
    if (!model) {
      throw new Error('Model not found');
    }
    
    if (model.conformsTo !== template.targetMetamodelId) {
      console.warn(`Template metamodel (${template.targetMetamodelId}) doesn't match model's metamodel (${model.conformsTo})`);
    }

    const compiledTemplate = compileTemplate(Handlebars, template.templateContent);
    const filenameTemplate = compileTemplate(Handlebars, template.outputPattern);
    const placementReads = new PlacementReadTracker();
    const context = this.buildTemplateContext(model, template, assets, sceneOptions, placementReads);

    // Generate code
    try {
      const { value: [content, filename], warnings } = placementReads.track(template.name, () => [
        compiledTemplate(context),
        filenameTemplate(context),
      ]);
      return { files: [{ filename, content }], warnings };
    } catch (error) {
      console.error('Error generating code:', error);
      const errorMessage = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to generate code: ${errorMessage}`);
    }
  }

  /**
   * Shows what one template does with a model without generating anything:
   * the file it writes, the model values it reads, and any error it raises.
   */
  previewTemplate(modelId: string, template: CodeGenerationTemplate, assets?: AssetBindings): TemplatePreview {
    const preview: TemplatePreview = { filename: template.outputPattern, content: '', values: [] };
    try {
      const model = modelService.getModelById(modelId);
      if (!model) {
        throw new Error(`Model with ID ${modelId} not found`);
      }
      const context = this.buildTemplateContext(model, template, assets);
      preview.filename = compileTemplate(Handlebars, template.outputPattern)(context);
      preview.values = inspectTemplate(template.templateContent, context);
      preview.content = compileTemplate(Handlebars, template.templateContent)(context);
    } catch (error) {
      preview.error = error instanceof Error ? error.message : String(error);
    }
    return preview;
  }

  /**
   * Generate code for a project from a model (no diagram required). Templates
   * that list packed formats also yield those files, built from the rendered
   * layer, the other files of this run, and Studio's 3D model library. A
   * configuration with 3D assets also yields every asset file its output
   * refers to and the asset manifest, so the output opens on its own.
   */
  async generateProjectCodeFromModel(
    modelId: string,
    projectId: string,
    readLibraryFile: ReadModelLibraryFile = readModelLibraryFile,
    readUploaded: ReadUploadedModel = readUploadedModel,
    listLibraryFolder: ListModelLibraryFolder = listModelLibraryFolder
  ): Promise<CodeGenerationRun> {
    const project = codegenProjectCrudService.getProjectById(projectId);
    if (!project) {
      throw new Error(`Project with ID ${projectId} not found`);
    }
    
    const model = modelService.getModelById(modelId);
    if (!model) {
      throw new Error(`Model with ID ${modelId} not found`);
    }
    
    const metamodel = metamodelService.getMetamodelById(project.targetMetamodelId);
    const sceneElements = metamodel ? codegenContextBuilderService.sceneElementInputs(model.elements, metamodel) : [];
    const uploads = await readSceneUploads(sceneElements, readUploaded);
    const sceneOptions: PlanSceneAssetsOptions = { readableUploads: new Set(uploads.keys()) };

    const rendered: Array<{ template: CodeGenerationTemplate; files: CodeGenerationResult[] }> = [];
    const templateWarnings: string[] = [];
    for (const template of project.templates) {
      try {
        const { files, warnings } = this.renderModelTemplate(modelId, template.id, project.assets, sceneOptions);
        rendered.push({ template, files });
        templateWarnings.push(...warnings);
      } catch (error) {
        throw new TemplateGenerationError(template.name, error);
      }
    }

    const textFiles = Object.fromEntries(rendered.flatMap(({ files }) => files.map(file => [file.filename, file.content])));
    const plan: SceneAssetPlan | undefined = metamodel
      ? codegenContextBuilderService.planSceneAssets(model.elements, metamodel, project.assets, sceneOptions)
      : undefined;
    const bundle = plan
      ? await bundleSceneAssets({
        plan,
        generatedFiles: textFiles,
        readModelLibraryFile: readLibraryFile,
        listModelLibraryFolder: listLibraryFolder,
        readUploadedModel: async fileId => uploads.get(fileId),
      })
      : { files: [], warnings: [] };
    const bundled = new Map(bundle.files.map(file => [file.path, file.bytes]));
    const readForPacking: ReadModelLibraryFile = async relativePath => (
      bundled.get(`${MODEL_LIBRARY_PREFIX}${relativePath}`) ?? readLibraryFile(relativePath)
    );

    const results: CodeGenerationResult[] = [];
    for (const { template, files } of rendered) {
      results.push(...files);
      if (!template.packages?.length) continue;
      try {
        const packed = await packScene({
          rootFilename: files[0].filename,
          rootText: files[0].content,
          formats: template.packages,
          generatedFiles: textFiles,
          readModelLibraryFile: readForPacking,
        });
        results.push(...packed.map(file => ({
          filename: file.filename,
          content: base64Encode(file.bytes),
          kind: 'packed' as const,
          entries: file.entries,
        })));
      } catch (error) {
        throw new TemplateGenerationError(template.name, error);
      }
    }

    if (plan && (project.assets || bundle.files.length > 0)) {
      results.push({ filename: ASSET_MANIFEST_PATH, content: assetManifestText(plan.manifest) });
      bundle.files.forEach(file => results.push(isTextBundleFile(file)
        ? { filename: file.path, content: utf8Decode(file.bytes) }
        : { filename: file.path, content: base64Encode(file.bytes), kind: 'packed' }));
    }
    const ownFiles = project.files || [];
    const clash = outputClash(ownFiles, results.map(file => file.filename));
    if (clash) throw new OwnFileClashError(clash);
    ownFiles.forEach(({ path, content }) => results.push({ filename: path, content, own: true }));
    return {
      files: results,
      warnings: [...templateWarnings, ...(plan?.warnings || []), ...bundle.warnings],
      assets: plan?.choices || [],
    };
  }

  private buildTemplateContext(
    model: Model,
    template: CodeGenerationTemplate,
    assets?: AssetBindings,
    sceneOptions?: PlanSceneAssetsOptions,
    placementReads?: PlacementReadTracker
  ): Record<string, any> {
    const metamodel = metamodelService.getMetamodelById(template.targetMetamodelId);
    if (!metamodel) {
      throw new Error('Metamodel not found');
    }
    const context = {
      ...this.buildModelContext(model, metamodel, assets, sceneOptions, placementReads),
      settings: template.settings || {},
    };
    let systemNet: SystemNetResult | undefined;
    // A getter on the last copy of the context, because a copy would read it and few templates need the net.
    Object.defineProperty(context, 'systemNet', { enumerable: true, get: () => (systemNet ||= systemNetOf(model, metamodel)) });
    return context;
  }

  /**
   * Build context for model-based generation
   */
  private buildModelContext(
    model: any,
    metamodel: any,
    assets?: AssetBindings,
    sceneOptions?: PlanSceneAssetsOptions,
    placementReads?: PlacementReadTracker
  ): any {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const emptyDiagram: Diagram = {
      id: 'virtual-diagram',
      name: 'Virtual Diagram',
      modelId: model.id,
      elements: []
    };
    
    const allElementsContext = codegenContextBuilderService.prepareMultiElementContext(
      model.elements,
      emptyDiagram,
      metamodel,
      codegenContextBuilderService.planSceneAssets(model.elements, metamodel, assets, sceneOptions),
      placementReads
    );
    const elementContext = {};

    // Prepare metamodels context
    const metamodelsContext: { [key: string]: any } = {};
    const allMetamodels = metamodelService.getAllMetamodels();
    allMetamodels.forEach(mm => {
        const sanitizedMetamodelName = mm.name.replace(/[^a-zA-Z0-9_]/g, '');
        if (sanitizedMetamodelName) {
            metamodelsContext[sanitizedMetamodelName] = {
                id: mm.id,
                name: mm.name,
                classes: mm.classes.map(cls => ({
                    ...cls,
                    attributes: codegenInheritanceUtilsService.getAllAttributes(cls, mm),
                    references: codegenInheritanceUtilsService.getAllReferences(cls, mm),
                    ownAttributes: cls.attributes,
                    ownReferences: cls.references
                }))
            };
            
            mm.classes.forEach(cls => {
                metamodelsContext[sanitizedMetamodelName][cls.name] = {
                    ...cls,
                    attributes: codegenInheritanceUtilsService.getAllAttributes(cls, mm),
                    references: codegenInheritanceUtilsService.getAllReferences(cls, mm),
                    ownAttributes: cls.attributes,
                    ownReferences: cls.references
                };
            });
        }
    });

    // Prepare models context
    const modelsContext: { [key: string]: any } = {};
    const conformingModels = modelService.getModelsByMetamodelId(metamodel.id);
    conformingModels.forEach(m => {
        modelsContext[m.name] = {
            id: m.id,
            name: m.name,
            elements: []
        };
        
        codegenContextBuilderService.sortElementsForGeneration(m.elements).forEach(elem => {
            const elemName = elem.style?.name;
            if (elemName) {
                const elemContext = codegenContextBuilderService.prepareSingleElementContext(elem, metamodel, placementReads);
                
                modelsContext[m.name].elements.push(elemContext);
                modelsContext[m.name][elemName] = elemContext;
            }
        });
    });

    // Create final context
    return {
      ...elementContext,
      ...allElementsContext,
      elements: codegenContextBuilderService.prepareElementsContext(model.elements, metamodel, placementReads),
      currentElement: elementContext,
      metamodel: {
        id: metamodel.id,
        name: metamodel.name,
        classes: metamodel.classes.map((cls: any) => ({
          ...cls,
          attributes: codegenInheritanceUtilsService.getAllAttributes(cls, metamodel),
          references: codegenInheritanceUtilsService.getAllReferences(cls, metamodel),
          ownAttributes: cls.attributes,
          ownReferences: cls.references
        }))
      },
      model: {
        id: model.id,
        name: model.name,
        elements: codegenContextBuilderService.prepareElementsContext(model.elements, metamodel, placementReads)
      },
      ...metamodelsContext,
      ...modelsContext,
    };
  }
}

export const codegenModelGenerationService = new CodegenModelGenerationService();
