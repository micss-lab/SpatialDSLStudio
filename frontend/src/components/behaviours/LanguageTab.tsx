import React, { useState } from 'react';
import { Alert, Button, Stack, Typography } from '@mui/material';
import { Metamodel } from '../../models/types';
import { WordSetting, behaviourLanguage } from '../../services/behaviour/behaviour-net';
import { BehaviourRules, emptyRules, rulesOf } from '../../services/behaviour/rules';
import {
  BehaviourKinds, WordUses, addTransitionLink, addWords, ownerClasses, reasonOf, rebaseRules, removeWord, saveLanguage, setUpLanguage,
  unusableWords, withRules, withoutWordRule, wordUses,
} from '../../services/behaviour-setup';
import { modelService } from '../../services/model';
import { viewpointService } from '../../services/viewpoint.service';
import { useRulesDraft } from './RulesDraft';
import { RulesEditor } from './RulesEditor';
import { SetupConfirmDialog } from './SetupConfirmDialog';
import { SetupForm } from './SetupForm';
import { SetupLanguageParts } from './SetupLanguageParts';
import { useSave } from './SetupSave';
import { BehaviourTabProps } from './types';

const modelsOf = (metamodel: Metamodel) => modelService.getModelsByMetamodelId(metamodel.id);

const NO_DIAGRAMS: BehaviourKinds = { stateMachines: false, petriNets: false };

interface LanguageRulesProps {
  metamodel: Metamodel;
  stored: BehaviourRules;
  readOnly: boolean;
  busy: boolean;
  /** Saves the metamodel that `change` makes from the current one. */
  onSave: (change: (current: Metamodel) => Metamodel) => Promise<boolean>;
}

const LanguageRules: React.FC<LanguageRulesProps> = ({ metamodel, stored, readOnly, busy, onSave }) => {
  const { rules, changed, change, discard } = useRulesDraft(metamodel.id, stored);
  const [removing, setRemoving] = useState<{ setting: WordSetting; word: string; uses: WordUses } | null>(null);
  const models = modelsOf(metamodel);

  const unusable = [...unusableWords(metamodel, models, 'guardWords'), ...unusableWords(metamodel, models, 'actionWords')];

  const addWord = (setting: WordSetting, word: string) => onSave(current => {
    const language = behaviourLanguage(current);
    const { words } = setting === 'guardWords' ? language.guards : language.actions;
    if (words && words.indexOf(word) >= 0) throw new Error(`The language already has the word "${word}".`);
    return addWords(current, setting, [word], modelsOf(current));
  });
  const remove = async (setting: WordSetting, word: string) => {
    setRemoving(null);
    const saved = await onSave(current => {
      const { blockedBy } = wordUses(current, [], rules, setting, word);
      if (blockedBy) throw new Error(`Studio cannot remove "${word}". ${blockedBy}`);
      return removeWord(current, setting, word);
    });
    if (saved && changed) change(withoutWordRule(rules, setting, word));
  };

  return (
    <>
      {unusable.length > 0 && (
        <Alert severity="warning">
          These steps use a word that cannot be in a word list, for example because it has a space. Change the word in the step:
          <ul>
            {unusable.slice(0, 10).map((use, index) => <li key={index}>{`${use.name} (model ${use.model}): "${use.word}"`}</li>)}
            {unusable.length > 10 && <li>and {unusable.length - 10} more</li>}
          </ul>
        </Alert>
      )}
      <RulesEditor metamodel={metamodel} rules={rules} changed={changed} readOnly={readOnly} busy={busy} onChange={change} onDiscard={discard}
        onSave={() => onSave(current => withRules(current, rebaseRules(stored, rules, rulesOf(current))))}
        onAddWord={addWord}
        onRemoveWord={(setting, word) => {
          const uses = wordUses(metamodel, models, rules, setting, word);
          if (uses.rule || uses.transitions.length > 0) setRemoving({ setting, word, uses });
          else remove(setting, word);
        }} />
      <SetupConfirmDialog open={removing !== null} title={`Remove the word "${removing?.word || ''}"?`} action="Remove word"
        onCancel={() => setRemoving(null)} onConfirm={() => { if (removing) remove(removing.setting, removing.word); }}>
        {removing?.uses.rule && <Typography gutterBottom>Its rule goes away too.</Typography>}
        {removing && removing.uses.transitions.length > 0 && (
          <>
            <Typography>These steps use the word, and will need another one:</Typography>
            <ul>
              {removing.uses.transitions.slice(0, 10).map((use, index) => <li key={index}>{use.name} (model {use.model})</li>)}
              {removing.uses.transitions.length > 10 && <li>and {removing.uses.transitions.length - 10} more</li>}
            </ul>
          </>
        )}
      </SetupConfirmDialog>
    </>
  );
};

