import { ProjectArtifactManifest, ProjectArtifactRef, ProjectArtifactSnapshot } from '../../../../shared/types';
import { contentHash } from '../../services/lifecycle/canonical';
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

it('applies the chosen side of a removal versus an edit and of a project setting conflict', () => {
  const base = manifest([snapshot('epackage', 'layout')]);
  const source = manifest([], { name: 'Forward layout' });
  const target = manifest([{ ...snapshot('epackage', 'layout', 'modified'), name: 'Modified layout' }], { name: 'Reverse layout' });
  const layout = { type: 'epackage' as const, id: 'layout' };

  const removal = compareCheckpointManifests(base, source, target, {
    artifacts: [{ ...layout, keep: 'source' }], project: [{ field: 'name', keep: 'target' }],
  });
  expect(removal.changes).toMatchObject([{ id: 'layout', disposition: 'conflict', resolution: 'source' }]);
  expect(removal.projectChanges).toMatchObject([{ field: 'name', disposition: 'conflict', resolution: 'target' }]);
  expect(removal.artifacts).toEqual([]);
  expect(removal.project).toEqual({ name: 'Reverse layout' });

  const edit = compareCheckpointManifests(base, source, target, {
    artifacts: [{ ...layout, keep: 'target' }], project: [{ field: 'name', keep: 'source' }],
  });
  expect(edit.artifacts.map(artifact => artifact.name)).toEqual(['Modified layout']);
  expect(edit.project).toEqual({ name: 'Forward layout' });
  expect(edit.invalidResolutions).toEqual([]);
});

it('reports a dependency gap created by the chosen versions', () => {
  const language = snapshot('metamodel', 'language');
  const floor = { ...snapshot('model', 'floor', 'base', [{ type: 'metamodel', id: 'language' }]), data: { conformsToId: 'language' } };
  const base = manifest([language, floor]);
  const target = manifest([snapshot('metamodel', 'language', 'changed'), { ...floor, contentHash: 'floor:changed' }]);
  const keepFloor = { type: 'model' as const, id: 'floor', keep: 'target' as const };

  const gap = compareCheckpointManifests(base, manifest([]), target, {
    artifacts: [{ type: 'metamodel', id: 'language', keep: 'source' }, keepFloor],
  });
  expect(gap.missingDependencies).toEqual([{
    artifact: { type: 'model', id: 'floor', name: 'floor' }, dependency: { type: 'metamodel', id: 'language', name: 'language' },
  }]);
  const kept = compareCheckpointManifests(base, manifest([]), target, {
    artifacts: [{ type: 'metamodel', id: 'language', keep: 'target' }, keepFloor],
  });
  expect(kept.missingDependencies).toEqual([]);
  expect(kept.artifacts.map(artifact => artifact.id).sort()).toEqual(['floor', 'language']);
});

it('rejects choices for edits that do not conflict and repeated choices', () => {
  const base = manifest([snapshot('epackage', 'shared')]);
  const result = compareCheckpointManifests(base, manifest([snapshot('epackage', 'shared', 'edited')]), base, {
    artifacts: [{ type: 'epackage', id: 'shared', keep: 'target' }],
    project: [{ field: 'name', keep: 'source' }, { field: 'name', keep: 'target' }],
  });
  expect(result.changes).toMatchObject([{ id: 'shared', disposition: 'source' }]);
  expect(result.changes[0].resolution).toBeUndefined();
  expect(result.invalidResolutions).toEqual(['epackage:shared', 'project:name']);
});

it('records a test target that the kept version of the other side brings back', () => {
  const language = snapshot('metamodel', 'language');
  const check = { ...snapshot('test', 'check', 'base', [{ type: 'metamodel', id: 'language' }]), data: { modelId: 'language' } };
  const orphaned = { ...check, contentHash: 'check:orphaned', dependencies: [] };
  const result = compareCheckpointManifests(
    manifest([language, check]), manifest([orphaned]), manifest([snapshot('metamodel', 'language', 'changed'), check]),
    { artifacts: [{ type: 'metamodel', id: 'language', keep: 'target' }] }
  );

  expect(result.changes).toMatchObject([
    { id: 'language', disposition: 'conflict', resolution: 'target' },
    { id: 'check', disposition: 'source' },
  ]);
  const kept = result.artifacts.find(artifact => artifact.id === 'check')!;
  const { contentHash: recorded, ...input } = kept;
  expect(input.dependencies).toEqual([{ type: 'metamodel', id: 'language' }]);
  expect(recorded).toBe(contentHash(input));
});
