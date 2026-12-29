import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  CardActions,
  CardContent,
  Chip,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  FormControlLabel,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import { ProjectArtifactCounts, StudioProject } from '../../models/project.types';
import { projectService } from '../../services/project.service';
import { LAST_PROJECT_KEY } from '../../contexts/ProjectContext';
import { useAuth } from '../../contexts/AuthContext';

const roleLabel = (project: StudioProject) => project.isPlatformAdmin
  ? 'Platform Admin'
  : project.role === 'DSL_DESIGNER'
    ? 'DSL Designer'
    : project.role.charAt(0) + project.role.slice(1).toLowerCase();

/**
 * The first four are always shown so cards stay the same height and are easy to
 * compare. The rest only earn a slot when the project actually uses them.
 */
const countedArtifacts = (counts: ProjectArtifactCounts) => {
  const primary = [
    { label: 'Metamodels', value: counts.metamodels },
    { label: 'Models', value: counts.models },
    { label: 'Viewpoints', value: counts.viewpoints },
    { label: 'Views', value: counts.views },
  ];
  const secondary = [
    { label: 'Transformations', value: counts.transformations },
    { label: 'Generators', value: counts.generatorConfigurations },
    { label: 'Tests', value: counts.tests },
    { label: 'Files', value: counts.files },
  ].filter(item => item.value > 0);
  return [...primary, ...secondary];
};

const ArtifactCounts: React.FC<{ counts: ProjectArtifactCounts }> = ({ counts }) => (
  <Box
    sx={{
      mt: 2,
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))',
      gap: 1,
    }}
  >
    {countedArtifacts(counts).map(item => (
      <Box
        key={item.label}
        sx={{
          px: 1,
          py: 0.75,
          borderRadius: 1,
          bgcolor: 'action.hover',
          textAlign: 'center',
        }}
      >
        <Typography variant="h6" lineHeight={1.2} color={item.value > 0 ? 'text.primary' : 'text.disabled'}>
          {item.value}
        </Typography>
        <Typography variant="caption" color="text.secondary">{item.label}</Typography>
      </Box>
    ))}
  </Box>
);

