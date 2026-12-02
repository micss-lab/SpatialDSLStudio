import React, { useEffect, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Link, Stack, Typography,
} from '@mui/material';
import QRCode from 'qrcode';
import { CodeGenerationResult } from '../../../models/types';
import { arShareService, CreatedArShare } from '../../../services/arShare.service';
import { generatedFileBlob } from '../utils/fileDownload';

interface ViewOnPhoneDialogProps {
  projectId: string;
  /** Shown on the phone above the scene. */
  title: string;
  /** The packed scene files: a .glb, a .usdz, or both. */
  files: CodeGenerationResult[];
  onClose: () => void;
}

/** A 3D preview of the scene on the laptop and a QR code that opens it on a phone. */
export const ViewOnPhoneDialog: React.FC<ViewOnPhoneDialogProps> = ({ projectId, title, files, onClose }) => {
  const [share, setShare] = useState<CreatedArShare | null>(null);
  const [qrCode, setQrCode] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const glb = files.find(file => file.filename.endsWith('.glb'));

  useEffect(() => {
    if (!glb) return undefined;
    const url = URL.createObjectURL(generatedFileBlob(glb));
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [glb]);

  useEffect(() => {
    import('@google/model-viewer').catch(() => undefined);
  }, []);

  useEffect(() => {
    let active = true;
    arShareService.create(projectId, title, files.map(file => ({ filename: file.filename, content: file.content })))
      .then(async created => {
        const svg = await QRCode.toString(arShareService.phoneViewerUrl(created.token), { type: 'svg', margin: 1 });
        if (!active) return;
        setShare(created);
        setQrCode(`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`);
      })
      .catch(reason => {
        if (active) setError(reason instanceof Error ? reason.message : 'The phone link could not be created.');
      });
    return () => { active = false; };
  }, [projectId, title, files]);

  const phoneUrl = share ? arShareService.phoneViewerUrl(share.token) : '';
  const expiresAt = share ? new Date(share.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth aria-labelledby="view-on-phone-title">
      <DialogTitle id="view-on-phone-title">View on phone</DialogTitle>
      <DialogContent>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={3} alignItems="stretch">
          <Box sx={{ flex: 3, minHeight: 360, bgcolor: '#f4f4f4', borderRadius: 1 }}>
            {previewUrl ? (
              <model-viewer
                src={previewUrl}
                alt={`3D preview of ${title}`}
                camera-controls
                autoplay
                auto-rotate
                shadow-intensity="1"
                style={{ width: '100%', height: '100%', minHeight: 360 }}
              />
            ) : (
              <Typography color="text.secondary" sx={{ p: 2 }}>No .glb file to preview.</Typography>
            )}
          </Box>
          <Stack sx={{ flex: 2 }} spacing={1.5} alignItems="center" justifyContent="center">
            {error && <Alert severity="error">{error}</Alert>}
            {!error && !share && <CircularProgress aria-label="Creating the phone link" />}
            {share && (
              <>
                <img src={qrCode} alt="QR code that opens the scene on a phone" width={220} height={220} />
                <Typography variant="body2" align="center">
                  Scan with your phone's camera to open the scene and place it in your room.
                </Typography>
                <Link href={phoneUrl} target="_blank" rel="noopener noreferrer" variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                  {phoneUrl}
                </Link>
                <Button size="small" onClick={() => {
                  navigator.clipboard?.writeText(phoneUrl).then(() => setCopied(true)).catch(() => undefined);
                }}>
                  {copied ? 'Link copied' : 'Copy link'}
                </Button>
                <Typography variant="caption" color="text.secondary" align="center">
                  The link opens only this scene, needs no sign-in, and stops working at {expiresAt}.
                </Typography>
                {window.location.protocol !== 'https:' && (
                  <Alert severity="info">
                    Phones allow AR only on secure (https) pages, so use the live Studio site to show this on a phone.
                  </Alert>
                )}
              </>
            )}
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
};
