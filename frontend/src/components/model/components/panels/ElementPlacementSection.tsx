import React from 'react';
import { Box, Typography } from '@mui/material';
import { ElementPlacement, Metamodel, ModelElement } from '../../../../models/types';
import { elementPlacement, isPlaced, PLACEMENT_FIELDS, PLACEMENT_LABELS, resolvePlacement } from '../../../../services/spatial';

const FIELD_VALUES: Record<string, (placement: ElementPlacement) => number | undefined> = {
  X: placement => placement.position?.x,
  Y: placement => placement.position?.y,
  Z: placement => placement.position?.z,
  RZ: placement => placement.rotationZ,
  Length: placement => placement.size?.extentXMm,
  Width: placement => placement.size?.extentYMm,
  Height: placement => placement.size?.extentZMm,
};

const formatValue = (value: number, unit: 'mm' | 'degrees'): string => (unit === 'mm' ? `${value} mm` : `${value}°`);

interface ElementPlacementSectionProps {
  element: ModelElement;
  metamodel: Metamodel;
}

/** Shows the placement of an element of a placed class. It does not let the user change it. */
const ElementPlacementSection: React.FC<ElementPlacementSectionProps> = ({ element, metamodel }) => {
  const kind = resolvePlacement(metamodel, element.modelElementId);
  if (!isPlaced(kind)) return null;
  const placement = elementPlacement(element, kind);

  return (
    <Box data-testid="element-placement-section">
      <Typography variant="subtitle2" gutterBottom>
        Placement ({PLACEMENT_LABELS[kind]})
      </Typography>
      <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 2, rowGap: 0.5, m: 0 }}>
        {PLACEMENT_FIELDS[kind].map(field => {
          const value = FIELD_VALUES[field.templateName]?.(placement);
          return (
            <React.Fragment key={field.templateName}>
              <Typography component="dt" variant="body2" color="text.secondary">{field.label}</Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0 }}>
                {value === undefined ? 'Not set' : formatValue(value, field.unit)}
              </Typography>
            </React.Fragment>
          );
        })}
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
        Change the placement in a 3D view or on a floor plan.
      </Typography>
    </Box>
  );
};

export default ElementPlacementSection;
