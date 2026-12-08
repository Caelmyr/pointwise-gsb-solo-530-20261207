// 真实两材实体（slab-entity/1）构建与独立收件复核（无 DOM，node/浏览器共用）。
import { restore } from '../archive.mjs';
import { seal } from '../journal.mjs';
import {
  buildSleeve, placeOnBed, verifyClosedMesh, signedVolume,
  proveSupportExternal, projectionsOverlap,
} from './geo.mjs';
import { validateTicket, layerCount } from './ticket.mjs';
import { computeModelLayers, prismLayerSets, evaluateConfiguration } from './layers.mjs';

export const ENTITY_FORMAT = 'slab-entity/1';
export const PROJECT_FORMAT = 'slab-project/1';

export const cellPairs = keys => keys.map(k => {
  const [i, j] = k.split(',').map(Number);
  return [i, j];
});

// 由一份完整构造结果 r 生成可下载/可收件复核的真实两材实体。
export function buildEntityPayload({ shiftRaw, ticket, r, pieceId, role, diagnostics = null, seal: sourceSeal = null }) {
  const session = shiftRaw?.session;
  const angles = session?.angles ?? r.angles;
  const sealValue = sourceSeal ?? r.seal ?? null;
  const layerRecords = r.report.layers.map(l => {
    const unsupported = r.report.unsupported.filter(u => u.k === l.k).map(u => ({
      k: u.k, i: u.i, j: u.j, x: u.x, y: u.y, material: u.material,
    }));
    // 层片格是可由实体三角 + 工单完整重切的派生数据（收件页正是这样独立复核），
    // 实体只固化真实两材三角、计数与具体失托格，避免用派生栅格替代真实来源。
    return {
      k: l.k,
      z: l.z,
      modelCount: l.modelCount,
      supportCount: l.supportCount,
      totalCount: l.totalCount,
      unsupported,
    };
  });
  return {
    format: ENTITY_FORMAT,
    pieceId: pieceId ?? `piece-${r.theta}`,
    role: role ?? 'viewed',
    source: {
      shift: shiftRaw ?? null,           // 完整原班档，收件页可经原校验/重放重建
      mode: session?.mode ?? 'work',
      lot: session?.lot ?? null,
      angles,
      seal: sealValue,
    },
    ticket: { ...ticket },
    placement: {
      theta: r.theta,
      transform: '[x*cosθ+z*sinθ, y, -x*sinθ+z*cosθ] 后最低 z 移至 0',
      bedZ: 0,
      height: r.checks.height,
    },
    model: {
      vertexCount: r.model.vertices.length,
      faceCount: r.model.faces.length,
      vertices: r.model.vertices,
      faces: r.model.faces,
      volume: r.structure.volume,
      closed: r.structure.ok,
    },
    support: {
      faceCount: r.supportFaces,
      totalVolume: r.supportVolume,
      components: r.chosen.map((c, idx) => ({
        id: `S${String(idx + 1).padStart(3, '0')}`,
        sourceFaceIndex: c.fi,
        topFaceIndices: c.prism.topIndices,
        topVertices: c.prism.top,
        vertices: c.prism.vertices,
        faces: c.prism.prismFaces,
        volume: c.prism.volume,
        closed: c.prism.closed,
        droppedDegenerate: c.prism.droppedDegenerate,
        proofOk: c.proof.ok,
      })),
    },
    layers: layerRecords,
    qualification: { ...r.checks, qualified: r.qualified },
    diagnostics,
  };
}

function triMatches(a, b, eps = 1e-7) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== 3 || b.length !== 3) return false;
  const used = [false, false, false];
  for (const pa of a) {
    let hit = -1;
    for (let k = 0; k < 3; k++) {
      if (used[k]) continue;
      if (Math.abs(pa[0] - b[k][0]) <= eps && Math.abs(pa[1] - b[k][1]) <= eps && Math.abs(pa[2] - b[k][2]) <= eps) { hit = k; break; }
    }
    if (hit < 0) return false;
    used[hit] = true;
  }
  return true;
}

function findModelFace(vertices, faces, tri3, eps = 1e-7) {
  for (let fi = 0; fi < faces.length; fi++) {
    const t = faces[fi].map(i => vertices[i]);
    if (triMatches(t, tri3, eps)) return fi;
  }
  return -1;
}

