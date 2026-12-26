import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  List,
  ListItemButton,
  ListItemText,
  MenuItem,
  Paper,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import { LibraryMetamodel, LibrarySetting, MetaEnum, Metamodel, MetamodelImport } from '../../models/types';
import { useProject } from '../../contexts/ProjectContext';
import { getLibrary, importsOf, libraryLabel, libraryUsages, listLibraries, withoutImports } from '../../services/libraries';
import { metamodelService } from '../../services/metamodel';
import { modelService } from '../../services/model';
import { SetupConfirmDialog } from '../behaviours/SetupConfirmDialog';
import { LibraryChip } from './libraryClassOptions';

interface MetamodelImportsPanelProps {
  metamodel: Metamodel;
  readOnly: boolean;
  expandedLibraries: Record<string, boolean>;
  onToggleLibrary: (library: string) => void;
  onUpdateMetamodel: (metamodel: Metamodel) => void;
}

interface SettingRow {
  key: string;
  value: string;
}

const isRulesSetting = (setting: LibrarySetting): boolean => setting.kind === 'rules';

/** The settings of an import that this panel does not edit, because another page does. */
const rulesSettingsOf = (entry: MetamodelImport | undefined): Record<string, string> => Object.fromEntries(
  ((entry && getLibrary(entry.library, entry.version)?.settings) || [])
    .filter(setting => isRulesSetting(setting) && entry!.settings?.[setting.key])
    .map(setting => [setting.key, entry!.settings![setting.key]])
);

const otherRowsOf = (entry: MetamodelImport, declared: LibrarySetting[]): SettingRow[] => (
  Object.entries(entry.settings || {})
    .filter(([key]) => !declared.some(setting => setting.key === key))
    .map(([key, value]) => ({ key, value }))
);

interface ImportCardProps {
  entry: MetamodelImport;
  library: LibraryMetamodel | undefined;
  ownEnums: MetaEnum[];
  readOnly: boolean;
  /** The page that edits the behaviour rules. */
  rulesPage: string;
  expanded: boolean;
  onToggle: () => void;
  onRemove: () => void;
  onSaveSettings: (settings: Record<string, string>) => void;
}

const ImportCard: React.FC<ImportCardProps> = ({
  entry, library, ownEnums, readOnly, rulesPage, expanded, onToggle, onRemove, onSaveSettings,
}) => {
  const label = libraryLabel(entry);
  const declared = library?.settings || [];
  const declaredValuesOf = () => Object.fromEntries(declared.filter(setting => !isRulesSetting(setting)).map(setting => [setting.key, entry.settings?.[setting.key] || '']));
  const [textValues, setTextValues] = useState<Record<string, string>>(declaredValuesOf);
  const [rows, setRows] = useState<SettingRow[]>(() => otherRowsOf(entry, declared));
  const storedSettings = JSON.stringify(entry.settings || {});

  useEffect(() => {
    setTextValues(declaredValuesOf());
    setRows(otherRowsOf(entry, declared));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedSettings]);

  const save = (declaredValues: Record<string, string>, otherRows: SettingRow[]) => {
    const settings: Record<string, string> = { ...declaredValues };
    otherRows.forEach(row => {
      if (row.key.trim() && row.value !== '') settings[row.key.trim()] = row.value;
    });
    onSaveSettings(settings);
  };

  return (
    <Paper variant="outlined" sx={{ p: 1.5, mb: 1.5 }} data-testid={`import-${entry.library}`}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
        <LibraryChip label={label} size="medium" />
        {!readOnly && (
          <Button size="small" color="error" startIcon={<DeleteIcon />} onClick={onRemove}>
            Remove import
          </Button>
        )}
      </Box>
      {library?.description && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{library.description}</Typography>
      )}
      {!library && (
        <Alert severity="warning" sx={{ mt: 1 }}>Studio does not have this library version.</Alert>
      )}

      {library && (
        <>
          <Typography variant="subtitle2" sx={{ mt: 1.5 }}>
            Library classes ({library.classes.length}), read-only
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {library.classes.map(metaClass => metaClass.name).join(', ')}
          </Typography>
          {library.enums.length > 0 && (
            <>
              <Typography variant="subtitle2" sx={{ mt: 1 }}>
                Library enumerations ({library.enums.length}), read-only
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {library.enums.map(metaEnum => metaEnum.name).join(', ')}
              </Typography>
            </>
          )}
          <FormControlLabel
            sx={{ mt: 0.5 }}
            control={<Switch size="small" checked={expanded} onChange={onToggle} />}
            label="Show all library classes on the diagram"
          />
        </>
      )}

      <Typography variant="subtitle2" sx={{ mt: 1.5, mb: 1 }}>Settings</Typography>
      {declared.map(setting => (
        isRulesSetting(setting) ? (
          <Typography key={setting.key} variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {setting.label}: you edit them on the <Link to={rulesPage}>Behaviours page</Link>.
          </Typography>
        ) : setting.kind === 'enum' ? (
          <TextField
            key={setting.key}
            select
            fullWidth
            size="small"
            sx={{ mb: 1.5 }}
            label={setting.label}
            value={ownEnums.some(metaEnum => metaEnum.id === textValues[setting.key]) ? textValues[setting.key] : ''}
            disabled={readOnly}
            helperText={ownEnums.length > 0
              ? setting.description
              : `${setting.description}. This metamodel has no enumerations yet.`}
            onChange={event => {
              const next = { ...textValues, [setting.key]: event.target.value };
              setTextValues(next);
              save(next, rows);
            }}
          >
            <MenuItem value=""><em>Not set</em></MenuItem>
            {ownEnums.map(metaEnum => (
              <MenuItem key={metaEnum.id} value={metaEnum.id}>{metaEnum.name}</MenuItem>
            ))}
          </TextField>
        ) : (
          <TextField
            key={setting.key}
            fullWidth
            size="small"
            sx={{ mb: 1.5 }}
            label={setting.label}
            value={textValues[setting.key] || ''}
            disabled={readOnly}
            helperText={setting.description}
            onChange={event => setTextValues({ ...textValues, [setting.key]: event.target.value })}
            onBlur={() => save(textValues, rows)}
          />
        )
      ))}

      {rows.map((row, index) => (
        <Box key={index} sx={{ display: 'flex', gap: 1, mb: 1, alignItems: 'center' }}>
          <TextField
            size="small"
            label="Key"
            value={row.key}
            disabled={readOnly}
            onChange={event => setRows(rows.map((candidate, at) => (at === index ? { ...candidate, key: event.target.value } : candidate)))}
            onBlur={() => save(textValues, rows)}
          />
          <TextField
            size="small"
            label="Value"
            value={row.value}
            disabled={readOnly}
            onChange={event => setRows(rows.map((candidate, at) => (at === index ? { ...candidate, value: event.target.value } : candidate)))}
            onBlur={() => save(textValues, rows)}
          />
          {!readOnly && (
            <IconButton
              size="small"
              aria-label={`Remove setting ${row.key || index + 1}`}
              onClick={() => {
                const next = rows.filter((_, at) => at !== index);
                setRows(next);
                save(textValues, next);
              }}
            >
              <DeleteIcon fontSize="small" />
            </IconButton>
          )}
        </Box>
      ))}
      {!readOnly && (
        <Button size="small" startIcon={<AddIcon />} onClick={() => setRows([...rows, { key: '', value: '' }])}>
          Add setting
        </Button>
      )}
    </Paper>
  );
};

