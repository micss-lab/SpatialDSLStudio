import { reportSaveError } from '../common/error-notification.service';
import { CodeGenerationProject } from '../../models/types';
import { apiClient, API_ENDPOINTS } from '../core';
import { PendingSaves, queueSave } from '../metamodel/save-queue';

/**
 * Service for synchronizing code generation projects with the API
 */
export class CodegenApiSyncService {
  // Track which project IDs are already in the database
  private syncedToDb: Set<string> = new Set();
  // Track pending saves to prevent race conditions
  private pendingSaves: PendingSaves = new Map();

  async initializeFromAPI(projects: CodeGenerationProject[]): Promise<CodeGenerationProject[]> {
    try {
      // Load projects from API
      const apiProjects = await apiClient.get<CodeGenerationProject[]>(API_ENDPOINTS.CODEGEN_PROJECTS);
      if (apiProjects && apiProjects.length > 0) {
        // Mark all loaded projects as synced
        apiProjects.forEach(p => this.syncedToDb.add(p.id));
        console.log('Loaded code generation projects from API:', apiProjects.length, 'projects');
        return apiProjects;
      } else {
        // Start with empty state when API returns no data
        console.log('No code generation projects in API, starting with empty state');
        return [];
      }
    } catch (error) {
      console.warn('Could not load from API, starting with empty state:', error);
      return [];
    }
  }

  /** Saves the project after its earlier saves. Rejects when the save fails. */
  saveProject(project: CodeGenerationProject): Promise<void> {
    return queueSave(this.pendingSaves, project.id, async () => {
      if (this.syncedToDb.has(project.id)) {
        await apiClient.put(`${API_ENDPOINTS.CODEGEN_PROJECTS}/${project.id}`, { ...project, assets: project.assets ?? null, files: project.files ?? [] });
        return;
      }
      await apiClient.post(API_ENDPOINTS.CODEGEN_PROJECTS, {
        id: project.id,
        name: project.name,
        description: project.description,
        targetMetamodelId: project.targetMetamodelId,
        templates: project.templates,
        ...(project.assets && { assets: project.assets }),
        ...(project.files && { files: project.files }),
        isExample: project.isExample
      });
      this.syncedToDb.add(project.id);
    });
  }

  /** Saves the project and tells the user when the save fails. Never rejects. */
  async syncProjectToAPI(project: CodeGenerationProject): Promise<void> {
    try {
      await this.saveProject(project);
    } catch (error) {
      reportSaveError('the generator configuration', error);
    }
  }

  async syncAllToAPI(projects: CodeGenerationProject[]): Promise<void> {
    for (const project of projects) {
      await this.syncProjectToAPI(project);
    }
  }

  clearCache(): void {
    this.syncedToDb.clear();
    this.pendingSaves.clear();
  }
}

export const codegenApiSyncService = new CodegenApiSyncService();
