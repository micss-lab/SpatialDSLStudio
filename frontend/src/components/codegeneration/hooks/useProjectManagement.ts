/**
 * Custom hook for managing code generation projects (CRUD operations)
 */

import { useState, useCallback } from 'react';
import { SelectChangeEvent } from '@mui/material';
import { CodeGenerationProject, Metamodel } from '../../../models/types';
import { reportImportError, reportSaveError, showError } from '../../../services/common/error-notification.service';
import { codeGenerationService } from '../../../services/codegeneration';
import { addBehaviourController } from '../../../services/codegeneration/behaviour-controller.service';
import { AssetBindings, validateAssetBindings } from '../../../services/codegeneration/packaging/scene-assets';
import { ProjectTemplate } from '../types';

/** Reads the 3D assets typed into the configuration dialog; empty text means none. */
export const parseProjectAssets = (text: string): { assets?: AssetBindings; error?: string } => {
  if (!text.trim()) return {};
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { error: `The 3D assets are not valid JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
  const validation = validateAssetBindings(value);
  return validation.valid ? { assets: value as AssetBindings } : { error: `Invalid 3D assets: ${validation.errors.join('; ')}` };
};

/**
 * Hook return type
 */
export interface UseProjectManagementReturn {
  projects: CodeGenerationProject[];
  exampleProjects: CodeGenerationProject[];
  selectedProject: string;
  selectedProjectForEditing: CodeGenerationProject | null;
  projectName: string;
  projectDescription: string;
  projectTarget: string;
  /** The configuration's 3D assets as JSON text, empty for none. */
  projectAssets: string;
  isProjectDialogOpen: boolean;
  setProjects: (projects: CodeGenerationProject[]) => void;
  setExampleProjects: (projects: CodeGenerationProject[]) => void;
  setSelectedProject: (projectId: string) => void;
  setProjectName: (name: string) => void;
  setProjectDescription: (description: string) => void;
  setProjectTarget: (target: string) => void;
  setProjectAssets: (assets: string) => void;
  setIsProjectDialogOpen: (open: boolean) => void;
  handleProjectChange: (event: SelectChangeEvent<string>) => void;
  handleCreateProject: (templates: ProjectTemplate[]) => void;
  handleUpdateProject: (templates: ProjectTemplate[]) => void;
  handleImportProject: (file: File) => Promise<void>;
  /** Adds the ready behaviour controller for the metamodel and selects it when it is saved. Gives false when that fails. */
  handleAddBehaviourController: (metamodel: Metamodel) => Promise<boolean>;
  handleEditProject: (project: CodeGenerationProject) => ProjectTemplate[];
  handleDeleteProject: (projectId: string) => void;
  resetProjectForm: () => ProjectTemplate[];
}

/**
 * useProjectManagement hook manages project CRUD operations
 */
export const useProjectManagement = (): UseProjectManagementReturn => {
  const [projects, setProjects] = useState<CodeGenerationProject[]>([]);
  const [exampleProjects, setExampleProjects] = useState<CodeGenerationProject[]>([]);
  const [selectedProject, setSelectedProject] = useState<string>('');
  const [selectedProjectForEditing, setSelectedProjectForEditing] = useState<CodeGenerationProject | null>(null);
  const [isProjectDialogOpen, setIsProjectDialogOpen] = useState(false);
  const [projectName, setProjectName] = useState('');
  const [projectDescription, setProjectDescription] = useState('');
  const [projectTarget, setProjectTarget] = useState('');
  const [projectAssets, setProjectAssets] = useState('');

  /**
   * Handle project selection change
   */
  const handleProjectChange = useCallback((event: SelectChangeEvent<string>) => {
    setSelectedProject(event.target.value);
  }, []);

  /**
   * Create a new project
   */
  const handleCreateProject = useCallback((templates: ProjectTemplate[]) => {
    if (!projectName.trim()) {
      showError('Enter a name for the generator configuration.');
      return;
    }
    
    if (!projectTarget) {
      showError('Select a target metamodel.');
      return;
    }
    const { assets, error } = parseProjectAssets(projectAssets);
    if (error) {
      showError(error);
      return;
    }
    
    try {
      // Create the project
      const newProject = codeGenerationService.createProject(
        projectName,
        projectTarget,
        projectDescription
      );
      if (assets) codeGenerationService.updateProject(newProject.id, { assets });
      
      // Add templates to the project
      templates.forEach(template => {
        codeGenerationService.addTemplateToProject(
          newProject.id,
          template.name,
          template.language,
          template.content,
          template.outputPattern,
          { settings: template.settings, packages: template.packages }
        );
      });
      
      // Update state
      setProjects(prev => [...prev, newProject]);
      
      // Select the new project
      setSelectedProject(newProject.id);
      
      // Close dialog
      setIsProjectDialogOpen(false);
    } catch (error) {
      reportSaveError('the generator configuration', error);
    }
  }, [projectName, projectTarget, projectDescription, projectAssets]);

  /**
   * Update an existing project
   */
  const handleUpdateProject = useCallback((templates: ProjectTemplate[]) => {
    if (!selectedProjectForEditing || !projectName || !projectTarget) {
      showError('Enter a name for the generator configuration and select a target metamodel.');
      return;
    }
    const { assets, error } = parseProjectAssets(projectAssets);
    if (error) {
      showError(error);
      return;
    }
    
    const updated = codeGenerationService.updateProject(
      selectedProjectForEditing.id,
      {
        name: projectName,
        description: projectDescription,
        targetMetamodelId: projectTarget,
        assets,
        updatedAt: Date.now()
      }
    );
    if (!updated) {
      showError('Studio could not find the generator configuration. Open it again and retry the change.');
      return;
    }

    // First, remove all templates
    const currentProject = codeGenerationService.getProjectById(selectedProjectForEditing.id);
    if (currentProject) {
      // Remove existing templates
      currentProject.templates.forEach(template => {
        codeGenerationService.removeTemplateFromProject(selectedProjectForEditing.id, template.id);
      });
      
      // Add updated templates
      templates.forEach(template => {
        codeGenerationService.addTemplateToProject(
          selectedProjectForEditing.id,
          template.name,
          template.language,
          template.content,
          template.outputPattern,
          { settings: template.settings, packages: template.packages }
        );
      });
    }
    
    // Refresh projects
    const allProjects = codeGenerationService.getAllProjects();
    setProjects(allProjects.filter(p => !p.isExample));
    
    setIsProjectDialogOpen(false);
    setSelectedProjectForEditing(null);
  }, [selectedProjectForEditing, projectName, projectDescription, projectTarget, projectAssets]);

  /**
   * Import a project from a JSON file.
   */
  const handleImportProject = useCallback(async (file: File) => {
    try {
      const rawContent = await file.text();
      const parsedContent = JSON.parse(rawContent);
      const projectPayloads: unknown[] = Array.isArray(parsedContent)
        ? parsedContent
        : Array.isArray(parsedContent?.projects)
          ? parsedContent.projects
          : [parsedContent];

      const importedProjects: CodeGenerationProject[] = [];
      for (const project of projectPayloads) {
        try {
          importedProjects.push(codeGenerationService.importProject(project));
        } catch (error) {
          reportImportError('the generator configuration', error, error instanceof Error ? error.message : undefined);
          return;
        }
      }

      const allProjects = codeGenerationService.getAllProjects();
      setProjects(allProjects.filter(p => !p.isExample));
      setExampleProjects(allProjects.filter(p => p.isExample));

      if (importedProjects.length > 0) {
        setSelectedProject(importedProjects[0].id);
      }
    } catch (error) {
      reportImportError('the generator configuration', error);
    }
  }, []);

  const handleAddBehaviourController = useCallback(async (metamodel: Metamodel): Promise<boolean> => {
    try {
      const added = await addBehaviourController(metamodel);
      setProjects(prev => [...prev, added]);
      setSelectedProject(added.id);
      return true;
    } catch (error) {
      reportSaveError('the generator configuration', error);
      return false;
    }
  }, []);

  /**
   * Edit a project (opens dialog with project data)
   * Returns templates to be set in template management hook
   */
  const handleEditProject = useCallback((project: CodeGenerationProject): ProjectTemplate[] => {
    setSelectedProjectForEditing(project);
    setProjectName(project.name);
    setProjectDescription(project.description || '');
    setProjectTarget(project.targetMetamodelId);
    setProjectAssets(project.assets ? JSON.stringify(project.assets, null, 2) : '');
    
    // Set up template tabs
    const templates: ProjectTemplate[] = project.templates.map(t => ({
      id: t.id,
      name: t.name,
      language: t.language,
      content: t.templateContent,
      outputPattern: t.outputPattern,
      settings: t.settings,
      packages: t.packages
    }));
    
    const finalTemplates = templates.length > 0 ? templates : [{
      id: `new-template-${Date.now()}`,
      name: 'Template 1',
      language: 'java' as const,
      content: '',
      outputPattern: '{{name}}.java',
      isNew: true
    }];
    
    setIsProjectDialogOpen(true);
    return finalTemplates;
  }, []);

  /**
   * Delete a project
   */
  const handleDeleteProject = useCallback((projectId: string) => {
    if (window.confirm('Are you sure you want to delete this generator configuration?')) {
      codeGenerationService.deleteProject(projectId);
      
      // Check if it was a user project or example project
      setProjects(prev => {
        const isUserProject = prev.some(p => p.id === projectId);
        if (isUserProject) {
          return prev.filter(p => p.id !== projectId);
        }
        return prev;
      });
      
      setExampleProjects(prev => prev.filter(p => p.id !== projectId));
      
      if (selectedProject === projectId) {
        setSelectedProject('');
      }
    }
  }, [selectedProject]);

  /**
   * Reset the project form to initial state
   * Returns initial templates to be set in template management hook
   */
  const resetProjectForm = useCallback((): ProjectTemplate[] => {
    setProjectName('');
    setProjectDescription('');
    setProjectTarget('');
    setProjectAssets('');
    setSelectedProjectForEditing(null);
    
    // Return initial template
    return [{
      id: `new-template-${Date.now()}`,
      name: 'Template 1',
      language: 'java' as const,
      content: '',
      outputPattern: '{{name}}.java',
      isNew: true
    }];
  }, []);

  return {
    projects,
    exampleProjects,
    selectedProject,
    selectedProjectForEditing,
    projectName,
    projectDescription,
    projectTarget,
    projectAssets,
    isProjectDialogOpen,
    setProjects,
    setExampleProjects,
    setSelectedProject,
    setProjectName,
    setProjectDescription,
    setProjectTarget,
    setProjectAssets,
    setIsProjectDialogOpen,
    handleProjectChange,
    handleCreateProject,
    handleUpdateProject,
    handleImportProject,
    handleAddBehaviourController,
    handleEditProject,
    handleDeleteProject,
    resetProjectForm
  };
};
