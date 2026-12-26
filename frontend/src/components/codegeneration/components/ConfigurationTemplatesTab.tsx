/**
 * ConfigurationTemplatesTab - Shows the templates of the selected generator
 * configuration: each as written, the file it writes from the input model,
 * and the model values it reads.
 */

import React, { useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Chip,
  List,
  ListItemButton,
  ListItemText,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  Tooltip,
  Typography
} from '@mui/material';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import CodeMirror from '@uiw/react-codemirror';
import { Decoration, DecorationSet, EditorView, MatchDecorator, ViewPlugin, ViewUpdate } from '@codemirror/view';
import { javascript } from '@codemirror/lang-javascript';
import { okaidia } from '@uiw/codemirror-theme-okaidia';
import { CodeGenerationProject, CodeGenerationTemplate, Model } from '../../../models/types';
import { codeGenerationService, TemplatePreview, TemplateValue, TemplateValueUse } from '../../../services/codegeneration';
import { isInRawBlock } from '../../../services/codegeneration/raw-blocks';

interface ConfigurationTemplatesTabProps {
  project?: CodeGenerationProject;
  metamodelName: string;
  inputModel: Model | null;
  /** Why no input model could be picked, when none was. */
  inputModelProblem?: string;
}

const LANGUAGE_LABELS: Record<CodeGenerationTemplate['language'], string> = {
  java: 'Java',
  python: 'Python',
  json: 'JSON',
  xml: 'XML',
  plaintext: 'Plain text'
};

const USE_LABELS: Record<TemplateValueUse, string> = {
  loop: 'Repeats the block for each item',
  condition: 'Decides whether a part of the file is written',
  value: 'Written into the file'
};

const handlebarsMatcher = new MatchDecorator({
  regexp: /\{\{.*?\}\}/g,
  decoration: (_match, view, position) => (
    isInRawBlock(view.state.doc.toString(), position) ? null : Decoration.mark({ class: 'cm-template-expression' })
  )
});

const highlightTemplateExpressions = [
  ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = handlebarsMatcher.createDeco(view);
    }
    update(update: ViewUpdate) {
      this.decorations = handlebarsMatcher.updateDeco(update, this.decorations);
    }
  }, { decorations: plugin => plugin.decorations }),
  EditorView.theme({
    '.cm-template-expression': {
      backgroundColor: 'rgba(255, 196, 0, 0.22)',
      color: '#ffd866',
      borderRadius: '2px'
    }
  })
];

const readOnlyExtensions = [javascript(), okaidia, EditorView.editable.of(false), EditorView.lineWrapping];
const sourceExtensions = [...readOnlyExtensions, ...highlightTemplateExpressions];

const shortList = (entries: string[], max = 4): string =>
  entries.length <= max ? entries.join(', ') : `${entries.slice(0, max).join(', ')} and ${entries.length - max} more`;

const nameOf = (value: unknown): string | undefined => {
  const name = value && typeof value === 'object' ? (value as { name?: unknown }).name : undefined;
  return typeof name === 'string' ? name : undefined;
};

const describeValue = (value: unknown): string => {
  if (value === undefined || value === null || value === '') return 'not set';
  if (Array.isArray(value)) {
    const names = value.map(nameOf).filter((name): name is string => !!name);
    const count = `${value.length} ${value.length === 1 ? 'item' : 'items'}`;
    return names.length > 0 ? `${count}: ${shortList(names)}` : count;
  }
  if (typeof value === 'object') return nameOf(value) || 'a group of values';
  return String(value);
};

const describeValues = (entry: TemplateValue): string => {
  if (!entry.values) return 'Set by the helper around it, so only generating shows it';
  if (entry.values.length === 0) return 'Not read: the block around it has no items';
  if (entry.values.length === 1) return describeValue(entry.values[0]);
  return `${entry.values.length} values, one per item: ${shortList(entry.values.map(describeValue))}`;
};