/** The Imports section of a metamodel: the library metamodels that it imports, and their settings. */
export const MetamodelImportsPanel: React.FC<MetamodelImportsPanelProps> = ({
  metamodel, readOnly, expandedLibraries, onToggleLibrary, onUpdateMetamodel,
}) => {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<MetamodelImport | null>(null);
  const { project } = useProject();
  const imports = importsOf(metamodel);
  const ownEnums = withoutImports(metamodel).enums || [];
  const available = listLibraries().filter(library => !imports.some(entry => entry.library === library.library));

  const run = (change: () => Metamodel | undefined) => {
    try {
      const updated = change();
      setError(null);
      if (updated) onUpdateMetamodel(updated);
    } catch (changeError) {
      setError(changeError instanceof Error ? changeError.message : String(changeError));
    }
  };

  const remove = (entry: MetamodelImport) => run(() => metamodelService.removeImport(
    metamodel.id,
    entry,
    modelService.getModelsByMetamodelId(metamodel.id)
  ));

  return (
    <Box sx={{ p: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
        <Typography variant="h6">Imports</Typography>
        <Button
          size="small"
          startIcon={<AddIcon />}
          disabled={readOnly || available.length === 0}
          onClick={() => setPickerOpen(true)}
        >
          Add import
        </Button>
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        A library gives this metamodel read-only classes. Extend them or refer to them from your own classes.
      </Typography>
      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>
      )}
      {imports.length === 0 && (
        <Typography variant="body2" color="text.secondary">This metamodel imports no library.</Typography>
      )}
      {imports.map(entry => (
        <ImportCard
          key={entry.library}
          entry={entry}
          library={getLibrary(entry.library, entry.version)}
          ownEnums={ownEnums}
          readOnly={readOnly}
          expanded={Boolean(expandedLibraries[entry.library])}
          onToggle={() => onToggleLibrary(entry.library)}
          rulesPage={`/projects/${project.id}/behaviours?metamodel=${encodeURIComponent(metamodel.id)}&tab=language`}
          onRemove={() => {
            const models = modelService.getModelsByMetamodelId(metamodel.id);
            const losesRules = Object.keys(rulesSettingsOf(entry)).length > 0 && libraryUsages(metamodel, entry, models).length === 0;
            if (losesRules) setRemoving(entry);
            else remove(entry);
          }}
          onSaveSettings={settings => run(() => {
            const stored = importsOf(metamodelService.getMetamodelById(metamodel.id) || metamodel)
              .find(candidate => candidate.library === entry.library);
            return metamodelService.updateImportSettings(metamodel.id, entry.library, { ...settings, ...rulesSettingsOf(stored) });
          })}
        />
      ))}

      <SetupConfirmDialog
        open={removing !== null}
        title="Remove the import and its rules?"
        action="Remove import"
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) remove(removing);
          setRemoving(null);
        }}
      >
        <Typography>
          This import holds the behaviour rules of the language. If you remove it, the rules are lost.
        </Typography>
      </SetupConfirmDialog>

      <Dialog open={pickerOpen} onClose={() => setPickerOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Add import</DialogTitle>
        <DialogContent>
          <List>
            {available.map(library => (
              <ListItemButton
                key={`${library.library}-${library.version}`}
                onClick={() => {
                  setPickerOpen(false);
                  run(() => metamodelService.addImport(metamodel.id, library));
                }}
              >
                <ListItemText primary={libraryLabel(library)} secondary={library.description} />
              </ListItemButton>
            ))}
          </List>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPickerOpen(false)}>Cancel</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default MetamodelImportsPanel;
