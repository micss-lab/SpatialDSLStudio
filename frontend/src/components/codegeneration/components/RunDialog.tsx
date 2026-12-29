import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControl, FormControlLabel, FormGroup,
  FormHelperText, FormLabel, Link, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { CodeGenerationResult } from '../../../models/types';
import { CloudAccount, cloudRunService } from '../../../services/cloud-run/cloud-run.service';
import { commandNotebook } from '../../../services/cloud-run/notebook-template';
import {
  defaultRunValues, findRunNotebook, prepareRunNotebook, RunNotebook, RunSetting, RunValues, runValueProblem,
} from '../../../services/cloud-run/run-notebook';
import { downloadAllFilesAsZip, downloadFile } from '../utils/fileDownload';

const KEY_PAGE = 'https://www.kaggle.com/settings';
const EXAMPLE_COMMAND = 'python3 main.py --record "$STUDIO_RESULTS/observations.jsonl"';

/** Not a name of the user, because the notebook looks for the one with that name in the ZIP file. */
const BY_HAND_NOTEBOOK = 'studio-run-by-hand.ipynb';

const words = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback;

const SettingField: React.FC<{ setting: RunSetting; value: RunValues[string]; onChange: (value: RunValues[string]) => void }> = ({
  setting, value, onChange,
}) => {
  const link = setting.url && <Link href={setting.url} target="_blank" rel="noopener noreferrer">Read it</Link>;
  if (setting.type === 'consent') {
    return (
      <FormControlLabel control={<Checkbox checked={value === true} onChange={event => onChange(event.target.checked)} />}
        label={<>{setting.label}. {link}</>} />
    );
  }
  if (setting.type === 'choices') {
    const chosen = value as string[];
    return (
      <FormControl component="fieldset">
        <FormLabel component="legend">{setting.label}</FormLabel>
        <FormGroup>
          {setting.options!.map(option => (
            <FormControlLabel key={option.value} label={option.label} control={(
              <Checkbox checked={chosen.includes(option.value)} onChange={event => onChange(setting.options!
                .map(item => item.value)
                .filter(item => item === option.value ? event.target.checked : chosen.includes(item)))} />
            )} />
          ))}
        </FormGroup>
        <FormHelperText>{setting.help} {link}</FormHelperText>
      </FormControl>
    );
  }
  const numeric = setting.type === 'number';
  return (
    <TextField label={setting.label} size="small" select={setting.type === 'choice'} type={numeric ? 'number' : 'text'}
      value={typeof value === 'number' && Number.isNaN(value) ? '' : value}
      inputProps={numeric ? { min: setting.min, max: setting.max, step: 'any' } : undefined} helperText={<>{setting.help} {link}</>}
      onChange={event => onChange(numeric ? (event.target.value === '' ? NaN : Number(event.target.value)) : event.target.value)}>
      {setting.options?.map(option => <MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>)}
    </TextField>
  );
};