const packagesText = (template: CodeGenerationTemplate): string | undefined =>
  template.packages && template.packages.length > 0
    ? `Also packed as ${template.packages.map(format => format.toUpperCase()).join(' and ')}`
    : undefined;

const CodePane: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
    <Typography variant="subtitle2" sx={{ bgcolor: '#333333', color: 'white', px: 1, py: 0.5, borderTopLeftRadius: 4, borderTopRightRadius: 4 }}>
      {title}
    </Typography>
    <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', bgcolor: '#1e1e1e', borderBottomLeftRadius: 4, borderBottomRightRadius: 4 }}>
      {children}
    </Box>
  </Box>
);

const ModelValuesTable: React.FC<{ values: TemplateValue[]; modelName: string }> = ({ values, modelName }) => {
  if (values.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
        This template reads nothing from the model: it writes the same file for every model.
      </Typography>
    );
  }
  const groups = new Map<string, TemplateValue[]>();
  values.forEach(entry => {
    const key = entry.blocks.join(' › ');
    groups.set(key, [...(groups.get(key) || []), entry]);
  });
  return (
    <TableContainer sx={{ height: '100%' }}>
      <Table size="small" stickyHeader aria-label="Model values the template reads" sx={{ tableLayout: 'fixed' }}>
        <TableHead>
          <TableRow>
            <TableCell sx={{ width: '40%' }}>Value in the template</TableCell>
            <TableCell>What it reads in {modelName}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {Array.from(groups.entries()).map(([blocks, entries]) => (
            <React.Fragment key={blocks}>
              <TableRow>
                <TableCell colSpan={2} sx={{ bgcolor: 'action.hover', fontWeight: 600 }}>
                  {blocks ? <>Inside <code>{blocks}</code>, once for each item</> : 'Anywhere in the file'}
                </TableCell>
              </TableRow>
              {entries.map(entry => (
                <TableRow key={entry.path}>
                  <TableCell sx={{ fontFamily: 'monospace', overflowWrap: 'anywhere' }}>
                    {entry.path}
                    {entry.uses.filter(use => use !== 'value').map(use => (
                      <Tooltip key={use} title={USE_LABELS[use]}>
                        <Chip size="small" variant="outlined" label={use} sx={{ ml: 1 }} />
                      </Tooltip>
                    ))}
                  </TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>{describeValues(entry)}</TableCell>
                </TableRow>
              ))}
            </React.Fragment>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
};

export const ConfigurationTemplatesTab: React.FC<ConfigurationTemplatesTabProps> = ({
  project,
  metamodelName,
  inputModel,
  inputModelProblem
}) => {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [view, setView] = useState<'code' | 'values'>('code');
  const templates = project?.templates;
  const assets = project?.assets;
  const previews = useMemo<Array<TemplatePreview | undefined>>(
    () => (templates || []).map(template => (inputModel ? codeGenerationService.previewTemplate(inputModel.id, template, assets) : undefined)),
    [templates, assets, inputModel]
  );

  if (!project || !templates) {
    return (
      <Typography variant="body2" color="textSecondary" align="center">
        Select a generator configuration to see its templates.
      </Typography>
    );
  }
  if (templates.length === 0) {
    return (
      <Typography variant="body2" color="textSecondary" align="center">
        {project.name} has no templates, so Generate Code writes no files.
      </Typography>
    );
  }

  const index = Math.min(selectedIndex, templates.length - 1);
  const template = templates[index];
  const preview = previews[index];
  const fileCount = templates.reduce((count, entry) => count + 1 + (entry.packages?.length || 0), 0);
  const packedCount = fileCount - templates.length;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', gap: 1 }}>
      <Box>
        <Typography variant="h6">{project.name}</Typography>
        {project.description && (
          <Typography variant="body2" color="text.secondary">{project.description}</Typography>
        )}
        <Typography variant="body2" sx={{ mt: 1 }}>
          Target metamodel: <strong>{metamodelName}</strong>. Input model: <strong>{inputModel ? inputModel.name : 'none'}</strong>.
        </Typography>
        {inputModel ? (
          <Typography variant="body2">
            Generate Code writes {fileCount} {fileCount === 1 ? 'file' : 'files'} from {inputModel.name}: one for each of the {templates.length} templates below
            {packedCount > 0 ? `, plus ${packedCount} packed ${packedCount === 1 ? 'file' : 'files'} built from them` : ''}.
            Pick a template to see it as written, the file it writes, and the model values it reads.
          </Typography>
        ) : (
          <Alert severity="warning" sx={{ mt: 1 }}>
            {inputModelProblem || 'There is no model to read.'} The templates are shown as written, without their output.
          </Alert>
        )}
      </Box>

      <Box sx={{ display: 'flex', flex: 1, minHeight: 0, gap: 2 }}>
        <List dense sx={{ width: 280, flexShrink: 0, borderRight: '1px solid #eee', overflowY: 'auto' }} aria-label="Templates">
          {templates.map((entry, position) => {
            const entryPreview = previews[position];
            return (
              <ListItemButton key={entry.id} selected={position === index} onClick={() => setSelectedIndex(position)}>
                <ListItemText
                  primary={
                    <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <Box component="span" sx={{ fontFamily: 'monospace', overflowWrap: 'anywhere' }}>
                        {entryPreview?.filename || entry.outputPattern}
                      </Box>
                      {entryPreview?.error && (
                        <Tooltip title="This template fails with the input model">
                          <ErrorOutlineIcon color="error" fontSize="small" />
                        </Tooltip>
                      )}
                    </Box>
                  }
                  secondary={[entry.name, LANGUAGE_LABELS[entry.language], packagesText(entry)].filter(Boolean).join(' · ')}
                />
              </ListItemButton>
            );
          })}
        </List>

        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>{template.name}</Typography>
            <Chip size="small" label={LANGUAGE_LABELS[template.language]} />
            {template.settings && Object.entries(template.settings).map(([name, value]) => (
              <Chip key={name} size="small" variant="outlined" label={`settings.${name} = ${value}`} />
            ))}
          </Box>
          <Typography variant="body2" color="text.secondary">
            Writes <code>{preview?.filename || template.outputPattern}</code>
            {preview && preview.filename !== template.outputPattern && <> from the file name pattern <code>{template.outputPattern}</code></>}.
            {' '}Highlighted parts of the template are read from the model; everything else is copied into the file as written.
          </Typography>

          <Tabs value={view} onChange={(event, value) => setView(value)} sx={{ minHeight: 40 }}>
            <Tab value="code" label="Template and output" sx={{ minHeight: 40 }} />
            <Tab value="values" label={`Model values${preview ? ` (${preview.values.length})` : ''}`} sx={{ minHeight: 40 }} disabled={!preview} />
          </Tabs>

          <Box sx={{ flex: 1, minHeight: 320, display: 'flex', gap: 1, pt: 1 }}>
            {view === 'code' || !preview ? (
              <>
                <CodePane title="Template, as written">
                  <CodeMirror value={template.templateContent} extensions={sourceExtensions} theme="dark" />
                </CodePane>
                <CodePane title={inputModel ? `Output from ${inputModel.name}` : 'Output'}>
                  {preview?.error ? (
                    <Alert severity="error" sx={{ m: 1 }}>
                      This template fails with {inputModel?.name}, so Generate Code leaves its file out: {preview.error}
                    </Alert>
                  ) : preview ? (
                    <CodeMirror value={preview.content} extensions={readOnlyExtensions} theme="dark" />
                  ) : (
                    <Typography variant="body2" sx={{ p: 2, color: '#d4d4d4' }}>No input model, so there is no output to show.</Typography>
                  )}
                </CodePane>
              </>
            ) : (
              <ModelValuesTable values={preview.values} modelName={inputModel?.name || 'the model'} />
            )}
          </Box>
        </Box>
      </Box>
    </Box>
  );
};
