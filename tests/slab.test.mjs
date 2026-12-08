import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { blank, lock, seal } from '../src/journal.mjs';
import { snapshot, meshCSV } from '../src/archive.mjs';
import {
  buildSleeve, placeOnBed, verifyClosedMesh, signedVolume, makePrismFromTop,
  proveRoofExternal, projectionsOverlap,
} from '../src/slab/geo.mjs';
import { DEFAULT_TICKET, validateTicket } from '../src/slab/ticket.mjs';
import { constructAtTheta } from '../src/slab/plan.mjs';
import { runSlabConstruction, verifyMeshCSV, buildDiagnostics } from '../src/slab/service.mjs';
import { buildEntityPayload, auditEntity } from '../src/slab/entity.mjs';
import { renderLayerPNG } from '../src/slab/png.mjs';

const ANGLES = [0, 15, 90, 150, 180];
const limits = { cost: 6, radius: 0.7 };
function shiftFixture() {
  let s = blank('work', 'SR-SLAB5308');
  for (const a of ANGLES) s = lock(s, a, limits);
  return snapshot(s, limits, [], null, null, []);
}
const shift = shiftFixture();
const ticket = validateTicket({ ...DEFAULT_TICKET });
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);

test('slab source: exact 98 vertices / 192 faces, closed edges twice-reverse, positive volume', () => {
  const m = buildSleeve(ANGLES);
  assert.equal(m.vertices.length, 98);
  assert.equal(m.faces.length, 192);
  const chk = verifyClosedMesh(m.vertices, m.faces);
  assert.ok(chk.ok, chk.problems.join('；'));
  assert.equal(chk.edgeCount, 288);
  assert.ok(chk.volume > 0);
  // 拓扑指定索引抽样
  assert.deepEqual(m.faces[0], [0, 1, 9]);           // i=0,k=0: [a,b,c]
  assert.deepEqual(m.faces[1], [0, 9, 8]);           // [a,c,d]
  assert.deepEqual(m.faces[176], [96, 1, 0]);       // 底盖 k=0
  assert.deepEqual(m.faces[177], [97, 88, 89]);     // 顶盖 k=0（交织顺序）
});

test('slab placement: Y rotation formula and volume invariant across theta', () => {
  const m = buildSleeve(ANGLES);
  const v0 = signedVolume(m.vertices, m.faces);
  for (const th of [0, 15, 45, 90]) {
    const p = placeOnBed(m.vertices, th);
    assert.equal(p.vertices.length, 98);
    const zmin = Math.min(...p.vertices.map(q => q[2]));
    near(zmin, 0, 1e-12);
    assert.ok(Math.abs(signedVolume(p.vertices, m.faces) - v0) < 1e-9);
  }
  const p90 = placeOnBed(m.vertices, 90);
  near(p90.height, 1.9830, 2e-3);
  // 公式抽样：原始点 (1,0,0) 在 θ=90 -> (0,0,-1) 再平移
  const probe = placeOnBed([[1, 0, 0], [0, 1, 0], [0, 0, 0]], 90);
  assert.deepEqual(probe.vertices[0].map(x => Number(x.toFixed(9))), [0, 0, 0]); // -x 最大 -> z=0
  assert.deepEqual(probe.vertices[2].map(x => Number(x.toFixed(9))), [0, 0, 1]);
});

test('slab ticket: default accepted and illegal tickets rejected', () => {
  assert.deepEqual(validateTicket({ ...DEFAULT_TICKET }), DEFAULT_TICKET);
  assert.throws(() => validateTicket({ format: 'nope' }));
  assert.throws(() => validateTicket({ ...DEFAULT_TICKET, pitch: 0.01 }));
  assert.throws(() => validateTicket({ ...DEFAULT_TICKET, layer_height: 0.2 }));
  assert.throws(() => validateTicket({ ...DEFAULT_TICKET, max_height: 0 }));
  assert.throws(() => validateTicket({ ...DEFAULT_TICKET, max_height: 6 }));
  assert.throws(() => validateTicket({ ...DEFAULT_TICKET, max_support_volume: -1 }));
  assert.throws(() => validateTicket({ ...DEFAULT_TICKET, lateral_reach: 0.2, pitch: 0.025 })); // 8 > 6
  assert.throws(() => validateTicket({ ...DEFAULT_TICKET, pitch: NaN }));
  assert.ok(validateTicket({ ...DEFAULT_TICKET, pitch: 0.1, lateral_reach: 0.6 }).pitch === 0.1);
});

