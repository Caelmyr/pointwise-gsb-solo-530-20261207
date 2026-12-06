// Hybrid repair ring tables: a sealed LQQL method package is sent to the
// Bias / Even / Covered tables. Each table re-computes actual vertices from
// the original pose with the real local weights and the sealed segment methods.
import {repairAngles, repairThreshold} from './quat.mjs';
import {stationRing} from './hybrid.mjs';
import {poseSeal, methodSeal, segmentsDone} from './repair.mjs';

export const hybridStations = {
  Bias: {serial: 'HR-B20', weights: [.2, .2, .2, .2]},
  Even: {serial: 'HR-E50', weights: [.5, .5, .5, .5]},
  Covered: {serial: 'HR-C20', weights: [.2, .2, .2, null]},
};

export function beginGate(session, station) {
  if (!Object.hasOwn(hybridStations, station)) throw Error('未知混合修复真圈台');
  if (session.angles.length !== 5) throw Error('原姿未实锁，不能接台');
  if (segmentsDone(session) !== 4) throw Error('四段未实做齐，不能封件接台');
  if (session.modes.join('') !== 'LQQL') throw Error('只接收 LQQL 封件');
  return {
    source: poseSeal(session),
    method: methodSeal(session),
    code: 'LQQL',
    station,
    rows: [],
  };
}

// Read the next local ring from the same sealed original pose. The covered
// final weight stays genuinely missing and produces no ring.
export function readGateNext(session, run) {
  if (run.source !== poseSeal(session) || run.method !== methodSeal(session))
    throw Error('另一个原封的旧读，本台拒绝');
  if (run.rows.length >= 4) throw Error('当地四圈已读完');
  const i = run.rows.length;
  const weight = hybridStations[run.station].weights[i];
  const sample = weight === null
    ? null
    : stationRing(repairAngles, session.signs, session.modes, i, weight);
  return {
    ...run,
    rows: [...run.rows, {ordinal: i + 1, span: i, weight, observed: sample}],
  };
}

export function gateVerdict(run) {
  const radii = run.rows.filter(x => x.observed).map(x => x.observed.radius);
  if (run.rows.length !== 4 || run.rows.some(x => x.weight === null))
    return {status: 'pending', radius: null, known: radii};
  const radius = Math.min(...radii);
  return {
    status: radius + 1e-10 >= repairThreshold ? 'accept' : 'reject',
    radius,
    known: radii,
  };
}

// Replay a stored gate run against a sealed session: rejects another package's
// old reading and any half-way file that changed a local weight or raw vertex.
export function replayGate(session, raw) {
  let run = beginGate(session, raw.station);
  if (raw.source !== run.source || raw.method !== run.method || raw.code !== 'LQQL')
    throw Error('接台原读封号不符');
  for (const row of raw.rows) {
    const expected = hybridStations[raw.station].weights[run.rows.length];
    if (row.span !== run.rows.length || row.weight !== expected)
      throw Error('已读取的当地权被改动');
    run = readGateNext(session, run);
    const got = run.rows[run.rows.length - 1];
    if (JSON.stringify(got) !== JSON.stringify(row)) throw Error('原读顶点被改动');
  }
  return run;
}
