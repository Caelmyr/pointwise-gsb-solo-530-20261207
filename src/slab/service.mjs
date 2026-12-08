// 双材成型编排服务：原班档 -> 校验重放 -> θ 几何搜索 -> 真实支撑/全层资格
// -> 自动件 + 对照件 + 坏件证据 -> 两材实体载荷。纯逻辑、无 DOM，UI 与收件页共用。
import { restore } from '../archive.mjs';
import { seal } from '../journal.mjs';
import { constructAtTheta } from './plan.mjs';
import { evaluateConfiguration } from './layers.mjs';
import { buildEntityPayload } from './entity.mjs';
import {
  makePrismFromTop, proveRoofExternal, verifyClosedMesh, signedVolume, buildSleeve,
} from './geo.mjs';
import { validateTicket } from './ticket.mjs';

const yieldFrame = () => new Promise(resolve => setTimeout(resolve, 0));

export function summarize(r) {
  return {
    theta: r.theta,
    qualified: r.qualified,
    checks: { ...r.checks },
    supportFaces: r.supportFaces,
    supportVolume: r.supportVolume,
    layerCount: r.layerCount,
    unsupportedCount: r.checks.unsupportedCount,
    chosenFi: r.chosen.map(c => c.fi),
    growth: r.growth.length,
    layerStats: r.report.layers.map(l => ({ k: l.k, z: l.z, model: l.modelCount, support: l.supportCount })),
  };
}

// 声明式默认采用规则：规范化高度占用 + 规范化支撑用料的等权和（越小越优）。
export function adoptionScore(s, ticket, wH = 0.5, wV = 0.5) {
  const hN = s.checks.height / ticket.max_height;
  const vN = ticket.max_support_volume > 0
    ? s.supportVolume / ticket.max_support_volume
    : (s.supportVolume > 0 ? 1e9 : 0);
  return wH * hN + wV * vN;
}

// 确定性 θ 搜索：粗网格 5° 全覆盖 + 短件尾部 0.5° 细化；不要求连续全局最优。
export const SEARCH_GRID = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90];
export const SHORT_TAIL = [86, 86.5, 87, 87.5, 88, 88.5, 89, 89.5, 90];

