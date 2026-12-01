import {
  CheckpointMergeArtifactChange,
  CheckpointMergeDisposition,
  CheckpointMergePreview,
  CheckpointMergeResolutions,
  CheckpointMergeSide,
  ProjectArtifactManifest,
  ProjectArtifactRef,
  ProjectArtifactSnapshot,
} from '../../../../shared/types';
import { artifactDependencies, dependencyTargets } from './artifact-dependencies';
import { contentHash } from './canonical';

const keyFor = ({ type, id }: ProjectArtifactRef): string => `${type}:${id}`;
const artifactMap = (manifest: ProjectArtifactManifest) => new Map(manifest.artifacts.map(artifact => [keyFor(artifact), artifact]));

function disposition<T>(base: T, source: T, target: T): CheckpointMergeDisposition | undefined {
  if (source === target) return source === base ? undefined : 'both';
  if (source === base) return 'target';
  if (target === base) return 'source';
  return 'conflict';
}

function edit(base?: ProjectArtifactSnapshot, current?: ProjectArtifactSnapshot): CheckpointMergeArtifactChange['source'] {
  if (base?.contentHash === current?.contentHash) return undefined;
  if (!current) return { kind: 'removed', name: base!.name };
  return { kind: base ? 'changed' : 'added', name: current.name };
}

const named = ({ type, id }: ProjectArtifactRef, name = id) => ({ type, id, name });

export interface ComposedMerge extends Pick<CheckpointMergePreview, 'changes' | 'projectChanges' | 'missingDependencies'> {
  artifacts: ProjectArtifactSnapshot[];
  project: ProjectArtifactManifest['project'];
  invalidResolutions: string[];
}

export function compareCheckpointManifests(
  base: ProjectArtifactManifest,
  source: ProjectArtifactManifest,
  target: ProjectArtifactManifest,
  resolutions: CheckpointMergeResolutions = {}
): ComposedMerge {
  const choices = new Map<string, CheckpointMergeSide>();
  const invalid = new Set<string>();
  const choose = (key: string, keep: CheckpointMergeSide) => {
    if (choices.has(key)) invalid.add(key);
    else choices.set(key, keep);
  };
  resolutions.artifacts?.forEach(choice => choose(keyFor(choice), choice.keep));
  resolutions.project?.forEach(choice => choose(`project:${choice.field}`, choice.keep));
  const applied = new Set<string>();
  const resolve = (key: string, outcome?: CheckpointMergeDisposition) => {
    const resolution = outcome === 'conflict' ? choices.get(key) : undefined;
    if (resolution) applied.add(key);
    return resolution;
  };

  const baseArtifacts = artifactMap(base);
  const sourceArtifacts = artifactMap(source);
  const targetArtifacts = artifactMap(target);
  const keys = Array.from(new Set([...baseArtifacts.keys(), ...sourceArtifacts.keys(), ...targetArtifacts.keys()])).sort();
  const changes: CheckpointMergePreview['changes'] = [];
  const resolved = new Map<string, ProjectArtifactSnapshot>();
  const conflicts = new Set<string>();

  for (const key of keys) {
    const original = baseArtifacts.get(key);
    const incoming = sourceArtifacts.get(key);
    const destination = targetArtifacts.get(key);
    const outcome = disposition(original?.contentHash, incoming?.contentHash, destination?.contentHash);
    const resolution = resolve(key, outcome);
    if (outcome) {
      const artifact = destination ?? incoming ?? original!;
      changes.push({
        ...named(artifact, artifact.name),
        disposition: outcome,
        source: edit(original, incoming),
        target: edit(original, destination),
        ...(resolution && { resolution }),
      });
    }
    if (outcome === 'conflict' && !resolution) {
      conflicts.add(key);
    } else {
      const artifact = (resolution ?? outcome) === 'source' ? incoming : destination;
      if (artifact) resolved.set(key, artifact);
    }
  }

  const missingDependencies: CheckpointMergePreview['missingDependencies'] = [];
  for (const artifact of resolved.values()) {
    for (const dependency of artifact.dependencies) {
      const key = keyFor(dependency);
      if (resolved.has(key) || conflicts.has(key)) continue;
      const previous = baseArtifacts.get(key) ?? sourceArtifacts.get(key) ?? targetArtifacts.get(key);
      missingDependencies.push({ artifact: named(artifact, artifact.name), dependency: named(dependency, previous?.name) });
    }
  }

  const projectChanges: CheckpointMergePreview['projectChanges'] = [];
  const project = { ...target.project };
  for (const field of ['name', 'description'] as const) {
    const original = base.project[field] ?? null;
    const incoming = source.project[field] ?? null;
    const destination = target.project[field] ?? null;
    const outcome = disposition(original, incoming, destination);
    const resolution = resolve(`project:${field}`, outcome);
    if (outcome) {
      projectChanges.push({
        field, disposition: outcome, base: original, source: incoming, target: destination, ...(resolution && { resolution }),
      });
    }
    if ((resolution ?? outcome) === 'source') {
      if (incoming !== null) project[field] = incoming;
      else delete project.description;
    }
  }

  [...choices.keys()].filter(key => !applied.has(key)).forEach(key => invalid.add(key));
  return {
    changes, projectChanges, missingDependencies, project,
    artifacts: withMergedDependencies(resolved.values()),
    invalidResolutions: [...invalid].sort(),
  };
}

