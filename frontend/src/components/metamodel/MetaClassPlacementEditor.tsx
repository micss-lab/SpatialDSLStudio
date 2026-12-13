import React, { useState } from 'react';
import {
  Alert,
  Box,
  Chip,
  FormControl,
  FormHelperText,
  InputLabel,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Select,
  Typography,
} from '@mui/material';
import { MetaClass, MetaClassPlacement, Metamodel } from '../../models/types';
import {
  METACLASS_PLACEMENTS,
  PLACEMENT_FIELDS,
  PLACEMENT_LABELS,
  isMetaClassPlacement,
  resolvePlacement,
  validateSpatialRules,
} from '../../services/spatial';

interface MetaClassPlacementEditorProps {
  metamodel: Metamodel;
  metaClass: MetaClass;
  readOnly: boolean;
  onChange: (placement: MetaClassPlacement) => void;
}

/** The Placement setting of a class, and the built-in fields that it gives the class. */
export const MetaClassPlacementEditor: React.FC<MetaClassPlacementEditorProps> = ({
  metamodel,
  metaClass,
  readOnly,
  onChange,
}) => {
  const [error, setError] = useState('');
  const placement = resolvePlacement(metamodel, metaClass.id);
  const inherited = !isMetaClassPlacement(metaClass.placement) && placement !== 'none';
  const fields = PLACEMENT_FIELDS[placement];

  const choose = (next: MetaClassPlacement) => {
    const rules = metamodel.spatialRules || [];
    const classes = metamodel.classes.map(cls => (cls.id === metaClass.id ? { ...cls, placement: next } : cls));
    const before = new Set(validateSpatialRules(rules, metamodel));
    const added = validateSpatialRules(rules, { classes }).filter(message => !before.has(message));
    if (added.length > 0) {
      setError(`Change or delete the spatial rules that need this class first: ${added[0]}`);
      return;
    }
    setError('');
    onChange(next);
  };

  return (
    <Box sx={{ mb: 2 }} data-testid="metaclass-placement-editor">
      <Typography variant="subtitle1" sx={{ mb: 1 }}>Placement</Typography>
      <FormControl fullWidth size="small">
        <InputLabel id="metaclass-placement-label">Placement</InputLabel>
        <Select
          labelId="metaclass-placement-label"
          label="Placement"
          value={placement}
          disabled={readOnly}
          onChange={event => choose(event.target.value as MetaClassPlacement)}
        >
          {METACLASS_PLACEMENTS.map(option => (
            <MenuItem key={option} value={option}>{PLACEMENT_LABELS[option]}</MenuItem>
          ))}
        </Select>
        <FormHelperText>
          {inherited ? 'Inherited from a supertype. ' : ''}
          {placement === 'none'
            ? 'Elements of this class have no place in the world. They show only in 2D mode.'
            : `Elements of this class have a ${PLACEMENT_LABELS[placement]} place in the world, in millimetres and degrees.`}
        </FormHelperText>
      </FormControl>
      {error && <Alert severity="error" sx={{ mt: 1 }} onClose={() => setError('')}>{error}</Alert>}
      {fields.length > 0 && (
        <List dense disablePadding sx={{ mt: 1 }} aria-label="Built-in placement fields">
          {fields.map(field => (
            <ListItem key={field.templateName} disableGutters secondaryAction={<Chip label="built in" size="small" />}>
              <ListItemText
                primary={`${field.label} (${field.unit})`}
                secondary={`Template name: ${field.templateName}`}
              />
            </ListItem>
          ))}
        </List>
      )}
    </Box>
  );
};

export default MetaClassPlacementEditor;
