import React from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';

interface SetupConfirmDialogProps {
  open: boolean;
  title: string;
  /** The label of the button that goes on. */
  action: string;
  onCancel: () => void;
  onConfirm: () => void;
  children: React.ReactNode;
}

/** Asks before something goes away for good. */
export const SetupConfirmDialog: React.FC<SetupConfirmDialogProps> = ({ open, title, action, onCancel, onConfirm, children }) => (
  <Dialog open={open} onClose={onCancel} fullWidth maxWidth="xs" aria-labelledby="setup-confirm-title">
    <DialogTitle id="setup-confirm-title">{title}</DialogTitle>
    <DialogContent>{children}</DialogContent>
    <DialogActions>
      <Button onClick={onCancel}>Cancel</Button>
      <Button color="error" onClick={onConfirm}>{action}</Button>
    </DialogActions>
  </Dialog>
);