// Soft references (test targets, file IDs in data) are recorded only when the
// target exists, so a kept version can gain a dependency from the other side.
function withMergedDependencies(artifacts: Iterable<ProjectArtifactSnapshot>): ProjectArtifactSnapshot[] {
  const kept = [...artifacts];
  const targets = dependencyTargets(kept);
  return kept.map(artifact => {
    const dependencies = artifactDependencies(artifact.type, artifact.data, targets);
    if (dependencies.map(keyFor).join() === artifact.dependencies.map(keyFor).join()) return artifact;
    const { contentHash: _recorded, ...input } = { ...artifact, dependencies };
    return { ...input, contentHash: contentHash(input) };
  });
}

export type CheckpointEdge = { checkpointId: string; parentCheckpointId: string };

function parentMap(edges: CheckpointEdge[]): Map<string, string[]> {
  const parents = new Map<string, string[]>();
  for (const { checkpointId, parentCheckpointId } of edges) {
    const existing = parents.get(checkpointId);
    if (existing) existing.push(parentCheckpointId);
    else parents.set(checkpointId, [parentCheckpointId]);
  }
  return parents;
}

function ancestorsIn(parents: Map<string, string[]>, id: string): Set<string> {
  const seen = new Set<string>();
  const pending = [id];
  while (pending.length) {
    const next = pending.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    for (const parent of parents.get(next) ?? []) pending.push(parent);
  }
  return seen;
}

export function checkpointAncestors(edges: CheckpointEdge[], id: string): Set<string> {
  return ancestorsIn(parentMap(edges), id);
}

export function findMergeBase(edges: CheckpointEdge[], sourceId: string, targetId: string): string | undefined {
  const parents = parentMap(edges);
  const target = ancestorsIn(parents, targetId);
  const common = [...ancestorsIn(parents, sourceId)].filter(id => target.has(id));
  // Common checkpoints include all their parents. A unique base is the only
  // common checkpoint with no child in the common set.
  const older = new Set(common.flatMap(id => parents.get(id) ?? []));
  const bases = common.filter(id => !older.has(id));
  return bases.length === 1 ? bases[0] : undefined;
}

export function mergeArtifactCollision(artifacts: ProjectArtifactSnapshot[]): string | undefined {
  const keys = new Set<string>();
  for (const artifact of artifacts) {
    const { data } = artifact;
    const key = artifact.type === 'epackage' ? JSON.stringify(['epackage', data.nsURI])
      : artifact.type === 'viewpoint' ? JSON.stringify(['viewpoint', data.metamodelId, data.name, data.userId])
      : undefined;
    if (!key) continue;
    if (keys.has(key)) return `Combining these changes creates a duplicate ${artifact.type} entry for ${artifact.name}.`;
    keys.add(key);
  }
  return undefined;
}
