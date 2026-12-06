// End-to-end workflow test driving the real page state machines (no DOM),
// mirroring every click path a reviewer follows in the browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRepairStore, createGateStore} from '../src/hybridStore.mjs';
import {segmentsDone} from '../src/repair.mjs';
import {gateVerdict, hybridStations} from '../src/gate.mjs';
import {
  continuationSnapshot, restoreRepair, gateSnapshot, restoreGate,
  hybridRingCSV, gateCSV,
} from '../src/hybridArchive.mjs';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const lot = (() => { let n = 0; return () => `SR-E2E${String(++n).padStart(4, '0')}`; })();

function lockAll(store) { for (let i = 0; i < 5; i++) store.lockBone(); }
function finish(store, code) {
  store.claim(code);
  while (segmentsDone(store.session) < 4) store.doSegment();
}

test('e2e: lock five bones, offers and hard-limit filters behave as ticketed', () => {
  const store = createRepairStore(lot);
  assert.equal(store.offers().offers.length, 8); // computed, but UI hides until locked
  assert.equal(store.offers().eligible.length, 4);
  lockAll(store);
  assert.match(store.poseSealText(), /^HR-/);
  const data = store.offers();
  assert.equal(data.offers.length, 8);
  assert.equal(data.eligible.length, 4);
  assert.deepEqual(data.pareto.map(o => o.code), ['LQLL', 'LQQL', 'LQQQ']);
  store.applyLimits({cost: 4, radius: .80});
  assert.equal(store.offers().eligible.length, 0);
  store.applyLimits({cost: 5, radius: .80});
  assert.deepEqual(store.offers().eligible.map(o => o.code), ['LQQL']);
  store.applyLimits({cost: 6, radius: .99});
  assert.deepEqual(store.offers().eligible.map(o => o.code), ['LQQQ']);
  store.applyLimits({cost: 6, radius: .70});
});

test('e2e: equivalent sign switches keep vertices, radii and offers identical', () => {
  const a = createRepairStore(lot), b = createRepairStore(lot);
  lockAll(a); lockAll(b);
  b.flip(0); b.flip(2); b.flip(4);
  assert.equal(a.poseSealText(), b.poseSealText()); // same physical pose identifier
  finish(a, 'LQQL'); finish(b, 'LQQL');
  // processed geometry columns (span through ring radius, excluding the signed
  // input-quaternion columns which must honestly record the different inputs)
  const geometry = csv => csv.trim().split('\n').slice(1).map(line => {
    const c = line.split(',');
    return [c[1], c[2], c[3], c[4], c[5], c[8], c[9], c[10], c[11], c[12]].join(',');
  });
  assert.deepEqual(geometry(hybridRingCSV(b.session)), geometry(hybridRingCSV(a.session)));
  assert.equal(a.methodSealText(), b.methodSealText());
  assert.deepEqual(a.offers().eligible.map(o => o.code), b.offers().eligible.map(o => o.code));
});

test('e2e: claim and do are separate; hard limit rejection leaves work intact', () => {
  const store = createRepairStore(lot);
  lockAll(store);
  store.claim('LQQQ');
  assert.equal(segmentsDone(store.session), 0);
  store.doSegment(); // A-B L
  store.doSegment(); // B-C Q, spent 3
  const poseBefore = [...store.session.angles];
  const modesBefore = [...store.session.modes];
  store.applyLimits({cost: 3, radius: .70});
  assert.throws(() => store.doSegment(), /费用硬限/);
  assert.deepEqual(store.session.angles, poseBefore);
  assert.deepEqual(store.session.modes, modesBefore);
  // every remaining offer must keep the LQ done prefix
  assert.ok(store.offers().offers.filter(o => o.prefixOk).every(o => o.modes.slice(0, 2).join('') === 'LQ'));
  store.applyLimits({cost: 6, radius: .70});
});

test('e2e: low-price and shape-preserving orders share the real L first segment', () => {
  // low price LQLL: lock, claim, do only the A-B L segment, export continuation
  const low = createRepairStore(lot);
  lockAll(low);
  low.claim('LQLL');
  low.doSegment();
  const lowRaw = low.continuation();
  assert.equal(lowRaw.format, 'sleeve-hybrid-continue-v1');
  assert.equal(lowRaw.done, 1);
  assert.equal(lowRaw.session.modes[0], 'L');

  // shape preserving LQQL: same kind of real L first segment archive
  const shape = createRepairStore(lot);
  lockAll(shape);
  shape.claim('LQQL');
  shape.doSegment();
  const shapeRaw = shape.continuation();
  assert.equal(shapeRaw.claimed, 'LQQL');

  // each continuation opens on its own narrow-page store and finishes
  const narrowLow = createRepairStore(lot);
  narrowLow.open(lowRaw);
  assert.equal(narrowLow.session.claimed, 'LQLL');
  while (segmentsDone(narrowLow.session) < 4) narrowLow.doSegment();
  assert.equal(narrowLow.session.spent, 3);
  assert.equal(hybridRingCSV(narrowLow.session).trim().split('\n').length, 97);

  const narrowShape = createRepairStore(lot);
  narrowShape.open(shapeRaw);
  while (segmentsDone(narrowShape.session) < 4) narrowShape.doSegment();
  assert.equal(narrowShape.session.spent, 5);
  assert.equal(narrowShape.methodSealText().startsWith('HM-'), true);
  assert.equal(hybridRingCSV(narrowShape.session).trim().split('\n').length, 97);
});

