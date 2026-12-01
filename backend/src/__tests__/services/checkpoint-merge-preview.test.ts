import { ProjectArtifactManifest, ProjectArtifactRef, ProjectArtifactSnapshot } from '../../../../shared/types';
import { compareCheckpointManifests, findMergeBase, mergeArtifactCollision } from '../../services/lifecycle/checkpoint-merge-preview';

const snapshot = (type: ProjectArtifactRef['type'], id: string, version = 'base', dependencies: ProjectArtifactRef[] = []): ProjectArtifactSnapshot => ({
  type, id, contentHash: `${id}:${version}`, name: id, dependencies, data: {},
});
const manifest = (artifacts: ProjectArtifactSnapshot[], project = { name: 'Warehouse' } as ProjectArtifactManifest['project']): ProjectArtifactManifest => ({
  schemaVersion: 1, projectId: 'project', project, artifacts, contentHash: 'fixture',
});

it('reports independent edits and identical changes, omitting unchanged artifacts and settings', () => {
  const base = manifest([snapshot('model', 'combined'), snapshot('model', 'removed'), snapshot('model', 'unchanged')]);
  const source = manifest([snapshot('model', 'combined', 'edited'), snapshot('model', 'unchanged')]);
  const target = manifest([
    snapshot('model', 'combined', 'edited'), snapshot('model', 'removed'), snapshot('model', 'unchanged'),
    snapshot('view', 'new'),
  ], { name: 'Warehouse', description: 'Draft layout' });

  const result = compareCheckpointManifests(base, source, target);
  expect(result.changes).toMatchObject([
    { id: 'combined', disposition: 'both', source: { kind: 'changed' }, target: { kind: 'changed' } },
    { id: 'removed', disposition: 'source', source: { kind: 'removed' } },
    { id: 'new', disposition: 'target', target: { kind: 'added' } },
  ]);
  expect(result.projectChanges).toEqual([
    { field: 'description', disposition: 'target', base: null, source: null, target: 'Draft layout' },
  ]);
  expect(result.missingDependencies).toEqual([]);
});

it('distinguishes a removal versus an edit and preserves the names on either side', () => {
  const original = snapshot('model', 'layout');
  const base = manifest([original]);
  const source = manifest([], { name: 'Forward layout' });
  const target = manifest([{ ...snapshot('model', 'layout', 'modified'), name: 'Modified layout' }], { name: 'Reverse layout' });

  const result = compareCheckpointManifests(base, source, target);
  expect(result.changes).toMatchObject([{
    name: 'Modified layout', disposition: 'conflict',
    source: { kind: 'removed', name: 'layout' }, target: { kind: 'changed', name: 'Modified layout' },
  }]);
  expect(result.projectChanges).toEqual([{
    field: 'name', disposition: 'conflict', base: 'Warehouse', source: 'Forward layout', target: 'Reverse layout',
  }]);
});

it('reports dependency gaps caused by combining independent edits', () => {
  const language = snapshot('metamodel', 'Warehouse DSL');
  const model = snapshot('model', 'Floor layout', 'new', [{ type: language.type, id: language.id }]);
  const result = compareCheckpointManifests(manifest([language]), manifest([]), manifest([language, model]));

  expect(result.missingDependencies).toEqual([{
    artifact: { type: 'model', id: model.id, name: model.name },
    dependency: { type: 'metamodel', id: language.id, name: language.name },
  }]);
});

it('leaves a dependency open when the dependency itself has competing edits', () => {
  const language = snapshot('metamodel', 'Warehouse DSL');
  const model = snapshot('model', 'Floor layout', 'new', [{ type: language.type, id: language.id }]);
  const result = compareCheckpointManifests(
    manifest([language]), manifest([]), manifest([snapshot(language.type, language.id, 'changed'), model])
  );

  expect(result.changes).toMatchObject([{ id: language.id, disposition: 'conflict' }, { id: model.id, disposition: 'target' }]);
  expect(result.missingDependencies).toEqual([]);
});

it('rejects incomparable common checkpoints instead of treating their sequence as ancestry', () => {
  const edges = ['source', 'target'].flatMap(checkpointId =>
    ['first', 'second'].map(parentCheckpointId => ({ checkpointId, parentCheckpointId }))
  );
  expect(findMergeBase(edges, 'source', 'target')).toBeUndefined();
  expect(findMergeBase([...edges, { checkpointId: 'second', parentCheckpointId: 'first' }], 'source', 'target')).toBe('second');
});

it('detects a storage key collision even when two artifact IDs have independent edits', () => {
  const first = { ...snapshot('epackage', 'language-a'), data: { nsURI: 'urn:warehouse' } };
  const second = { ...snapshot('epackage', 'language-b'), data: { nsURI: 'urn:warehouse' } };
  const result = compareCheckpointManifests(manifest([]), manifest([first]), manifest([second]));
  expect(result.changes.map(change => change.disposition)).toEqual(['source', 'target']);
  expect(mergeArtifactCollision(result.artifacts)).toMatch(/duplicate epackage/);
});
