import test from 'node:test';
import assert from 'node:assert/strict';
import {
  repairAngles, repairSigns, baseQ, inputQ, inputQuaternions, qDot, segmentQ,
  rotateByQ, modeCost, qFees, repairThreshold, validateModes,
} from '../src/quat.mjs';
import {
  linearRing, quaternionRing, hybridMesh, hybridMinimum, hybridRing, stationRing,
} from '../src/hybrid.mjs';
import {
  blankRepair, lockRepairBone, flipSign, currentSigns, poseSeal, methodSeal,
  repairLimits, repairOffers, claimOrder, dropClaim, doNextSegment,
  replayRepair, segmentsDone, repairComplete,
} from '../src/repair.mjs';
import {beginGate, readGateNext, gateVerdict, replayGate, hybridStations} from '../src/gate.mjs';
import {
  repairSnapshot, continuationSnapshot, restoreRepair, gateSnapshot, restoreGate,
  hybridRingCSV, hybridLedgerCSV, hybridSegmentCSV, gateCSV,
} from '../src/hybridArchive.mjs';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const cap = {cost: 6, radius: .70};
const locked = () => repairAngles.reduce(lockRepairBone, blankRepair('SR-HYBRID1'));
const buildByCode = code => {
  let s = locked();
  s = claimOrder(s, code);
  while (segmentsDone(s) < 4) s = doNextSegment(s, cap);
  return s;
};
const inspectGate = (session, station) =>
  Array.from({ length: 4 }).reduce((r) => readGateNext(session, r), beginGate(session, station));

test('quat: repair pose and entry signs are fixed by the ticket', () => {
  assert.deepEqual(repairAngles, [0, 0, 120, 210, 270]);
  assert.deepEqual(repairSigns, [1, -1, 1, -1, 1]);
  assert.deepEqual(qFees, [0, 3, 2, 1]);
  assert.equal(repairThreshold, .90);
});

test('quat: entry sign negates the whole quaternion and keeps the rotation', () => {
  const plus = inputQ(120, 1), minus = inputQ(120, -1);
  assert.deepEqual(minus, plus.map(v => -v));
  const p = [1, 0, 1.25];
  const a = rotateByQ(plus, p), b = rotateByQ(minus, p);
  assert.deepEqual(a, b);
});

test('quat: B-C quarter-ring first vertex matches the ticket example', () => {
  const qs = inputQuaternions(repairAngles, repairSigns);
  const ring = quaternionRing(repairAngles, repairSigns, 1, .25);
  assert.equal(ring.vertices.length, 8);
  const v = ring.vertices[0];
  near(v[0], .8846153846, 1e-9);
  near(v[1], .4663213713, 1e-9);
  assert.equal(v[2], 1.25);
  // explicit interpolation check and the negative-dot right-end flip
  const q = segmentQ(qs[1], qs[2], .25);
  assert.ok(qDot(qs[1], qs[2]) < 0);
  assert.deepEqual(rotateByQ(q, [1, 0, 1.25]).map(x => Number(x.toFixed(10))),
    [.8846153846, .4663213713, 1.25]);
});

test('quat: every Q ring stays radius one for all 12 true rings', () => {
  for (const code of ['LQQQ', 'LQQL', 'LQLL']) {
    const s = buildByCode(code);
    const qRings = hybridMesh(s.angles, s.signs, s.modes).filter(r => r.mode === 'Q');
    assert.ok(qRings.length >= 3);
    for (const r of qRings) {
      near(r.radius, 1, 1e-10);
      for (const p of r.vertices) near(Math.hypot(p[0], p[1]), 1, 1e-10);
    }
  }
});

test('hybrid: the eight combos give the ticket costs and minimum radii', () => {
  const expected = {
    LLLL: [0, .5], LLLQ: [1, .5], LLQL: [2, .5], LLQQ: [3, .5],
    LQLL: [3, Math.SQRT1_2], LQLQ: [4, Math.SQRT1_2],
    LQQL: [5, Math.sqrt(3) / 2], LQQQ: [6, 1],
  };
  for (const [code, [cost, radius]] of Object.entries(expected)) {
    const modes = code.split('');
    assert.equal(modeCost(modes), cost);
    near(hybridMinimum(repairAngles, repairSigns, modes), radius, 1e-9);
  }
});

