import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert, Badge, Button, IconButton, List, ListItem, ListItemButton, ListItemText, Popover, Snackbar, Tooltip, Typography,
} from '@mui/material';
import NotificationsIcon from '@mui/icons-material/Notifications';
import { notificationService, UserNotification } from '../../services/notification.service';

const POLL_MS = 30_000;

/** The messages for the user. A new message also shows for some seconds in the corner. */
export const NotificationBell: React.FC = () => {
  const [items, setItems] = useState<UserNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [toast, setToast] = useState<UserNotification | null>(null);
  const known = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    try {
      const answer = await notificationService.list();
      const fresh = known.current ? answer.items.find(item => !item.readAt && !known.current!.has(item.id)) : undefined;
      known.current = new Set(answer.items.map(item => item.id));
      setItems(answer.items);
      setUnread(answer.unread);
      if (fresh) setToast(fresh);
    } catch {
      // The next poll asks again. A lost connection shows its own message where the user works.
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const open = (event: React.MouseEvent<HTMLElement>) => {
    setAnchor(event.currentTarget);
    setToast(null);
    if (unread === 0) return;
    setUnread(0);
    notificationService.markAllRead().catch(() => undefined);
  };

  const text = (item: UserNotification) => (
    <ListItemText primary={item.title} secondary={`${item.message} ${new Date(item.createdAt).toLocaleString()}`}
      primaryTypographyProps={{ fontWeight: item.readAt ? 400 : 600, color: item.severity === 'error' ? 'error' : undefined }} />
  );

  return (
    <>
      <Tooltip title="Notifications" placement="right">
        <IconButton size="small" onClick={open} aria-label={unread > 0 ? `Notifications: ${unread} new` : 'Notifications'}>
          <Badge badgeContent={unread} color="error"><NotificationsIcon /></Badge>
        </IconButton>
      </Tooltip>
      <Popover open={anchor !== null} anchorEl={anchor} onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }} transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
        {items.length === 0 ? <Typography sx={{ p: 2 }} color="text.secondary">You have no notifications.</Typography> : (
          <List aria-label="Notifications" sx={{ width: 380, maxWidth: '90vw', maxHeight: 420, overflowY: 'auto' }}>
            {items.map(item => (
              <ListItem key={item.id} disablePadding={Boolean(item.link)}>
                {item.link
                  ? <ListItemButton component={Link} to={item.link} onClick={() => setAnchor(null)}>{text(item)}</ListItemButton>
                  : text(item)}
              </ListItem>
            ))}
          </List>
        )}
      </Popover>
      <Snackbar open={toast !== null} autoHideDuration={10_000} onClose={(_event, reason) => { if (reason !== 'clickaway') setToast(null); }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}>
        <Alert severity={toast?.severity ?? 'info'} onClose={() => setToast(null)}
          action={toast?.link && <Button color="inherit" size="small" component={Link} to={toast.link} onClick={() => setToast(null)}>Open</Button>}>
          {toast?.title}
        </Alert>
      </Snackbar>
    </>
  );
};
