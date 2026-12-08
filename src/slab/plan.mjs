// 真实双材成品构造：自选绕世界 Y 的摆放角 θ，由当前真实设备层缺口迭代补出
// 实际下承三角（竖直牺牲棱柱），并在高度/支撑体积间做确定性权衡搜索。
import {
  buildSleeve, placeOnBed, faceNormals, makePrism, proveSupportExternal,
  projectionsOverlap, verifyClosedMesh, TOL,
} from './geo.mjs';
import { computeModelLayers, prismLayerSets, evaluateConfiguration, candidateDeficitScore } from './layers.mjs';
import { layerCount } from './ticket.mjs';

export const STEEP_NZ = -Math.SQRT1_2; // 45° 较陡朝下面阈值

// 在指定 θ 下构造一份完整候选：真实模型 + 缺口驱动支撑集 + 全层资格。
export function constructAtTheta(angles, theta, ticket, opts = {}) {
  const seedMode = opts.seedMode ?? 'steep'; // steep | none | all
  const grow = opts.grow ?? true;            // false = 只保留初始较陡种子（普通错误成品对照）
  const maxAdds = opts.maxAdds ?? 400;
  const base = buildSleeve(angles);
  const placed = placeOnBed(base.vertices, theta);
  const model = { vertices: placed.vertices, faces: base.faces, height: placed.height };
  const structure = verifyClosedMesh(model.vertices, model.faces);
  const normals = faceNormals(model.vertices, model.faces);
  const N = layerCount(model.height, ticket.layer_height);
  const modelLayers = computeModelLayers(model, ticket);

  // 所有合法的真实朝下模型三角 -> 封闭竖直棱柱 + 无侵入证明 + 各层格集合。
  const candidates = [];
  const rejectedFaces = [];
  for (let fi = 0; fi < model.faces.length; fi++) {
    const nz = normals[fi].n[2];
    if (nz >= -1e-12) continue; // 只认真实外法向 z<0 的朝下面
    const proof = proveSupportExternal(model.vertices, model.faces, fi);
    const prism = makePrism(model.vertices, fi, model.faces);
    if (!prism.closed) { rejectedFaces.push({ fi, reason: 'prism-not-closed' }); continue; }
    if (!proof.ok) { rejectedFaces.push({ fi, reason: 'intrusion', violations: proof.violations.length }); continue; }
    const pl = prismLayerSets(prism, ticket, N);
    candidates.push({
      ci: candidates.length,
      fi,
      nz,
      steep: nz <= STEEP_NZ + 1e-12,
      prism,
      layerSets: pl.sets,
      volume: prism.volume,
      proof,
    });
  }
  // 候选投影彼此不得有内部正面积重叠（合法下包络面天然满足，仍真实核验）。
  const overlaps = projectionsOverlap(candidates.map(c => c.prism));

  // 初种子：较陡朝下面（任务允许的起点）；也支持 none 做纯缺口增长对照。
  const selected = new Set();
  if (seedMode === 'steep') candidates.forEach((c, idx) => { if (c.steep) selected.add(idx); });
  if (seedMode === 'all') candidates.forEach((_, idx) => selected.add(idx));

  let report = evaluateConfiguration(modelLayers, candidates, [...selected], ticket);
  const growth = [];
  let guard = 0;
  while (grow && report.unsupported.length > 0 && guard < maxAdds) {
    guard++;
    let best = null;
    let bestScore = 0;
    const ties = [];
    for (let ci = 0; ci < candidates.length; ci++) {
      if (selected.has(ci)) continue;
      const sc = candidateDeficitScore(report.unsupported, report.layerUnions, candidates[ci].layerSets, ticket);
      if (sc.score <= 0) continue;
      const c = candidates[ci];
      if (sc.score > bestScore ||
        (sc.score === bestScore && best && (c.volume < best.volume - 1e-12 ||
          (Math.abs(c.volume - best.volume) <= 1e-12 && c.fi < best.fi)))) {
        best = { ci, score: sc.score, volume: c.volume, fi: c.fi };
        bestScore = sc.score;
      }
      if (sc.score === bestScore) ties.push(ci);
    }
    if (!best) break; // 本范围合法面无法补齐当前真实缺口
    selected.add(best.ci);
    growth.push({ addCi: best.ci, fi: candidates[best.ci].fi, resolved: best.score });
    report = evaluateConfiguration(modelLayers, candidates, [...selected], ticket);
  }

  const chosen = [...selected].map(ci => candidates[ci]);
  const supportVolume = chosen.reduce((s, c) => s + c.volume, 0);
  const supportFaces = chosen.length;
  const layersOk = report.unsupported.length === 0;
  const heightOk = model.height <= ticket.max_height + TOL;
  const volumeOk = supportVolume <= ticket.max_support_volume + TOL;
  const structuralOk = structure.ok && chosen.every(c => c.prism.closed && c.proof.ok) && overlaps.length === 0;
  const qualified = layersOk && heightOk && volumeOk && structuralOk;

  return {
    kind: 'candidate',
    theta,
    seedMode,
    model,
    baseMesh: base,
    structure,
    layerCount: N,
    modelLayers,
    candidates,
    chosen,
    selectedIndices: [...selected],
    growth,
    report,
    supportVolume,
    supportFaces,
    overlaps,
    rejectedFaces,
    checks: {
      height: model.height,
      heightLimit: ticket.max_height,
      heightOk,
      supportVolume,
      volumeLimit: ticket.max_support_volume,
      volumeOk,
      layersOk,
      unsupportedCount: report.unsupported.length,
      structuralOk,
      qualified,
    },
    qualified,
  };
}

