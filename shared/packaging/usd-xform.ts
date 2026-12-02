import { ComposedPrim, ComposedProperty } from './usd-stage';
import { UsdValue } from './usda';

/** A 4x4 matrix in column-major order with column vectors, as glTF stores it. */
export type Matrix4 = number[];

export interface Trs {
  translation: [number, number, number];
  rotation: [number, number, number, number];
  scale: [number, number, number];
}

export const identityMatrix = (): Matrix4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export const multiplyMatrices = (a: Matrix4, b: Matrix4): Matrix4 => {
  const out = new Array<number>(16).fill(0);
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += a[k * 4 + row] * b[col * 4 + k];
      out[col * 4 + row] = sum;
    }
  }
  return out;
};

export const translationMatrix = (x: number, y: number, z: number): Matrix4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

export const scaleMatrix = (x: number, y: number, z: number): Matrix4 => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];

export const axisRotationMatrix = (axis: 'X' | 'Y' | 'Z', degrees: number): Matrix4 => {
  const radians = (degrees * Math.PI) / 180;
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  if (axis === 'X') return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
  if (axis === 'Y') return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
};

/** USD writes quaternions real part first: (w, x, y, z). */
const quaternionMatrix = (w: number, x: number, y: number, z: number): Matrix4 => {
  const length = Math.hypot(w, x, y, z) || 1;
  [w, x, y, z] = [w / length, x / length, y / length, z / length];
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
    0, 0, 0, 1,
  ];
};

const lerpValue = (left: UsdValue, right: UsdValue, weight: number): UsdValue => {
  if (typeof left === 'number' && typeof right === 'number') return left + (right - left) * weight;
  if (Array.isArray(left) && Array.isArray(right) && left.length === right.length) {
    return left.map((item, index) => lerpValue(item, right[index], weight));
  }
  return weight < 1 ? left : right;
};

/**
 * The property's value at `time`, interpolating time samples linearly as USD
 * does; without a time, its default value, or else its first sample.
 */
export const propertyValueAt = (property: ComposedProperty | undefined, time?: number): UsdValue | undefined => {
  if (!property) return undefined;
  const samples = property.timeSamples;
  if (time === undefined || !samples || samples.length === 0) {
    return property.value !== undefined ? property.value : samples?.[0]?.value;
  }
  if (time <= samples[0].time) return samples[0].value;
  const last = samples[samples.length - 1];
  if (time >= last.time) return last.value;
  const after = samples.findIndex(sample => sample.time >= time);
  const before = samples[after - 1];
  const next = samples[after];
  return lerpValue(before.value, next.value, (time - before.time) / (next.time - before.time));
};

const numbersOf = (value: UsdValue | undefined, count: number, context: string): number[] => {
  const flat = Array.isArray(value) ? value.flat(2) : [value];
  if (flat.length !== count || flat.some(item => typeof item !== 'number' || !Number.isFinite(item))) {
    throw new Error(`${context} needs ${count} numbers`);
  }
  return flat as number[];
};

const opMatrix = (prim: ComposedPrim, opName: string, time?: number): Matrix4 => {
  const kind = opName.split(':')[1] || '';
  const context = `${prim.path}.${opName}`;
  const value = propertyValueAt(prim.properties[opName], time);
  if (value === undefined) throw new Error(`${context} is listed in xformOpOrder but has no value`);
  if (kind === 'translate') return translationMatrix(...(numbersOf(value, 3, context) as [number, number, number]));
  if (kind === 'scale') return scaleMatrix(...(numbersOf(value, 3, context) as [number, number, number]));
  if (kind === 'transform') return numbersOf(value, 16, context);
  if (kind === 'orient') return quaternionMatrix(...(numbersOf(value, 4, context) as [number, number, number, number]));
  const single = /^rotate([XYZ])$/.exec(kind);
  if (single) return axisRotationMatrix(single[1] as 'X' | 'Y' | 'Z', numbersOf(value, 1, context)[0]);
  const triple = /^rotate([XYZ])([XYZ])([XYZ])$/.exec(kind);
  if (triple) {
    const angles = numbersOf(value, 3, context);
    // rotateXYZ turns about X first, then Y, then Z.
    return [3, 2, 1].reduce<Matrix4>((matrix, index) => multiplyMatrices(
      matrix,
      axisRotationMatrix(triple[index] as 'X' | 'Y' | 'Z', angles[index - 1])
    ), identityMatrix());
  }
  throw new Error(`${context} is a transform operation Studio cannot read yet`);
};

/** The sorted time codes at which any of the prim's transform operations is sampled. */
export const transformSampleTimes = (prim: ComposedPrim): number[] => {
  const order = propertyValueAt(prim.properties.xformOpOrder);
  if (!Array.isArray(order)) return [];
  const times = new Set<number>();
  order.forEach(op => prim.properties[String(op)]?.timeSamples?.forEach(sample => times.add(sample.time)));
  return Array.from(times).sort((left, right) => left - right);
};

/** The prim's local transform from its xformOpOrder. */
export const localTransform = (prim: ComposedPrim, time?: number): Matrix4 => {
  const order = propertyValueAt(prim.properties.xformOpOrder);
  if (!Array.isArray(order)) return identityMatrix();
  return order.reduce<Matrix4>((matrix, op) => {
    const name = String(op);
    if (name.startsWith('!')) throw new Error(`${prim.path} uses ${name}, which Studio cannot read yet`);
    return multiplyMatrices(matrix, opMatrix(prim, name, time));
  }, identityMatrix());
};

const EPSILON = 1e-9;

/** Splits an affine matrix into translation, rotation and scale; undefined when it shears. */
export const decomposeTrs = (m: Matrix4): Trs | undefined => {
  if (Math.abs(m[3]) > EPSILON || Math.abs(m[7]) > EPSILON || Math.abs(m[11]) > EPSILON || Math.abs(m[15] - 1) > EPSILON) {
    return undefined;
  }
  const columns = [0, 4, 8].map(start => [m[start], m[start + 1], m[start + 2]]);
  const scale = columns.map(column => Math.hypot(...column)) as [number, number, number];
  if (scale.some(value => value < EPSILON)) return undefined;
  const det = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
  if (det < 0) scale[0] = -scale[0];
  const r = columns.map((column, index) => column.map(value => value / scale[index]));
  for (let i = 0; i < 3; i += 1) {
    for (let j = i + 1; j < 3; j += 1) {
      const dot = r[i][0] * r[j][0] + r[i][1] * r[j][1] + r[i][2] * r[j][2];
      if (Math.abs(dot) > 1e-6) return undefined;
    }
  }
  // r[c][row]: rotation matrix entry (row, column c).
  const [m00, m10, m20] = r[0];
  const [m01, m11, m21] = r[1];
  const [m02, m12, m22] = r[2];
  const trace = m00 + m11 + m22;
  let x: number;
  let y: number;
  let z: number;
  let w: number;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    w = 0.25 / s;
    x = (m21 - m12) * s;
    y = (m02 - m20) * s;
    z = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  const length = Math.hypot(x, y, z, w);
  return {
    translation: [m[12], m[13], m[14]],
    rotation: [x / length, y / length, z / length, w / length],
    scale,
  };
};
