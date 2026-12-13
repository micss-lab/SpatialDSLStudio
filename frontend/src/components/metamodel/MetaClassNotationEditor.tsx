import React from 'react';
import {
  Alert,
  Box,
  Button,
  Divider,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography
} from '@mui/material';
import { MetaClass, MetaReference, Metamodel } from '../../models/types';
import { fileStorageService } from '../../services/core';
import { metamodelService } from '../../services/metamodel';
import { resolvePlacement, validateConcreteSyntaxVerticalPlacement } from '../../services/spatial';
import ColorSwatchField from '../common/ColorSwatchField';

interface MetaClassNotationEditorProps {
  metamodel: Metamodel;
  selectedClass: MetaClass | null;
  selectedReference: { sourceClass: MetaClass; reference: MetaReference } | null;
  readOnly: boolean;
  onUpdateMetamodel: (updatedMetamodel: Metamodel) => void;
  onUpdateSelectedClass: (updatedClass: MetaClass | null) => void;
  onUpdateSelectedReference: (updatedReference: { sourceClass: MetaClass; reference: MetaReference } | null) => void;
}

const MAX_MODEL_BYTES = 10 * 1024 * 1024;

const shapeOptions = ['rectangle', 'rounded-rectangle', 'circle', 'ellipse', 'diamond', 'triangle', 'star', 'custom-image', 'custom-3d-model'];
const labelPositionOptions = ['below', 'inside', 'hidden'];
const fallbackShapeOptions = ['box', 'sphere', 'cylinder', 'none'];
const arrowOptions = ['none', 'open', 'filled', 'diamond'];

