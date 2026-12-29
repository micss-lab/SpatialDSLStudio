/**
 * OwnFilesTab - The files that the user adds to a generator configuration.
 * Studio copies them as they are beside the generated files.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, List, ListItemButton, ListItemText, Stack, TextField, Typography,
} from '@mui/material';
import CodeMirror from '@uiw/react-codemirror';
import { EditorView } from '@codemirror/view';
import { javascript } from '@codemirror/lang-javascript';
import { okaidia } from '@uiw/codemirror-theme-okaidia';
import { OwnFile, ownPathProblem, pathClash } from '../../../services/codegeneration/own-files';
import { readOwnFiles } from '../../../services/codegeneration/own-file-upload';

const SAVE_DELAY_MS = 800;

interface OwnFilesTabProps {
  configurationName: string;
  files: OwnFile[];
  canEdit: boolean;
  /** The next generation uses the files at once. Throws an error for the user when it cannot keep them. */
  onChange: (files: OwnFile[]) => void;
  /** Stores the files. Rejects when that fails. */
  onSave: () => Promise<void>;
}

const words = (error: unknown): string => (error instanceof Error && error.message ? error.message : 'Studio could not do this.');
const byPath = (a: OwnFile, b: OwnFile) => a.path.localeCompare(b.path);
const editorExtensions = [javascript(), okaidia, EditorView.lineWrapping];

/** CodeMirror puts a changed `value` over its text. While the user types fast, that value is an older text, so only the first one counts. */
const FileEditor: React.FC<{ file: OwnFile; canEdit: boolean; onChange: (content: string) => void }> = ({ file, canEdit, onChange }) => {
  const [start] = useState(file.content);
  return (
    <CodeMirror value={start} theme="dark" editable={canEdit} extensions={editorExtensions} aria-label={file.path} onChange={onChange} />
  );
};

interface NameDialogProps {
  title: string;
  action: string;
  start: string;
  others: string[];
  onDone: (path: string) => void;
  onClose: () => void;
}

const NameDialog: React.FC<NameDialogProps> = ({ title, action, start, others, onDone, onClose }) => {
  const [path, setPath] = useState(start);
  const other = pathClash(path, others);
  const problem = ownPathProblem(path) || (other && `There is already a file "${other}".`);
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <Box component="form" onSubmit={(event: React.FormEvent) => { event.preventDefault(); if (!problem) onDone(path); }}>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <TextField autoFocus fullWidth margin="dense" label="File name" value={path} error={path !== '' && Boolean(problem)}
            helperText={(path !== '' && problem) || 'For example brain.py, or lib/brain.py for a file in a folder.'}
            onChange={event => setPath(event.target.value)} />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={Boolean(problem)}>{action}</Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
};

export const OwnFilesTab: React.FC<OwnFilesTabProps> = ({ configurationName, files, canEdit, onChange, onSave }) => {
  const [selectedPath, setSelectedPath] = useState(files[0]?.path);
  const [naming, setNaming] = useState<'new' | 'rename' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [status, setStatus] = useState<'' | 'Saving…' | 'Saved'>('');
  const [uploads, setUploads] = useState(0);
  const picker = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const save = useRef(onSave);
  save.current = onSave;
  const selected = files.find(file => file.path === selectedPath) || files[0];

  // Leaving the tab must not lose the last words that the user typed.
  useEffect(() => () => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    save.current().catch(() => undefined);
  }, []);

  const change = useCallback((next: OwnFile[], select?: string): boolean => {
    setError('');
    setNotice('');
    try {
      onChange([...next].sort(byPath));
    } catch (reason) {
      setError(words(reason));
      return false;
    }
    if (select !== undefined) setSelectedPath(select);
    setStatus('Saving…');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = undefined;
      save.current().then(() => { if (!timer.current) setStatus('Saved'); }).catch(reason => {
        setStatus('');
        setError(`Studio did not save your files: ${words(reason)}`);
      });
    }, SAVE_DELAY_MS);
    return true;
  }, [onChange]);

  const upload = async (chosen: File[]) => {
    try {
      const { files: read, notText } = await readOwnFiles(chosen);
      const replaced = files.filter(file => read.some(other => other.path === file.path));
      if (replaced.length > 0 && !window.confirm(`Replace ${replaced.map(file => file.path).join(', ')}?`)) return;
      const added = read.length === 0
        || change([...files.filter(file => !replaced.includes(file)), ...read], read[0].path);
      if (added) setUploads(count => count + 1);
      if (added && notText.length > 0) setNotice(`Studio takes only text files, so it left out: ${notText.join(', ')}.`);
    } catch (reason) {
      setError(words(reason));
    }
  };

  const remove = () => {
    if (window.confirm(`Delete ${selected.path}?`)) change(files.filter(file => file !== selected));
  };

  const nameDone = (path: string) => {
    const changed = naming === 'new'
      ? change([...files, { path, content: '' }], path)
      : change(files.map(file => (file === selected ? { ...file, path } : file)), path);
    if (changed) setNaming(null);
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', gap: 1 }}>
      <Box>
        <Typography variant="h6">My files in {configurationName}</Typography>
        <Typography variant="body2">
          Put your own code here. Studio adds these files, as they are, to each generation, each download and each run on Kaggle.
          A new generation does not change them.
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Everyone in this project can read them. Do not put a password or a key in them.
        </Typography>
      </Box>
      {canEdit && (
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
          <Button variant="outlined" onClick={() => picker.current?.click()}>Upload files or a ZIP</Button>
          <Button onClick={() => setNaming('new')}>New file</Button>
          {selected && <Button onClick={() => setNaming('rename')}>Rename</Button>}
          {selected && <Button color="error" onClick={remove}>Delete</Button>}
          <Typography variant="body2" color="text.secondary" role="status">{status}</Typography>
          <input ref={picker} hidden type="file" multiple aria-label="Choose your files" onChange={event => {
            const chosen = Array.from(event.target.files || []);
            event.target.value = '';
            if (chosen.length > 0) void upload(chosen);
          }} />
        </Stack>
      )}
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      {notice && <Alert severity="info" onClose={() => setNotice('')}>{notice}</Alert>}
      {selected ? (
        <Box sx={{ display: 'flex', flex: 1, minHeight: 320, gap: 2 }}>
          <List dense sx={{ width: 280, flexShrink: 0, borderRight: 1, borderColor: 'divider', overflowY: 'auto' }} aria-label="My files">
            {files.map(file => (
              <ListItemButton key={file.path} selected={file === selected} onClick={() => setSelectedPath(file.path)}>
                <ListItemText primary={file.path} primaryTypographyProps={{ sx: { fontFamily: 'monospace', overflowWrap: 'anywhere' } }} />
              </ListItemButton>
            ))}
          </List>
          <Box sx={{ flex: 1, minWidth: 0, overflow: 'auto', bgcolor: '#1e1e1e', borderRadius: 1 }}>
            <FileEditor key={`${uploads} ${selected.path}`} file={selected} canEdit={canEdit}
              onChange={content => { change(files.map(file => (file === selected ? { ...file, content } : file))); }} />
          </Box>
        </Box>
      ) : (
        <Typography variant="body2" color="text.secondary">This configuration has no files of your own.</Typography>
      )}
      {naming && (
        <NameDialog title={naming === 'new' ? 'New file' : `Rename ${selected.path}`} action={naming === 'new' ? 'Create' : 'Rename'}
          start={naming === 'new' ? '' : selected.path}
          others={files.filter(file => naming === 'new' || file !== selected).map(file => file.path)}
          onDone={nameDone} onClose={() => setNaming(null)} />
      )}
    </Box>
  );
};
