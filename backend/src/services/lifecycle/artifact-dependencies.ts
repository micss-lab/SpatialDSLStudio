import { ProjectArtifactRef, ProjectArtifactType } from '../../../../shared/types';

export type DependencyTargets = Record<'epackage' | 'metamodel' | 'viewpoint' | 'model' | 'view' | 'file', Set<string>>;

const refKey = ({ type, id }: ProjectArtifactRef): string => `${type}:${id}`;

const fileReferences = (value: unknown, knownFileIds: Set<string>): ProjectArtifactRef[] => {
  const found = new Set<string>();
  const visit = (candidate: unknown, key?: string): void => {
    if (Array.isArray(candidate)) {
      candidate.forEach(item => visit(item, key));
      return;
    }
    if (!candidate || typeof candidate !== 'object') {
      if (
        typeof candidate === 'string'
        && key?.toLowerCase().endsWith('fileid')
        && knownFileIds.has(candidate)
      ) {
        found.add(candidate);
      }
      return;
    }
    Object.entries(candidate as Record<string, unknown>).forEach(([childKey, child]) => (
      visit(child, childKey)
    ));
  };
  visit(value);
  return [...found].sort().map(id => ({ type: 'file', id }));
};

function directReferences(type: ProjectArtifactType, data: Record<string, any>, targets: DependencyTargets): ProjectArtifactRef[] {
  switch (type) {
    case 'metamodel':
      return data.conformsToId ? [{ type: 'epackage', id: data.conformsToId }] : [];
    case 'viewpoint':
      return [{ type: 'metamodel', id: data.metamodelId }];
    case 'model':
      return [{ type: 'metamodel', id: data.conformsToId }];
    case 'view':
      return [
        { type: 'model', id: data.modelId },
        ...(data.viewpointId ? [{ type: 'viewpoint' as const, id: data.viewpointId }] : []),
      ];
    case 'transformation':
      return data.diagramId ? [{ type: 'view', id: data.diagramId }] : [];
    case 'generator':
      return data.targetMetamodelId ? [{ type: 'metamodel', id: data.targetMetamodelId }] : [];
    case 'test':
      if (!data.modelId) return [];
      if (targets.model.has(data.modelId)) return [{ type: 'model', id: data.modelId }];
      if (targets.metamodel.has(data.modelId)) return [{ type: 'metamodel', id: data.modelId }];
      return [];
    default:
      return [];
  }
}

export function artifactDependencies(
  type: ProjectArtifactType, data: Record<string, any>, targets: DependencyTargets
): ProjectArtifactRef[] {
  const unique = new Map<string, ProjectArtifactRef>();
  const files = type === 'file' ? [] : fileReferences(data, targets.file);
  [...directReferences(type, data, targets), ...files].forEach(dependency => unique.set(refKey(dependency), dependency));
  return [...unique.values()].sort((left, right) => refKey(left).localeCompare(refKey(right)));
}

export function dependencyTargets(artifacts: Iterable<ProjectArtifactRef>): DependencyTargets {
  const targets: DependencyTargets = {
    epackage: new Set(), metamodel: new Set(), viewpoint: new Set(), model: new Set(), view: new Set(), file: new Set(),
  };
  for (const { type, id } of artifacts) targets[type as keyof DependencyTargets]?.add(id);
  return targets;
}

export function missingTarget(dependencies: ProjectArtifactRef[], targets: DependencyTargets): ProjectArtifactRef | undefined {
  return dependencies.find(dependency => targets[dependency.type as keyof DependencyTargets]?.has(dependency.id) === false);
}