// 在 θ 区间做确定性网格搜索；返回按 θ 排序的全部构造结果（含不可行）。
export function sweepTheta(angles, ticket, { step = 1, refine = false, onProgress } = {}) {
  const results = [];
  const thetas = [];
  for (let t = 0; t <= 90 + 1e-9; t += step) thetas.push(Math.min(90, Math.round(t * 1e6) / 1e6));
  for (const theta of thetas) {
    const r = constructAtTheta(angles, theta, ticket);
    results.push(r);
    onProgress?.(theta, r);
  }
  if (refine) {
    // 在最短高度可行区（θ≥70）与低角区分别做 0.25° 细化。
    const fine = [];
    for (let t = 0; t <= 12 + 1e-9; t += 0.5) fine.push(Math.round(t * 100) / 100);
    for (let t = 86; t <= 90 + 1e-9; t += 0.25) fine.push(Math.round(t * 100) / 100);
    const seen = new Set(results.map(r => r.theta));
    for (const theta of fine) {
      if (seen.has(theta)) continue;
      seen.add(theta);
      const r = constructAtTheta(angles, theta, ticket);
      results.push(r);
      onProgress?.(theta, r);
    }
    results.sort((a, b) => a.theta - b.theta);
  }
  return results;
}

// 声明式默认权衡：归一化高度占用与支撑用料额度，取规范化和最小的合格件。
// score = wH * H/max_height + wV * V/max_support_volume（额度为正时）；
// 支撑额度若极小（如 .01）则体积项天然主导。
export function defaultScore(r, ticket, wH = 0.5, wV = 0.5) {
  const hN = r.checks.height / ticket.max_height;
  const vN = ticket.max_support_volume > 0 ? r.supportVolume / ticket.max_support_volume : (r.supportVolume > 0 ? 1e9 : 0);
  return wH * hN + wV * vN;
}

// 从搜索结果中挑出两份共同工单下真实合规、损益相反的成品：
//  short = 高度最低（层数最少）的合格带支撑件；
//  tall  = 支撑体积最省（优先零支撑、其次体积最小）的较高合格件。
// 自动采用件由 declaredScore 决定（默认规范化和）。
export function selectPair(results, ticket) {
  const qualified = results.filter(r => r.qualified);
  if (qualified.length === 0) {
    return { qualified: [], short: null, tall: null, adopted: null, reason: '本范围无合格构造' };
  }
  const byHeight = [...qualified].sort((a, b) =>
    a.checks.height - b.checks.height || a.supportVolume - b.supportVolume || a.theta - b.theta);
  const short = byHeight[0];
  const byVolume = [...qualified].sort((a, b) =>
    a.supportVolume - b.supportVolume || b.checks.height - a.checks.height || a.theta - b.theta);
  const tall = byVolume[0];
  const scored = qualified.map(r => ({ r, score: defaultScore(r, ticket) }));
  scored.sort((a, b) => a.score - b.score || b.checks.height - a.checks.height || a.theta - b.theta);
  const adopted = scored[0].r;
  // 对照件：与自动件损益方向相反的另一份（优先 short/tall 锚点）。
  let comparison = null;
  if (adopted === short && tall !== adopted) comparison = tall;
  else if (adopted === tall && short !== adopted) comparison = short;
  else {
    // 自动件既非极端锚点：选与它高度/支撑取向相反且差距最大的合格件。
    comparison = qualified
      .filter(r => r !== adopted)
      .map(r => ({ r, gap: Math.abs(r.checks.height - adopted.checks.height) + Math.abs(r.supportVolume - adopted.supportVolume) }))
      .sort((a, b) => b.gap - a.gap)[0]?.r ?? null;
  }
  return { qualified, short, tall, adopted, comparison, scored };
}