const AccountPart: React.FC<{ account: CloudAccount | null; onChange: (account: CloudAccount) => void }> = ({ account, onChange }) => {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const act = async (work: () => Promise<CloudAccount>) => {
    setBusy(true);
    setError('');
    try {
      onChange(await work());
      setToken('');
    } catch (reason) {
      setError(words(reason, 'Studio could not reach Kaggle.'));
    } finally {
      setBusy(false);
    }
  };

  if (!account) return <CircularProgress size={20} aria-label="Reading your Kaggle account" />;
  return (
    <Stack spacing={1}>
      {account.connected ? (
        <Stack direction="row" gap={2} alignItems="center">
          <Typography variant="body2">
            Connected to Kaggle as {account.username}.
            {account.gpuSecondsLeft !== undefined && ` ${(account.gpuSecondsLeft / 3600).toFixed(1)} GPU hours left this week.`}
          </Typography>
          <Button size="small" disabled={busy} onClick={() => { void act(cloudRunService.disconnect); }}>Remove key</Button>
        </Stack>
      ) : (
        <>
          <Typography variant="body2">
            Studio runs the code in your own Kaggle account. In your{' '}
            <Link href={KEY_PAGE} target="_blank" rel="noopener noreferrer">Kaggle settings</Link>, make an API token and paste it here.
            Studio keeps it encrypted and does not show it again.
          </Typography>
          {account.problem && <Alert severity="warning">{account.problem} Paste a new one.</Alert>}
          <Stack direction="row" gap={1} component="form" onSubmit={(event: React.FormEvent) => {
            event.preventDefault();
            void act(() => cloudRunService.connect(token.trim()));
          }}>
            <TextField size="small" fullWidth label="Kaggle API token" type="password" value={token} autoComplete="off"
              onChange={event => setToken(event.target.value)} />
            <Button type="submit" variant="outlined" disabled={busy || !token.trim()}>{busy ? 'Checking…' : 'Save key'}</Button>
          </Stack>
        </>
      )}
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>
  );
};

const NotebookPart: React.FC<{ canAdd: boolean; onAdd: (filename: string, content: string) => void }> = ({ canAdd, onAdd }) => {
  const [command, setCommand] = useState('');
  const [gpu, setGpu] = useState(false);
  const [error, setError] = useState('');
  const picker = useRef<HTMLInputElement>(null);

  const add = (filename: string, content: string) => {
    setError('');
    try {
      onAdd(filename, content);
    } catch (reason) {
      setError(words(reason, 'Studio could not add the notebook.'));
    }
  };

  return (
    <Stack spacing={1.5}>
      <Typography variant="body2">
        This configuration does not say how to run its files. You can run code in any language, with a command or with your own notebook.
        Studio adds it to <strong>My Files</strong> of the configuration, where you can change it later.
      </Typography>
      <Typography variant="body2">
        To see the run in Studio, the code writes the file <code>observations.jsonl</code> in the folder <code>$STUDIO_RESULTS</code>.
        The guide “Run your own code” in the user guide gives its format.
      </Typography>
      {!canAdd && <Alert severity="info">Ask a member who can edit generator configurations to add it.</Alert>}
      <TextField size="small" label="Command, in the folder with the generated files" value={command} disabled={!canAdd}
        placeholder={EXAMPLE_COMMAND} onChange={event => setCommand(event.target.value)} />
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
        <FormControlLabel control={<Checkbox checked={gpu} disabled={!canAdd} onChange={event => setGpu(event.target.checked)} />} label="Use a GPU" />
        <Button variant="outlined" disabled={!canAdd || !command.trim()} onClick={() => add('studio_run.ipynb', commandNotebook(command.trim(), gpu))}>
          Use this command
        </Button>
        <Button disabled={!canAdd} onClick={() => picker.current?.click()}>Choose a notebook (.ipynb)</Button>
        <input ref={picker} hidden type="file" accept=".ipynb" aria-label="Choose a run notebook" onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void file.text().then(content => add(file.name, content));
        }} />
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>
  );
};

interface RunDialogProps {
  projectId: string;
  modelId: string;
  title: string;
  files: CodeGenerationResult[];
  /** The user can change the files of the configuration. */
  canAddNotebook: boolean;
  onAddNotebook: (filename: string, content: string) => void;
  onClose: () => void;
}