export async function runSlabConstruction({ shiftRaw, ticketRaw, onProgress }) {
  const ticket = validateTicket(ticketRaw);
  const restored = restore(shiftRaw); // 原校验 + 实锁重放（篡改即抛）
  const session = restored.session;
  const angles = session.angles.slice();
  const sourceSeal = seal(session);

  const thetas = [...SEARCH_GRID, ...SHORT_TAIL.filter(t => !SEARCH_GRID.includes(t))];
  const summaries = [];
  for (let idx = 0; idx < thetas.length; idx++) {
    const theta = thetas[idx];
    const r = constructAtTheta(angles, theta, ticket);
    const s = summarize(r);
    s.score = adoptionScore(s, ticket);
    summaries.push(s);
    onProgress?.({ phase: 'search', index: idx + 1, total: thetas.length, theta, summary: s });
    if (idx % 2 === 0) await yieldFrame();
  }

  const qualifiedSummaries = summaries.filter(s => s.qualified);
  // 短件锚点：搜索范围内高度最低（网格离散，0.001mm 内视为并列并取更大 θ）。
  const shortSummary = [...summaries].sort((a, b) => {
    const ha = Math.round(a.checks.height * 1000), hb = Math.round(b.checks.height * 1000);
    if (ha !== hb) return ha - hb;
    return b.theta - a.theta;
  })[0];
  // 高件/省材锚点：支撑体积最小，其次更高（高度大者）。
  const tallSummary = [...summaries].sort((a, b) =>
    a.supportVolume - b.supportVolume || b.checks.height - a.checks.height || a.theta - b.theta)[0];
  // 自动采用：当前工单下合格件中规范化和最小；无合格则 null（调用方保旧）。
  const adoptedSummary = qualifiedSummaries.slice().sort((a, b) =>
    a.score - b.score || b.checks.height - a.checks.height || a.theta - b.theta)[0] ?? null;

  const anchorThetas = [...new Set([
    shortSummary.theta, tallSummary.theta, adoptedSummary?.theta ?? null,
  ].filter(v => v !== null && v !== undefined))];
  const full = new Map();
  for (const theta of anchorThetas) {
    full.set(theta, constructAtTheta(angles, theta, ticket));
    await yieldFrame();
  }
  const short = full.get(shortSummary.theta) ?? null;
  const tall = full.get(tallSummary.theta) ?? null;
  const auto = adoptedSummary ? (full.get(adoptedSummary.theta) ?? constructAtTheta(angles, adoptedSummary.theta, ticket)) : null;
  // 对照件：与自动件损益相反的锚点。
  let comparison = null;
  if (auto) {
    if (auto.theta === short?.theta && tall && tall.theta !== auto.theta) comparison = tall;
    else if (auto.theta === tall?.theta && short && short.theta !== auto.theta) comparison = short;
    else comparison = (auto.theta !== short?.theta ? short : tall) ?? null;
  } else {
    comparison = short;
  }

  // ---- 真实坏件/负面对照证据（同一短摆放模型）----
  const diagnostics = buildDiagnostics({ angles, ticket, shortTheta: shortSummary.theta, short });

  const entities = {
    auto: auto ? buildEntityPayload({ shiftRaw, ticket, r: auto, pieceId: 'auto', role: '自动采用件', diagnostics: diagnostics.summary, seal: sourceSeal }) : null,
    comparison: comparison ? buildEntityPayload({ shiftRaw, ticket, r: comparison, pieceId: 'comparison', role: '对照件', diagnostics: diagnostics.summary, seal: sourceSeal }) : null,
    short: short ? buildEntityPayload({ shiftRaw, ticket, r: short, pieceId: 'short', role: '短件（低高度多支撑）', seal: sourceSeal }) : null,
    tall: tall ? buildEntityPayload({ shiftRaw, ticket, r: tall, pieceId: 'tall', role: '高件（高高度省支撑）', seal: sourceSeal }) : null,
  };

  return {
    source: {
      shiftRaw, restored, session, angles, seal: sourceSeal,
      mode: session.mode, lot: session.lot,
    },
    ticket,
    summaries,
    selection: {
      adoptedTheta: adoptedSummary?.theta ?? null,
      shortTheta: shortSummary.theta,
      tallTheta: tallSummary.theta,
      comparisonTheta: comparison?.theta ?? null,
      rule: 'score = 0.5*H/max_height + 0.5*V/max_support_volume（规范化和，越小越优）',
      qualifiedCount: qualifiedSummaries.length,
    },
    pieces: { auto, comparison, short, tall },
    entities,
    diagnostics,
  };
}

