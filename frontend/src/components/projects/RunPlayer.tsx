import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Grid, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { Alert, Box, Chip, IconButton, MenuItem, Paper, Slider, Stack, TextField, Typography } from '@mui/material';
import PauseIcon from '@mui/icons-material/Pause';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import Node3D, { elementPosition3D } from '../diagram/Node3D';
import { WebGLErrorBoundary } from '../diagram/3d/components/WebGLErrorBoundary';
import { DiagramElement, Metamodel, Model } from '../../models/types';
import { runTimes, sceneNodes, SceneNotation, sceneNotation, trackPoseAt } from '../../services/cloud-run/run-player';
import { appearanceService, isDrawnIn3D } from '../../services/diagram';
import {
  ElementTrack, resolveRecordedElementId, SimulationReport,
} from '../../services/simulation-results.service';
import { domainToRenderPosition, FLAT_RENDER_DEPTH_MM, placementLookup } from '../../services/spatial';
import viewpointService from '../../services/viewpoint.service';

const SPEEDS = [0.5, 1, 2, 5, 10, 30];
/** How often the time beside the scene changes, in seconds. The scene itself moves at each frame. */
const CLOCK_STEP = 0.1;

interface Clock {
  time: number;
  playing: boolean;
  speed: number;
}

interface SceneProps {
  nodes: DiagramElement[];
  tracks: Map<string, ElementTrack>;
  model: Model;
  metamodel: Metamodel;
  notation: SceneNotation;
  clock: React.MutableRefObject<Clock>;
  end: number;
  onTime: (time: number) => void;
}

const nothing = () => undefined;

/** Does not render again when the time changes: it moves the drawn elements itself. */
const RunScene = React.memo(({ nodes, tracks, model, metamodel, notation, clock, end, onTime }: SceneProps) => {
  const groups = useRef(new Map<string, THREE.Group>());
  const shown = useRef(-Infinity);
  const placementOf = useMemo(() => placementLookup(metamodel), [metamodel]);
  const { viewpoint, representationDescription } = notation;
  const drawn = useMemo(() => nodes.filter(node => isDrawnIn3D(
    appearanceService.get3DAppearanceSettings(node, model, metamodel, representationDescription, viewpoint)
  )), [nodes, model, metamodel, representationDescription, viewpoint]);

  useFrame((_state, seconds) => {
    const now = clock.current;
    if (now.playing) {
      now.time = Math.min(end, now.time + seconds * now.speed);
      if (now.time === end || Math.abs(now.time - shown.current) >= CLOCK_STEP * now.speed) {
        shown.current = now.time;
        onTime(now.time);
      }
    }
    tracks.forEach((track, id) => {
      const group = groups.current.get(id);
      if (!group) return;
      const pose = trackPoseAt(track, now.time);
      group.position.set(...domainToRenderPosition(pose));
      group.rotation.y = pose.rotationZ * Math.PI / 180;
    });
  });

  return (
    <>
      {drawn.map((node, index) => {
        const metaClass = metamodel.classes.find(candidate => candidate.id === node.modelElementId);
        return metaClass && (
          <Node3D key={node.id}
            ref={group => { if (group) groups.current.set(node.id, group); else groups.current.delete(node.id); }}
            element={placementOf(node.modelElementId) === '2d' ? { ...node, renderExtentZMm: FLAT_RENDER_DEPTH_MM } : node}
            model={model} metamodel={metamodel} metaClass={metaClass}
            representationDescription={representationDescription} viewpoint={viewpoint}
            onClick={nothing} selected={false} lowPerformance={false} renderOrder={index + 100} />
        );
      })}
    </>
  );
});

/** The box around all elements and their paths, in render axes. */
function sceneBox(nodes: DiagramElement[], tracks: Map<string, ElementTrack>): THREE.Box3 {
  const box = new THREE.Box3();
  nodes.forEach(node => {
    const { x, y, z } = elementPosition3D(node);
    const size = node.placement?.size;
    const reach = Math.max(size?.extentXMm ?? 0, size?.extentYMm ?? 0) / 2;
    box.expandByPoint(new THREE.Vector3(...domainToRenderPosition({ x: x - reach, y: y - reach, z })));
    box.expandByPoint(new THREE.Vector3(...domainToRenderPosition({ x: x + reach, y: y + reach, z: z + (size?.extentZMm ?? 0) })));
  });
  tracks.forEach(track => track.t.forEach((_time, index) => {
    box.expandByPoint(new THREE.Vector3(...domainToRenderPosition({ x: track.x[index], y: track.y[index], z: track.z[index] })));
  }));
  return box;
}