export const MetaClassNotationEditor: React.FC<MetaClassNotationEditorProps> = ({
  metamodel,
  selectedClass,
  selectedReference,
  readOnly,
  onUpdateMetamodel,
  onUpdateSelectedClass,
  onUpdateSelectedReference
}) => {
  const [verticalPlacementError, setVerticalPlacementError] = React.useState('');
  const [modelUploadError, setModelUploadError] = React.useState('');

  React.useEffect(() => {
    setVerticalPlacementError('');
  }, [selectedClass?.id]);

  const refreshClassSelection = (classId: string) => {
    const updatedMetamodel = metamodelService.getMetamodelById(metamodel.id);
    if (!updatedMetamodel) return;
    onUpdateMetamodel(updatedMetamodel);
    onUpdateSelectedClass(updatedMetamodel.classes.find(cls => cls.id === classId) || null);
  };

  const refreshReferenceSelection = (classId: string, referenceId: string) => {
    const updatedMetamodel = metamodelService.getMetamodelById(metamodel.id);
    if (!updatedMetamodel) return;
    onUpdateMetamodel(updatedMetamodel);
    const updatedSourceClass = updatedMetamodel.classes.find(cls => cls.id === classId);
    const updatedReference = updatedSourceClass?.references.find(ref => ref.id === referenceId);
    onUpdateSelectedReference(updatedSourceClass && updatedReference ? {
      sourceClass: updatedSourceClass,
      reference: updatedReference
    } : null);
  };

  const updateClassNotation = (path: 'two_d' | 'three_d', key: string, value: any) => {
    if (!selectedClass) return;
    const concreteSyntax = {
      ...(selectedClass.concreteSyntax || {}),
      [path]: {
        ...(selectedClass.concreteSyntax?.[path] || {}),
        [key]: value
      }
    };

    const errors = validateConcreteSyntaxVerticalPlacement(concreteSyntax, 'notation');
    if (errors.length > 0) {
      setVerticalPlacementError(
        errors[0].replace('notation.three_d.verticalPlacement', 'Vertical placement')
      );
      return;
    }

    setVerticalPlacementError('');
    metamodelService.updateMetaClass(metamodel.id, selectedClass.id, { concreteSyntax });
    refreshClassSelection(selectedClass.id);
  };

  const handleModelUpload = async (file?: File) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.glb')) {
      setModelUploadError('Upload a .glb 3D model file.');
      return;
    }
    if (file.size > MAX_MODEL_BYTES) {
      setModelUploadError('The 3D model file must be 10 MB or less.');
      return;
    }
    try {
      updateClassNotation('three_d', 'modelFileId', await fileStorageService.uploadFile(file, 'model'));
      setModelUploadError('');
    } catch (error) {
      setModelUploadError(`The 3D model could not be uploaded: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const updateClassNestedNotation = (path: 'two_d' | 'three_d', key: string, nestedValue: Record<string, any>) => {
    if (!selectedClass) return;
    const concreteSyntax = {
      ...(selectedClass.concreteSyntax || {}),
      [path]: {
        ...(selectedClass.concreteSyntax?.[path] || {}),
        [key]: {
          ...((selectedClass.concreteSyntax?.[path] as any)?.[key] || {}),
          ...nestedValue
        }
      }
    };

    const errors = validateConcreteSyntaxVerticalPlacement(concreteSyntax, 'notation');
    if (errors.length > 0) {
      setVerticalPlacementError(
        errors[0].replace('notation.three_d.verticalPlacement', 'Vertical placement')
      );
      return;
    }

    setVerticalPlacementError('');
    metamodelService.updateMetaClass(metamodel.id, selectedClass.id, { concreteSyntax });
    refreshClassSelection(selectedClass.id);
  };

  const updateReferenceNotation = (key: string, value: any) => {
    if (!selectedReference) return;
    metamodelService.updateMetaReference(
      metamodel.id,
      selectedReference.sourceClass.id,
      selectedReference.reference.id,
      {
        concreteSyntax: {
          ...(selectedReference.reference.concreteSyntax || {}),
          [key]: value
        }
      }
    );
    refreshReferenceSelection(selectedReference.sourceClass.id, selectedReference.reference.id);
  };

  if (!selectedClass && !selectedReference) {
    return (
      <Box sx={{ p: 2 }}>
        <Typography color="text.secondary">Select a class or reference to edit fallback notation.</Typography>
      </Box>
    );
  }

  if (selectedReference) {
    const syntax = selectedReference.reference.concreteSyntax || {};
    return (
      <Box sx={{ p: 2 }}>
        <Typography variant="h6">{selectedReference.reference.name}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Fallback edge notation. Representation descriptions own view notation.
        </Typography>
        <Stack spacing={2}>
          <ColorSwatchField
            label="Line color"
            value={syntax.lineColor || '#000000'}
            disabled={readOnly}
            onChange={(value) => updateReferenceNotation('lineColor', value)}
          />
          <TextField
            label="Line width"
            type="number"
            size="small"
            value={syntax.lineWidth || 2}
            disabled={readOnly}
            onChange={(event) => updateReferenceNotation('lineWidth', Number(event.target.value))}
          />
          <TextField
            label="Dash pattern"
            size="small"
            value={(syntax.lineDash || []).join(',')}
            disabled={readOnly}
            onChange={(event) => updateReferenceNotation('lineDash', event.target.value.split(',').map(value => Number(value.trim())).filter(Number.isFinite))}
          />
          <FormControl size="small">
            <InputLabel>Arrow</InputLabel>
            <Select
              label="Arrow"
              value={syntax.arrowHead || 'filled'}
              disabled={readOnly}
              onChange={(event) => updateReferenceNotation('arrowHead', event.target.value)}
            >
              {arrowOptions.map(option => <MenuItem key={option} value={option}>{option}</MenuItem>)}
            </Select>
          </FormControl>
        </Stack>
      </Box>
    );
  }

  const twoD = selectedClass?.concreteSyntax?.two_d || {};
  const threeD = selectedClass?.concreteSyntax?.three_d || {};

  return (
    <Box sx={{ p: 2 }}>
      <Typography variant="h6">{selectedClass?.name}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Fallback class notation. Representation descriptions own view notation.
      </Typography>
      {verticalPlacementError && (
        <Alert severity="error" sx={{ mb: 2 }}>{verticalPlacementError}</Alert>
      )}
      <Stack spacing={2}>
        <Typography variant="subtitle2">2D</Typography>
        <FormControl size="small">
          <InputLabel>Shape</InputLabel>
          <Select
            label="Shape"
            value={twoD.shape || 'rectangle'}
            disabled={readOnly}
            onChange={(event) => updateClassNotation('two_d', 'shape', event.target.value)}
          >
            {shapeOptions.map(option => <MenuItem key={option} value={option}>{option}</MenuItem>)}
          </Select>
        </FormControl>
        <FormControl size="small">
          <InputLabel>Label</InputLabel>
          <Select
            label="Label"
            value={twoD.labelPosition || 'below'}
            disabled={readOnly}
            onChange={(event) => updateClassNotation('two_d', 'labelPosition', event.target.value)}
          >
            {labelPositionOptions.map(option => <MenuItem key={option} value={option}>{option}</MenuItem>)}
          </Select>
        </FormControl>
        <TextField label="Label format" size="small" placeholder="{name}" value={twoD.labelFormat || ''} disabled={readOnly} onChange={(event) => updateClassNotation('two_d', 'labelFormat', event.target.value || undefined)} />
        <Stack direction="row" spacing={1}>
          <ColorSwatchField label="Fill" value={twoD.fillColor || '#4287f5'} disabled={readOnly} onChange={(value) => updateClassNotation('two_d', 'fillColor', value)} />
          <ColorSwatchField label="Stroke" value={twoD.strokeColor || '#000000'} disabled={readOnly} onChange={(value) => updateClassNotation('two_d', 'strokeColor', value)} />
        </Stack>
        <TextField label="Stroke width" type="number" size="small" value={twoD.strokeWidth || 1} disabled={readOnly} onChange={(event) => updateClassNotation('two_d', 'strokeWidth', Number(event.target.value))} />
        <TextField label="Image URL" size="small" value={twoD.imageUrl || ''} disabled={readOnly} onChange={(event) => updateClassNotation('two_d', 'imageUrl', event.target.value || undefined)} />
        <Stack direction="row" spacing={1}>
          <TextField label="Width" type="number" size="small" value={twoD.defaultSize?.width || 120} disabled={readOnly} onChange={(event) => updateClassNestedNotation('two_d', 'defaultSize', { width: Number(event.target.value) })} />
          <TextField label="Height" type="number" size="small" value={twoD.defaultSize?.height || 80} disabled={readOnly} onChange={(event) => updateClassNestedNotation('two_d', 'defaultSize', { height: Number(event.target.value) })} />
        </Stack>
        <Divider />
        <Typography variant="subtitle2">3D</Typography>
        {selectedClass && resolvePlacement(metamodel, selectedClass.id) !== '3d' ? (
          <Typography variant="caption" color="text.secondary" data-testid="three-d-notation-hidden">
            3D notation is for classes with placement 3D. Set the placement in the Properties tab.
          </Typography>
        ) : (<>
        <TextField label="Model URL" size="small" value={threeD.modelUrl || ''} disabled={readOnly} onChange={(event) => updateClassNotation('three_d', 'modelUrl', event.target.value || undefined)} />
        <Typography variant="caption" color="text.secondary">
          A .glb uploaded for the class draws it in 3D views and in generated scenes, before the generator configuration&apos;s 3D assets.
        </Typography>
        {!readOnly && (
          <Stack direction="row" spacing={1} alignItems="center">
            <Button size="small" variant="outlined" component="label">
              Upload GLB
              <input
                type="file"
                hidden
                accept=".glb,model/gltf-binary"
                onChange={(event) => {
                  handleModelUpload(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
            </Button>
            {threeD.modelFileId && (
              <>
                <Typography variant="caption" color="text.secondary">Uploaded model {threeD.modelFileId.slice(0, 8)}...</Typography>
                <Button size="small" color="error" onClick={() => updateClassNotation('three_d', 'modelFileId', undefined)}>
                  Remove upload
                </Button>
              </>
            )}
          </Stack>
        )}
        {modelUploadError && <Alert severity="error" onClose={() => setModelUploadError('')}>{modelUploadError}</Alert>}
        <FormControl size="small">
          <InputLabel>Fallback</InputLabel>
          <Select
            label="Fallback"
            value={threeD.fallbackShape || 'box'}
            disabled={readOnly}
            onChange={(event) => updateClassNotation('three_d', 'fallbackShape', event.target.value)}
          >
            {fallbackShapeOptions.map(option => <MenuItem key={option} value={option}>{option}</MenuItem>)}
          </Select>
        </FormControl>
        <ColorSwatchField label="Fallback color" value={threeD.fallbackColor || '#4287f5'} disabled={readOnly} onChange={(value) => updateClassNotation('three_d', 'fallbackColor', value)} />
        <Stack direction="row" spacing={1}>
          <TextField label="Length X (mm)" type="number" size="small" value={threeD.defaultSizeMm?.widthMm ?? 500} disabled={readOnly} onChange={(event) => updateClassNestedNotation('three_d', 'defaultSizeMm', { widthMm: Number(event.target.value) })} />
          <TextField label="Width Y (mm)" type="number" size="small" value={threeD.defaultSizeMm?.heightMm ?? 800} disabled={readOnly} onChange={(event) => updateClassNestedNotation('three_d', 'defaultSizeMm', { heightMm: Number(event.target.value) })} />
          <TextField label="Height Z (mm)" type="number" size="small" value={threeD.defaultSizeMm?.depthMm ?? 200} disabled={readOnly} onChange={(event) => updateClassNestedNotation('three_d', 'defaultSizeMm', { depthMm: Number(event.target.value) })} />
        </Stack>
        <FormControl size="small">
          <InputLabel>Vertical placement</InputLabel>
          <Select
            label="Vertical placement"
            value={threeD.verticalPlacement?.mode || 'grounded'}
            disabled={readOnly}
            onChange={(event) => updateClassNotation('three_d', 'verticalPlacement', {
              ...(threeD.verticalPlacement || {}),
              mode: event.target.value,
            })}
          >
            <MenuItem value="grounded">Grounded</MenuItem>
            <MenuItem value="adjustable">Adjustable</MenuItem>
          </Select>
        </FormControl>
        {threeD.verticalPlacement?.mode === 'adjustable' && (
          <Stack direction="row" spacing={1}>
            <TextField label="Default Z" type="number" size="small" value={threeD.verticalPlacement.defaultBaseZMm ?? 0} disabled={readOnly} error={verticalPlacementError.includes('defaultBaseZMm')} onChange={(event) => updateClassNestedNotation('three_d', 'verticalPlacement', { defaultBaseZMm: Number(event.target.value) })} />
            <TextField label="Min Z" type="number" size="small" value={threeD.verticalPlacement.minBaseZMm ?? 0} disabled={readOnly} error={verticalPlacementError.includes('minBaseZMm')} onChange={(event) => updateClassNestedNotation('three_d', 'verticalPlacement', { minBaseZMm: Number(event.target.value) })} />
            <TextField label="Max Z" type="number" size="small" value={threeD.verticalPlacement.maxBaseZMm ?? 10000} disabled={readOnly} error={verticalPlacementError.includes('maxBaseZMm')} onChange={(event) => updateClassNestedNotation('three_d', 'verticalPlacement', { maxBaseZMm: Number(event.target.value) })} />
            <TextField label="Step" type="number" size="small" value={threeD.verticalPlacement.stepMm ?? 100} disabled={readOnly} error={verticalPlacementError.includes('stepMm')} inputProps={{ min: Number.MIN_VALUE }} onChange={(event) => updateClassNestedNotation('three_d', 'verticalPlacement', { stepMm: Number(event.target.value) })} />
          </Stack>
        )}
        </>)}
      </Stack>
    </Box>
  );
};

export default MetaClassNotationEditor;
