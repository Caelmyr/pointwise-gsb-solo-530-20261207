// Hybrid repair skinning: per-ring L (vertex linear blend) or Q (quaternion
// nlerp) construction over the physically locked repair pose.
import {fractions, bones} from './stock.mjs';
import {vertex as linearVertex} from './mesh.mjs';
import {
  inputQuaternions, segmentQ, rotateByQ, originalVertex, ringPhis,
  validateSigns, validateModes, spanName,
} from './quat.mjs';

const exactZero = n => Math.abs(n) < 1e-12 ? 0 : n;
const finish = (span, weight, z, mode, vertices) => ({
  span,
  link: spanName(span),
  mode,
  weight,
  z,
  vertices: vertices.map(p => [exactZero(p[0]), exactZero(p[1]), exactZero(p[2])]),
  radius: exactZero(Math.min(...vertices.map(p => Math.hypot(p[0], p[1])))),
});

// L ring: the existing per-vertex linear blend, expressed for any locked angles.
export function linearRing(angles, span, weight, z = span + weight) {
  const vertices = ringPhis.map(phi => linearVertex(angles[span], angles[span + 1], weight, phi, z));
  return finish(span, weight, z, 'L', vertices);
}
// Q ring: interpolate the two real archived input quaternions, then rotate
// each actual original vertex into its true position.
export function quaternionRing(angles, signs, span, weight, z = span + weight) {
  const qs = inputQuaternions(angles, validateSigns(signs));
  const q = segmentQ(qs[span], qs[span + 1], weight);
  const vertices = ringPhis.map(phi => rotateByQ(q, originalVertex(phi, z)));
  return finish(span, weight, z, 'Q', vertices);
}
export function hybridRing(angles, signs, modes, span, weight, z = span + weight) {
  validateModes(modes);
  return modes[span] === 'Q'
    ? quaternionRing(angles, signs, span, weight, z)
    : linearRing(angles, span, weight, z);
}
// The 12 true rings: three rings per segment, each at its own real t.
export function hybridMesh(angles, signs, modes) {
  validateModes(modes);
  validateSigns(signs);
  return Array.from({ length: 4 }, (_, span) =>
    fractions.map(t => hybridRing(angles, signs, modes, span, t))).flat();
}
export const hybridMinimum = (angles, signs, modes) =>
  Math.min(...hybridMesh(angles, signs, modes).map(r => r.radius));

// Local station ring at the segment middle (z = span + 0.5), with the real
// local right weight of the receiving table.
export function stationRing(angles, signs, modes, span, localWeight) {
  if (localWeight === null) return null;
  const t = localWeight;
  return hybridRing(angles, signs, modes, span, t, span + .5);
}
// Re-exported for UI tables and CSV exports.
export {bones, fractions};