export const ProjectPickerPage: React.FC = () => {
  const navigate = useNavigate();
  const { isAdmin, logout } = useAuth();
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);
  const [includeSmartWarehouse, setIncludeSmartWarehouse] = useState(false);
  const [includeSmartHome, setIncludeSmartHome] = useState(false);
  const [includeActivity, setIncludeActivity] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    projectService.list(showArchived)
      .then(items => { if (active) setProjects(items); })
      .catch(loadError => { if (active) setError(loadError?.message || 'Unable to load projects'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [showArchived]);

  const openProject = (projectId: string) => {
    localStorage.setItem(LAST_PROJECT_KEY, projectId);
    navigate(`/projects/${projectId}`);
  };

  const createProject = async () => {
    if (!name.trim()) return;
    let projectCreated = false;
    try {
      setCreating(true);
      setError(null);
      const project = await projectService.create({ name: name.trim(), description: description.trim() || undefined });
      projectCreated = true;
      if (includeSmartWarehouse || includeSmartHome || includeActivity) {
        const { smartWarehouseProjectImportService } = await import(
          '../../services/smart-warehouse-project-import.service'
        );
        if (includeSmartWarehouse) await smartWarehouseProjectImportService.importInto(project.id);
        if (includeSmartHome) await smartWarehouseProjectImportService.importSmartHomeInto(project.id);
        if (includeActivity) await smartWarehouseProjectImportService.importActivityInto(project.id);
      }
      setDialogOpen(false);
      openProject(project.id);
    } catch (createError: any) {
      setError(projectCreated
        ? `The project was created, but the starter could not be imported: ${createError?.message || 'unknown error'}`
        : createError?.message || 'Unable to create project');
    } finally {
      setCreating(false);
    }
  };

  const restoreProject = async (project: StudioProject) => {
    try {
      setError(null);
      const restored = await projectService.restore(project.id);
      setProjects(current => current.map(item => item.id === restored.id ? restored : item));
    } catch (restoreError: any) {
      setError(restoreError?.message || 'Unable to restore project');
    }
  };

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default', py: 6 }}>
      <Container maxWidth="xl">
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2} mb={4}>
          <Box>
            <Typography variant="h4" gutterBottom>Projects</Typography>
            <Typography color="text.secondary">
              Open one workspace to load only its metamodels, models, viewpoints, views, and automation.
            </Typography>
          </Box>
          <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
            <FormControlLabel
              control={<Switch checked={showArchived} onChange={event => setShowArchived(event.target.checked)} />}
              label="Show archived"
            />
            {isAdmin && <Button variant="outlined" onClick={() => navigate('/admin')}>Admin</Button>}
            <Button variant="text" onClick={logout}>Logout</Button>
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setDialogOpen(true)}>
              New project
            </Button>
          </Stack>
        </Stack>

        {error && <Alert severity="error" sx={{ mb: 3 }}>{error}</Alert>}

        {loading ? (
          <Box display="flex" justifyContent="center" py={8}><CircularProgress /></Box>
        ) : projects.length === 0 ? (
          <Card variant="outlined" sx={{ textAlign: 'center', py: 7 }}>
            <CardContent>
              <FolderOpenIcon color="primary" sx={{ fontSize: 48, mb: 1 }} />
              <Typography variant="h6">Create your first project</Typography>
              <Typography color="text.secondary" mb={3}>
                A project keeps one related artifact graph and its members together.
              </Typography>
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setDialogOpen(true)}>
                New project
              </Button>
            </CardContent>
          </Card>
        ) : (
          <Grid container spacing={2}>
            {projects.map(project => (
              <Grid size={{ xs: 12, md: 6, xl: 4 }} key={project.id}>
                <Card variant="outlined" sx={{ height: '100%' }}>
                  {/* Cards in a row stretch to a common height, so content has
                      to be pinned to the top; otherwise a short description
                      leaves the title floating in the middle of the card. */}
                  <CardActionArea
                    onClick={() => openProject(project.id)}
                    sx={{ height: '100%', alignItems: 'stretch', justifyContent: 'flex-start' }}
                  >
                    <CardContent sx={{ p: 3 }}>
                      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1}>
                        <Typography variant="h6">{project.name}</Typography>
                        <Stack direction="row" gap={0.5} flexShrink={0}>
                          {project.status === 'ARCHIVED' && <Chip size="small" color="default" label="Archived" />}
                          <Chip size="small" label={roleLabel(project)} />
                        </Stack>
                      </Stack>
                      <Typography color="text.secondary" sx={{ mt: 1, minHeight: 48 }}>
                        {project.description || 'No project description'}
                      </Typography>
                      {project.artifactCounts && <ArtifactCounts counts={project.artifactCounts} />}
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
                        {project.memberCount} member{project.memberCount === 1 ? '' : 's'} · Updated {new Date(project.updatedAt).toLocaleDateString()}
                      </Typography>
                    </CardContent>
                  </CardActionArea>
                  {project.status === 'ARCHIVED' && project.capabilities.includes('project.archive') && (
                    <CardActions>
                      <Button size="small" onClick={() => restoreProject(project)}>Restore project</Button>
                    </CardActions>
                  )}
                </Card>
              </Grid>
            ))}
          </Grid>
        )}
      </Container>

      <Dialog open={dialogOpen} onClose={() => !creating && setDialogOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Create project</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            required
            margin="normal"
            label="Project name"
            value={name}
            onChange={event => setName(event.target.value)}
          />
          <TextField
            fullWidth
            multiline
            minRows={3}
            margin="normal"
            label="Description"
            value={description}
            onChange={event => setDescription(event.target.value)}
          />
          <FormControlLabel
            control={(
              <Switch
                checked={includeSmartWarehouse}
                onChange={event => setIncludeSmartWarehouse(event.target.checked)}
              />
            )}
            label="Include Smart Warehouse starter"
          />
          <Typography variant="caption" color="text.secondary" display="block">
            Imports the metamodel, model, viewpoints, saved views, and both Visual Components and Omniverse generator configurations into this project.
          </Typography>
          <FormControlLabel
            control={(
              <Switch
                checked={includeSmartHome}
                onChange={event => setIncludeSmartHome(event.target.checked)}
              />
            )}
            label="Include Smart Home starter"
          />
          <Typography variant="caption" color="text.secondary" display="block">
            Imports a smart home language with spatial rules and behaviours, a five-room home with 13 devices, floor-plan, 3D and behaviour views, a device configuration generator, and a pretend home in Python that tests the behaviours.
          </Typography>
          <FormControlLabel
            control={(
              <Switch
                checked={includeActivity}
                onChange={event => setIncludeActivity(event.target.checked)}
              />
            )}
            label="Include UML Activity starter"
          />
          <Typography variant="caption" color="text.secondary" display="block">
            Imports the UML activity-diagram language, an order-processing model, and its two saved activity views.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)} disabled={creating}>Cancel</Button>
          <Button variant="contained" onClick={createProject} disabled={creating || !name.trim()}>
            {creating ? 'Creating…' : 'Create and open'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
