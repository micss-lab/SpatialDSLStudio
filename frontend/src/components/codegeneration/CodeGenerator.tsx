import React, { useState, useEffect, useMemo } from 'react';
import { Box, Paper, Typography, TextField, Select, MenuItem, FormControl, InputLabel, Button, Dialog, DialogTitle, DialogContent, DialogActions, Divider, IconButton, Tabs, Tab, CircularProgress } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import { reportSaveError, showError } from '../../services/common/error-notification.service';
import { CodeGenerationTemplate, CodeGenerationResult, Metamodel, CodeGenerationProject, Model } from '../../models/types';
import { OwnFileClashError, TemplateGenerationError } from '../../services/codegeneration/codegen-model-generation.service';
import { codeGenerationService } from '../../services/codegeneration';
import { OwnFile } from '../../services/codegeneration/own-files';
import { isNotebookFile, readRunNotebook } from '../../services/cloud-run/run-notebook';
import { SceneAssetChoice } from '../../services/codegeneration/packaging/scene-assets';
import { metamodelService } from '../../services/metamodel';
import { modelService } from '../../services/model';
import { apiClient } from '../../services/core';
import { ShareDialog } from '../common';
import { useProject } from '../../contexts/ProjectContext';
import { CodeGeneratorProps } from './types';
import { downloadGeneratedFile, downloadAllFilesAsZip } from './utils/fileDownload';
import { TabPanel } from './components/TabPanel';
import { TemplateEditor } from './components/TemplateEditor';
import { ProjectSelector } from './components/ProjectSelector';
import { ProjectsTab } from './components/ProjectsTab';
import { ExampleTemplatesTab } from './components/ExampleTemplatesTab';
import { GeneratedFilesTab } from './components/GeneratedFilesTab';
import { TemplateOutputOptions } from './components/TemplateOutputOptions';
import { ViewOnPhoneDialog } from './components/ViewOnPhoneDialog';
import { RunDialog } from './components/RunDialog';
import { ConfigurationTemplatesTab } from './components/ConfigurationTemplatesTab';
import { OwnFilesTab } from './components/OwnFilesTab';
import { pickInputModel } from './utils/inputModel';
import { parseProjectAssets, useProjectManagement } from './hooks/useProjectManagement';
import { useTemplateManagement } from './hooks/useTemplateManagement';

const TABS = { configurations: 0, templates: 1, files: 2, examples: 3, generated: 4 };

