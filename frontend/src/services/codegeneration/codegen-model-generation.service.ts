import { Diagram, CodeGenerationResult, CodeGenerationTemplate, Model } from '../../models/types';
import Handlebars from 'handlebars';
import { metamodelService } from '../metamodel';
import { modelService } from '../model';
import { codegenContextBuilderService } from './codegen-context-builder.service';
import { codegenInheritanceUtilsService } from './codegen-inheritance-utils.service';
import { codegenProjectCrudService } from './codegen-project-crud.service';
import { codegenTemplateCrudService } from './codegen-template-crud.service';
import { readModelLibraryFile } from './model-library.service';
import { base64Encode } from './packaging/bytes';
import { ReadModelLibraryFile, packScene } from './packaging/ar-package';
import { TemplateValue, inspectTemplate } from './template-inspection';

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
  generateCodeFromModel(modelId: string, templateId: string): CodeGenerationResult[] {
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

    const compiledTemplate = Handlebars.compile(template.templateContent, { noEscape: true });
    const filenameTemplate = Handlebars.compile(template.outputPattern, { noEscape: true });
    const context = this.buildTemplateContext(model, template);

    // Generate code
    try {
      const content = compiledTemplate(context);
      const filename = filenameTemplate(context);
      
      return [{
        filename,
        content
      }];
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
  previewTemplate(modelId: string, template: CodeGenerationTemplate): TemplatePreview {
    const preview: TemplatePreview = { filename: template.outputPattern, content: '', values: [] };
    try {
      const model = modelService.getModelById(modelId);
      if (!model) {
        throw new Error(`Model with ID ${modelId} not found`);
      }
      const context = this.buildTemplateContext(model, template);
      preview.filename = Handlebars.compile(template.outputPattern, { noEscape: true })(context);
      preview.values = inspectTemplate(template.templateContent, context);
      preview.content = Handlebars.compile(template.templateContent, { noEscape: true })(context);
    } catch (error) {
      preview.error = error instanceof Error ? error.message : String(error);
    }
    return preview;
  }

  /**
   * Generate code for a project from a model (no diagram required). Templates
   * that list packed formats also yield those files, built from the rendered
   * layer, the other files of this run, and Studio's 3D model library.
   */
  async generateProjectCodeFromModel(
    modelId: string,
    projectId: string,
    readLibraryFile: ReadModelLibraryFile = readModelLibraryFile
  ): Promise<CodeGenerationResult[]> {
    const project = codegenProjectCrudService.getProjectById(projectId);
    if (!project) {
      throw new Error(`Project with ID ${projectId} not found`);
    }
    
    const model = modelService.getModelById(modelId);
    if (!model) {
      throw new Error(`Model with ID ${modelId} not found`);
    }
    
    const rendered: Array<{ template: CodeGenerationTemplate; files: CodeGenerationResult[] }> = [];
    for (const template of project.templates) {
      try {
        rendered.push({ template, files: this.generateCodeFromModel(modelId, template.id) });
      } catch (error) {
        console.error(`Error generating code for template ${template.name}:`, error);
      }
    }

    const textFiles = Object.fromEntries(rendered.flatMap(({ files }) => files.map(file => [file.filename, file.content])));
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
          readModelLibraryFile: readLibraryFile,
        });
        results.push(...packed.map(file => ({
          filename: file.filename,
          content: base64Encode(file.bytes),
          kind: 'packed' as const,
          entries: file.entries,
        })));
      } catch (error) {
        throw new Error(`Template ${template.name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return results;
  }

  private buildTemplateContext(model: Model, template: CodeGenerationTemplate): Record<string, any> {
    const metamodel = metamodelService.getMetamodelById(template.targetMetamodelId);
    if (!metamodel) {
      throw new Error('Metamodel not found');
    }
    return { ...this.buildModelContext(model, metamodel), settings: template.settings || {} };
  }

  /**
   * Build context for model-based generation
   */
  private buildModelContext(model: any, metamodel: any): any {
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
      metamodel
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
                const elemContext = codegenContextBuilderService.prepareSingleElementContext(elem);
                
                modelsContext[m.name].elements.push(elemContext);
                modelsContext[m.name][elemName] = elemContext;
            }
        });
    });

    // Create final context
    return {
      ...elementContext,
      ...allElementsContext,
      elements: codegenContextBuilderService.prepareElementsContext(model.elements),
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
        elements: codegenContextBuilderService.prepareElementsContext(model.elements)
      },
      ...metamodelsContext,
      ...modelsContext,
    };
  }
}

export const codegenModelGenerationService = new CodegenModelGenerationService();