test('slab short piece at theta 90: software gap result is exactly 38 faces, V in (0.94,1)', () => {
  const r = constructAtTheta(ANGLES, 90, ticket);
  assert.equal(r.qualified, true);
  assert.equal(r.supportFaces, 38);
  assert.equal(r.growth.length, 1);
  assert.ok(r.supportVolume > 0.94 && r.supportVolume <= 1, `V=${r.supportVolume}`);
  near(r.supportVolume, 0.9592, 2e-3);
  assert.equal(r.checks.unsupportedCount, 0);
  assert.ok(r.checks.structuralOk);
  assert.equal(r.overlaps.length, 0);
  for (const c of r.chosen) {
    assert.ok(c.prism.closed, c.prism.closedProblems.join('；'));
    assert.ok(c.proof.ok);
  }
  // 0.94 用料上限必须拒收该短件
  const tight = validateTicket({ ...DEFAULT_TICKET, max_support_volume: 0.94 });
  const rTight = constructAtTheta(ANGLES, 90, tight);
  assert.equal(rTight.checks.volumeOk, false);
  assert.equal(rTight.qualified, false);
});

test('slab tall piece at theta 0: 3.5 height, zero support, all layers pass', () => {
  const r = constructAtTheta(ANGLES, 0, ticket);
  assert.equal(r.qualified, true);
  assert.equal(r.supportFaces, 0);
  assert.equal(r.supportVolume, 0);
  near(r.checks.height, 3.5, 1e-9);
  assert.equal(r.layerCount, 70);
  assert.equal(r.checks.unsupportedCount, 0);
});

test('slab negative controls: bare and naive-45 fail; raised-roof tamper intrudes', () => {
  const short = constructAtTheta(ANGLES, 90, ticket);
  const diag = buildDiagnostics({ angles: ANGLES, ticket, shortTheta: 90, short });
  assert.ok(diag.noSupport.unsupportedCount > 0);
  assert.equal(diag.naive45.supportFaces, 37);
  assert.ok(diag.naive45.unsupportedCount > 0);
  assert.equal(diag.raisedRoof.closedAll, true);
  assert.ok(diag.raisedRoof.intrusionFaces > 0);
  assert.equal(diag.raisedRoof.accepted, false);
  assert.ok(diag.allNegativeControlsRejected);
});

test('slab end-to-end service: default pair auto=tall, comparison=short; ticket scenarios', { timeout: 300000 }, async () => {
  const plan = await runSlabConstruction({ shiftRaw: shift, ticketRaw: DEFAULT_TICKET });
  assert.equal(plan.source.seal, seal(shift.session));
  assert.equal(plan.selection.adoptedTheta, 0);
  assert.equal(plan.selection.shortTheta, 90);
  assert.equal(plan.selection.tallTheta, 0);
  assert.equal(plan.selection.comparisonTheta, 90);
  assert.equal(plan.pieces.auto.supportFaces, 0);
  assert.equal(plan.pieces.short.supportFaces, 38);
  assert.ok(plan.diagnostics.allNegativeControlsRejected);
  // 实体与审计（默认工单）
  const entity = plan.entities.short;
  const audit = auditEntity(JSON.parse(JSON.stringify(entity)), DEFAULT_TICKET);
  assert.equal(audit.ok, true, audit.errors.join('；'));
  const auditAuto = auditEntity(JSON.parse(JSON.stringify(plan.entities.auto)), DEFAULT_TICKET);
  assert.equal(auditAuto.ok, true, auditAuto.errors.join('；'));
  // .94 工单审计短实体 -> 拒收（用料）
  const audit94 = auditEntity(JSON.parse(JSON.stringify(entity)), { ...DEFAULT_TICKET, max_support_volume: 0.94 });
  assert.equal(audit94.ok, false);
  assert.ok(audit94.errors.some(e => e.includes('用料上限')));
  // 床高 2.1：搜索自动改用 θ=90 短件
  const plan21 = await runSlabConstruction({ shiftRaw: shift, ticketRaw: { ...DEFAULT_TICKET, max_height: 2.1 } });
  assert.equal(plan21.selection.adoptedTheta, 90);
  assert.ok(plan21.pieces.auto.qualified);
  // 床高 2.1 + 用料 .01：无合格构造
  const planNone = await runSlabConstruction({ shiftRaw: shift, ticketRaw: { ...DEFAULT_TICKET, max_height: 2.1, max_support_volume: 0.01 } });
  assert.equal(planNone.selection.adoptedTheta, null);
  assert.equal(planNone.selection.qualifiedCount, 0);
});