const CodeGenerator: React.FC<CodeGeneratorProps> = ({ modelId }) => {
  const { can, project: studioProject } = useProject();
  const canCreate = can('codegen.author');
  const canDelete = can('codegen.author');
  const canGenerate = can('codegen.execute');
  const canShare = false;
  
  // Use custom hooks for state management
  const projectManagement = useProjectManagement();
  const templateManagement = useTemplateManagement();
  
  // Local state
  const [loading, setLoading] = useState<boolean>(true);
  const [routeModel, setRouteModel] = useState<Model | null>(null);
  const [metamodels, setMetamodels] = useState<Metamodel[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [exampleTemplates, setExampleTemplates] = useState<CodeGenerationTemplate[]>([]);
  const [generatedCode, setGeneratedCode] = useState<CodeGenerationResult[]>([]);
  const [generationWarnings, setGenerationWarnings] = useState<string[]>([]);
  const [generationAssets, setGenerationAssets] = useState<SceneAssetChoice[]>([]);
  const [activeTab, setActiveTab] = useState(TABS.configurations);
  const [selectedFileIndex, setSelectedFileIndex] = useState<number | null>(null);
  const [generating, setGenerating] = useState(false);
  const [phoneDialogOpen, setPhoneDialogOpen] = useState(false);
  const [runDialogOpen, setRunDialogOpen] = useState(false);
  const [generatedModelName, setGeneratedModelName] = useState('');
  const [generatedFrom, setGeneratedFrom] = useState({ modelId: '', configurationId: '', configurationName: '' });
  const phoneFiles = useMemo(() => {
    const scenes = generatedCode.filter(file => file.kind === 'packed' && /\.(glb|usdz)$/.test(file.filename));
    const first = scenes[0];
    if (!first) return [];
    const base = first.filename.replace(/\.(glb|usdz)$/, '');
    return scenes.filter(file => file.filename.replace(/\.(glb|usdz)$/, '') === base);
  }, [generatedCode]);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [selectedProjectForSharing, setSelectedProjectForSharing] = useState<CodeGenerationProject | null>(null);
  const selectedConfiguration = [...projectManagement.projects, ...projectManagement.exampleProjects]
    .find(p => p.id === projectManagement.selectedProject);
  const input = useMemo<{ model: Model | null; problem?: string }>(() => {
    if (!selectedConfiguration) return { model: null };
    if (modelId && !routeModel) return { model: null, problem: `Model with ID ${modelId} not found` };
    try {
      const candidates = models.filter(model => model.conformsTo === selectedConfiguration.targetMetamodelId);
      return { model: pickInputModel(selectedConfiguration, candidates, routeModel) };
    } catch (error) {
      return { model: null, problem: error instanceof Error ? error.message : String(error) };
    }
  }, [selectedConfiguration, models, modelId, routeModel]);
  
  useEffect(() => {
    // Load data
    const loadData = async () => {
      setLoading(true);
      
      try {
        // Load all metamodels
        const allMetamodels = metamodelService.getAllMetamodels();
        setMetamodels(allMetamodels);
        
        // Load all models
        const allModels = modelService.getAllModels();
        setModels(allModels);
        
        const modelFromRoute = modelId ? modelService.getModelById(modelId) || null : null;
        setRouteModel(modelFromRoute);
        
        // Load example templates
        const allTemplates = codeGenerationService.getAllTemplates();
        
        // Check if we need to load example templates
        if (allTemplates.length === 0) {
          codeGenerationService.loadExampleTemplates();
        }
        
        // Get updated templates
        const updatedTemplates = codeGenerationService.getAllTemplates();
        
        // Example templates are the ones with these specific names
        const exampleNames = [
          'Java Class Template', 
          'Python Class Template', 
          'Multi-Server Configuration',
          'Complete Application'
        ];
        
        // Filter to only get example templates
        const examples = updatedTemplates.filter(t => exampleNames.includes(t.name));
        setExampleTemplates(examples);
        
        // Load projects
        const allProjects = codeGenerationService.getAllProjects();
        
        // Check if we need to load example projects
        if (allProjects.length === 0 && !apiClient.getProjectId()) {
          codeGenerationService.loadExampleProjects();
        }
        
        // Get updated projects
        const updatedProjects = codeGenerationService.getAllProjects();
        const exampleProjs = updatedProjects.filter(p => p.isExample);
        const userProjs = updatedProjects.filter(p => !p.isExample);
        
        projectManagement.setExampleProjects(exampleProjs);
        projectManagement.setProjects(userProjs);
        
        const allProjectOptions = [...userProjs, ...exampleProjs];
        const compatibleProject = modelFromRoute
          ? allProjectOptions.find(p => p.targetMetamodelId === modelFromRoute.conformsTo)
          : undefined;

        const initialProject = compatibleProject || userProjs[0] || exampleProjs[0];
        if (initialProject) {
          projectManagement.setSelectedProject(initialProject.id);
          setActiveTab(TABS.templates);
        }
      } catch (error) {
        console.error('Error loading data:', error);
      } finally {
        setLoading(false);
      }
    };
    
    loadData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelId]);

  const handleGenerateCode = async () => {
    if (!canGenerate) {
      showError('Your project role does not allow code generation.');
      return;
    }
    if (!projectManagement.selectedProject) {
      showError('Select a generator configuration first.');
      return;
    }
    
    try {
      if (!selectedConfiguration) {
        throw new Error('Selected generator configuration not found');
      }
      const selectedModel = input.model;
      if (!selectedModel) {
        throw new Error(input.problem || 'No input model');
      }

      // Code-gen always runs against the model (abstract syntax), not a view.
      // Views are read-projections of the model and may be partial subsets, so
      // running code-gen against a view would yield non-deterministic output
      // depending on which view happened to be found first.
      setGenerating(true);
      const { files: results, warnings, assets } = await codeGenerationService.generateProjectCodeFromModel(
        selectedModel.id,
        projectManagement.selectedProject
      );

      setGeneratedCode(results);
      setGenerationWarnings(warnings);
      setGenerationAssets(assets);
      setGeneratedModelName(selectedModel.name);
      setGeneratedFrom({
        modelId: selectedModel.id, configurationId: selectedConfiguration.id, configurationName: selectedConfiguration.name,
      });
      setSelectedFileIndex(results.length > 0 ? 0 : null);
      setActiveTab(TABS.generated);
    } catch (error) {
      console.error('Error generating code:', error);
      if (error instanceof OwnFileClashError) showError(error.message);
      else showError(error instanceof TemplateGenerationError
        ? `Studio could not generate code. Check the template "${error.templateName}".`
        : 'Studio could not generate code. Check the input model and the generator configuration.');
    } finally {
      setGenerating(false);
    }
  };

  const setOwnFiles = (configurationId: string, files: OwnFile[]) => {
    codeGenerationService.setOwnFiles(configurationId, files);
    const updated = codeGenerationService.getAllProjects();
    projectManagement.setExampleProjects(updated.filter(project => project.isExample));
    projectManagement.setProjects(updated.filter(project => !project.isExample));
  };

  const handleOwnFilesChange = (configurationId: string, files: OwnFile[]) => {
    setOwnFiles(configurationId, files);
    // A run of the earlier output would use the old files.
    if (generatedFrom.configurationId === configurationId) {
      setGeneratedCode([]);
      setSelectedFileIndex(null);
    }
  };

  const handleAddNotebook = (filename: string, content: string) => {
    if (!isNotebookFile(filename)) throw new Error('Choose a notebook file (.ipynb).');
    readRunNotebook(filename, content);
    const { configurationId } = generatedFrom;
    const configuration = codeGenerationService.getProjectById(configurationId);
    if (!configuration) throw new Error('The configuration of these files is not in this project any more.');
    setOwnFiles(configurationId, [...(configuration.files || []), { path: filename, content }]);
    codeGenerationService.saveProject(configurationId).catch(error => reportSaveError('the generator configuration', error));
    setGeneratedCode(files => [...files, { filename, content, own: true }]);
  };

  const handleTabChange = (event: React.SyntheticEvent, newValue: number) => {
    setActiveTab(newValue);
  };

  // Wrapper functions to coordinate hooks
  const handleEditProjectWrapper = (project: CodeGenerationProject) => {
    const templates = projectManagement.handleEditProject(project);
    templateManagement.setProjectTemplates(templates);
    templateManagement.setActiveTemplateTab(0);
  };

  const handleCreateProjectWrapper = () => {
    projectManagement.handleCreateProject(templateManagement.projectTemplates);
  };

  const handleUpdateProjectWrapper = () => {
    projectManagement.handleUpdateProject(templateManagement.projectTemplates);
  };

  const resetProjectFormWrapper = () => {
    const templates = projectManagement.resetProjectForm();
    templateManagement.setProjectTemplates(templates);
    templateManagement.setActiveTemplateTab(0);
  };

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
        <CircularProgress />
        <Typography variant="h6" sx={{ ml: 2 }}>
          Loading code generation data...
        </Typography>
      </Box>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', p: 2 }}>
      <Typography variant="h5" gutterBottom>
        Code Generation
      </Typography>
      
      <Paper sx={{ p: 2, mb: 2 }}>
        <ProjectSelector
          selectedProject={projectManagement.selectedProject}
          projects={projectManagement.projects}
          exampleProjects={projectManagement.exampleProjects}
          metamodels={metamodels}
          onProjectChange={(event) => {
            projectManagement.handleProjectChange(event);
            setActiveTab(TABS.templates);
          }}
          onNewProject={() => {
            resetProjectFormWrapper();
            projectManagement.setIsProjectDialogOpen(true);
          }}
          onAddBehaviourController={async (metamodel) => {
            if (await projectManagement.handleAddBehaviourController(metamodel)) setActiveTab(TABS.templates);
          }}
          modelMetamodelId={routeModel?.conformsTo}
          onGenerate={handleGenerateCode}
          canCreate={canCreate}
          canGenerate={canGenerate}
          generating={generating}
        />
      </Paper>
      
      <Paper sx={{ flexGrow: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
          <Tabs value={activeTab} onChange={handleTabChange}>
            <Tab label="Configurations" />
            <Tab label="Templates" />
            <Tab label="My Files" />
            <Tab label="Example Templates" />
            <Tab label="Generated Files" />
          </Tabs>
        </Box>
        
        <TabPanel value={activeTab} index={TABS.configurations}>
          <ProjectsTab
            projects={projectManagement.projects}
            exampleProjects={projectManagement.exampleProjects}
            onView={(project) => {
              projectManagement.setSelectedProject(project.id);
              setActiveTab(TABS.templates);
            }}
            onEdit={handleEditProjectWrapper}
            onDelete={projectManagement.handleDeleteProject}
            onShare={(project) => {
              setSelectedProjectForSharing(project);
              setShareDialogOpen(true);
            }}
            onNewProject={() => {
              resetProjectFormWrapper();
              const templates = projectManagement.resetProjectForm();
              templateManagement.setProjectTemplates(templates);
              templateManagement.setActiveTemplateTab(0);
              projectManagement.setIsProjectDialogOpen(true);
            }}
            onImportProject={projectManagement.handleImportProject}
            canCreate={canCreate}
            canDelete={canDelete}
            canShare={canShare}
          />
        </TabPanel>
        
        <TabPanel value={activeTab} index={TABS.templates}>
          <ConfigurationTemplatesTab
            key={selectedConfiguration?.id}
            project={selectedConfiguration}
            metamodelName={metamodels.find(m => m.id === selectedConfiguration?.targetMetamodelId)?.name || 'Unknown'}
            inputModel={input.model}
            inputModelProblem={input.problem}
          />
        </TabPanel>

        <TabPanel value={activeTab} index={TABS.files}>
          {selectedConfiguration ? (
            <OwnFilesTab
              key={selectedConfiguration.id}
              configurationName={selectedConfiguration.name}
              files={selectedConfiguration.files || []}
              canEdit={canCreate}
              onChange={files => handleOwnFilesChange(selectedConfiguration.id, files)}
              onSave={() => codeGenerationService.saveProject(selectedConfiguration.id)}
            />
          ) : (
            <Typography variant="body2" color="textSecondary" align="center">
              Select a generator configuration to add your files to it.
            </Typography>
          )}
        </TabPanel>

        <TabPanel value={activeTab} index={TABS.examples}>
          <ExampleTemplatesTab
            templates={exampleTemplates}
            onUseTemplate={(template) => {
              // Create a new project with this example template
              resetProjectFormWrapper();
              templateManagement.setProjectTemplates([{
                id: `new-template-${Date.now()}`,
                name: template.name,
                language: template.language,
                content: template.templateContent,
                outputPattern: template.outputPattern,
                isNew: true
              }]);
              templateManagement.setActiveTemplateTab(0);
              projectManagement.setIsProjectDialogOpen(true);
            }}
            canCreate={canCreate}
          />
        </TabPanel>
        
        <TabPanel value={activeTab} index={TABS.generated}>
          <GeneratedFilesTab
            files={generatedCode}
            warnings={generationWarnings}
            assets={generationAssets}
            selectedIndex={selectedFileIndex}
            onSelectFile={setSelectedFileIndex}
            onDownloadFile={downloadGeneratedFile}
            onDownloadAll={downloadAllFilesAsZip}
            onRun={canGenerate ? () => setRunDialogOpen(true) : undefined}
            onViewOnPhone={canGenerate && phoneFiles.length > 0 ? () => setPhoneDialogOpen(true) : undefined}
          />
        </TabPanel>
      </Paper>
      
      {/* Project Dialog */}
      <Dialog
        open={projectManagement.isProjectDialogOpen}
        onClose={() => {
          projectManagement.setIsProjectDialogOpen(false);
          resetProjectFormWrapper();
        }}
        maxWidth="lg"
        fullWidth
      >
        <DialogTitle>
          {projectManagement.selectedProjectForEditing ? 'Edit Generator Configuration' : 'Create Generator Configuration'}
        </DialogTitle>
        
        <DialogContent>
          <Box sx={{ pt: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, gap: 2 }}>
              <Box sx={{ flex: 3 }}>
                <TextField
                  label="Configuration Name"
                  fullWidth
                  value={projectManagement.projectName}
                  onChange={(e) => projectManagement.setProjectName(e.target.value)}
                />
              </Box>
              
              <Box sx={{ flex: 1 }}>
                <FormControl fullWidth>
                  <InputLabel id="project-target-select-label">Target Metamodel</InputLabel>
                  <Select
                    labelId="project-target-select-label"
                    value={projectManagement.projectTarget}
                    label="Target Metamodel"
                    onChange={(e) => projectManagement.setProjectTarget(e.target.value)}
                  >
                    {metamodels.map(mm => (
                      <MenuItem key={mm.id} value={mm.id}>{mm.name}</MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Box>
            </Box>
            
            <Box>
              <TextField
                label="Configuration Description"
                fullWidth
                multiline
                rows={2}
                value={projectManagement.projectDescription}
                onChange={(e) => projectManagement.setProjectDescription(e.target.value)}
              />
            </Box>

            <Box>
              <TextField
                label="3D assets (JSON)"
                fullWidth
                multiline
                minRows={3}
                maxRows={14}
                value={projectManagement.projectAssets}
                onChange={(e) => projectManagement.setProjectAssets(e.target.value)}
                error={!!parseProjectAssets(projectManagement.projectAssets).error}
                helperText={parseProjectAssets(projectManagement.projectAssets).error
                  || 'Binds classes ("defaults") and elements ("overrides") to files of Studio\'s 3D model library. '
                  + 'Templates read the result as {{sceneAsset}}, and generation adds every file the output refers to. '
                  + 'A 3D model uploaded for a class or an element wins over these bindings; '
                  + 'elements with neither are drawn as boxes. Leave empty for none.'}
                InputProps={{ sx: { fontFamily: 'monospace', fontSize: 13 } }}
              />
            </Box>
            
            <Divider sx={{ my: 1 }} />
            
            <Typography variant="h6" gutterBottom>
              Templates
            </Typography>
            
            <Box sx={{ borderBottom: 1, borderColor: 'divider', display: 'flex' }}>
              <Tabs 
                value={templateManagement.activeTemplateTab} 
                onChange={(e, newValue) => templateManagement.setActiveTemplateTab(newValue)}
                variant="scrollable"
                scrollButtons="auto"
                sx={{ flex: 1 }}
              >
                {templateManagement.projectTemplates.map((template, index) => (
                  <Tab 
                    key={template.id} 
                    label={
                      <Box sx={{ display: 'flex', alignItems: 'center' }}>
                        {template.name}
                        {templateManagement.projectTemplates.length > 1 && (
                          <IconButton 
                            size="small" 
                            onClick={(e) => {
                              e.stopPropagation();
                              templateManagement.removeTemplateTab(index);
                            }}
                            sx={{ ml: 1 }}
                          >
                            <CloseIcon fontSize="small" />
                          </IconButton>
                        )}
                      </Box>
                    } 
                  />
                ))}
              </Tabs>
              <Button
                startIcon={<AddIcon />}
                onClick={templateManagement.addTemplateTab}
                sx={{ ml: 1 }}
              >
                Add Template
              </Button>
            </Box>
            
            {templateManagement.projectTemplates.map((template, index) => (
              <Box
                key={template.id}
                sx={{ 
                  display: templateManagement.activeTemplateTab === index ? 'flex' : 'none',
                  flexDirection: 'column',
                  gap: 2
                }}
              >
                <Box sx={{ display: 'flex', gap: 2 }}>
                  <TextField
                    label="Template Name"
                    fullWidth
                    value={template.name}
                    onChange={(e) => templateManagement.updateTemplateTab(index, { name: e.target.value })}
                  />
                  
                  <FormControl sx={{ minWidth: 150 }}>
                    <InputLabel>Language</InputLabel>
                    <Select
                      value={template.language}
                      label="Language"
                      onChange={(e) => templateManagement.updateTemplateTab(index, { language: e.target.value as 'java' | 'python' | 'json' | 'xml' | 'plaintext' })}
                    >
                      <MenuItem value="java">Java</MenuItem>
                      <MenuItem value="python">Python</MenuItem>
                      <MenuItem value="json">JSON</MenuItem>
                      <MenuItem value="xml">XML</MenuItem>
                      <MenuItem value="plaintext">Plain Text</MenuItem>
                    </Select>
                  </FormControl>
                </Box>
                
                <TextField
                  label="Output Filename Pattern"
                  fullWidth
                  value={template.outputPattern}
                  onChange={(e) => templateManagement.updateTemplateTab(index, { outputPattern: e.target.value })}
                  helperText="Use Handlebars syntax, e.g. {{name}}.java"
                />

                <TemplateOutputOptions
                  template={template}
                  onChange={(updates) => templateManagement.updateTemplateTab(index, updates)}
                />
                
                <Typography variant="subtitle2" gutterBottom>
                  Template Content
                </Typography>
                
                <TemplateEditor
                  value={template.content}
                  onChange={(value) => templateManagement.updateTemplateTab(index, { content: value })}
                  metamodels={metamodels}
                  models={models}
                  diagram={null}
                  targetMetamodelId={projectManagement.projectTarget}
                />
                
                <Typography variant="caption" color="textSecondary">
                  Available helpers: <span style={{ color: '#569cd6' }}>&#123;&#123;capitalize name&#125;&#125;</span>, <span style={{ color: '#569cd6' }}>&#123;&#123;lowercase name&#125;&#125;</span>, <span style={{ color: '#569cd6' }}>&#123;&#123;camelCase name&#125;&#125;</span>, <span style={{ color: '#569cd6' }}>&#123;&#123;snakeCase name&#125;&#125;</span>
                </Typography>
                
                <Divider sx={{ my: 1 }} />
                
                <Typography variant="subtitle2" gutterBottom>
                  Multi-element Access
                </Typography>
                
                <Typography variant="caption" color="textSecondary" component="div" sx={{ mb: 1 }}>
                  <Box component="ul" sx={{ m: 0, pl: 2 }}>
                    <li>Access elements by name: &#123;&#123;ElementName.property&#125;&#125; (e.g., &#123;&#123;Class_Server1.port&#125;&#125;)</li>
                    <li>Access all elements: &#123;&#123;#each elements&#125;&#125;...&#123;&#123;/each&#125;&#125;</li>
                    <li>Access elements by class: &#123;&#123;#each elementsByClassName.Server&#125;&#125;...&#123;&#123;/each&#125;&#125;</li>
                    <li>Count elements by class: <strong>&#123;&#123;countElements "Robot_Class"&#125;&#125;</strong> (recommended)</li>
                    <li>Alternative count methods: &#123;&#123;countByClassName "Robot_Class"&#125;&#125;, &#123;&#123;elementsByClassName.Robot_Class.length&#125;&#125;</li>
                    <li>Compare values: &#123;&#123;#if (eq metaClassId "Server")&#125;&#125;...&#123;&#123;/if&#125;&#125;</li>
                  </Box>
                </Typography>
                
                <Typography variant="subtitle2" gutterBottom>
                  Metamodel Access
                </Typography>
                
                <Typography variant="caption" color="textSecondary" component="div" sx={{ mb: 1 }}>
                  <Box component="ul" sx={{ m: 0, pl: 2 }}>
                    <li>Access metamodel name: &#123;&#123;metamodel.name&#125;&#125;</li>
                    <li>Access metamodel classes: &#123;&#123;#each metamodel.classes&#125;&#125;...&#123;&#123;/each&#125;&#125;</li>
                    <li>Count metaclasses: &#123;&#123;metamodel.classes.length&#125;&#125;</li>
                  </Box>
                </Typography>
              </Box>
            ))}
          </Box>
        </DialogContent>
        
        <DialogActions>
          <Button
            onClick={() => {
              projectManagement.setIsProjectDialogOpen(false);
              resetProjectFormWrapper();
            }}
          >
            Cancel
          </Button>
          <Button
            onClick={projectManagement.selectedProjectForEditing ? handleUpdateProjectWrapper : handleCreateProjectWrapper}
            color="primary"
            variant="contained"
          >
            {projectManagement.selectedProjectForEditing ? 'Update' : 'Create'}
          </Button>
        </DialogActions>
      </Dialog>

      {runDialogOpen && (
        <RunDialog projectId={studioProject.id} modelId={generatedFrom.modelId} title={`${generatedFrom.configurationName}, ${generatedModelName}`}
          files={generatedCode} canAddNotebook={canCreate} onAddNotebook={handleAddNotebook} onClose={() => setRunDialogOpen(false)} />
      )}

      {phoneDialogOpen && (
        <ViewOnPhoneDialog projectId={studioProject.id} title={generatedModelName} files={phoneFiles}
          onClose={() => setPhoneDialogOpen(false)} />
      )}

      {/* Share Dialog */}
      {selectedProjectForSharing && (
        <ShareDialog
          open={shareDialogOpen}
          onClose={() => {
            setShareDialogOpen(false);
            setSelectedProjectForSharing(null);
          }}
          resourceType="CODEGEN_PROJECT"
          resourceId={selectedProjectForSharing.id}
          resourceName={selectedProjectForSharing.name}
        />
      )}
    </Box>
  );
};

export default CodeGenerator;
