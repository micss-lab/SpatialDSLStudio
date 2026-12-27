import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Container, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useProject } from '../../contexts/ProjectContext';
import { metamodelService } from '../../services/metamodel';
import { modelService } from '../../services/model';
import { AnalysisTab } from './AnalysisTab';
import { BehavioursTab } from './BehavioursTab';
import { LanguageTab } from './LanguageTab';
import { BehaviourTab, BehaviourTabProps } from './types';

const TABS: Array<{ value: BehaviourTab; label: string; content: React.FC<BehaviourTabProps> }> = [
  { value: 'language', label: 'Language', content: LanguageTab },
  { value: 'behaviours', label: 'Behaviours', content: BehavioursTab },
  { value: 'analysis', label: 'Check and run', content: AnalysisTab },
];

/** State machines and Petri nets of a project: set up a language, add behaviours to a model, check them and run them. */
export const BehavioursPage: React.FC = () => {
  const { project, can } = useProject();
  const [params, setParams] = useSearchParams();
  const [, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion(version => version + 1), []);

  const metamodels = metamodelService.getAllMetamodels();
  const requestedModel = modelService.getModelById(params.get('model') || '');
  const metamodel = metamodels.find(candidate => candidate.id === (params.get('metamodel') || requestedModel?.conformsTo))
    || metamodels.find(candidate => (candidate.imports || []).length > 0)
    || metamodels[0];
  const models = metamodel ? modelService.getModelsByMetamodelId(metamodel.id) : [];
  const model = models.find(candidate => candidate.id === requestedModel?.id) || models[0];
  const tab = TABS.find(({ value }) => value === params.get('tab'))?.value || 'language';

  const select = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    Object.entries(changes).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key)));
    setParams(next, { replace: true });
  };
  // A tab stays mounted after the first visit, so unsaved rules and results survive a change of tab.
  const [visited, setVisited] = useState<BehaviourTab[]>([tab]);
  useEffect(() => { setVisited(tabs => (tabs.indexOf(tab) >= 0 ? tabs : [...tabs, tab])); }, [tab]);

  return (
    <Container maxWidth="lg" sx={{ py: 4 }}>
      <Stack spacing={2}>
        <Typography component="h1" variant="h4">Behaviours</Typography>
        <Typography color="text.secondary">
          Say what the elements of your language do over time. Then check the whole system and run it.
        </Typography>
        {!metamodel ? (
          <Alert severity="info">This project has no metamodel yet. Make one on the Metamodels page.</Alert>
        ) : (
          <>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField select size="small" label="Metamodel" value={metamodel.id} sx={{ minWidth: 240 }}
                onChange={event => select({ metamodel: event.target.value, model: '' })}>
                {metamodels.map(item => <MenuItem key={item.id} value={item.id}>{item.name}</MenuItem>)}
              </TextField>
              {models.length > 0 && model && (
                <TextField select size="small" label="Model" value={model.id} sx={{ minWidth: 240 }}
                  onChange={event => select({ metamodel: metamodel.id, model: event.target.value })}>
                  {models.map(item => <MenuItem key={item.id} value={item.id}>{item.name}</MenuItem>)}
                </TextField>
              )}
            </Stack>
            <Tabs value={tab} onChange={(_, value) => select({ tab: value })} aria-label="Behaviour steps">
              {TABS.map(item => <Tab key={item.value} value={item.value} label={item.label} />)}
            </Tabs>
            {TABS.filter(({ value }) => value === tab || visited.includes(value)).map(({ value, content: Content }) => (
              <div key={`${value}/${metamodel.id}/${model?.id || ''}`} hidden={value !== tab}>
                <Content projectId={project.id} metamodel={metamodel} model={model} models={models}
                  canEditLanguage={can('metamodel.update')} canEditModel={can('model.update')}
                  onChanged={refresh} onOpenTab={next => select({ tab: next })} />
              </div>
            ))}
          </>
        )}
      </Stack>
    </Container>
  );
};
