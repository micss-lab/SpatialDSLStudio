/**
 * Project selector component with action buttons
 */

import React from 'react';
import {
  Box,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Button,
  SelectChangeEvent,
  ListSubheader,
  CircularProgress
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import { CodeGenerationProject, Metamodel } from '../../../models/types';
import { AddBehaviourControllerButton } from './AddBehaviourControllerButton';

interface ProjectSelectorProps {
  selectedProject: string;
  projects: CodeGenerationProject[];
  exampleProjects: CodeGenerationProject[];
  metamodels: Metamodel[];
  onProjectChange: (event: SelectChangeEvent<string>) => void;
  onNewProject: () => void;
  onAddBehaviourController: (metamodel: Metamodel) => Promise<void>;
  /** The metamodel of the model that the page was opened for. */
  modelMetamodelId?: string;
  onGenerate: () => void;
  canCreate: boolean;
  canGenerate: boolean;
  generating?: boolean;
}

/**
 * ProjectSelector displays project dropdown and action buttons
 */
export const ProjectSelector: React.FC<ProjectSelectorProps> = ({
  selectedProject,
  projects,
  exampleProjects,
  metamodels,
  onProjectChange,
  onNewProject,
  onAddBehaviourController,
  modelMetamodelId,
  onGenerate,
  canCreate,
  canGenerate,
  generating = false
}) => {
  const selectedTarget = [...projects, ...exampleProjects].find(project => project.id === selectedProject)?.targetMetamodelId;
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
      {/* Generate Code operates on the selected project, so they form one group */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
        <FormControl sx={{ minWidth: 300 }}>
          <InputLabel id="project-select-label">Generator Configuration</InputLabel>
          <Select
            labelId="project-select-label"
            value={selectedProject}
            label="Generator Configuration"
            onChange={onProjectChange}
          >
            {/* User generator configurations */}
            {projects.length > 0 && (
              <ListSubheader>Your Configurations</ListSubheader>
            )}
            {projects.map((project) => (
              <MenuItem key={project.id} value={project.id}>
                {project.name} ({metamodels.find(m => m.id === project.targetMetamodelId)?.name || 'Unknown Metamodel'})
              </MenuItem>
            ))}

            {/* Example generator configurations */}
            {exampleProjects.length > 0 && (
              <ListSubheader>Example Configurations</ListSubheader>
            )}
            {exampleProjects.map((project) => (
              <MenuItem key={project.id} value={project.id}>
                {project.name} ({metamodels.find(m => m.id === project.targetMetamodelId)?.name || 'Unknown Metamodel'})
              </MenuItem>
            ))}
          </Select>
        </FormControl>

        <Button
          variant="contained"
          color="primary"
          startIcon={generating ? <CircularProgress size={18} color="inherit" /> : <PlayArrowIcon />}
          onClick={onGenerate}
          disabled={!selectedProject || !canGenerate || generating}
        >
          {generating ? 'Generating...' : 'Generate Code'}
        </Button>
      </Box>

      {canCreate && (
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <AddBehaviourControllerButton
            metamodels={metamodels}
            preferredMetamodelId={modelMetamodelId || selectedTarget}
            onAdd={onAddBehaviourController}
          />
          <Button
            variant="outlined"
            startIcon={<AddIcon />}
            onClick={onNewProject}
          >
            New Configuration
          </Button>
        </Box>
      )}
    </Box>
  );
};