/** Sets up the behaviours of a language, and says what its words mean. */
export const LanguageTab: React.FC<BehaviourTabProps> = ({ metamodel, canEditLanguage, onChanged, onOpenTab }) => {
  const { busy, error, run, clearError } = useSave();
  const [restarting, setRestarting] = useState(false);
  const [done, setDone] = useState(false);

  const save = async (change: (current: Metamodel) => Metamodel, kinds?: BehaviourKinds): Promise<boolean> => {
    const saved = await run(() => saveLanguage(metamodel.id, change, kinds));
    onChanged();
    return saved;
  };
  const setUp = behaviourLanguage(metamodel).importsLibrary && ownerClasses(metamodel).length > 0;
  let stored: BehaviourRules | undefined;
  let broken = '';
  try {
    stored = rulesOf(metamodel);
  } catch (rulesError) {
    broken = reasonOf(rulesError);
  }

  return (
    <Stack spacing={2}>
      {error && <Alert severity="error" onClose={clearError}>{error}</Alert>}
      {!canEditLanguage && <Alert severity="info">You can read this page, but only a person who can change the metamodel can change it.</Alert>}
      {!setUp && canEditLanguage && (
        <SetupForm metamodel={metamodel} busy={busy} onSetUp={async setup => {
          if (await save(current => setUpLanguage(current, setup, modelsOf(current)), setup)) setDone(true);
        }} />
      )}
      {!setUp && !canEditLanguage && <Typography>This language has no behaviours yet.</Typography>}
      {setUp && (
        <>
          {done && (
            <Alert severity="success" onClose={() => setDone(false)}
              action={<Button color="inherit" size="small" onClick={() => onOpenTab('behaviours')}>Add a behaviour</Button>}>
              Behaviours are set up. The next step is to add a behaviour to a model, for example from a pattern.
            </Alert>
          )}
          <SetupLanguageParts metamodel={metamodel} viewpoints={viewpointService.getCachedViewpoints(metamodel.id)}
            readOnly={!canEditLanguage} busy={busy}
            onAddOwner={classId => save(current => setUpLanguage(
              current, { ...NO_DIAGRAMS, ownerClassIds: [classId], guardWords: [], actionWords: [] }, modelsOf(current)
            ))}
            onAddDiagram={kinds => save(current => current, kinds)}
            onAddLink={(name, targetClassId) => save(current => addTransitionLink(current, { name, targetClassId }), NO_DIAGRAMS)} />
          {stored ? (
            <LanguageRules metamodel={metamodel} stored={stored} readOnly={!canEditLanguage} busy={busy} onSave={save} />
          ) : (
            <Alert severity="error" action={canEditLanguage && (
              <Button color="inherit" size="small" disabled={busy} onClick={() => setRestarting(true)}>Start again</Button>
            )}>
              {broken} You can start again with no rules. The words of the language stay.
            </Alert>
          )}
        </>
      )}
      <SetupConfirmDialog open={restarting} title="Start again with no rules?" action="Delete the rules" onCancel={() => setRestarting(false)}
        onConfirm={() => {
          setRestarting(false);
          save(current => withRules(current, emptyRules()));
        }}>
        <Typography>Studio deletes the stored text of the rules, and you cannot get it back on this page.</Typography>
      </SetupConfirmDialog>
    </Stack>
  );
};