// 独立收件复核：只信任来件实体三角 + 本次选择的工单，全部重放/重核/重切。
export function auditEntity(entity, ticketRaw) {
  const issues = [];
  const errors = [];
  if (!entity || typeof entity !== 'object') throw Error('实体文件不是 JSON 对象');
  if (entity.format !== ENTITY_FORMAT) throw Error(`实体 format 必须是 ${ENTITY_FORMAT}`);
  const ticket = validateTicket(ticketRaw ?? entity.ticket);

  // 1) 从源班档经原校验与实锁重放重建。
  let restored = null, session = null, angles = null, sealValue = null;
  try {
    restored = restore(entity.source?.shift);
    session = restored.session;
    angles = session.angles;
    sealValue = seal(session);
  } catch (e) {
    errors.push('源班档重放失败：' + e.message);
  }
  if (angles && entity.source?.angles && JSON.stringify(angles) !== JSON.stringify(entity.source.angles)) {
    errors.push(`实体记录骨角 ${JSON.stringify(entity.source.angles)} 与班档重放 ${JSON.stringify(angles)} 不一致`);
  }
  if (sealValue && entity.source?.seal && sealValue !== entity.source.seal) {
    errors.push(`原封不一致：重放 ${sealValue} vs 实体 ${entity.source.seal}`);
  }

  // 2) 重建 98/192 原模与摆放，并与来件模型坐标核对。
  let rebuilt = null, placed = null;
  if (angles) {
    rebuilt = buildSleeve(angles);
    if (rebuilt.vertices.length !== 98 || rebuilt.faces.length !== 192) errors.push('重建实体不是 98 点 192 面');
    const meshCheck = verifyClosedMesh(rebuilt.vertices, rebuilt.faces);
    if (!meshCheck.ok) errors.push('原模闭边/体积核验失败：' + meshCheck.problems.join('；'));
    const theta = Number(entity.placement?.theta);
    if (!Number.isFinite(theta) || theta < 0 - 1e-9 || theta > 90 + 1e-9) errors.push(`摆放角非法：${entity.placement?.theta}`);
    placed = placeOnBed(rebuilt.vertices, theta);
    if (entity.model?.vertices?.length === placed.vertices.length) {
      let maxDiff = 0;
      for (let i = 0; i < placed.vertices.length; i++)
        for (let c = 0; c < 3; c++) maxDiff = Math.max(maxDiff, Math.abs(placed.vertices[i][c] - entity.model.vertices[i][c]));
      if (maxDiff > 1e-7) errors.push(`来件模型坐标与重放摆放最大偏差 ${maxDiff.toExponential(3)}`);
    } else errors.push('来件模型顶点数与重建不符');
    const volNow = signedVolume(placed.vertices, rebuilt.faces);
    if (entity.model?.volume != null && Math.abs(volNow - entity.model.volume) > 1e-7) {
      errors.push(`模型体积不可变核验失败：${entity.model.volume} vs ${volNow}`);
    }
  }

  // 3) 支撑组件逐件闭边/接触/无侵入/用料/投影互斥。
  const components = entity.support?.components ?? [];
  if (!components.length) issues.push('实体不含牺牲支撑组件（可能为零支撑高件）');
  const prismLike = [];
  let recomputedVolume = 0;
  const topProjs = [];
  for (const comp of components) {
    const tag = comp.id ?? comp.sourceFaceIndex;
    if (!Array.isArray(comp.vertices) || !Array.isArray(comp.faces)) { errors.push(`支撑 ${tag} 几何缺失`); continue; }
    const cc = verifyClosedMesh(comp.vertices, comp.faces, { expectVertices: 0, expectFaces: 0 });
    if (!cc.ok) errors.push(`支撑 ${tag} 闭边/正体积失败：${cc.problems.join('；')}`);
    const v = signedVolume(comp.vertices, comp.faces);
    if (!(v > 1e-9)) errors.push(`支撑 ${tag} 有向体积非正 ${v}`);
    recomputedVolume += Math.abs(v);
    if (comp.volume != null && Math.abs(Math.abs(v) - comp.volume) > 1e-7 * Math.max(1, comp.volume)) {
      errors.push(`支撑 ${tag} 用料不符：记录 ${comp.volume} 重算 ${Math.abs(v)}`);
    }
    const zmin = Math.min(...comp.vertices.map(p => p[2]));
    if (Math.abs(zmin) > 1e-9) errors.push(`支撑 ${tag} 底面未落在床 z=0（zmin=${zmin}）`);
    // 顶面必须精确是某张真实模型面（按坐标查找，不只信面号缓存）。
    if (placed) {
      const matched = findModelFace(placed.vertices, rebuilt.faces, comp.topVertices);
      if (matched < 0) errors.push(`支撑 ${tag} 顶面不是任何真实模型三角（抬高/篡改/错配）`);
      else {
        if (comp.sourceFaceIndex != null && comp.sourceFaceIndex !== matched) {
          issues.push(`支撑 ${tag} 记录面号 ${comp.sourceFaceIndex} 与坐标匹配面 ${matched} 不同（以坐标真实匹配为准）`);
        }
        const proof = proveSupportExternal(placed.vertices, rebuilt.faces, matched);
        if (!proof.ok) errors.push(`支撑 ${tag} 侵入原模/屋顶下存在更低表面：${proof.violations.slice(0, 3).map(x => `q${x.otherFace} gap=${x.gap.toFixed(6)}`).join('；')}`);
      }
    }
    topProjs.push({ proj: comp.topVertices.map(p => [p[0], p[1]]) });
    prismLike.push({ vertices: comp.vertices, prismFaces: comp.faces });
  }
  const overlaps = projectionsOverlap(topProjs);
  if (overlaps.length) errors.push(`支撑投影内部正面积重叠 ${overlaps.length} 处：` + overlaps.slice(0, 3).map(o => `${o.i}&${o.j}:${o.area.toExponential(2)}`).join(','));
  if (entity.support?.totalVolume != null && Math.abs(recomputedVolume - entity.support.totalVolume) > 1e-7 * Math.max(1, entity.support.totalVolume)) {
    errors.push(`支撑总体积不符：记录 ${entity.support.totalVolume} 重算 ${recomputedVolume}`);
  }

  // 4) 从实际来件三角（模型 + 支撑）按本次工单重切全部层、判格与承托。
  let report = null;
  if (placed) {
    const N = layerCount(placed.height, ticket.layer_height);
    const modelLayers = computeModelLayers({ vertices: entity.model.vertices, faces: entity.model.faces, height: entity.placement.height }, ticket);
    // 若来件模型坐标与重建一致，直接用来件三角（任务要求“从实际来件三角重新切”）。
    const pd = prismLike.map(p => ({ layerSets: prismLayerSets(p, ticket, N).sets }));
    const selected = pd.map((_, i) => i);
    report = evaluateConfiguration(modelLayers, pd, selected, ticket);
    const heightOk = placed.height <= ticket.max_height + 1e-9;
    const volumeOk = recomputedVolume <= ticket.max_support_volume + 1e-9;
    const layersOk = report.unsupported.length === 0;
    if (!heightOk) errors.push(`当前工单床高 ${ticket.max_height} < 来件高度 ${placed.height.toFixed(6)}`);
    if (!volumeOk) errors.push(`当前工单用料上限 ${ticket.max_support_volume} > 实际支撑体积 ${recomputedVolume.toFixed(6)}`);
    if (!layersOk) errors.push(`重切全层发现 ${report.unsupported.length} 个具体失托格`);
    return finalizeAudit({ ok: errors.length === 0, errors, issues, ticket, angles, seal: sealValue, placed, report, N, recomputedVolume, heightOk, volumeOk, layersOk, overlaps });
  }
  return { ok: errors.length === 0, errors, issues, ticket, angles, seal: sealValue, report: null, recomputedVolume };
}

