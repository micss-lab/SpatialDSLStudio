import React, { useState } from 'react';
import { Box, Button, Checkbox, FormControlLabel, FormGroup, IconButton, TextField, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { CodeGenerationPackedFormat } from '../../../models/types';
import { TEMPLATE_SETTING_NAME } from '../../../services/codegeneration/codegen-project-crud.service';
import { ProjectTemplate } from '../types';

const PACKED_OPTIONS: Array<{ format: CodeGenerationPackedFormat; label: string }> = [
  { format: 'usdz', label: 'Also write a .usdz (AR on iPhone and iPad)' },
  { format: 'glb', label: 'Also write a .glb (AR on Android, web viewers)' },
];

interface TemplateOutputOptionsProps {
  template: ProjectTemplate;
  onChange: (updates: Partial<ProjectTemplate>) => void;
}

/** Edits a template's settings and the packed files written from its output. */
export const TemplateOutputOptions: React.FC<TemplateOutputOptionsProps> = ({ template, onChange }) => {
  const [rows, setRows] = useState<Array<[string, string]>>(() => Object.entries(template.settings || {}));
  const packages = template.packages || [];

  const updateRows = (next: Array<[string, string]>) => {
    setRows(next);
    const valid = next.filter(([name]) => TEMPLATE_SETTING_NAME.test(name));
    onChange({ settings: valid.length > 0 ? Object.fromEntries(valid) : undefined });
  };

  const nameError = (name: string, index: number): string | undefined => {
    if (!TEMPLATE_SETTING_NAME.test(name)) return 'Letters, digits and _ only, not starting with a digit';
    if (rows.findIndex(([other]) => other === name) !== index) return 'This name is already used';
    return undefined;
  };

  const togglePackage = (format: CodeGenerationPackedFormat, checked: boolean) => {
    const next = PACKED_OPTIONS.map(option => option.format)
      .filter(candidate => (candidate === format ? checked : packages.includes(candidate)));
    onChange({ packages: next.length > 0 ? next : undefined });
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, gap: 3 }}>
      <Box sx={{ flex: 1 }}>
        <Typography variant="subtitle2">Settings</Typography>
        <Typography variant="caption" color="textSecondary" component="div" sx={{ mb: 1 }}>
          Values the template reads as &#123;&#123;settings.name&#125;&#125;.
        </Typography>
        {rows.map(([name, value], index) => (
          <Box key={index} sx={{ display: 'flex', gap: 1, mb: 1, alignItems: 'flex-start' }}>
            <TextField
              size="small"
              label="Name"
              value={name}
              error={!!nameError(name, index)}
              helperText={nameError(name, index)}
              onChange={event => updateRows(rows.map((row, at) => (at === index ? [event.target.value, row[1]] : row)))}
            />
            <TextField
              size="small"
              label="Value"
              value={value}
              onChange={event => updateRows(rows.map((row, at) => (at === index ? [row[0], event.target.value] : row)))}
            />
            <IconButton aria-label={`Remove setting ${name}`} onClick={() => updateRows(rows.filter((_, at) => at !== index))}>
              <DeleteOutlineIcon />
            </IconButton>
          </Box>
        ))}
        <Button size="small" startIcon={<AddIcon />} onClick={() => setRows([...rows, ['', '']])}>
          Add setting
        </Button>
      </Box>
      <Box sx={{ flex: 1 }}>
        <Typography variant="subtitle2">Packed files</Typography>
        <Typography variant="caption" color="textSecondary" component="div">
          Packs this template's .usda output with every file it refers to, including Studio's 3D models.
        </Typography>
        <FormGroup>
          {PACKED_OPTIONS.map(option => (
            <FormControlLabel
              key={option.format}
              label={option.label}
              control={(
                <Checkbox
                  checked={packages.includes(option.format)}
                  onChange={event => togglePackage(option.format, event.target.checked)}
                />
              )}
            />
          ))}
        </FormGroup>
      </Box>
    </Box>
  );
};