test('hybrid: default limits pass four combos and three are non-dominated', () => {
  const s = locked();
  const {eligible, pareto} = repairOffers(s, cap);
  assert.deepEqual(eligible.map(o => o.code).sort(), ['LQLQ', 'LQLL', 'LQQQ', 'LQQL'].sort());
  assert.deepEqual(pareto.map(o => o.code), ['LQLL', 'LQQL', 'LQQQ']);
  assert.deepEqual(pareto.map(o => o.cost), [3, 5, 6]);
  near(pareto[0].radius, .7071067812, 1e-9);
  near(pareto[1].radius, .8660254038, 1e-9);
  near(pareto[2].radius, 1, 1e-9);
});

test('hybrid: the specific hard-limit filters match the ticket counts', () => {
  const s = locked();
  assert.equal(repairOffers(s, {cost: 4, radius: .80}).eligible.length, 0);
  const five = repairOffers(s, {cost: 5, radius: .80}).eligible;
  assert.deepEqual(five.map(o => o.code), ['LQQL']);
  const six = repairOffers(s, {cost: 6, radius: .99}).eligible;
  assert.deepEqual(six.map(o => o.code), ['LQQQ']);
});

test('hybrid: flipping any equivalent sign leaves vertices and radii identical', () => {
  const modes = 'LQQL'.split('');
  const base = hybridMesh(repairAngles, repairSigns, modes);
  for (let b = 0; b < 5; b++) {
    const signs = repairSigns.map((v, i) => i === b ? -v : v);
    const other = hybridMesh(repairAngles, signs, modes);
    assert.equal(other.length, base.length);
    other.forEach((ring, k) => {
      assert.equal(ring.mode, base[k].mode);
      near(ring.radius, base[k].radius, 1e-10);
      ring.vertices.forEach((p, i) => {
        near(p[0], base[k].vertices[i][0], 1e-10);
        near(p[1], base[k].vertices[i][1], 1e-10);
        assert.equal(p[2], base[k].vertices[i][2]);
      });
    });
  }
});

test('journal: five locks produce the fixed pose, traceable signs and a pose seal', () => {
  const s = locked();
  assert.ok(repairComplete(s));
  assert.deepEqual(s.angles, repairAngles);
  assert.deepEqual(s.signs, repairSigns);
  assert.deepEqual(s.entries.map(e => e.bone), ['A', 'B', 'C', 'D', 'E']);
  assert.match(poseSeal(s), /^HR-[0-9A-F]{8}$/);
  // pose seal ignores equivalent sign switches (physical pose is the same)
  const flipped = flipSign(s, 2);
  assert.equal(poseSeal(flipped), poseSeal(s));
  assert.deepEqual(currentSigns(flipped)[2], -1);
  assert.equal(flipped.signLog.length, 1);
});

test('journal: claim and do are distinct operations with separate fees', () => {
  let s = locked();
  assert.throws(() => doNextSegment(s, cap), /先领取/);
  s = claimOrder(s, 'LQQL');
  assert.equal(s.claimed, 'LQQL');
  assert.equal(segmentsDone(s), 0); // claiming performs nothing
  s = doNextSegment(s, cap);
  assert.deepEqual(s.modes, ['L']);
  assert.equal(s.spent, 0); // L is free
  s = doNextSegment(s, cap);
  assert.deepEqual(s.modes, ['L', 'Q']);
  assert.equal(s.spent, 3); // B-C Q fee
  s = dropClaim(s);
  assert.throws(() => doNextSegment(s, cap), /先领取/);
  s = claimOrder(s, 'LQQL');
  s = doNextSegment(s, cap);
  s = doNextSegment(s, cap);
  assert.equal(segmentsDone(s), 4);
  assert.equal(s.spent, 5);
  assert.match(methodSeal(s), /^HM-[0-9A-F]{8}$/);
});

