// Hybrid repair core: archived input quaternions, sign-equivalent inputs,
// ticket nlerp (negate right end on negative inner product, lerp, normalize)
// and z-axis quaternion rotation matching the right-hand rule of mesh.rotate.
import {bones} from './stock.mjs';

const RAD = Math.PI / 180;
const exactZero = n => Math.abs(n) < 1e-12 ? 0 : n;

export const repairAngles = [0, 0, 120, 210, 270];
export const repairSigns = [1, -1, 1, -1, 1];
export const qFees = [0, 3, 2, 1]; // span A-B is always L; B-C/C-D/D-E Q fees
export const repairThreshold = .90;

// Base unit quaternion for a physical bone angle about +z.
export function baseQ(degrees) {
  const half = degrees * RAD / 2;
  return [exactZero(Math.cos(half)), 0, 0, exactZero(Math.sin(half))];
}
// Archived input quaternion: the entry sign multiplies the WHOLE quaternion,
// so flipping a sign yields the exact same physical rotation (q === -q).
export function inputQ(degrees, sign) {
  if (sign !== 1 && sign !== -1) throw Error('入档符号只能是 +1 或 -1');
  return baseQ(degrees).map(v => sign * v);
}
export function inputQuaternions(angles, signs) {
  if (angles.length !== 5 || signs.length !== 5) throw Error('真骨或入档符号不齐');
  return angles.map((d, i) => inputQ(d, signs[i]));
}
export const qDot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const qNorm = q => Math.hypot(...q);

// Ticket Q interpolation for one segment at local right weight t.
export function segmentQ(qLeft, qRight, t) {
  if (!Number.isFinite(t) || t < 0 || t > 1) throw Error('当地右权越界');
  let right = qRight;
  if (qDot(qLeft, right) < 0) right = right.map(v => -v);
  const raw = qLeft.map((v, i) => (1 - t) * v + t * right[i]);
  const n = qNorm(raw);
  return raw.map(v => v / n);
}
// Right-hand rotation of a point about +z by unit quaternion q=(w,0,0,u).
export function rotateByQ(q, point) {
  const [w, , , u] = q;
  const [x, y, z] = point;
  const c = w * w - u * u, s = 2 * w * u;
  return [exactZero(c * x - s * y), exactZero(s * x + c * y), z];
}
// One physically original ring vertex before any deformation.
export function originalVertex(phiDegrees, z) {
  return [Math.cos(phiDegrees * RAD), Math.sin(phiDegrees * RAD), z];
}
export const ringPhis = Array.from({ length: 8 }, (_, i) => i * 45);

export function validateSigns(signs) {
  if (!Array.isArray(signs) || signs.length !== 5 || signs.some(v => v !== 1 && v !== -1))
    throw Error('五骨入档符号必须各为 +1 或 -1');
  return [...signs];
}
export function validateModes(modes) {
  if (!Array.isArray(modes) || modes.length !== 4 || modes.some(m => m !== 'L' && m !== 'Q'))
    throw Error('四段工法必须各为 L 或 Q');
  if (modes[0] !== 'L') throw Error('实首段 A-B 必须按 L 锁定');
  return [...modes];
}
export const modeCost = modes => validateModes(modes).reduce((sum, m, span) => sum + (m === 'Q' ? qFees[span] : 0), 0);
export const spanName = span => `${bones[span]}-${bones[span + 1]}`;