// 三类必须能被拒收的对照：短模型无支撑；只托 45° 陡面仍有层缺口；顶面抬高 .02 侵入原模。
export function buildDiagnostics({ angles, ticket, shortTheta, short }) {
  const theta = shortTheta ?? 90;
  // 1) 同一较短模型完全无支撑。
  const bare = constructAtTheta(angles, theta, ticket, { seedMode: 'none', grow: false });
  const bareEval = evaluateConfiguration(bare.modelLayers, [], [], ticket);
  const noSupport = {
    theta,
    supportFaces: 0,
    supportVolume: 0,
    unsupportedCount: bareEval.unsupported.length,
    firstUnsupported: bareEval.unsupported.slice(0, 12),
    accepted: bareEval.unsupported.length === 0,
  };

  // 2) 只托原 45°（较陡朝下面种子），不做真实缺口补材。
  const naive = constructAtTheta(angles, theta, ticket, { seedMode: 'steep', grow: false });
  const naive45 = {
    theta,
    supportFaces: naive.supportFaces,
    supportVolume: naive.supportVolume,
    unsupportedCount: naive.report.unsupported.length,
    firstUnsupported: naive.report.unsupported.slice(0, 12),
    accepted: naive.report.unsupported.length === 0 && naive.qualified,
  };

  // 3) 把合格短件全部支撑顶面整体抬高 0.02：闭边仍完整，但真实材料侵入原模，必须拒收。
  const raised = [];
  let closedAll = true;
  let intrusionFaces = 0;
  let totalViolations = 0;
  const violationSamples = [];
  const baseR = short ?? constructAtTheta(angles, theta, ticket);
  for (const c of baseR.chosen) {
    const raisedTop = c.prism.top.map(p => [p[0], p[1], p[2] + 0.02]);
    const tampered = makePrismFromTop(raisedTop);
    if (!tampered.closed) closedAll = false;
    const proof = proveRoofExternal(raisedTop, baseR.model.vertices, baseR.model.faces);
    if (!proof.ok) {
      intrusionFaces++;
      totalViolations += proof.violations.length;
      if (violationSamples.length < 3) violationSamples.push({
        sourceFace: c.fi,
        violations: proof.violations.slice(0, 2).map(v => ({ otherFace: v.otherFace, gap: Number(v.gap.toFixed(6)) })),
      });
    }
    raised.push({ sourceFace: c.fi, closed: tampered.closed, volume: tampered.volume });
  }
  const raisedRoof = {
    theta,
    shift: 0.02,
    components: raised.length,
    closedAll,
    intrusionFaces,
    totalViolations,
    violationSamples,
    accepted: closedAll && intrusionFaces === 0, // 有侵入即坏件
  };

  const allRejected = !noSupport.accepted && !naive45.accepted && !raisedRoof.accepted;
  return {
    noSupport,
    naive45,
    raisedRoof,
    allNegativeControlsRejected: allRejected,
    summary: {
      noSupportUnsupported: noSupport.unsupportedCount,
      naive45Faces: naive45.supportFaces,
      naive45Volume: Number(naive45.supportVolume.toFixed(6)),
      naive45Unsupported: naive45.unsupportedCount,
      raisedComponents: raisedRoof.components,
      raisedIntrusionFaces: raisedRoof.intrusionFaces,
      raisedViolations: raisedRoof.totalViolations,
    },
  };
}

// CSV 独立核：把原普通页导出的顶点 CSV 与重放重建的 96 圈点逐行核对。
export function verifyMeshCSV(shiftRaw, csvText) {
  const restored = restore(shiftRaw);
  const angles = restored.session.angles;
  const rebuilt = buildSleeve(angles);
  const lines = csvText.trim().split(/\r?\n/);
  const header = lines[0].split(',');
  const idx = Object.fromEntries(header.map((h, i) => [h.trim(), i]));
  if (!('x' in idx) || !('y' in idx) || !('vertex' in idx)) throw Error('顶点 CSV 表头不含 x/y/vertex');
  const rows = lines.slice(1).filter(l => l.trim());
  if (rows.length !== 96) throw Error(`顶点 CSV 应有 96 行圈点，实际 ${rows.length}`);
  let maxDiff = 0;
  rows.forEach((line, row) => {
    const f = line.split(',');
    const vNo = Number(f[idx.vertex]);
    const p = rebuilt.vertices[row]; // meshCSV 按 mesh 顺序逐圈 8 点输出
    const x = Number(f[idx.x]), y = Number(f[idx.y]);
    maxDiff = Math.max(maxDiff, Math.abs(x - p[0]), Math.abs(y - p[1]));
    if (vNo !== ((row % 8) + 1)) throw Error(`CSV 第 ${row + 1} 行顶点号 ${vNo} 与圈序不符`);
  });
  return { ok: maxDiff < 1e-9, maxDiff, rows: rows.length, seal: seal(restored.session) };
}

export { verifyClosedMesh, signedVolume };
