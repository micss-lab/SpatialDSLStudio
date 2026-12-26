import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@mui/material';
import { BehaviourRunReport } from '../../services/behaviour-report';
import { intervalAt, marksOf, segmentsOf, ticksOf, timeText } from '../../services/behaviour-report/timeline';
import { ElementName } from './AnalysisParts';

/** The order keeps neighbours apart for colour-blind readers. */
const COLOURS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const OTHER_STATES = '#8a8a8a';
const MANY_STATES = '#c9c9c9';
const BLOCKED = '#191919';
const INK = '#191919', SOFT_INK = '#666666', GRID = '#e7e7e7';

const LABELS = 180;
const RIGHT = 24;
const ROW = 32, BAR = 16, TOP = 5;
const AXIS = 22;

const colourOf = (index: number): string => COLOURS[index] || OTHER_STATES;
/** Cuts the middle, because the end of a name often has the number that tells it from others. */
const shorten = (text: string, length: number): string => (
  text.length > length ? `${text.slice(0, length - 9)}…${text.slice(-8)}` : text
);
const rounded = (seconds: number): string => (Math.round(seconds * 10) / 10).toLocaleString('en-US');

/** The width of an element, followed while the page changes. */
function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(900);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setWidth(Math.max(360, Math.floor(element.clientWidth))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

const Swatch: React.FC<{ colour: string; label: string; thin?: boolean }> = ({ colour, label, thin }) => (
  <Stack direction="row" spacing={0.75} alignItems="center">
    <Box aria-hidden sx={{ width: 14, height: thin ? 4 : 14, borderRadius: thin ? 0 : 0.5, bgcolor: colour }} />
    <Typography variant="caption">{label}</Typography>
  </Stack>
);

interface Hover {
  row: number;
  time: number;
  x: number;
  /** The pointer in the window. */
  left: number;
  top: number;
}

/** The state of each owner of one behaviour over time. The table below it has the same totals. */
export const AnalysisTimeline: React.FC<{ report: BehaviourRunReport; end: number }> = ({ report, end }) => {
  const { behaviour, states, owners } = report;
  const [ref, fullWidth] = useWidth();
  const [hover, setHover] = useState<Hover | null>(null);
  const width = fullWidth - LABELS - RIGHT;
  const ticks = useMemo(() => ticksOf(end), [end]);
  const index = useMemo(() => {
    const byId: Record<string, number> = {};
    states.forEach(({ id }, position) => { byId[id] = position; });
    return byId;
  }, [states]);

  /** One path for each colour and row, so that the page stays fast with thousands of stays. */
  const rows = useMemo(() => owners.map(({ stays, blocked }) => {
    const paths: Record<string, string> = {};
    let many = false;
    segmentsOf(stays, end, width).forEach(({ place, x, width: size }) => {
      const colour = place === null ? MANY_STATES : colourOf(index[place]);
      many = many || place === null;
      const drawn = size > 5 ? size - 2 : size;
      paths[colour] = `${paths[colour] || ''}M${x.toFixed(1)} 0h${drawn.toFixed(1)}v${BAR}h${(-drawn).toFixed(1)}z`;
    });
    const waits = marksOf(blocked, end, width).map(mark => `M${mark.x.toFixed(1)} 0h${mark.width.toFixed(1)}v4h${(-mark.width).toFixed(1)}z`).join('');
    return { paths, waits, many };
  }), [owners, end, width, index]);

  const chart = useMemo(() => (
    <svg width={fullWidth} height={owners.length * ROW} role="img" display="block"
      aria-label={`Timeline of ${behaviour.name}: the state of ${owners.length} owners over ${timeText(end)}. The table after it has the seconds.`}>
      {ticks.map(({ time }) => (
        <line key={time} x1={LABELS + time / end * width} x2={LABELS + time / end * width} y1={0} y2={owners.length * ROW} stroke={GRID} />
      ))}
      {rows.map(({ paths, waits }, row) => (
        <g key={owners[row].owner} transform={`translate(0 ${row * ROW + TOP})`}>
          <text x={0} y={BAR - 4} fontSize={12} fill={INK}>{shorten(owners[row].name.name, 26)}</text>
          <g transform={`translate(${LABELS} 0)`}>
            {Object.keys(paths).map(colour => <path key={colour} d={paths[colour]} fill={colour} />)}
            {waits && <path d={waits} transform={`translate(0 ${BAR + 2})`} fill={BLOCKED} data-testid="blocked-marks" />}
          </g>
        </g>
      ))}
    </svg>
  ), [behaviour.name, end, fullWidth, owners, rows, ticks, width]);

  const onMove = (event: React.MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left;
    const row = Math.floor((event.clientY - box.top) / ROW);
    const time = (x - LABELS) / width * end;
    setHover(owners[row] && time >= 0 && time <= end ? { row, time, x, left: event.clientX, top: event.clientY } : null);
  };
  const owner = hover ? owners[hover.row] : undefined;
  const stay = owner && hover ? intervalAt(owner.stays, hover.time) : undefined;
  const wait = owner && hover ? intervalAt(owner.blocked, hover.time) : undefined;
  const blockedAtAll = rows.some(({ waits }) => waits !== '');

  return (
    <Box ref={ref} sx={{ typography: 'body2' }}>
      <Typography component="h4" variant="subtitle2"><ElementName value={behaviour} /></Typography>
      <Stack direction="row" flexWrap="wrap" useFlexGap spacing={2} sx={{ my: 1 }} aria-label={`Colours of ${behaviour.name}`} role="group">
        {states.map(({ id, state }, position) => <Swatch key={id} colour={colourOf(position)} label={state.name} />)}
        {rows.some(({ many }) => many) && <Swatch colour={MANY_STATES} label="Many short states" />}
        {blockedAtAll && <Swatch colour={BLOCKED} label="Blocked: it is ready, but something that it needs is not free" thin />}
      </Stack>
      <Box sx={{ maxHeight: 520, overflowY: 'auto', overflowX: 'hidden' }}>
        <Box sx={{ position: 'sticky', top: 0, zIndex: 1, bgcolor: 'background.paper' }}>
          <svg width={fullWidth} height={AXIS} aria-hidden display="block">
            {ticks.map(({ time, label }) => (
              <text key={time} x={LABELS + time / end * width} y={14} fontSize={11} fill={SOFT_INK} textAnchor={time === 0 ? 'start' : 'middle'}>{label}</text>
            ))}
          </svg>
        </Box>
        <Box sx={{ position: 'relative' }} onMouseMove={onMove} onMouseLeave={() => setHover(null)} data-testid="timeline-rows">
          {chart}
          {hover && owner && stay && (
            <>
              <Box aria-hidden sx={{
                position: 'absolute', left: hover.x, top: hover.row * ROW, height: ROW, width: '1px', bgcolor: SOFT_INK, pointerEvents: 'none',
              }} />
              <Paper elevation={4} role="tooltip" sx={{
                // Fixed, so that the box that scrolls does not cut it off.
                position: 'fixed', p: 1, pointerEvents: 'none', maxWidth: 280, zIndex: 'tooltip',
                left: hover.left, top: hover.top,
                transform: `translate(${hover.x > fullWidth / 2 ? 'calc(-100% - 12px)' : '12px'}, ${hover.top > window.innerHeight / 2 ? 'calc(-100% - 12px)' : '12px'})`,
              }}>
                <Typography variant="subtitle2">{states[index[stay.place]].state.name}</Typography>
                <Typography variant="caption" component="div">{owner.name.name}</Typography>
                <Typography variant="caption" component="div">
                  {timeText(stay.from)} to {timeText(stay.to)} ({timeText(stay.to - stay.from)})
                </Typography>
                {wait && (
                  <Typography variant="caption" component="div" sx={{ fontWeight: 600 }}>
                    Blocked {timeText(wait.from)} to {timeText(wait.to)} ({timeText(wait.to - wait.from)})
                  </Typography>
                )}
              </Paper>
            </>
          )}
        </Box>
      </Box>
      <TableContainer tabIndex={0} sx={{ mt: 1, maxHeight: 360 }}>
        <Table size="small" stickyHeader aria-label={`Seconds in each state: ${behaviour.name}`} sx={{ fontVariantNumeric: 'tabular-nums' }}>
          <TableHead>
            <TableRow>
              <TableCell>Owner</TableCell>
              {states.map(({ id, state }) => <TableCell key={id} align="right"><ElementName value={state} /> (s)</TableCell>)}
              <TableCell align="right">Blocked (s)</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {owners.map(({ owner: id, name, seconds, blockedSeconds }) => (
              <TableRow key={id}>
                <TableCell component="th" scope="row"><ElementName value={name} /></TableCell>
                {states.map(state => <TableCell key={state.id} align="right">{rounded(seconds[state.id] || 0)}</TableCell>)}
                <TableCell align="right">{rounded(blockedSeconds)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
};