test('slab audit rejects +0.02 raised-roof closed bad entity', () => {
  const r = constructAtTheta(ANGLES, 90, ticket);
  const entity = buildEntityPayload({ shiftRaw: shift, ticket, r, pieceId: 'bad', seal: seal(shift.session) });
  // 完整伪造：抬高每个支撑顶面 .02 并重建封闭棱柱三角
  entity.support.components = entity.support.components.map((c, i) => {
    const raisedTop = c.topVertices.map(p => [p[0], p[1], p[2] + 0.02]);
    const pr = makePrismFromTop(raisedTop);
    return { ...c, topVertices: raisedTop, vertices: pr.vertices, faces: pr.prismFaces, volume: pr.volume, closed: pr.closed };
  });
  const audit = auditEntity(JSON.parse(JSON.stringify(entity)), ticket);
  assert.equal(audit.ok, false);
  assert.ok(audit.errors.some(e => e.includes('侵入') || e.includes('不是任何真实模型三角')));
});

test('slab PNG: RGBA8 encoder decodes to the real cell map with metadata chunks', () => {
  const r = constructAtTheta(ANGLES, 90, ticket);
  const layer = r.report.layers[10];
  const png = renderLayerPNG(layer, ticket, { seal: 'SR-TEST', theta: 90 });
  const b = png.bytes;
  assert.deepEqual([...b.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  // 解析 chunk
  let off = 8, idat = []; let text = '';
  while (off < b.length) {
    const len = (b[off] << 24 | b[off + 1] << 16 | b[off + 2] << 8 | b[off + 3]) >>> 0;
    const type = String.fromCharCode(...b.subarray(off + 4, off + 8));
    const data = b.subarray(off + 8, off + 8 + len);
    if (type === 'tEXt') text += new TextDecoder().decode(data) + '\n';
    if (type === 'IDAT') idat.push(data);
    off += 12 + len;
  }
  assert.ok(text.includes('layer-index') && text.includes('pitch-mm') && text.includes('registration-origin'));
  const raw = zlib.inflateSync(Buffer.concat(idat.map(d => Buffer.from(d))));
  const stride = png.width * 4 + 1;
  assert.equal(raw.length, png.height * stride);
  // 找到一个模型格像素（层 10 有大量模型格）：检查存在深蓝与橙色像素
  let hasModel = false, hasSupport = false;
  for (let row = 0; row < png.height; row++) {
    const base = row * stride + 1;
    for (let col = 0; col < png.width; col++) {
      const o = base + col * 4;
      if (raw[o] === 31 && raw[o + 1] === 95 && raw[o + 2] === 120) hasModel = true;
      if (raw[o] === 196 && raw[o + 1] === 116 && raw[o + 2] === 38) hasSupport = true;
    }
  }
  assert.ok(hasModel && hasSupport);
});

test('slab CSV independently matches rebuilt 96 ring vertices', () => {
  const csv = meshCSV(shift.session);
  const res = verifyMeshCSV(shift, csv);
  assert.ok(res.ok, `maxDiff=${res.maxDiff}`);
  assert.equal(res.rows, 96);
});

test('slab geometry helper: raised roof proof reports ~0.02 intrusion', () => {
  const m = buildSleeve(ANGLES);
  const placed = placeOnBed(m.vertices, 90);
  const r = constructAtTheta(ANGLES, 90, ticket);
  const c0 = r.chosen[0];
  const raised = c0.prism.top.map(p => [p[0], p[1], p[2] + 0.02]);
  const proof = proveRoofExternal(raised, placed.vertices, m.faces);
  assert.equal(proof.ok, false);
  assert.ok(proof.violations.some(v => Math.abs(v.gap + 0.02) < 1e-6));
  // 合法屋顶全部通过且组件投影互不重叠
  assert.equal(projectionsOverlap(r.chosen.map(c => c.prism)).length, 0);
  for (const c of r.chosen) assert.ok(verifyClosedMesh(c.prism.vertices, c.prism.prismFaces, { expectVertices: 0, expectFaces: 0 }).ok, c.fi);
});
