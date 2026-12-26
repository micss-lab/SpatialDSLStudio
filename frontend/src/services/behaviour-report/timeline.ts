import { Interval, Stay } from '../system-net/timed-net';

/** A part of a timeline row, in pixels. */
export interface Segment {
  /** null: many short stays that are too narrow to draw one by one. */
  place: string | null;
  x: number;
  width: number;
}

/** The segments of one row. The number of segments depends on the width, not on the number of stays. */
export function segmentsOf(stays: Stay[], end: number, width: number): Segment[] {
  if (!(end > 0) || !(width > 0)) return [];
  const pixels = width / end;
  const parts: Array<Interval & { place: string | null }> = [];
  const add = (place: string | null, from: number, to: number) => {
    const last = parts[parts.length - 1];
    if (last && last.place === place) last.to = to;
    else parts.push({ place, from: last ? last.to : 0, to });
  };
  let short: Stay[] = [];
  const flush = () => {
    if (short.length === 0) return;
    const { from } = short[0], { to } = short[short.length - 1];
    if ((to - from) * pixels >= 1) add(short.length === 1 ? short[0].place : null, from, to);
    short = [];
  };
  stays.forEach(stay => {
    if ((stay.to - stay.from) * pixels < 1) {
      short.push(stay);
      return;
    }
    flush();
    add(stay.place, stay.from, stay.to);
  });
  flush();
  return parts.map(({ place, from, to }) => ({ place, x: from * pixels, width: (to - from) * pixels }));
}

/** The marks for blocked time. A mark is one pixel wide or more, and marks that touch are one mark. */
export function marksOf(intervals: Interval[], end: number, width: number): Array<{ x: number; width: number }> {
  if (!(end > 0)) return [];
  const pixels = width / end;
  const marks: Array<{ x: number; width: number }> = [];
  intervals.forEach(({ from, to }) => {
    const x = Math.min(from * pixels, width - 1);
    const right = Math.max(x + 1, to * pixels);
    const last = marks[marks.length - 1];
    if (last && x - (last.x + last.width) < 1) last.width = Math.max(last.width, right - last.x);
    else marks.push({ x, width: right - x });
  });
  return marks;
}

/** The interval that holds a time, from intervals in order. */
export function intervalAt<T extends Interval>(intervals: T[], time: number): T | undefined {
  let low = 0, high = intervals.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const interval = intervals[middle];
    if (time < interval.from) high = middle - 1;
    else if (time > interval.to || (time === interval.to && middle < intervals.length - 1)) low = middle + 1;
    else return interval;
  }
  return undefined;
}

const STEPS = [
  0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200, 86400,
];

/** The times on the axis: round numbers, seven or fewer. */
export function ticksOf(end: number): Array<{ time: number; label: string }> {
  if (!(end > 0)) return [{ time: 0, label: '0' }];
  let step = STEPS.find(candidate => end / candidate <= 6) || 86400;
  while (end / step > 6) step *= 2;
  const [size, unit] = step < 60 ? [1, 's'] : step < 3600 ? [60, 'min'] : step < 86400 ? [3600, 'h'] : [86400, 'd'];
  return Array.from({ length: Math.floor(end / step) + 1 }, (_, index) => {
    const time = index * step;
    return { time, label: `${Math.round(time / size * 10) / 10} ${unit}` };
  });
}

/** A time that a person reads, such as `5 min 30 s`. */
export function timeText(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds * 10) / 10} s`;
  const whole = Math.round(seconds);
  const parts = [[Math.floor(whole / 3600), 'h'], [Math.floor((whole % 3600) / 60), 'min'], [whole % 60, 's']] as const;
  return parts.filter(([value]) => value > 0).map(([value, unit]) => `${value} ${unit}`).join(' ');
}