test('e2e: LQQL sealed package goes through the three gate tables', () => {
  const store = createRepairStore(lot);
  lockAll(store);
  finish(store, 'LQQL');
  const gate = createGateStore();
  gate.attach(store.session);

  // main page reads only the first ring of each table, then hands off
  gate.begin('Bias');
  gate.read();
  assert.equal(gate.current().rows.length, 1);
  assert.equal(gate.current().rows[0].weight, .2);
  const handoff = gate.handoff();
  assert.equal(handoff.format, 'sleeve-hybrid-gate-v1');

  // narrow gate page restores and finishes the remaining three rings
  const narrow = createGateStore();
  narrow.openGate(handoff);
  assert.equal(narrow.current().station, 'Bias');
  while (narrow.current().rows.length < 4) narrow.read();
  const bias = gateVerdict(narrow.current());
  assert.equal(bias.status, 'accept');
  near(bias.radius, .9165151390, 1e-8);
  assert.deepEqual(narrow.current().rows.map(r => r.observed?.z), [.5, 1.5, 2.5, 3.5]);
  const csv = gateCSV(narrow.session, narrow.current());
  assert.match(csv, /HR-B20/);
  assert.ok(csv.includes('accept'));

  // Even rejects, Covered stays pending
  for (const [station, status, radius] of [['Even', 'reject', .8660254038], ['Covered', 'pending', null]]) {
    const g2 = createGateStore();
    g2.attach(store.session);
    g2.begin(station);
    while (g2.current().rows.length < 4) g2.read();
    const v = gateVerdict(g2.current());
    assert.equal(v.status, status);
    if (radius !== null) near(v.radius, radius, 1e-8);
  }
  const covered = (() => {
    const g3 = createGateStore();
    g3.attach(store.session);
    g3.begin('Covered');
    while (g3.current().rows.length < 4) g3.read();
    return g3.current();
  })();
  assert.equal(covered.rows[3].weight, null);
  assert.equal(covered.rows[3].observed, null);
});

test('e2e: gate archive refuses foreign seals and tampered half-way files', () => {
  const lqql = createRepairStore(lot);
  lockAll(lqql); finish(lqql, 'LQQL');
  const lqqq = createRepairStore(lot);
  lockAll(lqqq); finish(lqqq, 'LQQQ');

  const gate = createGateStore();
  gate.attach(lqql.session);
  gate.begin('Bias');
  gate.read();
  const raw = gate.handoff();

  // foreign package's old reading
  assert.throws(() => restoreGate({...raw, session: lqqq.session}), /封号/);

  // changed local weight
  const w = JSON.parse(JSON.stringify(raw));
  w.runs[0].rows[0].weight = .35;
  assert.throws(() => restoreGate(w), /当地权/);

  // changed raw vertex
  const v = JSON.parse(JSON.stringify(raw));
  v.runs[0].rows[0].observed.vertices[0][0] = .123;
  assert.throws(() => restoreGate(v), /顶点/);

  // changed method seal
  const s = JSON.parse(JSON.stringify(raw));
  s.method = 'HM-DEADBEEF';
  assert.throws(() => restoreGate(s), /封号/);

  // a well-formed identical archive restores cleanly
  const back = restoreGate(JSON.parse(JSON.stringify(raw)));
  assert.deepEqual(back.runs, gate.runs);
});

test('e2e: offers after partial work keep only prefix-compatible orders and show remainder', () => {
  const store = createRepairStore(lot);
  lockAll(store);
  store.claim('LQQL');
  store.doSegment(); // A-B L
  store.doSegment(); // B-C Q
  const data = store.offers();
  assert.deepEqual(data.offers.filter(o => o.prefixOk).map(o => o.code).sort(),
    ['LQLL', 'LQLQ', 'LQQL', 'LQQQ']);
  assert.ok(data.offers.every(o => o.prefixOk ? o.modes.slice(0, 2).join('') === 'LQ' : true));
  const lqql = data.offers.find(o => o.code === 'LQQL');
  assert.deepEqual(lqql.remaining, ['Q', 'L']);
  assert.deepEqual(data.offers.find(o => o.code === 'LQLL').remaining, ['L', 'L']);
  // an offer whose second segment is L conflicts with the done Q and is gated out
  assert.equal(data.offers.find(o => o.code === 'LLLL').prefixOk, false);
});

test('e2e: full repair snapshot round-trips through the same open path', () => {
  const store = createRepairStore(lot);
  lockAll(store);
  store.flip(3);
  store.claim('LQQL');
  store.doSegment();
  const raw = store.snapshot();
  const reopened = createRepairStore(lot);
  reopened.open(raw);
  assert.deepEqual(reopened.session, store.session);
  assert.deepEqual(reopened.limits, store.limits);
});

test('e2e: station serials and local weights are exposed per table', () => {
  assert.deepEqual(hybridStations.Bias.weights, [.2, .2, .2, .2]);
  assert.deepEqual(hybridStations.Even.weights, [.5, .5, .5, .5]);
  assert.deepEqual(hybridStations.Covered.weights, [.2, .2, .2, null]);
  assert.equal(hybridStations.Bias.serial, 'HR-B20');
});
