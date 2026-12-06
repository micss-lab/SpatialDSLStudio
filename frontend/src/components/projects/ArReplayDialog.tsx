import React, { useRef, useState } from 'react';
import {
  Alert, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import PhoneIphoneIcon from '@mui/icons-material/PhoneIphone';
import { CodeGenerationResult, Metamodel, Model } from '../../models/types';
import { codeGenerationService } from '../../services/codegeneration';
import { readModelLibraryFile } from '../../services/codegeneration/model-library.service';
import { base64Encode } from '../../services/codegeneration/packaging/bytes';
import { packReplay, parseRunRecording } from '../../services/codegeneration/packaging/replay';
import { recordingMismatch, resolveRecordedElementId, SimulationReport } from '../../services/simulation-results.service';
import { downloadGeneratedFile } from '../codegeneration/utils/fileDownload';
import { ViewOnPhoneDialog } from '../codegeneration/components/ViewOnPhoneDialog';

interface ArReplayDialogProps {
  projectId: string;
  report: SimulationReport;
  model: Model;
  metamodel?: Metamodel;
  savedIds?: Record<string, string>;
  canShare: boolean;
  onClose: () => void;
}

interface ReplayResult {
  files: CodeGenerationResult[];
  moving: number;
  unmatched: number;
  durationS: number;
}

/**
 * Turns the run recording a report was made from into AR files where the
 * recorded elements drive their routes over the project's AR scene.
 */
export const ArReplayDialog: React.FC<ArReplayDialogProps> = ({
  projectId, report, model, metamodel, savedIds, canShare, onClose,
}) => {
  const fileInput = useRef<HTMLInputElement>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ReplayResult | null>(null);
  const [phoneOpen, setPhoneOpen] = useState(false);

  const build = async (file: File) => {
    setWorking(true);
    setError('');
    setResult(null);
    try {
      const recording = parseRunRecording(await file.text());
      const mismatch = recordingMismatch(report, recording);
      if (mismatch) throw new Error(mismatch);
      const metamodelId = model.conformsTo || model.metamodelId;
      const configuration = (await codeGenerationService.getAllProjectsAsync()).find(candidate => (
        candidate.targetMetamodelId === metamodelId && candidate.templates.some(template => template.packages?.includes('usdz'))
      ));
      if (!configuration) {
        throw new Error('This project has no generator configuration that packs an AR scene. '
          + 'Import examples/codegen-projects/smart-warehouse-ar-project.json in Code Generation first.');
      }
      const { files } = await codeGenerationService.generateProjectCodeFromModel(model.id, configuration.id);
      const { replay, packed } = await packReplay({
        recording,
        files,
        readModelLibraryFile,
        resolveElementId: recordedId => resolveRecordedElementId(report, recordedId, model, metamodel, savedIds),
      });
      setResult({
        files: packed.map(item => ({ filename: item.filename, content: base64Encode(item.bytes), kind: 'packed', entries: item.entries })),
        moving: replay.animated.length,
        unmatched: replay.unmatched.length,
        durationS: replay.durationS,
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The AR replay could not be made.');
    } finally {
      setWorking(false);
    }
  };

  return (
    <>
      <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="ar-replay-title">
        <DialogTitle id="ar-replay-title">AR replay</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <Typography variant="body2">
              The report keeps only what differed from the design, so the replay needs the run recording it was made
              from (the <code>observations.jsonl</code> file). Studio plays the recorded routes over this project's AR
              scene, for iPhone (<code>.usdz</code>) and Android (<code>.glb</code>).
            </Typography>
            <Button variant="outlined" disabled={working} onClick={() => fileInput.current?.click()} sx={{ alignSelf: 'flex-start' }}>
              Choose run recording
            </Button>
            <input ref={fileInput} hidden type="file" accept=".jsonl,.json,application/json" aria-label="Choose a run recording"
              onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void build(file);
              }} />
            {working && <CircularProgress size={24} aria-label="Making the AR replay" />}
            {error && <Alert severity="error">{error}</Alert>}
            {result && (
              <>
                <Alert severity={result.unmatched > 0 ? 'warning' : 'success'}>
                  {result.moving} moving elements replay their {result.durationS} s run.
                  {result.unmatched > 0 && ` ${result.unmatched} moving elements are not in this model and stay out.`}
                </Alert>
                <Stack direction="row" gap={1} flexWrap="wrap">
                  {result.files.map(file => (
                    <Button key={file.filename} variant="outlined" startIcon={<DownloadIcon />} onClick={() => downloadGeneratedFile(file)}>
                      {file.filename}
                    </Button>
                  ))}
                  {canShare && (
                    <Button variant="contained" startIcon={<PhoneIphoneIcon />} onClick={() => setPhoneOpen(true)}>
                      View on phone
                    </Button>
                  )}
                </Stack>
              </>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Close</Button>
        </DialogActions>
      </Dialog>
      {phoneOpen && result && (
        <ViewOnPhoneDialog projectId={projectId} title={`${model.name} replay`} files={result.files} onClose={() => setPhoneOpen(false)} />
      )}
    </>
  );
};
