import { PackedFile, PackedFormat, ReadModelLibraryFile, packScene } from './ar-package';
import { UsdPrimSpec, parseUsda } from './usda';

export interface RecordingHeader {
  schema: string;
  source?: string;
  bundleFingerprint?: string | null;
  controlledElementIds?: string[];
}

export interface RecordingSample {
  t: number;
  elementId: string;
  /** World position in metres and heading about +Z in degrees. */
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface RunRecording {
  header: RecordingHeader;
  samples: RecordingSample[];
}

export const RECORDING_SCHEMA = 'spatialdsl.observations/1';

/** Apple's AR viewers time animation in seconds and work best at multiples of 30 frames per second. */
export const REPLAY_FRAMES_PER_SECOND = 30;

const MOVEMENT_TOLERANCE = 1e-6;

/**
 * Reads a run recording: a JSON header line, then one JSON sample per line.
 * A line with a `kind`, such as a behaviour transition, is not a pose sample and is skipped.
 */
export const parseRunRecording = (text: string): RunRecording => {
  const lines = text.split(/\r?\n/).map((line, index) => ({ line: line.trim(), number: index + 1 })).filter(item => item.line);
  if (lines.length < 2) throw new Error('A run recording needs a header line and at least one sample');
  let header: RecordingHeader;
  try {
    header = JSON.parse(lines[0].line);
  } catch {
    throw new Error('The first line of a run recording must be its JSON header');
  }
  if (header?.schema !== RECORDING_SCHEMA) {
    throw new Error(`This is not a run recording: its header names schema ${JSON.stringify(header?.schema)}, not ${RECORDING_SCHEMA}`);
  }
  const units = (header as { units?: { length?: string; angle?: string } }).units;
  if (units && (units.length !== 'm' || units.angle !== 'deg')) {
    throw new Error('The run recording must give lengths in metres and angles in degrees');
  }
  const samples = lines.slice(1).flatMap(({ line, number }) => {
    let sample: RecordingSample;
    try {
      sample = JSON.parse(line);
    } catch {
      throw new Error(`Line ${number} of the run recording is not JSON`);
    }
    if (sample !== null && typeof sample === 'object' && 'kind' in sample) return [];
    if (typeof sample?.elementId !== 'string' || [sample.t, sample.x, sample.y, sample.z, sample.yaw].some(value => (
      typeof value !== 'number' || !Number.isFinite(value)
    ))) {
      throw new Error(`Line ${number} of the run recording needs elementId, t, x, y, z and yaw`);
    }
    return [{ t: sample.t, elementId: sample.elementId, x: sample.x, y: sample.y, z: sample.z, yaw: sample.yaw }];
  });
  if (samples.length === 0) throw new Error('A run recording needs a header line and at least one sample');
  return { header, samples };
};

const elementPrims = (layers: Record<string, string>): Map<string, string> => {
  const prims = new Map<string, string>();
  const visit = (spec: UsdPrimSpec, parent: string) => {
    const path = `${parent}/${spec.name}`;
    const elementId = spec.properties['spatialDsl:elementId']?.value;
    if (spec.specifier === 'def' && typeof elementId === 'string') prims.set(elementId, path);
    spec.children.forEach(child => visit(child, path));
  };
  Object.entries(layers).filter(([name]) => name.endsWith('.usda')).forEach(([name, text]) => {
    parseUsda(text, name).prims.forEach(prim => visit(prim, ''));
  });
  return prims;
};

/** Heading samples made continuous, so 179° to -179° turns 2°, not 358°. */
const unwrapDegrees = (values: number[]): number[] => values.reduce<number[]>((out, value, index) => {
  if (index === 0) return [value];
  const previous = out[index - 1];
  const step = ((((value - previous) % 360) + 540) % 360) - 180;
  return [...out, previous + step];
}, []);

const interpolate = (times: number[], values: number[], time: number): number => {
  if (time <= times[0]) return values[0];
  const last = times.length - 1;
  if (time >= times[last]) return values[last];
  let index = 1;
  while (times[index] < time) index += 1;
  const weight = (time - times[index - 1]) / (times[index] - times[index - 1]);
  return values[index - 1] + (values[index] - values[index - 1]) * weight;
};

const number = (value: number): string => String(Math.round(value * 1e6) / 1e6);

export interface ReplayElement {
  elementId: string;
  prim: string;
}

export interface ReplayLayer {
  text: string;
  durationS: number;
  frames: number;
  animated: ReplayElement[];
  /** Recorded elements that moved but have no prim in the generated layers. */
  unmatched: string[];
}

export interface BuildReplayOptions {
  recording: RunRecording;
  /** The generated layers, by filename; elements are found by their spatialDsl:elementId. */
  layers: Record<string, string>;
  /** The scene layer the replay plays over, relative to the replay layer. */
  sceneFilename: string;
  /** Maps a recorded element ID to the model's, when the model's elements were renamed since the run. */
  resolveElementId?: (recordedId: string) => string | undefined;
  framesPerSecond?: number;
}

/**
 * Writes a layer over the generated scene that moves every element the run
 * moved, resampled linearly to a fixed frame rate. Elements that stood still
 * keep their place in the scene.
 */
export const buildReplayLayer = (options: BuildReplayOptions): ReplayLayer => {
  const fps = options.framesPerSecond || REPLAY_FRAMES_PER_SECOND;
  const { samples } = options.recording;
  const start = samples.reduce((least, sample) => Math.min(least, sample.t), Infinity);
  const end = samples.reduce((most, sample) => Math.max(most, sample.t), -Infinity);
  const frames = Math.round((end - start) * fps);
  const prims = elementPrims(options.layers);
  const tracks = new Map<string, RecordingSample[]>();
  samples.forEach(sample => {
    const track = tracks.get(sample.elementId) || [];
    track.push(sample);
    tracks.set(sample.elementId, track);
  });

  const animated: Array<ReplayElement & { translate: string[]; rotateZ: string[] }> = [];
  const unmatched: string[] = [];
  tracks.forEach((track, recordedId) => {
    track.sort((left, right) => left.t - right.t);
    const times = track.map(sample => sample.t);
    const axes = {
      x: track.map(sample => sample.x),
      y: track.map(sample => sample.y),
      z: track.map(sample => sample.z),
      yaw: unwrapDegrees(track.map(sample => sample.yaw)),
    };
    const moved = Object.values(axes).some(values => values.some(value => Math.abs(value - values[0]) > MOVEMENT_TOLERANCE));
    if (!moved) return;
    const prim = prims.get(options.resolveElementId ? options.resolveElementId(recordedId) || '' : recordedId);
    if (!prim) {
      unmatched.push(recordedId);
      return;
    }
    const translate: string[] = [];
    const rotateZ: string[] = [];
    for (let frame = 0; frame <= frames; frame += 1) {
      const time = start + frame / fps;
      const at = (values: number[]) => number(interpolate(times, values, time));
      translate.push(`${frame}: (${at(axes.x)}, ${at(axes.y)}, ${at(axes.z)})`);
      rotateZ.push(`${frame}: ${at(axes.yaw)}`);
    }
    animated.push({ elementId: recordedId, prim, translate, rotateZ });
  });
  if (animated.length === 0) {
    throw new Error(unmatched.length > 0
      ? `None of the ${unmatched.length} moving elements in the recording is in this model's generated scene`
      : 'Nothing moves in this recording');
  }

  interface Node { name: string; children: Node[]; motion?: (typeof animated)[number] }
  const root: Node = { name: '', children: [] };
  animated.forEach(element => {
    let node = root;
    element.prim.split('/').filter(Boolean).forEach(name => {
      let child = node.children.find(candidate => candidate.name === name);
      if (!child) {
        child = { name, children: [] };
        node.children.push(child);
      }
      node = child;
    });
    node.motion = element;
  });
  const write = (node: Node, indent: string): string[] => [
    `${indent}over "${node.name}"`,
    `${indent}{`,
    ...(node.motion ? [
      `${indent}    double3 xformOp:translate.timeSamples = {`,
      ...node.motion.translate.map(line => `${indent}        ${line},`),
      `${indent}    }`,
      `${indent}    float xformOp:rotateZ.timeSamples = {`,
      ...node.motion.rotateZ.map(line => `${indent}        ${line},`),
      `${indent}    }`,
    ] : []),
    ...node.children.flatMap(child => write(child, `${indent}    `)),
    `${indent}}`,
  ];
  const durationS = Math.round((end - start) * 1000) / 1000;
  const text = [
    '#usda 1.0',
    '(',
    '    defaultPrim = "World"',
    `    documentation = "Recorded run replayed over the AR scene: ${animated.length} moving elements, ${durationS} s at ${fps} frames per second."`,
    `    endTimeCode = ${frames}`,
    `    framesPerSecond = ${fps}`,
    '    metersPerUnit = 1',
    '    startTimeCode = 0',
    `    timeCodesPerSecond = ${fps}`,
    '    upAxis = "Z"',
    '    subLayers = [',
    `        @./${options.sceneFilename}@`,
    '    ]',
    ')',
    '',
    ...root.children.flatMap(child => [...write(child, ''), '']),
  ].join('\n');
  return {
    text,
    durationS,
    frames,
    animated: animated.map(({ elementId, prim }) => ({ elementId, prim })),
    unmatched,
  };
};

export interface GeneratedSceneFile {
  filename: string;
  content: string;
  kind?: 'text' | 'packed';
  entries?: string[];
}

export interface PackReplayOptions {
  recording: RunRecording;
  /** The output of a generator configuration that packs an AR scene, such as Smart Warehouse AR. */
  files: GeneratedSceneFile[];
  readModelLibraryFile: ReadModelLibraryFile;
  resolveElementId?: (recordedId: string) => string | undefined;
  formats?: PackedFormat[];
}

/** Packs a replay of the recording over the AR scene that the generated files hold. */
export const packReplay = async (options: PackReplayOptions): Promise<{ replay: ReplayLayer; packed: PackedFile[] }> => {
  const scene = options.files.find(file => file.kind === 'packed' && file.filename.endsWith('.usdz'))?.entries?.[0];
  if (!scene) throw new Error('These generated files hold no packed AR scene to replay the run over');
  const layers = Object.fromEntries(options.files.filter(file => file.kind !== 'packed').map(file => [file.filename, file.content]));
  const replay = buildReplayLayer({
    recording: options.recording,
    layers,
    sceneFilename: scene,
    resolveElementId: options.resolveElementId,
  });
  const packed = await packScene({
    rootFilename: scene.replace(/(_ar)?\.usda$/, '_replay.usda'),
    rootText: replay.text,
    formats: options.formats || ['usdz', 'glb'],
    generatedFiles: layers,
    readModelLibraryFile: options.readModelLibraryFile,
  });
  return { replay, packed };
};
