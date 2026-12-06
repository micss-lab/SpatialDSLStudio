/**
 * ProjectsTab - Lists the user's and the example code generation projects
 */

import React from 'react';
import {
  Box,
  Typography,
  List,
  ListItem,
  ListItemText,
  IconButton,
  Button,
  Tooltip
} from '@mui/material';
import VisibilityIcon from '@mui/icons-material/Visibility';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import ShareIcon from '@mui/icons-material/Share';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import { CodeGenerationProject } from '../../../models/types';
import { metamodelService } from '../../../services/metamodel';
import { getParentGroupSurfaceColor, groupByParent } from '../../../services/common/grouping.service';

interface ProjectsTabProps {
  projects: CodeGenerationProject[];
  exampleProjects: CodeGenerationProject[];
  onView: (project: CodeGenerationProject) => void;
  onEdit: (project: CodeGenerationProject) => void;
  onDelete: (projectId: string) => void;
  onShare: (project: CodeGenerationProject) => void;
  onNewProject: () => void;
  onImportProject: (file: File) => void;
  canCreate: boolean;
  canDelete: boolean;
  canShare: boolean;
}

/**
 * ProjectsTab lists projects with view, edit, delete and share actions; example projects can only be viewed
 */
export const ProjectsTab: React.FC<ProjectsTabProps> = ({
  projects,
  exampleProjects,
  onView,
  onEdit,
  onDelete,
  onShare,
  onNewProject,
  onImportProject,
  canCreate,
  canDelete,
  canShare
}) => {
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const getMetamodelName = (metamodelId: string): string => (
    metamodelService.getMetamodelById(metamodelId)?.name || 'Unknown'
  );

  const renderGroups = (list: CodeGenerationProject[], editable: boolean) => groupByParent(
    list,
    project => project.targetMetamodelId,
    parentId => getMetamodelName(parentId)
  ).map(group => (
    <Box key={group.parentId} sx={{ mb: 1.5 }}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          px: 1,
          py: 0.75,
          mb: 0.5,
          borderRadius: 1,
          bgcolor: getParentGroupSurfaceColor(group.parentId),
        }}
      >
        <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: group.color, flexShrink: 0 }} />
        <Typography variant="caption" sx={{ fontWeight: 600 }}>{group.parentName}</Typography>
        <Typography variant="caption" color="text.secondary">
          {group.items.length}
        </Typography>
      </Box>
      {group.items.map(project => (
        <ListItem
          key={project.id}
          secondaryAction={
            <Box>
              <Tooltip title="View templates">
                <IconButton edge="end" aria-label={`View templates of ${project.name}`} onClick={() => onView(project)}>
                  <VisibilityIcon />
                </IconButton>
              </Tooltip>
              {editable && (
                <IconButton edge="end" aria-label={`Edit ${project.name}`} onClick={() => onEdit(project)}>
                  <EditIcon />
                </IconButton>
              )}
              {editable && canShare && (
                <IconButton edge="end" onClick={() => onShare(project)}>
                  <ShareIcon />
                </IconButton>
              )}
              {editable && canDelete && (
                <IconButton edge="end" onClick={() => onDelete(project.id)}>
                  <DeleteIcon />
                </IconButton>
              )}
            </Box>
          }
          sx={{ borderLeft: '4px solid', borderLeftColor: group.color }}
        >
          <ListItemText
            primary={project.name}
            secondary={`Templates: ${project.templates.length} | Target Metamodel: ${group.parentName}`}
          />
        </ListItem>
      ))}
    </Box>
  ));

  return (
    <>
      <Typography variant="h6" gutterBottom>Generator Configurations</Typography>
      <List>
        {renderGroups(projects, true)}
        
        {projects.length === 0 && (
          <Typography variant="body2" color="textSecondary" align="center" sx={{ py: 2 }}>
            No generator configurations defined yet. Create one to generate code.
          </Typography>
        )}
      </List>

      {exampleProjects.length > 0 && (
        <>
          <Typography variant="h6" gutterBottom sx={{ mt: 2 }}>Example Configurations</Typography>
          <List>{renderGroups(exampleProjects, false)}</List>
        </>
      )}
      
      {canCreate && (
        <Box sx={{ mt: 2, display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) {
                onImportProject(file);
              }
            }}
          />
          <Button
            variant="outlined"
            startIcon={<UploadFileIcon />}
            onClick={() => fileInputRef.current?.click()}
          >
            Import Configuration
          </Button>
          <Button
            variant="outlined"
            startIcon={<AddIcon />}
            onClick={onNewProject}
          >
            New Configuration
          </Button>
        </Box>
      )}
    </>
  );
};