function finalizeAudit(a) {
  return {
    ok: a.ok,
    errors: a.errors,
    issues: a.issues,
    ticket: a.ticket,
    angles: a.angles,
    seal: a.seal,
    height: a.placed.height,
    layerCount: a.N,
    supportVolume: a.recomputedVolume,
    checks: { heightOk: a.heightOk, volumeOk: a.volumeOk, layersOk: a.layersOk, structuralOk: a.errors.length === 0 },
    report: a.report ? {
      unsupported: a.report.unsupported,
      layers: a.report.layers.map(l => ({ k: l.k, z: l.z, modelCount: l.modelCount, supportCount: l.supportCount, totalCount: l.totalCount })),
    } : null,
    reportFull: a.report ?? null,
  };
}

export function buildProjectPayload({ shiftRaw, ticket, view, pieces, summaries, audit }) {
  return {
    format: PROJECT_FORMAT,
    version: 1,
    savedAt: null, // 故意不写时间戳，保证同输入下载字节一致
    sourceShift: shiftRaw,
    ticket: { ...ticket },
    view: view ?? null,
    summaries: summaries ?? null,
    pieces: pieces ?? null, // { auto: entityPayload, comparison: entityPayload, short:..., tall:... }
    audit: audit ?? null,
  };
}

export function parseProjectText(text) {
  let raw;
  try { raw = JSON.parse(text); } catch (e) { throw Error('工程 JSON 解析失败：' + e.message); }
  if (raw?.format !== PROJECT_FORMAT) throw Error('不是 Sleeve Rig 双材工程文件（slab-project/1）');
  if (!raw.sourceShift || raw.sourceShift.format !== 'sleeve-rig-v1') throw Error('工程缺少原班档来源');
  const ticket = validateTicket(raw.ticket);
  return { raw, ticket };
}

// 确定性稳定序列化（固定键序由构造保证；此处仅用于字节比对）。
export const stableStringify = obj => JSON.stringify(obj, null, 2);
