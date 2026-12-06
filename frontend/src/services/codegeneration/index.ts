// Barrel export for backward compatibility
export { codeGenerationService } from './codegeneration.service';

// Export specialized services for advanced use cases
export { codegenApiSyncService } from './codegen-api-sync.service';
export { codegenHandlebarsService } from './codegen-handlebars.service';
export { codegenInheritanceUtilsService } from './codegen-inheritance-utils.service';
export { codegenContextBuilderService } from './codegen-context-builder.service';
export { codegenTemplateCrudService } from './codegen-template-crud.service';
export { codegenProjectCrudService } from './codegen-project-crud.service';
export { codegenModelGenerationService } from './codegen-model-generation.service';
export type { CodeGenerationRun, TemplatePreview } from './codegen-model-generation.service';
export type { TemplateValue, TemplateValueUse } from './template-inspection';
export { codegenExampleDataService } from './codegen-example-data.service';
export { createHandlebarsCompletions } from './templateAutocomplete.service';