/** Runs the generated files at Kaggle. The run notebook among the files gives the questions. */
export const RunDialog: React.FC<RunDialogProps> = ({ projectId, modelId, title, files, canAddNotebook, onAddNotebook, onClose }) => {
  const [account, setAccount] = useState<CloudAccount | null>(null);
  const [changed, setChanged] = useState<RunValues>({});
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState(false);
  const [error, setError] = useState('');
  const { notebook, problem } = useMemo<{ notebook?: RunNotebook; problem?: string }>(() => {
    try {
      return { notebook: findRunNotebook(files) };
    } catch (reason) {
      return { problem: words(reason, 'Studio cannot read the run notebook.') };
    }
  }, [files]);
  const ownFiles = files.filter(file => file.own);
  const values = useMemo<RunValues>(() => ({ ...defaultRunValues(notebook?.settings ?? []), ...changed }), [notebook, changed]);
  const missing = notebook?.settings.map(setting => runValueProblem(setting, values[setting.name])).find(Boolean);

  useEffect(() => {
    let active = true;
    cloudRunService.account().then(result => { if (active) setAccount(result); }).catch(reason => {
      if (!active) return;
      setAccount({ connected: false });
      setError(words(reason, 'Studio could not read your Kaggle account.'));
    });
    return () => { active = false; };
  }, []);

  const start = async () => {
    setBusy(true);
    setError('');
    try {
      await cloudRunService.start(projectId, { modelId, title, files, settings: values });
      setStarted(true);
    } catch (reason) {
      setError(words(reason, 'Studio could not start the run.'));
    } finally {
      setBusy(false);
    }
  };

  const downloadNotebook = () => {
    const { filename, content } = files.find(file => file.filename === notebook!.filename)!;
    downloadFile(prepareRunNotebook(filename, content, values), BY_HAND_NOTEBOOK);
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="run-dialog-title">
      <DialogTitle id="run-dialog-title">Run on Kaggle</DialogTitle>
      <DialogContent>
        {started ? (
          <Alert severity="success">
            Kaggle has the files. A GPU run can wait for some minutes, or for hours when Kaggle is busy. Studio sends you a notification
            when the recording is ready, and you can close this page.
          </Alert>
        ) : (
          <Stack spacing={2.5}>
            <AccountPart account={account} onChange={setAccount} />
            {problem && <Alert severity="error">{problem}</Alert>}
            {!problem && !notebook && <NotebookPart canAdd={canAddNotebook} onAdd={onAddNotebook} />}
            {notebook && (
              <>
                <Typography variant="body2" color="text.secondary">
                  Kaggle runs {notebook.filename} on a {notebook.gpu ? 'GPU' : 'CPU'}, for {notebook.timeoutMinutes} minutes at most.
                  Studio sends the {files.length} files to a private dataset in your account, and removes them after the run.
                  The notebook with its log stays there.
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {ownFiles.length > 0
                    ? `Your own files: ${ownFiles.map(file => file.filename).join(', ')}.`
                    : 'There are no files of your own. To run your own code, add it in My Files and generate again.'}
                </Typography>
                {notebook.settings.map(setting => (
                  <SettingField key={setting.name} setting={setting} value={values[setting.name]}
                    onChange={value => setChanged(previous => ({ ...previous, [setting.name]: value }))} />
                ))}
                <Stack spacing={1}>
                  <Typography variant="body2" color="text.secondary">
                    You can also run it yourself, without a key: at Kaggle, at Google Colab or on your computer. Download the notebook with
                    your answers, and the files. The guide “Run your own code” gives the steps.
                  </Typography>
                  <Stack direction="row" gap={1} flexWrap="wrap">
                    <Button size="small" disabled={Boolean(missing)} onClick={downloadNotebook}>Download the notebook</Button>
                    <Button size="small" onClick={() => { void downloadAllFilesAsZip(files); }}>Download the files</Button>
                  </Stack>
                </Stack>
              </>
            )}
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{started ? 'Close' : 'Cancel'}</Button>
        {started
          ? <Button variant="contained" component={RouterLink} to={`/projects/${projectId}/simulation-results`}>See the run</Button>
          : (
            <Button variant="contained" disabled={busy || !account?.connected || !notebook || Boolean(missing)} onClick={() => { void start(); }}>
              {busy ? 'Sending the files…' : 'Start run'}
            </Button>
          )}
      </DialogActions>
    </Dialog>
  );
};
