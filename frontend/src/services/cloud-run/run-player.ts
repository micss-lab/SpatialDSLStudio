import { DiagramElement, Metamodel, Model, RepresentationDescription, Viewpoint } from '../../models/types';
import { ElementTrack, ReportPose, SimulationReport } from '../simulation-results.service';
import { concreteSyntaxResolver } from '../diagram/concrete-syntax.resolver';
import { elementPlacement, isPlaced, placementLookup } from '../spatial';

const halfTurn = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180;

/** Where the element of a track is at a time, between two records on a straight line. */
export function trackPoseAt(track: ElementTrack, time: number): ReportPose {
  let low = 0;
  let high = track.t.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (track.t[middle] <= time) low = middle;
    else high = middle - 1;
  }
  const next = Math.min(low + 1, track.t.length - 1);
  const span = track.t[next] - track.t[low];
  const part = span > 0 ? Math.min(1, Math.max(0, (time - track.t[low]) / span)) : 0;
  const between = (values: number[]) => values[low] + (values[next] - values[low]) * part;
  return {
    x: between(track.x),
    y: between(track.y),
    z: between(track.z),
    rotationZ: track.rotationZ[low] + halfTurn(track.rotationZ[next] - track.rotationZ[low]) * part,
  };
}

/** The first and the last time of a run. */
export function runTimes(report: SimulationReport): { start: number; end: number } {
  const tracks = report.tracks ?? [];
  const start = tracks.reduce((least, track) => Math.min(least, track.t[0]), 0);
  const ends = [
    ...tracks.map(track => track.t[track.t.length - 1]),
    ...report.behaviour.flatMap(({ steps }) => steps.map(step => step.t)),
  ];
  return { start, end: ends.reduce((most, t) => Math.max(most, t), start + report.provenance.observation.durationS) };
}

export interface SceneNotation {
  viewpoint?: Viewpoint;
  representationDescription?: RepresentationDescription;
}

const shows = (representation: RepresentationDescription | undefined, classId: string): boolean => (
  !representation?.visibleMetaClassIds?.length || representation.visibleMetaClassIds.includes(classId)
);

/** The notation for the scene: the default diagram, or the first other diagram when the default shows nothing that has a place. */
export function sceneNotation(metamodel: Metamodel, viewpoints: Viewpoint[]): SceneNotation {
  const placementOf = placementLookup(metamodel);
  const placed = metamodel.classes.filter(metaClass => isPlaced(placementOf(metaClass.id)));
  const byDefault = <T extends { isDefault?: boolean }>(items: T[]) => [...items].sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));
  return byDefault(viewpoints.filter(viewpoint => viewpoint.metamodelId === metamodel.id))
    .flatMap(viewpoint => byDefault(viewpoint.representationDescriptions)
      .filter(representation => representation.kind === 'diagram')
      .map(representationDescription => ({ viewpoint, representationDescription })))
    .find(({ representationDescription }) => placed.some(metaClass => shows(representationDescription, metaClass.id))) ?? {};
}

/** The elements that have a place in the world and that the notation shows or that moved, as nodes that the 3D view can draw. */
export function sceneNodes(
  model: Model, metamodel: Metamodel, { viewpoint, representationDescription }: SceneNotation = {}, movedIds: ReadonlySet<string> = new Set()
): DiagramElement[] {
  const placementOf = placementLookup(metamodel);
  return model.elements.flatMap(element => {
    const kind = placementOf(element.modelElementId);
    if (!isPlaced(kind) || !(shows(representationDescription, element.modelElementId) || movedIds.has(element.id))) return [];
    const placement = elementPlacement(element, kind);
    if (!placement?.position) return [];
    return [{
      id: element.id,
      type: 'node' as const,
      modelElementId: element.modelElementId,
      placement,
      style: {
        ...element.style,
        linkedModelElementId: element.id,
        name: element.style?.name || element.name,
        appearance: JSON.stringify(concreteSyntaxResolver.resolve2D(element, metamodel, representationDescription, viewpoint)),
      },
    }];
  });
}