test('journal: hard limits never mutate locked pose or done segments', () => {
  let s = locked();
  s = claimOrder(s, 'LQQQ');
  s = doNextSegment(s, cap); // A-B L
  s = doNextSegment(s, cap); // B-C Q, spent 3
  const snapshotPose = [...s.angles];
  assert.throws(() => doNextSegment(s, {cost: 3, radius: .70}), /费用硬限/);
  assert.deepEqual(s.angles, snapshotPose);
  assert.deepEqual(s.modes, ['L', 'Q']); // unchanged after the rejected do
  assert.equal(s.spent, 3);
  // offers only list orders compatible with the done prefix
  const {eligible} = repairOffers(s, cap);
  assert.ok(eligible.every(o => o.modes.slice(0, 2).join('') === 'LQ'));
});

test('journal: conflicting claim against a done segment is rejected', () => {
  let s = locked();
  s = claimOrder(s, 'LQLL');
  s = doNextSegment(s, cap);
  s = doNextSegment(s, cap); // B-C Q done
  assert.throws(() => claimOrder(s, 'LLLL'), /冲突/);
});

test('journal: repair replay rejects tampered angles, signs and fee ledgers', () => {
  const s = buildByCode('LQQL');
  assert.deepEqual(replayRepair(s), s);
  const forgedAngle = structuredClone(s);
  forgedAngle.entries[2].degrees = 90;
  assert.throws(() => replayRepair(forgedAngle), /角档/);
  const forgedSign = structuredClone(s);
  forgedSign.entries[0].sign = -1;
  assert.throws(() => replayRepair(forgedSign), /符号/);
  const forgedFee = structuredClone(s);
  forgedFee.segmentLedger[1].fee = 0;
  assert.throws(() => replayRepair(forgedFee), /费账/);
  const forgedMode = structuredClone(s);
  forgedMode.modes[0] = 'Q';
  assert.throws(() => replayRepair(forgedMode), /实首段/);
});

test('gate: Bias accepts at ~.9165 and Even rejects at ~.8660 under .90', () => {
  const s = buildByCode('LQQL');
  const bias = inspectGate(s, 'Bias');
  assert.equal(bias.source, poseSeal(s));
  assert.equal(bias.method, methodSeal(s));
  const bv = gateVerdict(bias);
  assert.equal(bv.status, 'accept');
  near(bv.radius, .9165151390, 1e-8);
  const even = inspectGate(s, 'Even');
  const ev = gateVerdict(even);
  assert.equal(ev.status, 'reject');
  near(ev.radius, .8660254038, 1e-8);
  // all four local rings sit at segment middles
  assert.deepEqual(bias.rows.map(r => r.observed.z), [.5, 1.5, 2.5, 3.5]);
});

test('gate: Covered final weight stays missing and verdict is pending', () => {
  const s = buildByCode('LQQL');
  const run = inspectGate(s, 'Covered');
  assert.equal(run.rows[3].weight, null);
  assert.equal(run.rows[3].observed, null);
  const v = gateVerdict(run);
  assert.equal(v.status, 'pending');
  assert.equal(v.known.length, 3);
});

test('gate: local rings recompute from original pose using real local weights', () => {
  const s = buildByCode('LQQL');
  // Bias D-E ring is L at t=.2
  const direct = stationRing(s.angles, s.signs, s.modes, 3, .2);
  const run = inspectGate(s, 'Bias');
  assert.deepEqual(run.rows[3].observed, direct);
  near(direct.radius, .9165151390, 1e-8);
  // Even D-E ring at .5 gives the .8660 minimum
  near(stationRing(s.angles, s.signs, s.modes, 3, .5).radius, .8660254038, 1e-8);
});

test('gate: rejects another package old reading and tampered half-way files', () => {
  const s1 = buildByCode('LQQL');
  const s2 = buildByCode('LQQQ');
  const run = inspectGate(s1, 'Bias', 1);
  assert.throws(() => readGateNext(s2, run), /旧读/);
  const forgedWeight = structuredClone(run);
  forgedWeight.rows[0].weight = .35;
  assert.throws(() => replayGate(s1, forgedWeight), /当地权/);
  const forgedVertex = structuredClone(run);
  forgedVertex.rows[0].observed.vertices[0][0] = .123;
  assert.throws(() => replayGate(s1, forgedVertex), /顶点/);
  const forgedSeal = structuredClone(run);
  forgedSeal.method = 'HM-DEADBEEF';
  assert.throws(() => replayGate(s1, forgedSeal), /封号/);
});

