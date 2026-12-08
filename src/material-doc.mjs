// 交付材质 JSON 文档构造（浏览器生产端与 Node 构建工具共用）。
// 文档内嵌可复建源的真实原班档快照与锁姿；不附带高模法线数组、烘制缓存或供消费的 passed。

import { FORMAT, PROBE_BARY, SEGMENTS, LP_KEEP_RINGS } from './normalcraft.mjs';
import { seal } from './journal.mjs';

export function buildMaterialDocument({ src, draft, focus, lines, archive, createdAt, pngName = 'normal.png', strategy = 'tiered-anchor-v1' }) {
  const session = archive?.session ?? null;
  return {
    format: FORMAT,
    formatVersion: 1,
    createdAt: createdAt ?? new Date().toISOString(),
    pngFile: pngName,
    source: {
      mode: session?.mode ?? null,
      lot: session?.lot ?? null,
      angles: [...src.angles],
      seal: session ? seal(session) : null,
      fingerprint: src.fingerprint,
      // 真实原班档（与首页“保存原班档”同一 snapshot 结构），接收端 restore 后可完整复建来源。
      archive,
    },
    low: {
      keepRings: [...LP_KEEP_RINGS],
      vertexCount: 32,
      faceCount: 48,
      numbering: 'LP ring k=0..3 <- source ring [0,4,8,11]; face 16r+2c=[a,b,z], next=[b,w,z]; stable ids 0..47',
      vertices: src.lp.map(p => [...p]),
      faces: src.lpFaces.map(f => [...f]),
    },
    probes: {
      bary: PROBE_BARY.map(b => [...b]),
      count: 96,
      note: '每低模面固定两重心，顺序按该面三顶点；探针 id=2*fid+pi；每重点段 32 探针',
      segments: SEGMENTS.map(s => ({ index: s.index, key: s.key, name: s.name, faceRange: [s.faceMin, s.faceMax], sourceRings: s.srcRings })),
    },
    texture: { width: draft.width, height: draft.height },
    limits: { pixelCap: lines.pixelCap, angleLimit: lines.angleLimit },
    focus,
    construction: {
      strategy,
      layout: draft.layout ? { ...draft.layout } : null,
      usedPixels: draft.usedPixels,
      coveredPixels: draft.usedPixels,
      encoding: 'RGBA8 tangent-space normal map; byte=floor(127.5*(c+1)+0.5); alpha=255; no sRGB/gamma',
      evaluation: 'consumer recomputes from decoded PNG bytes + these per-corner UVs; self-report below is ignored by receiver',
      selfReport: {
        qualified: draft.metrics?.maxAngle <= lines.angleLimit + 1e-9,
        maxAngleDeg: draft.metrics?.maxAngle ?? null,
        segmentRmsDeg: draft.metrics?.segmentRms ?? null,
      },
    },
    uv: draft.uv.map(U => U.map(p => [p[0], p[1]])),
  };
}

// 普通工程文件（首页保存/冷开用）：在材质文档之外内嵌实际 PNG 的 dataURL，便于全新页面复算。
export function buildProjectDocument({ materialDoc, pngDataUrl, light, ui = {} }) {
  return {
    format: 'sleeve-normal-project-v1',
    formatVersion: 1,
    createdAt: new Date().toISOString(),
    light: light ?? { az: 35, el: 24 },
    ui,
    material: materialDoc,
    pngDataUrl,
  };
}

export function dataUrlToBytes(dataUrl) {
  const [head, b64] = String(dataUrl).split(',');
  const mime = /data:([^;]+)/.exec(head)?.[1] ?? 'image/png';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return { bytes, mime };
}
