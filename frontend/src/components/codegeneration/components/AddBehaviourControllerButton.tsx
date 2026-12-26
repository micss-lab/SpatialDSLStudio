/**
 * AddBehaviourControllerButton - Adds the ready behaviour controller project for a metamodel with behaviours
 */

import React from 'react';
import { Button, ListItemText, Menu, MenuItem, Tooltip } from '@mui/material';
import AccountTreeIcon from '@mui/icons-material/AccountTree';
import { Metamodel } from '../../../models/types';
import { hasBehaviours } from '../../../services/codegeneration/behaviour-controller.service';

interface AddBehaviourControllerButtonProps {
  metamodels: Metamodel[];
  /** The metamodel of the selected configuration or model, listed first. */
  preferredMetamodelId?: string;
  onAdd: (metamodel: Metamodel) => void;
}

const NO_BEHAVIOURS = 'No behaviours yet. Set them up on the Behaviours page.';

export const AddBehaviourControllerButton: React.FC<AddBehaviourControllerButtonProps> = ({ metamodels, preferredMetamodelId, onAdd }) => {
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
  const choices = React.useMemo(() => {
    const rank = ({ metamodel, usable }: { metamodel: Metamodel; usable: boolean }) => (
      (metamodel.id === preferredMetamodelId ? 0 : 1) + (usable ? 0 : 2)
    );
    return metamodels.map(metamodel => ({ metamodel, usable: hasBehaviours(metamodel) })).sort((a, b) => rank(a) - rank(b));
  }, [metamodels, preferredMetamodelId]);
  const usable = choices.filter(choice => choice.usable);

  return (
    <>
      <Tooltip title={usable.length === 0
        ? 'No metamodel has behaviours. Set them up on the Behaviours page.'
        : 'Adds a ready Python program that runs the state machines and Petri nets of a model. You add the code for your devices.'}
      >
        <span>
          <Button
            variant="outlined"
            startIcon={<AccountTreeIcon />}
            disabled={usable.length === 0}
            onClick={event => {
              if (choices.length === 1) onAdd(choices[0].metamodel);
              else setAnchor(event.currentTarget);
            }}
          >
            Add behaviour controller
          </Button>
        </span>
      </Tooltip>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)}>
        {choices.map(choice => (
          <MenuItem
            key={choice.metamodel.id}
            disabled={!choice.usable}
            onClick={() => {
              setAnchor(null);
              onAdd(choice.metamodel);
            }}
          >
            <ListItemText primary={`For ${choice.metamodel.name}`} secondary={choice.usable ? undefined : NO_BEHAVIOURS} />
          </MenuItem>
        ))}
      </Menu>
    </>
  );
};
