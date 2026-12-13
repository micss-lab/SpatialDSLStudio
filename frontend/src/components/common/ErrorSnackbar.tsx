import React, { useEffect, useState } from 'react';
import { Alert, Portal, Snackbar } from '@mui/material';
import { subscribeToErrors } from '../../services/common/error-notification.service';

export function ErrorSnackbar() {
  const [messages, setMessages] = useState<string[]>([]);

  useEffect(() => subscribeToErrors(message => {
    setMessages(queue => queue.includes(message) ? queue : [...queue, message]);
  }), []);

  const message = messages[0];
  if (!message) return null;

  const dismiss = () => setMessages(queue => queue.slice(1));

  return (
    <Portal>
      <Snackbar
        key={message}
        open
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        autoHideDuration={8000}
        onClose={(_, reason) => { if (reason !== 'clickaway') dismiss(); }}
      >
        <Alert severity="error" variant="filled" onClose={dismiss} sx={{ maxWidth: 480, overflowWrap: 'anywhere' }}>
          {message}
        </Alert>
      </Snackbar>
    </Portal>
  );
}