test('gate: only a completed LQQL package can open a table', () => {
  const partial = locked();
  assert.throws(() => beginGate(partial, 'Bias'), /四段/);
  const lqqq = buildByCode('LQQQ');
  assert.throws(() => beginGate(lqqq, 'Bias'), /LQQL/);
});

test('archive: repair snapshot and continuation round-trip and reject tampering', () => {
  let s = locked();
  s = claimOrder(s, 'LQQL');
  s = doNextSegment(s, cap); // the shared real L first segment
  const raw = continuationSnapshot(s, cap);
  assert.equal(raw.format, 'sleeve-hybrid-continue-v1');
  assert.equal(raw.done, 1);
  const back = restoreRepair(raw);
  assert.deepEqual(back.session, s);
  assert.throws(() => continuationSnapshot(locked(), cap), /未领取/);
  const tampered = structuredClone(raw);
  tampered.session.spent = 99;
  assert.throws(() => restoreRepair(tampered), /币账/);
});

test('archive: gate snapshot round-trips and a foreign seal is refused', () => {
  const s = buildByCode('LQQL');
  let r = beginGate(s, 'Bias');
  r = readGateNext(s, r);
  const runs = [r];
  const raw = gateSnapshot(s, runs, 'Bias');
  const back = restoreGate(raw);
  assert.deepEqual(back.runs, runs);
  const other = buildByCode('LQQQ');
  assert.throws(() => restoreGate({...raw, session: other}), /封号/);
});

test('archive: CSV exports expose modes, signed inputs, vertices and radii', () => {
  const s = buildByCode('LQQL');
  const ringLines = hybridRingCSV(s).trim().split('\n');
  assert.equal(ringLines.length, 97); // header + 12 rings * 8 vertices
  const qLine = ringLines.find(l => l.includes('B-C,Q,0.25'));
  assert.match(qLine, /HR-[0-9A-F]{8},B-C,Q,0\.25/);
  const ledger = hybridLedgerCSV(s).trim().split('\n');
  assert.equal(ledger.length, 6);
  assert.match(ledger[1], /A,0,1/);
  const seg = hybridSegmentCSV(s).trim().split('\n');
  assert.deepEqual(seg.slice(1).map(l => l.split(',')[2]), ['A-B', 'B-C', 'C-D', 'D-E']);
  const run = inspectGate(s, 'Covered');
  const gateLines = gateCSV(s, run).trim().split('\n');
  assert.equal(gateLines.length, 26); // header + 3 rings*8 + one covered row
  assert.match(gateLines.at(-1), /pending$/);
});

test('archive: full repair snapshot preserves limits and sign traceability', () => {
  let s = locked();
  s = flipSign(s, 4);
  const raw = repairSnapshot(s, {cost: 5, radius: .8});
  const back = restoreRepair(raw);
  assert.deepEqual(back.session, s);
  assert.deepEqual(back.limits, {cost: 5, radius: .8});
  assert.equal(back.session.signLog.length, 1);
});

test('limits: invalid hybrid hard limits are rejected', () => {
  for (const bad of [null, {cost: 7, radius: .5}, {cost: 1.5, radius: .5}, {cost: 2, radius: 2}])
    assert.throws(() => repairLimits(bad));
  assert.deepEqual(repairLimits(cap), cap);
});

test('hybrid: L rings reproduce the linear blend geometry on the repair pose', () => {
  const r = hybridRing(repairAngles, repairSigns, ['L', 'L', 'L', 'L'], 1, .5);
  assert.equal(r.mode, 'L');
  const direct = linearRing(repairAngles, 1, .5);
  assert.deepEqual(r.vertices, direct.vertices);
  // A-B L ring at any t stays radius one
  near(hybridRing(repairAngles, repairSigns, ['L', 'L', 'L', 'L'], 0, .75).radius, 1, 1e-10);
});

test('hybrid: validateModes enforces the locked L first segment', () => {
  assert.throws(() => validateModes(['Q', 'L', 'L', 'L']), /A-B/);
  assert.deepEqual(validateModes(['L', 'Q', 'L', 'Q']), ['L', 'Q', 'L', 'Q']);
});
