// Snapshots, tamper-checked restores and CSV data exits for hybrid repair.
// Three archive shapes keep the main bench, the 390px repair continuation page
// and the 390px gate continuation page independently verifiable.
import {inputQuaternions} from './quat.mjs';
import {hybridMesh} from './hybrid.mjs';
import {
  replayRepair, repairLimits, poseSeal, methodSeal, segmentsDone, repairComplete,
} from './repair.mjs';
import {replayGate, gateVerdict, hybridStations} from './gate.mjs';

const csv = (head, rows) => [head, ...rows]
  .map(r => r.map(v => v === null || v === undefined ? '' : String(v)).join(',')).join('\n') + '\n';
const qText = q => q.map(v => Number(v.toFixed(10))).join(' ');

// Full repair bench snapshot.
export function repairSnapshot(session, rawLimits) {
  return {format: 'sleeve-hybrid-v1', limits: repairLimits(rawLimits), session};
}
// Continuation archive opened on the 390px repair page: must already carry a
// claimed order and at least the locked first L segment.
export function continuationSnapshot(session, rawLimits) {
  if (!repairComplete(session)) throw Error('原姿未实锁，不能导出续做档');
  if (!session.claimed) throw Error('未领取工单，不能导出续做档');
  if (segmentsDone(session) < 1) throw Error('实首段 A-B 尚未按 L 锁定');
  if (session.modes[0] !== 'L') throw Error('实首段必须为 L');
  return {
    format: 'sleeve-hybrid-continue-v1',
    limits: repairLimits(rawLimits),
    claimed: session.claimed,
    done: segmentsDone(session),
    session,
  };
}
export function restoreRepair(raw) {
  if (raw?.format !== 'sleeve-hybrid-v1' && raw?.format !== 'sleeve-hybrid-continue-v1')
    throw Error('不明混合修复班档');
  const session = replayRepair(raw.session);
  const limits = repairLimits(raw.limits);
  if (raw.format === 'sleeve-hybrid-continue-v1') {
    if (raw.claimed !== session.claimed || raw.done !== segmentsDone(session))
      throw Error('续做档领取标识或实做进度不符');
  }
  return {session, limits};
}

// Gate handoff archive: the sealed LQQL package plus per-table reading state.
export function gateSnapshot(session, runs, selectedStation) {
  if (session.modes.join('') !== 'LQQL' || segmentsDone(session) !== 4)
    throw Error('只有实做完成的 LQQL 封件能送圈台');
  if (selectedStation !== null && !runs.some(r => r.station === selectedStation))
    throw Error('接台号不符');
  if (new Set(runs.map(r => r.station)).size !== runs.length || runs.length > 3)
    throw Error('重复真接台');
  return {
    format: 'sleeve-hybrid-gate-v1',
    pose: poseSeal(session),
    method: methodSeal(session),
    code: 'LQQL',
    selected: selectedStation,
    session,
    runs,
  };
}
export function restoreGate(raw) {
  if (raw?.format !== 'sleeve-hybrid-gate-v1') throw Error('不明接台原读档');
  const session = replayRepair(raw.session);
  if (raw.pose !== poseSeal(session) || raw.method !== methodSeal(session) || raw.code !== 'LQQL')
    throw Error('封号与原封不符');
  const runs = raw.runs.map(r => replayGate(session, r));
  let selected = raw.selected;
  if (selected !== null && !runs.some(r => r.station === selected)) throw Error('接台号不符');
  return {session, runs, selected};
}

// Per-ring export: actual mode, original signed input quaternions, processed
// vertices and actual radius for every one of the 12 rings.
export function hybridRingCSV(session) {
  const rows = [];
  const qs = inputQuaternions(session.angles, session.signs);
  for (const ring of hybridMesh(session.angles, session.signs, session.modes)) {
    const qLeft = qText(qs[ring.span]);
    const qRight = qText(qs[ring.span + 1]);
    ring.vertices.forEach((p, i) => rows.push([
      poseSeal(session), ring.link, ring.mode, ring.weight, ring.z, i + 1,
      qLeft, qRight, p[0], p[1], p[2], Math.hypot(p[0], p[1]), ring.radius,
    ]));
  }
  return csv(['pose_seal', 'span', 'mode', 'weight_right', 'z', 'vertex',
    'input_q_left_wxyz', 'input_q_right_wxyz', 'x', 'y', 'z', 'vertex_radius', 'ring_min_radius'], rows);
}

// Full method-ledger CSV including fees and the per-bone signed inputs.
export function hybridLedgerCSV(session) {
  const rows = session.entries.map((e, i) => [
    session.lot, poseSeal(session), i + 1, e.bone, e.degrees, e.sign, qText(e.inputQ),
  ]);
  return csv(['lot', 'pose_seal', 'lock_order', 'bone', 'degrees', 'entry_sign', 'input_q_wxyz'], rows);
}
export function hybridSegmentCSV(session) {
  const rows = session.segmentLedger.map(e => [
    methodSeal(session), e.span + 1, e.link, e.mode, e.fee, e.total,
  ]);
  return csv(['method_seal', 'segment_order', 'span', 'mode', 'fee', 'cost_total'], rows);
}

// Gate receipt CSV: seal id, table id, every local weight, raw read vertices,
// radii and the accept/reject/pending verdict.
export function gateCSV(session, run) {
  const verdict = gateVerdict(run);
  const rows = [];
  run.rows.forEach(row => {
    if (!row.observed) {
      rows.push([run.method, hybridStations[run.station].serial, row.span + 1, row.span,
        null, null, null, null, null, null, null, verdict.status]);
      return;
    }
    row.observed.vertices.forEach((p, i) => rows.push([
      run.method, hybridStations[run.station].serial, row.ordinal, row.span,
      row.weight, row.observed.z, i + 1, p[0], p[1], p[2],
      Math.hypot(p[0], p[1]), verdict.status,
    ]));
  });
  return csv(['method_seal', 'station', 'ring_ordinal', 'span', 'local_weight_right', 'ring_z',
    'vertex', 'x', 'y', 'z', 'vertex_radius', 'verdict'], rows);
}
