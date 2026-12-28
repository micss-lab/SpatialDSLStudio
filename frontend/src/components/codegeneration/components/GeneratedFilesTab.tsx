/**
 * GeneratedFilesTab - Displays generated code files with preview
 */

import React from 'react';
import {
  Alert,
  Box,
  Typography,
  List,
  ListItem,
  ListItemText,
  ListItemButton,
  IconButton,
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import PhoneIphoneIcon from '@mui/icons-material/PhoneIphone';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import CodeMirror from '@uiw/react-codemirror';
import { javascript } from '@codemirror/lang-javascript';
import { okaidia } from '@uiw/codemirror-theme-okaidia';
import { CodeGenerationResult } from '../../../models/types';
import { SceneAssetChoice } from '../../../services/codegeneration/packaging/scene-assets';

interface GeneratedFilesTabProps {
  files: CodeGenerationResult[];
  /** Things to know about the output, such as elements drawn as boxes. */
  warnings?: string[];
  /** The 3D asset of every class, and of every element with an asset of its own. */
  assets?: SceneAssetChoice[];
  selectedIndex: number | null;
  onSelectFile: (index: number) => void;
  onDownloadFile: (file: CodeGenerationResult) => void;
  onDownloadAll: (files: CodeGenerationResult[]) => void;
  /** Shown when the files include a packed AR scene the user may share. */
  onViewOnPhone?: () => void;
  /** Shown when the user may run the files at a cloud service. */
  onRun?: () => void;
}

const PACKED_DESCRIPTIONS: Record<string, string> = {
  usdz: 'AR package for iPhone and iPad. Open it on the device to place the scene with AR Quick Look.',
  glb: 'Binary glTF scene for Android phones and web viewers.',
  usd: 'Binary USD file the generated scene refers to, copied from Studio\'s 3D model library.',
  usdc: 'Binary USD file the generated scene refers to, copied from Studio\'s 3D model library.',
  jpg: 'Texture the generated scene refers to, copied from Studio\'s 3D model library.',
  jpeg: 'Texture the generated scene refers to, copied from Studio\'s 3D model library.',
  png: 'Texture the generated scene refers to, copied from Studio\'s 3D model library.',
};

const ASSET_SOURCES: Record<SceneAssetChoice['source'], string> = {
  'element-upload': '3D model uploaded for the element',
  element: 'Configuration, for the element',
  'class-upload': '3D model uploaded for the class',
  class: 'Configuration, for the class',
  none: 'None: drawn as a box',
};

const AssetChoices: React.FC<{ assets: SceneAssetChoice[] }> = ({ assets }) => (
  <Box sx={{ mb: 1, maxHeight: 220, overflowY: 'auto', flexShrink: 0 }}>
    <Typography variant="subtitle2">3D assets</Typography>
    <Table size="small" stickyHeader aria-label="3D assets">
      <TableHead>
        <TableRow>
          <TableCell>Class or element</TableCell>
          <TableCell>Asset</TableCell>
          <TableCell>From</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {assets.map(choice => (
          <TableRow key={`${choice.element ? 'element' : 'class'}:${choice.name}`}>
            <TableCell>{choice.element ? `${choice.name} (${choice.className})` : choice.name}</TableCell>
            <TableCell sx={{ fontFamily: 'monospace', fontSize: 13 }}>{choice.asset || '-'}</TableCell>
            <TableCell>{ASSET_SOURCES[choice.source]}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  </Box>
);

const PackedFileSummary: React.FC<{ file: CodeGenerationResult }> = ({ file }) => {
  const extension = file.filename.slice(file.filename.lastIndexOf('.') + 1);
  const kib = Math.round((file.content.length * 3) / 4 / 102.4) / 10;
  return (
    <Box sx={{ p: 2, color: '#d4d4d4' }}>
      <Typography variant="body2" gutterBottom>
        {PACKED_DESCRIPTIONS[extension] || 'Packed file.'} {kib} KiB.
      </Typography>
      {file.entries && file.entries.length > 0 && (
        <>
          <Typography variant="body2" sx={{ mt: 2 }}>
            Built from {file.entries.length} files:
          </Typography>
          <Box component="ul" sx={{ m: 0, pl: 3, fontFamily: 'monospace', fontSize: 13 }}>
            {file.entries.map(entry => <li key={entry}>{entry}</li>)}
          </Box>
        </>
      )}
    </Box>
  );
};

/**
 * GeneratedFilesTab displays generated code files with a sidebar list and code preview
 */
export const GeneratedFilesTab: React.FC<GeneratedFilesTabProps> = ({
  files,
  warnings = [],
  assets = [],
  selectedIndex,
  onSelectFile,
  onDownloadFile,
  onDownloadAll,
  onViewOnPhone,
  onRun
}) => {
  if (files.length === 0) {
    return (
      <Typography variant="body2" color="textSecondary" align="center">
        No files generated yet. Select a generator configuration and generate code.
      </Typography>
    );
  }

  return (
    <Box sx={{ display: 'flex', height: '100%', flexDirection: 'column' }}>
      {warnings.length > 0 && (
        <Alert severity="warning" sx={{ mb: 1 }}>
          <Box component="ul" sx={{ m: 0, pl: 2 }}>
            {warnings.map(warning => <li key={warning}>{warning}</li>)}
          </Box>
        </Alert>
      )}
      {assets.length > 0 && <AssetChoices assets={assets} />}
      <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1 }}>
        {onRun && (
          <Button variant="contained" startIcon={<PlayArrowIcon />} onClick={onRun} sx={{ mr: 2 }}>
            Run on Kaggle
          </Button>
        )}
        {onViewOnPhone && (
          <Button variant="contained" startIcon={<PhoneIphoneIcon />} onClick={onViewOnPhone} sx={{ mr: 2 }}>
            View on phone
          </Button>
        )}
        <Button
          variant="outlined"
          startIcon={<DownloadIcon />}
          onClick={() => onDownloadAll(files)}
          sx={{ mr: 2 }}
        >
          Download All
        </Button>
      </Box>
      <Box sx={{ display: 'flex', flexGrow: 1, minHeight: 0 }}>
        <List sx={{ width: 250, borderRight: '1px solid #eee', overflowY: 'auto' }}>
          {files.map((file, index) => (
            <ListItem
              key={index}
              disablePadding
              secondaryAction={
                <IconButton edge="end" aria-label={`Download ${file.filename}`} onClick={() => onDownloadFile(file)}>
                  <DownloadIcon />
                </IconButton>
              }
            >
              <ListItemButton
                selected={selectedIndex === index}
                onClick={() => onSelectFile(index)}
              >
                <ListItemText primary={file.filename} />
              </ListItemButton>
            </ListItem>
          ))}
        </List>
        <Box sx={{ flexGrow: 1, p: 2, overflowY: 'auto', height: '100%' }}>
          {selectedIndex !== null && (
            <>
              <Box sx={{ 
                display: 'flex', 
                justifyContent: 'space-between', 
                mb: 2,
                backgroundColor: '#333333',
                padding: '8px',
                color: 'white',
                borderTopLeftRadius: '4px',
                borderTopRightRadius: '4px'
              }}>
                <Typography variant="subtitle1">
                  {files[selectedIndex].filename}
                </Typography>
                <Button
                  variant="outlined"
                  size="small"
                  startIcon={<DownloadIcon />}
                  onClick={() => onDownloadFile(files[selectedIndex])}
                  sx={{ color: 'white', borderColor: 'rgba(255,255,255,0.3)' }}
                >
                  Download
                </Button>
              </Box>
              <Box sx={{ 
                height: 'calc(100% - 60px)', 
                backgroundColor: '#1e1e1e',
                borderBottomLeftRadius: '4px',
                borderBottomRightRadius: '4px',
                overflow: 'auto'
              }}>
                {files[selectedIndex].kind === 'packed' ? (
                  <PackedFileSummary file={files[selectedIndex]} />
                ) : (
                  <CodeMirror
                    value={files[selectedIndex].content}
                    height="calc(100% - 60px)"
                    extensions={[javascript(), okaidia]}
                    theme="dark"
                  />
                )}
              </Box>
            </>
          )}
        </Box>
      </Box>
    </Box>
  );
};
