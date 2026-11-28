import { randomUUID } from 'node:crypto';
import { ProjectArtifactSnapshot, ProjectArtifactType } from '../../../../shared/types';
import { ApiError } from '../../middleware/errorHandler';

export type ArtifactWrite = Pick<ProjectArtifactSnapshot, 'type' | 'id' | 'data'>;

const isRecord = (value: unknown): value is Record<string, unknown> => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
);

/** Preserve embedded identities used within the checkpoint and reassign globally stored artifact IDs. */
export function artifactsForFork(artifacts: ProjectArtifactSnapshot[], userId: string): ArtifactWrite[] {
  const ids = new Map(artifacts.map(artifact => [`${artifact.type}:${artifact.id}`, randomUUID()]));

  return artifacts.map(artifact => {
    const reference = (type: ProjectArtifactType, id: string): string => {
      const mapped = ids.get(`${type}:${id}`);
      if (!mapped) throw new ApiError(409, `${artifact.name} references a ${type} missing from this checkpoint.`);
      return mapped;
    };

    const optional = (type: ProjectArtifactType, id: unknown) => (
      typeof id === 'string' && id ? reference(type, id) : id
    );
    const mapEmbedded = (value: unknown, update: (item: unknown) => unknown) => Array.isArray(value) ? value.map(update) : value;
    const notation = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(notation);
      if (!isRecord(value)) return value;
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [
        key, (key === 'imageFileId' || key === 'modelFileId') && typeof item === 'string'
          ? optional('file', item)
          : notation(item),
      ]));
    };

    const legacyAppearance = (value: unknown): unknown => {
      if (typeof value !== 'string') return notation(value);
      let parsed: unknown;
      try {
        parsed = JSON.parse(value);
      } catch {
        return value;
      }
      if (!isRecord(parsed)) return value;
      const mapped = notation(parsed);
      return JSON.stringify(mapped) === JSON.stringify(parsed) ? value : JSON.stringify(mapped);
    };

    const element = (value: unknown) => {
      if (!isRecord(value)) return value;
      const { style, presentation } = value;
      return {
        ...value,
        ...(isRecord(style) && 'appearance' in style && {
          style: { ...style, appearance: legacyAppearance(style.appearance) },
        }),
        ...(isRecord(presentation) && 'appearance' in presentation && {
          presentation: { ...presentation, appearance: notation(presentation.appearance) },
        }),
      };
    };
    const pattern = (value: unknown) => (
      isRecord(value) && 'diagramId' in value
        ? { ...value, diagramId: optional('view', value.diagramId) }
        : value
    );

    const data: ProjectArtifactSnapshot['data'] = { ...artifact.data, userId };
    const id = reference(artifact.type, artifact.id);
    switch (artifact.type) {
      case 'metamodel':
        data.conformsToId = reference('epackage', data.conformsToId);
        data.classes = mapEmbedded(data.classes, cls => isRecord(cls) && 'concreteSyntax' in cls
          ? { ...cls, concreteSyntax: notation(cls.concreteSyntax) } : cls);
        break;
      case 'viewpoint':
        data.metamodelId = reference('metamodel', data.metamodelId);
        data.representationDescriptions = mapEmbedded(data.representationDescriptions, description => (
          isRecord(description) ? { ...(notation(description) as Record<string, unknown>), viewpointId: id } : description
        ));
        data.sharedConcreteSyntax = notation(data.sharedConcreteSyntax);
        break;
      case 'model':
        data.conformsToId = reference('metamodel', data.conformsToId);
        data.metamodelId = data.conformsToId;
        data.elements = mapEmbedded(data.elements, element);
        break;
      case 'view':
        data.modelId = reference('model', data.modelId);
        data.viewpointId = optional('viewpoint', data.viewpointId);
        data.elements = mapEmbedded(data.elements, element);
        break;
      case 'transformation':
        data.diagramId = optional('view', data.diagramId);
        data.lhs = pattern(data.lhs);
        data.rhs = pattern(data.rhs);
        data.nacs = mapEmbedded(data.nacs, pattern);
        break;
      case 'generator':
        data.targetMetamodelId = optional('metamodel', data.targetMetamodelId);
        data.templates = mapEmbedded(data.templates, template => isRecord(template) && 'targetMetamodelId' in template
          ? { ...template, targetMetamodelId: optional('metamodel', template.targetMetamodelId) } : template);
        break;
      case 'test':
        if (data.modelId) {
          const type = ids.has(`model:${data.modelId}`) ? 'model' : 'metamodel';
          data.modelId = reference(type, data.modelId);
        }
        break;
    }

    return { id, type: artifact.type, data };
  });
}
