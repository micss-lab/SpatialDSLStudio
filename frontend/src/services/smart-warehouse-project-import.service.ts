import {
  CodeGenerationProject,
  Diagram,
  EPackage,
  Metamodel,
  Model,
  ModelElement,
  Viewpoint,
} from '../models/types';
import { apiClient, API_ENDPOINTS, fileStorageService } from './core';
import { base64Encode } from './codegeneration/packaging/bytes';
import { ExampleBundle, StarterUpload, exampleDataService } from './metamodel/exampleData.service';
import { normalizeModelElementSpatial } from './spatial';

export interface SmartWarehouseImportSummary {
  metamodels: number;
  models: number;
  viewpoints: number;
  views: number;
  generatorConfigurations: number;
}

const existingIds = <T extends { id: string }>(items: T[]): Set<string> => (
  new Set(items.map(item => item.id))
);

const readPublicFile = async (file: string): Promise<string> => {
  const response = await fetch(`${process.env.PUBLIC_URL || ''}${file}`);
  if (!response.ok) throw new Error(`Could not load the starter 3D model ${file} (${response.status})`);
  return `data:model/gltf-binary;base64,${base64Encode(new Uint8Array(await response.arrayBuffer()))}`;
};

const withClassModel = (metamodel: Metamodel, fileIds: Map<StarterUpload, string>): Metamodel => ({
  ...metamodel,
  classes: metamodel.classes.map(metaClass => {
    const upload = Array.from(fileIds.keys()).find(candidate => candidate.metaClassId === metaClass.id);
    if (!upload) return metaClass;
    const concreteSyntax = metaClass.concreteSyntax || {};
    return { ...metaClass, concreteSyntax: { ...concreteSyntax, three_d: { ...concreteSyntax.three_d, modelFileId: fileIds.get(upload) } } };
  }),
});

const withElementModel = (element: ModelElement, fileIds: Map<StarterUpload, string>): ModelElement => {
  const upload = Array.from(fileIds.keys()).find(candidate => candidate.elementId === element.id);
  if (!upload) return element;
  return {
    ...element,
    presentation: {
      ...element.presentation,
      appearance: { type: 'custom-3d-model', shape: 'custom-3d-model', modelFileId: fileIds.get(upload) },
    },
  };
};

/**
 * Installs a connected example starter graph (Smart Warehouse by default, Smart
 * Home, or UML Activity) into one newly created Studio Project. The operation is
 * idempotent by stable remapped artifact ID, which also makes retrying a
 * partially interrupted import safe.
 */
class SmartWarehouseProjectImportService {
  async importInto(projectId: string): Promise<SmartWarehouseImportSummary> {
    return this.importBundleInto(projectId, exampleDataService.getSmartWarehouseBundle(projectId));
  }

  async importSmartHomeInto(projectId: string): Promise<SmartWarehouseImportSummary> {
    return this.importBundleInto(projectId, exampleDataService.getSmartHomeBundle(projectId));
  }

  async importActivityInto(projectId: string): Promise<SmartWarehouseImportSummary> {
    return this.importBundleInto(projectId, exampleDataService.getActivityBundle(projectId));
  }

  private async importBundleInto(projectId: string, bundle: ExampleBundle): Promise<SmartWarehouseImportSummary> {
    const previousProjectId = apiClient.getProjectId();
    apiClient.setProjectId(projectId);

    try {
      const corePackage = await apiClient.get<EPackage>(API_ENDPOINTS.EPACKAGES_CORE);
      const ePackageClassId = corePackage.classes.find(candidate => candidate.name === 'EPackage')?.id;

      const currentMetamodels = await apiClient.get<Metamodel[]>(API_ENDPOINTS.METAMODELS);
      const metamodelIds = existingIds(currentMetamodels);
      const modelIds = existingIds(await apiClient.get<Model[]>(API_ENDPOINTS.MODELS));
      const fileIds = await this.storeUploads((bundle.uploads || []).filter(upload => (
        bundle.metamodels.some(metamodel => !metamodelIds.has(metamodel.id) && metamodel.classes.some(metaClass => metaClass.id === upload.metaClassId))
        || bundle.models.some(model => !modelIds.has(model.id) && model.elements.some(element => element.id === upload.elementId))
      )));

      for (const source of bundle.metamodels) {
        if (metamodelIds.has(source.id)) continue;
        await apiClient.post<Metamodel>(API_ENDPOINTS.METAMODELS, {
          ...withClassModel(source, fileIds),
          conformsTo: corePackage.id,
          ...(ePackageClassId ? { eClass: ePackageClassId } : {}),
        });
      }

      const currentViewpoints = await apiClient.get<Viewpoint[]>(API_ENDPOINTS.VIEWPOINTS);
      const viewpointIds = existingIds(currentViewpoints);
      for (const viewpoint of bundle.viewpoints) {
        if (viewpointIds.has(viewpoint.id)) continue;
        await apiClient.post<Viewpoint>(API_ENDPOINTS.VIEWPOINTS, viewpoint);
      }

      for (const source of bundle.models) {
        if (modelIds.has(source.id)) continue;
        await apiClient.post<Model>(API_ENDPOINTS.MODELS, {
          ...source,
          elements: source.elements.map(element => normalizeModelElementSpatial(withElementModel(element, fileIds))),
        });
      }

      const currentViews = await apiClient.get<Diagram[]>(API_ENDPOINTS.DIAGRAMS);
      const viewIds = existingIds(currentViews);
      for (const view of bundle.views) {
        if (viewIds.has(view.id)) continue;
        await apiClient.post<Diagram>(API_ENDPOINTS.DIAGRAMS, view);
      }

      const currentProjects = await apiClient.get<CodeGenerationProject[]>(API_ENDPOINTS.CODEGEN_PROJECTS);
      const generatorIds = existingIds(currentProjects);
      for (const project of bundle.projects) {
        if (generatorIds.has(project.id)) continue;
        await apiClient.post<CodeGenerationProject>(API_ENDPOINTS.CODEGEN_PROJECTS, {
          ...project,
          isExample: true,
        });
      }

      return {
        metamodels: bundle.metamodels.length,
        models: bundle.models.length,
        viewpoints: bundle.viewpoints.length,
        views: bundle.views.length,
        generatorConfigurations: bundle.projects.length,
      };
    } finally {
      apiClient.setProjectId(previousProjectId);
    }
  }

  /**
   * Uploads the starter's 3D models into the project, reusing a file of the
   * same name that an interrupted import already uploaded.
   */
  private async storeUploads(uploads: StarterUpload[]): Promise<Map<StarterUpload, string>> {
    const fileIds = new Map<StarterUpload, string>();
    if (uploads.length === 0) return fileIds;
    const existing = await fileStorageService.getAllFiles('model');
    for (const upload of uploads) {
      const filename = upload.file.slice(upload.file.lastIndexOf('/') + 1);
      const reused = existing.find(file => file.filename === filename);
      fileIds.set(upload, reused ? reused.id : await fileStorageService.storeFile(await readPublicFile(upload.file), 'model', filename));
    }
    return fileIds;
  }
}

export const smartWarehouseProjectImportService = new SmartWarehouseProjectImportService();