/** Plays a run in the 3D scene of its model, with the state of each element that follows a behaviour. */
export const RunPlayer: React.FC<{
  report: SimulationReport; model: Model; metamodel: Metamodel; elementIds?: Record<string, string>;
}> = ({ report, model, metamodel, elementIds }) => {
  const { start, end } = useMemo(() => runTimes(report), [report]);
  const clock = useRef<Clock>({ time: start, playing: false, speed: 1 });
  const [time, setTime] = useState(start);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [broken, setBroken] = useState(false);
  const tracks = useMemo(() => new Map((report.tracks ?? []).flatMap(track => {
    const id = resolveRecordedElementId(report, track.elementId, model, metamodel, elementIds);
    return id ? [[id, track] as const] : [];
  })), [report, model, metamodel, elementIds]);
  const [notation, setNotation] = useState(() => sceneNotation(metamodel, viewpointService.getCachedViewpoints(metamodel.id)));
  useEffect(() => {
    let active = true;
    viewpointService.loadViewpoints(metamodel.id)
      .catch(() => viewpointService.getCachedViewpoints(metamodel.id))
      .then(viewpoints => { if (active) setNotation(sceneNotation(metamodel, viewpoints)); });
    return () => { active = false; };
  }, [metamodel]);
  const nodes = useMemo(
    () => sceneNodes(model, metamodel, notation, new Set(tracks.keys())), [model, metamodel, notation, tracks]
  );
  const missing = (report.tracks ?? []).length - tracks.size;
  const view = useMemo(() => {
    const box = sceneBox(nodes, tracks);
    const centre = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    const size = Math.max(3000, box.isEmpty() ? 0 : box.getSize(new THREE.Vector3()).length());
    return {
      size,
      target: [centre.x, 0, centre.z] as [number, number, number],
      camera: [centre.x, size * 0.4, centre.z + size * 0.5] as [number, number, number],
    };
  }, [nodes, tracks]);

  const change = (next: Partial<Clock>) => {
    Object.assign(clock.current, next);
    setTime(clock.current.time);
    setPlaying(clock.current.playing);
    setSpeed(clock.current.speed);
  };
  const onTime = useCallback((now: number) => {
    setTime(now);
    if (now >= end) {
      clock.current.playing = false;
      setPlaying(false);
    }
  }, [end]);
  const showScene = nodes.length > 0 && !broken;

  useEffect(() => {
    if (showScene || !playing) return undefined;
    // Without a scene there are no frames that move the time.
    const timer = setInterval(() => {
      clock.current.time = Math.min(end, clock.current.time + CLOCK_STEP * clock.current.speed);
      onTime(clock.current.time);
    }, CLOCK_STEP * 1000);
    return () => clearInterval(timer);
  }, [showScene, playing, end, onTime]);

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography component="h2" variant="h6" gutterBottom>Recording</Typography>
      {missing > 0 && (
        <Alert severity="warning" sx={{ mb: 1 }}>
          {missing} recorded elements are not in the current model, so the scene does not show them.
        </Alert>
      )}
      {broken && <Alert severity="warning" sx={{ mb: 1 }}>This browser cannot show the 3D scene.</Alert>}
      {showScene && (
        <Box sx={{ height: 440, bgcolor: '#e6f0ff', borderRadius: 1, overflow: 'hidden' }} role="img" aria-label="3D scene of the run">
          <WebGLErrorBoundary onError={() => setBroken(true)}>
            <Canvas gl={{ logarithmicDepthBuffer: true }} dpr={[1, 1.5]}
              camera={{ position: view.camera, fov: 50, near: 1, far: view.size * 20 }}>
              <OrbitControls makeDefault target={view.target} enableDamping dampingFactor={0.25} />
              <ambientLight intensity={0.8} />
              <directionalLight position={[view.size, view.size * 2, view.size]} intensity={0.8} />
              <Grid position={[view.target[0], -2, view.target[2]]} args={[view.size * 2, view.size * 2]} cellSize={1000} cellThickness={0.4}
                cellColor="#c0c0c0" sectionSize={5000} sectionThickness={0.6} sectionColor="#808080" fadeDistance={view.size * 10} fadeStrength={0.1}
                renderOrder={-1000} />
              {/* The labels load a font. Without this, React hides the whole page until it is there. */}
              <React.Suspense fallback={null}>
                <RunScene nodes={nodes} tracks={tracks} model={model} metamodel={metamodel} notation={notation} clock={clock} end={end} onTime={onTime} />
              </React.Suspense>
            </Canvas>
          </WebGLErrorBoundary>
        </Box>
      )}
      <Stack direction="row" gap={2} alignItems="center" mt={1}>
        <IconButton color="primary" aria-label={playing ? 'Pause' : 'Play'}
          onClick={() => change({ playing: !playing, ...(!playing && time >= end ? { time: start } : {}) })}>
          {playing ? <PauseIcon /> : <PlayArrowIcon />}
        </IconButton>
        <Slider aria-label="Time in the run" min={start} max={end} step={CLOCK_STEP} value={time}
          onChange={(_event, value) => change({ time: value as number })} />
        <Typography variant="body2" sx={{ whiteSpace: 'nowrap', minWidth: 110, textAlign: 'right' }}>
          {time.toFixed(1)} / {end.toFixed(1)} s
        </Typography>
        <TextField select size="small" label="Speed" value={speed} sx={{ minWidth: 90 }}
          onChange={event => change({ speed: Number(event.target.value) })}>
          {SPEEDS.map(value => <MenuItem key={value} value={value}>{value}×</MenuItem>)}
        </TextField>
      </Stack>
      {report.behaviour.length > 0 && (
        <Stack direction="row" gap={1} flexWrap="wrap" mt={1} aria-label="States now">
          {report.behaviour.map(({ robot, steps }) => {
            const last = steps.filter(step => step.t <= time).pop();
            const state = last ? last.to?.elementName : steps[0]?.from?.elementName;
            return <Chip key={robot.elementId} size="small" variant="outlined" label={`${robot.elementName}: ${state ?? 'unknown state'}`} />;
          })}
        </Stack>
      )}
    </Paper>
  );
};
