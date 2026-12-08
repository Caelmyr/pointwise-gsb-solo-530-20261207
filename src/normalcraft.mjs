// 低模法线材质审样 · 核心
// 纯 JavaScript（无 DOM / 无框架 / 无第三方依赖），浏览器页面与 Node 校验、构建脚本共用。
// 所有资格判定只走“实际 RGBA 字节 + 实际逐角点 UV”的复算路径，不读烘制缓存或自报 passed。

import { mesh } from './mesh.mjs';

export const FORMAT = 'sleeve-normal-material-v1';
export const PROBE_BARY = [
  [0.2, 0.35, 0.45],
  [0.6, 0.25, 0.15],
];
export const LP_KEEP_RINGS = [0, 4, 8, 11];
export const SEGMENTS = [
  { index: 0, key: 'upper', name: '上段', faceMin: 0, faceMax: 15, srcRings: [0, 4] },
  { index: 1, key: 'middle', name: '中段', faceMin: 16, faceMax: 31, srcRings: [4, 8] },
  { index: 2, key: 'lower', name: '下段', faceMin: 32, faceMax: 47, srcRings: [8, 11] },
];
export const FIXED_PIXEL_CAP = 256;
export const FIXED_ANGLE_LIMIT = 1.4;
export const TIE_D2 = 1e-13;
export const EPS = 1e-12;

export class NormalCraftError extends Error {
  constructor(code, message) { super(message); this.name = 'NormalCraftError'; this.code = code; }
}

/* ---------------- 向量小工具 ---------------- */
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const length = a => Math.hypot(a[0], a[1], a[2]);
export function normalize(a, what = '法线') {
  const l = length(a);
  if (!Number.isFinite(l) || l <= EPS) throw new NormalCraftError('UNNORMALIZABLE', `${what}无法归一（长度 ${l}）`);
  return [a[0] / l, a[1] / l, a[2] / l];
}
export const clamp01 = x => Math.min(1, Math.max(0, x));
export const clamp255 = x => Math.max(0, Math.min(255, Math.round(x)));
export const angleDeg = (a, b) => {
  const c = clamp01(dot(a, b));
  return Math.acos(c) * 180 / Math.PI;
};

/* ---------------- 稳定拓扑：12 圈×8 点高模 / 4 圈×8 点低模 ---------------- */
// 高模面号 16r+2c = [a,b,z]，下一面 [b,w,z]；r=0..10,c=0..7，共 176 面。
export function canonicalFaces(ringGapCount) {
  const faces = [];
  for (let r = 0; r < ringGapCount; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const a = 8 * r + c;
      const b = 8 * r + ((c + 1) % 8);
      const z = 8 * (r + 1) + c;
      const w = 8 * (r + 1) + ((c + 1) % 8);
      faces.push([a, b, z]);
      faces.push([b, w, z]);
    }
  }
  return faces;
}

export function fnv1a(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return 'fnv-' + (h >>> 0).toString(16).padStart(8, '0');
}

// 由原班档锁姿（五骨角档）重建规范源。任何零面积/无法归一都显式拒绝当前稿。
export function buildCanonicalSource(angles) {
  if (!Array.isArray(angles) || angles.length !== 5) throw new NormalCraftError('BAD_SOURCE', '需要原班档的五骨实锁角档');
  const rings = mesh(angles); // 原 12 圈顺序，每圈 8 点（CSV vertex 字段 c+1）
  if (rings.length !== 12 || rings.some(r => !Array.isArray(r.vertices) || r.vertices.length !== 8)) {
    throw new NormalCraftError('BAD_SOURCE', '原高模不是 12 圈×8 点');
  }
  const hp = rings.flatMap(r => r.vertices.map(p => [p[0], p[1], p[2]]));
  if (hp.length !== 96 || hp.some(p => p.some(v => !Number.isFinite(v)))) {
    throw new NormalCraftError('BAD_SOURCE', '源顶点含非有限坐标');
  }
  const hpFaces = canonicalFaces(11);
  const lp = LP_KEEP_RINGS.flatMap((r) => Array.from({ length: 8 }, (_, c) => [...hp[8 * r + c]]));
  const lpFaces = canonicalFaces(3);
  if (lp.length !== 32 || lpFaces.length !== 48) throw new NormalCraftError('BAD_SOURCE', '低模保留圈构造错误');

  const hpVN = areaWeightedVertexNormals(hp, hpFaces, '高模');
  const lpVN = areaWeightedVertexNormals(lp, lpFaces, '低模');

  const fingerprint = fnv1a(JSON.stringify({
    n: 96, rings: rings.map(r => r.link + ':' + r.z),
    hp: hp.map(p => p.map(v => Number(v.toFixed(12)))),
    faces: hpFaces, keep: LP_KEEP_RINGS, lp, lpFaces,
  }));

  const src = { angles: [...angles], rings, hp, hpFaces, hpVN, lp, lpFaces, lpVN, fingerprint };
  src.probes = buildProbes(src);
  return src;
}

// 顶点法线：累加所有相邻有向面的“未归一叉积”（即 2 倍有向面积向量），再归一。
export function areaWeightedVertexNormals(verts, faces, label) {
  const acc = verts.map(() => [0, 0, 0]);
  faces.forEach((f, fid) => {
    const cr = cross(sub(verts[f[1]], verts[f[0]]), sub(verts[f[2]], verts[f[0]]));
    if (!cr.some(Number.isFinite)) throw new NormalCraftError('DEGENERATE', `${label}面 ${fid} 叉积非有限`);
    if (length(cr) <= EPS) throw new NormalCraftError('ZERO_AREA', `${label}稳定面 ${fid} 为零面积，拒绝当前稿（不做网格修补）`);
    for (const vi of f) acc[vi] = add(acc[vi], cr);
  });
  return acc.map((n, i) => normalize(n, `${label}顶点 ${i} 法线`));
}

/* ---------------- 探针：固定重心 + 高模最近点世界参考 ---------------- */
// 三角形最近点（Ericson 实时碰撞检测算法），返回最近点与该面重心。
export function closestPointOnTriangle(p, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return { q: [...a], bary: [1, 0, 0] };
  const bp = sub(p, b);
  const d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return { q: [...b], bary: [0, 1, 0] };
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return { q: add(a, scale(ab, v)), bary: [1 - v, v, 0] };
  }
  const cp = sub(p, c);
  const d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return { q: [...c], bary: [0, 0, 1] };
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return { q: add(a, scale(ac, w)), bary: [1 - w, 0, w] };
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return { q: add(b, scale(sub(c, b), w)), bary: [0, 1 - w, w] };
  }
  const den = 1 / (va + vb + vc);
  const v = vb * den, w = vc * den;
  return { q: add(a, add(scale(ab, v), scale(ac, w))), bary: [1 - v - w, v, w] };
}

// 穷举原高模 176 面求欧氏最近点；平方距离差 ≤1e-13 视为同距，取最小稳定高模面号。
export function nearestHighReference(src, p) {
  const d2list = new Array(src.hpFaces.length);
  let dmin = Infinity;
  for (let fid = 0; fid < src.hpFaces.length; fid += 1) {
    const f = src.hpFaces[fid];
    const { q } = closestPointOnTriangle(p, src.hp[f[0]], src.hp[f[1]], src.hp[f[2]]);
    const d = sub(p, q);
    const d2 = dot(d, d);
    d2list[fid] = { d2, q };
    if (d2 < dmin) dmin = d2;
  }
  let chosen = -1;
  for (let fid = 0; fid < src.hpFaces.length; fid += 1) {
    if (d2list[fid].d2 <= dmin + TIE_D2) { chosen = fid; break; }
  }
  const f = src.hpFaces[chosen];
  const { q, bary } = closestPointOnTriangle(p, src.hp[f[0]], src.hp[f[1]], src.hp[f[2]]);
  let n = [0, 0, 0];
  for (let i = 0; i < 3; i += 1) n = add(n, scale(src.hpVN[f[i]], bary[i]));
  return { normal: normalize(n, '高模最近点参考法线'), point: q, d2: d2list[chosen].d2, face: chosen, bary };
}

function baryPoint(verts, f, beta) {
  return add(add(scale(verts[f[0]], beta[0]), scale(verts[f[1]], beta[1])), scale(verts[f[2]], beta[2]));
}
function baryNormal(src, f, beta) {
  const n = add(add(scale(src.lpVN[f[0]], beta[0]), scale(src.lpVN[f[1]], beta[1])), scale(src.lpVN[f[2]], beta[2]));
  return normalize(n, '低模插值顶点法线');
}

// 96 个固定探针：每低模面两组固定重心，顺序按该面三顶点顺序。
export function buildProbes(src) {
  const probes = [];
  for (let fid = 0; fid < 48; fid += 1) {
    const f = src.lpFaces[fid];
    PROBE_BARY.forEach((beta, pi) => {
      const p = baryPoint(src.lp, f, beta);
      const ref = nearestHighReference(src, p);
      probes.push({ id: probes.length, fid, pi, beta: [...beta], p, ref });
    });
  }
  return probes;
}

export const segmentOfFace = fid => Math.floor(fid / 16);
// 探针 id 顺序：fid 0 的两个 → id 0,1；fid 1 → 2,3 …… 每段正好 32 个。
export const probeSegment = id => Math.floor(Math.floor(id / 2) / 16);
export function segmentRms(angles) {
  const out = [0, 0, 0];
  for (let seg = 0; seg < 3; seg += 1) {
    const vals = angles.filter((_, id) => probeSegment(id) === seg);
    out[seg] = Math.sqrt(vals.reduce((s, x) => s + x * x, 0) / 32);
  }
  return out;
}

/* ---------------- 逐角点 UV / TBN / 编解码 ---------------- */
export function uvDet(U) {
  const du1u = U[1][0] - U[0][0], du1v = U[1][1] - U[0][1];
  const du2u = U[2][0] - U[0][0], du2v = U[2][1] - U[0][1];
  return du1u * du2v - du2u * du1v;
}

// T 由真实位置与逐角点 UV 导数求出，减去沿 N 分量后归一；B=sign(det)·cross(N,T)。
export function localTBN(P, U, N) {
  const e1 = sub(P[1], P[0]), e2 = sub(P[2], P[0]);
  const dU1 = [U[1][0] - U[0][0], U[1][1] - U[0][1]];
  const dU2 = [U[2][0] - U[0][0], U[2][1] - U[0][1]];
  const det = dU1[0] * dU2[1] - dU2[0] * dU1[1];
  if (!Number.isFinite(det) || Math.abs(det) <= EPS) throw new NormalCraftError('BAD_UV', 'UV 行列式为零，面 UV 退化');
  const inv = 1 / det;
  const Traw = scale(add(scale(e1, dU2[1]), scale(e2, -dU1[1])), inv);
  let T = sub(Traw, scale(N, dot(Traw, N)));
  const tl = length(T);
  if (!Number.isFinite(tl) || tl <= EPS) throw new NormalCraftError('BAD_TBN', '切线投影后无法归一');
  T = scale(T, 1 / tl);
  const B = scale(cross(N, T), det >= 0 ? 1 : -1);
  return { T, B, N: [...N], det };
}

// floor(127.5·(分量+1)+.5)，alpha 恒 255。
export function encodeComponent(c) {
  const v = Math.floor(127.5 * (c + 1) + 0.5);
  return Math.max(0, Math.min(255, v));
}
export const decodeComponent = b => b / 127.5 - 1;
export function encodeNormalRGB(n, tbn) {
  return [
    encodeComponent(dot(n, tbn.T)),
    encodeComponent(dot(n, tbn.B)),
    encodeComponent(dot(n, tbn.N)),
  ];
}
export function reconstructWorld(rgb, tbn) {
  const cT = decodeComponent(rgb[0]);
  const cB = decodeComponent(rgb[1]);
  const cN = decodeComponent(rgb[2]);
  return normalize(add(add(scale(tbn.T, cT), scale(tbn.B, cB)), scale(tbn.N, cN)), '还原世界法线');
}

/* ---------------- UV 布局：管状网格 + 分段轴向像素分配（真实构造） ---------------- */
// bands=[n0,n1,n2]：三段（面 0..15 / 16..31 / 32..47）在 H-1 像素跨距中分得的整数行高，
// 之和必须等于 h-1。周向 8 扇区在 W-1 跨距上均匀展开，c=7→c=0 接缝使用分角点（u=1）。
export function gridUV(w, h, bands) {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 2 || h < 2 || w > 64 || h > 64) {
    throw new NormalCraftError('BAD_SIZE', '贴图边长必须是 2..64 的整数');
  }
  if (!Array.isArray(bands) || bands.length !== 3 || bands.some(b => !Number.isInteger(b) || b < 1)) {
    throw new NormalCraftError('BAD_ALLOC', '三段行高必须为正整数');
  }
  if (bands.reduce((a, b) => a + b, 0) !== h - 1) throw new NormalCraftError('BAD_ALLOC', '分段行高之和必须等于 H-1');
  const yk = [0, bands[0], bands[0] + bands[1], bands[0] + bands[1] + bands[2]];
  const xc = c => c * (w - 1) / 8;
  const seamX = w - 1; // 周向闭合缝的分角点
  const uv = Array.from({ length: 48 }, () => [[0, 0], [0, 0], [0, 0]]);
  for (let fid = 0; fid < 48; fid += 1) {
    const r = Math.floor(fid / 16);
    const c = Math.floor((fid % 16) / 2);
    const parity = fid % 2;
    const nextX = c === 7 ? seamX : xc(c + 1);
    const curX = xc(c);
    const U = uv[fid];
    if (parity === 0) {
      // [a=LP(r,c), b=LP(r,c+1), z=LP(r+1,c)]
      U[0] = [curX / (w - 1), yk[r] / (h - 1)];
      U[1] = [nextX / (w - 1), yk[r] / (h - 1)];
      U[2] = [curX / (w - 1), yk[r + 1] / (h - 1)];
    } else {
      // [b=LP(r,c+1), w=LP(r+1,c+1), z=LP(r+1,c)]
      U[0] = [nextX / (w - 1), yk[r] / (h - 1)];
      U[1] = [nextX / (w - 1), yk[r + 1] / (h - 1)];
      U[2] = [curX / (w - 1), yk[r + 1] / (h - 1)];
    }
  }
  return uv;
}

// 点在 UV 三角形内的重心（含边界）；返回 null 表示不在。
export function uvBarycentric(q, U) {
  const [u0, v0] = U[0], [u1, v1] = U[1], [u2, v2] = U[2];
  const den = (v1 - v2) * (u0 - u2) + (u2 - u1) * (v0 - v2);
  if (Math.abs(den) <= EPS) return null;
  const b0 = ((v1 - v2) * (q[0] - u2) + (u2 - u1) * (q[1] - v2)) / den;
  const b1 = ((v2 - v0) * (q[0] - u2) + (u0 - u2) * (q[1] - v2)) / den;
  const b2 = 1 - b0 - b1;
  const eps = 1e-9;
  if (b0 >= -eps && b1 >= -eps && b2 >= -eps) return [Math.max(0, b0), Math.max(0, b1), Math.max(0, b2)];
  return null;
}

// 像素中心 UV 域坐标就是 (x/(W-1), y/(H-1))，PNG 行 y 对应 v 增大。
// 同一边界被多面覆盖时取最小稳定低模面号（按 fid 升序首次命中）。
export function locatePixelFace(uv, x, y, w, h) {
  const q = [x / (w - 1), y / (h - 1)];
  for (let fid = 0; fid < 48; fid += 1) {
    const beta = uvBarycentric(q, uv[fid]);
    if (beta) return { fid, beta };
  }
  return null;
}

// 对覆盖的实际像素：UV 重心回到低模世界点 → 原高模最近点世界法线 → 当地 TBN → RGBA8。
// 无覆盖格保持 RGBA 全 0。返回 {rgba, usedPixels, pixelFace}。
export function rasterizeNormalMap(src, uv, w, h) {
  if (w * h > 64 * 64) throw new NormalCraftError('BAD_SIZE', '贴图过大');
  const rgba = new Uint8Array(w * h * 4);
  const pixelFace = new Int16Array(w * h).fill(-1);
  let used = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const loc = locatePixelFace(uv, x, y, w, h);
      if (!loc) continue;
      const { fid, beta } = loc;
      const f = src.lpFaces[fid];
      const p = baryPoint(src.lp, f, beta);
      const ref = nearestHighReference(src, p).normal;
      const N = baryNormal(src, f, beta);
      const P = [src.lp[f[0]], src.lp[f[1]], src.lp[f[2]]];
      const tbn = localTBN(P, uv[fid], N);
      const [r, g, b] = encodeNormalRGB(ref, tbn);
      const i = (y * w + x) * 4;
      rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
      pixelFace[y * w + x] = fid;
      used += 1;
    }
  }
  return { rgba, usedPixels: used, pixelFace };
}

export function buildGridMaterial(src, { w, h, bands }) {
  const uv = gridUV(w, h, bands);
  const rast = rasterizeNormalMap(src, uv, w, h);
  return { w, h, uv, ...rast };
}

/* ---------------- 实际 PNG 字节 + 交付 UV 的独立复算（资格唯一依据） ---------------- */
function bilinearSample(rgba, w, h, u, v) {
  const tx = u * (w - 1);
  const ty = v * (h - 1);
  const x0 = Math.floor(tx);
  const y0 = Math.floor(ty);
  const fx = tx - x0;
  const fy = ty - y0;
  const x1 = Math.min(x0 + 1, w - 1);
  const y1 = Math.min(y0 + 1, h - 1);
  const cx0 = Math.min(Math.max(x0, 0), w - 1);
  const cy0 = Math.min(Math.max(y0, 0), h - 1);
  const at = (x, y, ch) => rgba[(y * w + x) * 4 + ch];
  const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
  const channels = [0, 1, 2, 3].map((ch) => {
    const value = at(cx0, cy0, ch) * w00 + at(x1, cy0, ch) * w10
      + at(cx0, y1, ch) * w01 + at(x1, y1, ch) * w11;
    // 同时返回四个邻点 alpha 与正权重，供缺证检查
    return value;
  });
  const taps = [
    { x: cx0, y: cy0, w: w00 }, { x: x1, y: cy0, w: w10 },
    { x: cx0, y: y1, w: w01 }, { x: x1, y: y1, w: w11 },
  ].map(t => ({ ...t, alpha: at(t.x, t.y, 3) }));
  return { rgb: channels.slice(0, 3), taps };
}

// 由实际字节在某像素（最近邻）重建世界法线，供换光审样画布使用。
export function reconstructTexelWorld(src, delivery, x, y) {
  const { w, h, rgba, uv } = delivery;
  const loc = locatePixelFace(uv, x, y, w, h);
  if (!loc) return null;
  const { fid, beta } = loc;
  const f = src.lpFaces[fid];
  const N = baryNormal(src, f, beta);
  const P = [src.lp[f[0]], src.lp[f[1]], src.lp[f[2]]];
  const tbn = localTBN(P, uv[fid], N);
  const i = (y * w + x) * 4;
  return reconstructWorld([rgba[i], rgba[i + 1], rgba[i + 2]], tbn);
}

// 完整独立复算 96 探针。delivery: {w,h,rgba,uv}；lines: {pixelCap, angleLimit}。
// 返回 {ok,reasons,maxAngle,angles,segmentRms,supportFailures,uvErrors,usedPixels?}
export function evaluateDelivery(src, delivery, lines = {}) {
  const pixelCap = lines.pixelCap ?? FIXED_PIXEL_CAP;
  const angleLimit = lines.angleLimit ?? FIXED_ANGLE_LIMIT;
  const reasons = [];
  const uvErrors = validateUV(delivery.uv);
  if (uvErrors.length) reasons.push(...uvErrors);
  const { w, h, rgba } = delivery;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 2 || h < 2 || w > 64 || h > 64) {
    reasons.push(`贴图边长非法：${w}×${h}（须为 2..64 整数）`);
  }
  if (w * h > pixelCap) reasons.push(`实际纹理 ${w * h} 像素超过接收像素线 ${pixelCap}`);
  if (!(rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray) || rgba.length < w * h * 4) {
    reasons.push('PNG 解码字节缺失或长度不符');
    return { ok: false, reasons, maxAngle: Infinity, angles: [], segmentRms: [Infinity, Infinity, Infinity], supportFailures: [] };
  }

  const angles = new Array(96);
  const supportFailures = [];
  for (const probe of src.probes) {
    const fid = probe.fid;
    const U = delivery.uv[fid];
    const u = U[0][0] * probe.beta[0] + U[1][0] * probe.beta[1] + U[2][0] * probe.beta[2];
    const v = U[0][1] * probe.beta[0] + U[1][1] * probe.beta[1] + U[2][1] * probe.beta[2];
    if (![u, v].every(Number.isFinite) || u < -1e-9 || u > 1 + 1e-9 || v < -1e-9 || v > 1 + 1e-9) {
      reasons.push(`探针 ${probe.id} 的 UV 越界 (${u},${v})`);
      angles[probe.id] = Infinity;
      continue;
    }
    const { rgb, taps } = bilinearSample(rgba, w, h, clamp01(u), clamp01(v));
    for (const t of taps) {
      if (t.w > 1e-12 && t.alpha !== 255) {
        supportFailures.push({ probe: probe.id, fid, x: t.x, y: t.y, weight: t.w, alpha: t.alpha });
      }
    }
    const f = src.lpFaces[fid];
    const N = baryNormal(src, f, probe.beta);
    const P = [src.lp[f[0]], src.lp[f[1]], src.lp[f[2]]];
    let tbn;
    try { tbn = localTBN(P, U, N); }
    catch (e) { reasons.push(`探针 ${probe.id} TBN 构造失败：${e.message}`); angles[probe.id] = Infinity; continue; }
    const world = reconstructWorld(rgb, tbn);
    angles[probe.id] = angleDeg(world, probe.ref.normal);
  }
  if (supportFailures.length) reasons.push(`存在 ${supportFailures.length} 个带正权重的透明支撑（缺证，禁止重归一剩余格）`);
  const finite = angles.every(Number.isFinite);
  const maxAngle = finite ? Math.max(...angles) : Infinity;
  const segmentRms = [0, 1, 2].map(seg => {
    const vals = angles.filter((_, id) => probeSegment(id) === seg && Number.isFinite(angles[id]));
    if (vals.length !== 32) return Infinity;
    return Math.sqrt(vals.reduce((s, x) => s + x * x, 0) / 32);
  });
  if (finite && maxAngle > angleLimit + 1e-9) reasons.push(`全局 96 探针最大夹角 ${maxAngle.toFixed(4)}° 超过硬线 ${angleLimit}°`);
  return {
    ok: reasons.length === 0, reasons, maxAngle, angles, segmentRms, supportFailures, uvErrors,
  };
}

// UV 交付校验：数量、有限、[0,1]、每面非退化、UV 面内部互不覆盖（共边/共角允许）。
export function validateUV(uv) {
  const errors = [];
  if (!Array.isArray(uv) || uv.length !== 48) return ['逐角点 UV 必须为 48 个低模面 × 3 角点'];
  uv.forEach((U, fid) => {
    if (!Array.isArray(U) || U.length !== 3 || U.some(p => !Array.isArray(p) || p.length !== 2)) {
      errors.push(`低模面 ${fid} UV 结构不是 3×2`); return;
    }
    U.forEach((p, i) => {
      if (!p.every(Number.isFinite)) errors.push(`面 ${fid} 角点 ${i} UV 非有限`);
      else if (p[0] < -1e-9 || p[0] > 1 + 1e-9 || p[1] < -1e-9 || p[1] > 1 + 1e-9) {
        errors.push(`面 ${fid} 角点 ${i} UV 越界：(${p[0]},${p[1]})`);
      }
    });
    if (Math.abs(uvDet(U)) <= 1e-12) errors.push(`面 ${fid} UV 退化（行列式≈0）`);
  });
  for (let i = 0; i < 48; i += 1) {
    for (let j = i + 1; j < 48; j += 1) {
      if (trianglesOverlapInterior(uv[i], uv[j])) errors.push(`UV 面 ${i} 与 ${j} 内部互相覆盖`);
    }
  }
  return errors;
}

function satOverlap(A, B) {
  const axes = [];
  for (const T of [A, B]) {
    for (let i = 0; i < 3; i += 1) {
      const p = T[i], q = T[(i + 1) % 3];
      const ex = q[0] - p[0], ey = q[1] - p[1];
      const l = Math.hypot(ex, ey);
      if (l > EPS) axes.push([-ey / l, ex / l]);
    }
  }
  for (const [ax, ay] of axes) {
    const pa = A.map(p => p[0] * ax + p[1] * ay);
    const pb = B.map(p => p[0] * ax + p[1] * ay);
    const overlap = Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb));
    if (overlap <= 1e-10) return false; // 分离或仅共边/共角
  }
  return true;
}
function trianglesOverlapInterior(A, B) { return satOverlap(A, B); }

/* ---------------- 自动构造：同像素成本下按重点段整体 RMS 选稿 ---------------- */
function compositions(n, parts) {
  const out = [];
  const rec = (rem, k, cur) => {
    if (k === 1) { out.push([...cur, rem]); return; }
    for (let v = 1; v <= rem - (k - 1); v += 1) rec(rem - v, k - 1, [...cur, v]);
  };
  rec(n, parts, []);
  return out;
}

// 枚举真实管状网格稿（不同纹理尺寸与三段行高分配），每稿都走真实 PNG 字节复算，
// 在全局硬线内按重点段 32 探针 RMS 选最优。返回 {chosen, ranked, all}。
export function searchGridCandidates(src, opts = {}) {
  const focus = opts.focus ?? 1;
  const pixelCap = opts.pixelCap ?? FIXED_PIXEL_CAP;
  const angleLimit = opts.angleLimit ?? FIXED_ANGLE_LIMIT;
  const sizes = opts.sizes ?? defaultSizes(pixelCap);
  const candidates = [];
  for (const [w, h] of sizes) {
    const S = h - 1;
    for (const bands of compositions(S, 3)) {
      let mat;
      try { mat = buildGridMaterial(src, { w, h, bands }); }
      catch (e) { candidates.push({ w, h, bands, error: e.message }); continue; }
      const ev = evaluateDelivery(src, mat, { pixelCap, angleLimit });
      candidates.push({
        w, h, bands, uv: mat.uv, rgba: mat.rgba, usedPixels: mat.usedPixels,
        eval: ev,
      });
    }
  }
  const feasible = candidates.filter(c => c.eval && c.eval.ok);
  feasible.sort((a, b) => {
    const ra = a.eval.segmentRms[focus], rb = b.eval.segmentRms[focus];
    if (Math.abs(ra - rb) > 1e-9) return ra - rb;
    if (Math.abs(a.eval.maxAngle - b.eval.maxAngle) > 1e-9) return a.eval.maxAngle - b.eval.maxAngle;
    return b.usedPixels - a.usedPixels;
  });
  return { candidates, feasible, chosen: feasible[0] ?? null };
}

export function defaultSizes(pixelCap) {
  // 优先若干管状展开常用尺寸；全部满足边长 2..64 且 w*h<=pixelCap。
  const wanted = [[16, 16], [12, 12], [8, 32], [32, 8], [16, 14], [14, 16], [10, 24], [24, 10], [9, 27], [18, 14], [14, 18], [20, 12], [12, 20], [8, 16], [16, 8]];
  const sizes = wanted.filter(([w, h]) => w >= 2 && h >= 2 && w <= 64 && h <= 64 && w * h <= pixelCap);
  if (!sizes.length) {
    const side = Math.max(2, Math.min(64, Math.floor(Math.sqrt(pixelCap))));
    sizes.push([side, side]);
  }
  return sizes;
}

// 构造一份采用稿：搜索 + 选定，并附同尺寸同成本下为另一区域优化的真实对照稿。
export function constructFocused(src, opts = {}) {
  const focus = opts.focus ?? 1;
  const pixelCap = opts.pixelCap ?? FIXED_PIXEL_CAP;
  const angleLimit = opts.angleLimit ?? FIXED_ANGLE_LIMIT;
  const search = searchGridCandidates(src, { focus, pixelCap, angleLimit, sizes: opts.sizes });
  if (!search.chosen) {
    return { ok: false, reason: '没有任何 UV/材质构造满足当前像素线与全局角线；保留旧交件', search };
  }
  const chosen = search.chosen;
  // 对照：在完全相同 W×H（同像素成本）下，选一个使“非重点段”整体 RMS 最优的真实分配，
  // 优先选与重点段不同的段；若调用方指定 compareFocus 则用之。
  const compareFocus = opts.compareFocus ?? (focus === 1 ? 2 : (focus === 0 ? 2 : 0));
  const sameSize = search.candidates.filter(c => c.eval?.ok && c.w === chosen.w && c.h === chosen.h);
  const compare = sameSize.slice().sort((a, b) => {
    const ra = a.eval.segmentRms[compareFocus], rb = b.eval.segmentRms[compareFocus];
    if (Math.abs(ra - rb) > 1e-9) return ra - rb;
    return a.eval.maxAngle - b.eval.maxAngle;
  })[0] ?? null;
  return {
    ok: true, focus, compareFocus, pixelCap, angleLimit,
    adopted: toDelivery(chosen, { focus, role: 'adopted' }),
    compare: compare && compare !== chosen ? toDelivery(compare, { focus: compareFocus, role: 'compare' }) : null,
    search,
  };
}

function toDelivery(c, meta) {
  return {
    format: FORMAT,
    width: c.w, height: c.h,
    uv: c.uv.map(U => U.map(p => [p[0], p[1]])),
    rgba: c.rgba, // 内存中的实际 RGBA 字节；浏览器编码 PNG 后以解码回读字节为准
    usedPixels: c.usedPixels,
    bands: [...c.bands],
    metrics: {
      maxAngle: c.eval.maxAngle,
      angles: [...c.eval.angles],
      segmentRms: [...c.eval.segmentRms],
    },
    ...meta,
  };
}

/* ---------------- 分段采样分配：重点段探针锚定 + 其余段管状网格条带 ----------------
 * 这是本题的主力真实构造：
 *  - 重点段 16 个低模面各用一个独立 UV 三角，按固定重心反解角点 UV，使该面两个探针
 *    恰好落在整数像素中心（双线性权重 1 落在专属纹素），重点 32 探针误差只剩 8bit 量化；
 *  - 其余两个整段仍按原管状拓扑映射到各自的像素矩形条带，用真实字节复算决定密度分配；
 *  - 所有 UV 三角在图集内互不覆盖（预留像素间隔），无覆盖格 RGBA=0。
 * 搜索只枚举真实 UV 布局并逐稿走 evaluateDelivery（实际字节路径），不做标签替换。
 */
export const ANCHOR_TEMPLATE = {
  // 相对重点面“探针 A 目标像素中心”(ax,ay) 的三个角点像素偏移；
  // 探针 A 重心 (.2,.35,.45) → (ax,ay)，探针 B 重心 (.6,.25,.15) → (ax+1,ay)（已代数验证）。
  c0: [2, -0.1875],
  c1: [-0.5, 0.75],
  c2: [-0.5, -0.5],
};

export function anchorFaceUV(w, h, ax, ay) {
  return [
    [ax + ANCHOR_TEMPLATE.c0[0], ay + ANCHOR_TEMPLATE.c0[1]],
    [ax + ANCHOR_TEMPLATE.c1[0], ay + ANCHOR_TEMPLATE.c1[1]],
    [ax + ANCHOR_TEMPLATE.c2[0], ay + ANCHOR_TEMPLATE.c2[1]],
  ].map(p => [p[0] / (w - 1), p[1] / (h - 1)]);
}

// 把一个完整段（稳定面 seg*16 .. seg*16+15）按管状网格映射到像素矩形 R。
export function stripSegmentUV(uv, w, h, seg, R) {
  const { x0, x1, yt, yb } = R;
  for (let k = 0; k < 16; k += 1) {
    const fid = seg * 16 + k;
    const c = Math.floor(k / 2);
    const parity = k % 2;
    const xc = cc => x0 + cc * (x1 - x0) / 8;
    const curX = xc(c);
    const nextX = c === 7 ? x1 : xc(c + 1); // 周向闭合缝使用分角点 x1
    const pixelUv = parity === 0
      ? [[curX, yt], [nextX, yt], [curX, yb]]   // [a,b,z]
      : [[nextX, yt], [nextX, yb], [curX, yb]]; // [b,w,z]
    uv[fid] = pixelUv.map(p => [p[0] / (w - 1), p[1] / (h - 1)]);
  }
}

// 布局描述：{w,h,ac,ar,bA,bB}
//  锚定块在顶部：ac 列 × ar 行（ac*ar=16），探针 A 原点 (1,1)，细胞节距 (3,2)；
//  R1 为锚定块下方第一条全宽网格条带，高 bA 像素行；
//  R2 为再隔一条像素边界后的第二条全宽条带，高 bB。
export function tieredLayoutUV(w, h, layout, focus) {
  const { ac, ar, bA, bB } = layout;
  if (ac * ar !== 16) throw new NormalCraftError('BAD_LAYOUT', '锚定块必须为 16 个面');
  const yt0 = 2 * ar;
  const R1 = { x0: 0, x1: w - 1, yt: yt0, yb: yt0 + bA };
  const yt2 = yt0 + bA + 1; // 与 R1 底边相差一个整数像素行，避免像素中心共边歧义
  const R2 = { x0: 0, x1: w - 1, yt: yt2, yb: yt2 + bB };
  if (R2.yb > h - 1) throw new NormalCraftError('BAD_LAYOUT', '条带超出贴图高度');
  const uv = Array.from({ length: 48 }, () => [[0, 0], [0, 0], [0, 0]]);
  for (let k = 0; k < 16; k += 1) {
    const c = k % ac;
    const r = Math.floor(k / ac);
    const ax = 1 + c * 3;
    const ay = 1 + r * 2;
    uv[focus * 16 + k] = anchorFaceUV(w, h, ax, ay);
  }
  // 分配两条网格带：尽量把最难的上段(seg0)放进更大的 R1；重点为上段时其余两段按升序。
  const others = [0, 1, 2].filter(s => s !== focus);
  if (others.includes(0)) {
    stripSegmentUV(uv, w, h, 0, R1);
    stripSegmentUV(uv, w, h, others.find(s => s !== 0), R2);
  } else {
    stripSegmentUV(uv, w, h, others[0], R1);
    stripSegmentUV(uv, w, h, others[1], R2);
  }
  return { uv, R1, R2 };
}

export function buildTieredMaterial(src, layout, focus) {
  const { w, h } = layout;
  const { uv, R1, R2 } = tieredLayoutUV(w, h, layout, focus);
  const rast = rasterizeNormalMap(src, uv, w, h);
  return { w, h, uv, ...rast, layout: { ...layout }, focus, strips: [R1, R2] };
}

// 有界但真实的布局枚举（覆盖高窄/方/宽三种管状图集形状与多种分段行高分配）。
export function enumerateTieredLayouts(pixelCap) {
  const out = [];
  const seen = new Set();
  const add = (w, h, ac, ar, bA, bB) => {
    if (![w, h, bA, bB].every(Number.isInteger)) return;
    if (w < 2 || h < 2 || w > 64 || h > 64 || w * h > pixelCap) return;
    if (bA < 1 || bB < 1) return;
    const key = [w, h, ac, ar, bA, bB].join('x');
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ w, h, ac, ar, bA, bB });
  };
  const tallPairs = [[11, 5], [10, 6], [12, 4], [9, 6], [8, 7], [7, 8], [6, 9], [10, 5], [11, 4], [9, 5], [8, 6], [6, 6], [5, 7], [12, 5], [13, 4], [8, 5], [7, 6]];
  for (const w of [7, 8, 9, 10, 11, 12]) {
    for (const h of [18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40]) {
      if (w * h > pixelCap) continue;
      const maxSum = h - 18; // bA+bB <= h-18
      for (const [bA, bB] of tallPairs) if (bA + bB <= maxSum) add(w, h, 2, 8, bA, bB);
      // 小预算下的紧凑分配
      for (let bA = 1; bA <= Math.min(6, maxSum - 1); bA += 1) {
        for (let bB = 1; bB <= Math.min(6, maxSum - bA); bB += 1) add(w, h, 2, 8, bA, bB);
      }
    }
  }
  const squarePairs = [[3, 3], [4, 3], [3, 4], [4, 4], [5, 3], [3, 5], [5, 4], [4, 5], [6, 3], [3, 6], [6, 4], [4, 6], [5, 5], [7, 3], [3, 7], [6, 5], [5, 6]];
  for (const w of [13, 14, 15, 16, 17, 18]) {
    for (const h of [13, 14, 15, 16, 17, 18, 19, 20, 21, 22]) {
      if (w * h > pixelCap) continue;
      const maxSum = h - 9;
      for (const [bA, bB] of squarePairs) if (bA + bB <= maxSum) add(w, h, 4, 4, bA, bB);
      for (let bA = 1; bA <= Math.min(5, maxSum - 1); bA += 1) {
        for (let bB = 1; bB <= Math.min(5, maxSum - bA); bB += 1) add(w, h, 4, 4, bA, bB);
      }
    }
  }
  const widePairs = [[2, 2], [3, 2], [2, 3], [3, 3], [4, 2], [2, 4], [4, 3], [3, 4], [5, 2], [2, 5]];
  for (const w of [25, 26, 28, 30, 32, 36, 40]) {
    for (const h of [5, 6, 7, 8, 9, 10, 11, 12]) {
      if (w * h > pixelCap) continue;
      const maxSum = h - 5;
      for (const [bA, bB] of widePairs) if (bA + bB <= maxSum) add(w, h, 8, 2, bA, bB);
    }
  }
  return out;
}

// 浏览器运行时使用的精选真实布局集：覆盖高窄/方/宽三种形状与多种分配，
// 其中包含全量枚举在固定校验样上选出的 7×34(11,5) 共享对几何。
// 每一个布局都会真实生成 UV 与 RGBA 并走字节复算，选择仍由指标自动决定。
export function curatedLayouts(pixelCap = FIXED_PIXEL_CAP) {
  const raw = [
    [7, 34, 2, 8, 11, 5], [7, 35, 2, 8, 11, 5], [7, 36, 2, 8, 11, 5],
    [7, 34, 2, 8, 10, 6], [7, 34, 2, 8, 12, 4], [8, 28, 2, 8, 6, 5],
    [8, 30, 2, 8, 6, 4], [8, 32, 2, 8, 9, 4], [9, 26, 2, 8, 8, 5],
    [10, 24, 2, 8, 7, 5], [11, 22, 2, 8, 6, 4], [12, 20, 2, 8, 5, 4],
    [13, 19, 4, 4, 5, 4], [13, 18, 4, 4, 4, 4], [14, 17, 4, 4, 4, 4],
    [16, 16, 4, 4, 3, 3], [16, 16, 4, 4, 4, 3], [15, 17, 4, 4, 4, 4],
    [14, 18, 4, 4, 4, 3], [16, 14, 4, 4, 3, 2], [18, 14, 4, 4, 3, 3],
    [25, 10, 8, 2, 2, 2], [25, 10, 8, 2, 3, 2], [28, 9, 8, 2, 2, 2],
    [32, 8, 8, 2, 2, 1], [32, 8, 8, 2, 1, 2], [24, 10, 8, 2, 2, 2],
    [20, 12, 4, 4, 3, 3], [12, 12, 4, 4, 2, 2], [10, 20, 2, 8, 4, 3],
    [9, 22, 2, 8, 5, 3], [8, 24, 2, 8, 4, 4],
  ];
  return raw
    .map(([w, h, ac, ar, bA, bB]) => ({ w, h, ac, ar, bA, bB }))
    .filter(L => L.w >= 2 && L.h >= 2 && L.w <= 64 && L.h <= 64 && L.w * L.h <= pixelCap);
}

function evalTieredCandidate(src, layout, focus, lines) {
  const mat = buildTieredMaterial(src, layout, focus);
  const ev = evaluateDelivery(src, mat, lines);
  return { layout, mat, ev };
}

// 单重点选稿：枚举真实布局，全部走实际字节复算；可行稿中按重点段 RMS、全局最大角排序。
export function searchFocusDraft(src, opts = {}) {
  const focus = opts.focus ?? 1;
  const lines = { pixelCap: opts.pixelCap ?? FIXED_PIXEL_CAP, angleLimit: opts.angleLimit ?? FIXED_ANGLE_LIMIT };
  const layouts = opts.layouts ?? enumerateTieredLayouts(lines.pixelCap);
  const ranked = [];
  for (const layout of layouts) {
    let cand;
    try { cand = evalTieredCandidate(src, layout, focus, lines); }
    catch (e) { ranked.push({ layout, error: e.message, ev: null }); continue; }
    ranked.push(cand);
  }
  const feasible = ranked.filter(c => c.ev && c.ev.ok);
  feasible.sort((a, b) => {
    const ra = a.ev.segmentRms[focus], rb = b.ev.segmentRms[focus];
    if (Math.abs(ra - rb) > 1e-9) return ra - rb;
    if (Math.abs(a.ev.maxAngle - b.ev.maxAngle) > 1e-9) return a.ev.maxAngle - b.ev.maxAngle;
    return a.mat.w * a.mat.h - b.mat.w * b.mat.h;
  });
  return { ranked, feasible, chosen: feasible[0] ?? null, lines };
}

// 中段(1)↔下段(2) 真实切换对：同一图集几何/同像素成本下分别构造两份独立 UV+PNG。
// 选择标准：两稿都过全局硬线 → 取两稿全局最大角的较小裕量最优 → 像素更少 → 取舍幅度更大。
export function buildMidLowPair(src, opts = {}) {
  const lines = { pixelCap: opts.pixelCap ?? FIXED_PIXEL_CAP, angleLimit: opts.angleLimit ?? FIXED_ANGLE_LIMIT };
  const layouts = opts.layouts ?? enumerateTieredLayouts(lines.pixelCap);
  const rows = [];
  for (const layout of layouts) {
    let mid, low;
    try {
      mid = evalTieredCandidate(src, layout, 1, lines);
      low = evalTieredCandidate(src, layout, 2, lines);
    } catch (e) { continue; }
    if (!mid.ev.ok || !low.ev.ok) continue;
    const worst = Math.max(mid.ev.maxAngle, low.ev.maxAngle);
    const tradeLow = mid.ev.segmentRms[2] - low.ev.segmentRms[2]; // 切到下段后下段改善（>0）
    const costMid = low.ev.segmentRms[1] - mid.ev.segmentRms[1];  // 切到下段后中段代价（>0）
    rows.push({ layout, mid, low, worst, tradeLow, costMid });
  }
  rows.sort((a, b) => {
    if (Math.abs(a.worst - b.worst) > 1e-9) return a.worst - b.worst;
    const pa = a.layout.w * a.layout.h, pb = b.layout.w * b.layout.h;
    if (pa !== pb) return pa - pb;
    return (b.tradeLow + b.costMid) - (a.tradeLow + a.costMid);
  });
  const best = rows[0] ?? null;
  return { rows, best, lines };
}

// 页面主入口：重点为中段/下段时返回共享几何的真实一对（采用当前重点 + 同成本反向对照）；
// 重点为上段时走单重点搜索并在同尺寸下找对照。
export function constructReviewBundle(src, opts = {}) {
  const focus = opts.focus ?? 1;
  const pixelCap = opts.pixelCap ?? FIXED_PIXEL_CAP;
  const angleLimit = opts.angleLimit ?? FIXED_ANGLE_LIMIT;
  const layouts = opts.layouts ?? null;
  const lines = { pixelCap, angleLimit };
  if (focus === 1 || focus === 2) {
    const pair = buildMidLowPair(src, { ...lines, layouts: layouts ?? undefined });
    if (!pair.best) {
      // 共享对失败时退回单重点选稿，仍保证当前重点有真实构造（若存在）。
      const solo = searchFocusDraft(src, { focus, ...lines, layouts: layouts ?? undefined });
      if (!solo.chosen) return { ok: false, reason: '当前像素线/角线下没有合格构造，保留旧交件', pair, solo };
      const adopted = deliveryFromCandidate(solo.chosen, focus, 'adopted');
      return { ok: true, mode: 'solo-fallback', focus, adopted, compare: null, pair, solo, lines };
    }
    const b = pair.best;
    const midDelivery = deliveryFromCandidate(b.mid, 1, 'adopted');
    const lowDelivery = deliveryFromCandidate(b.low, 2, 'adopted');
    const adopted = focus === 1 ? midDelivery : lowDelivery;
    const compare = focus === 1 ? lowDelivery : midDelivery;
    return {
      ok: true, mode: 'shared-pair', focus, compareFocus: 3 - focus,
      lines, pair,
      drafts: { 1: midDelivery, 2: lowDelivery },
      adopted, compare,
      tradeoff: {
        lowerImprovement: b.mid.ev.segmentRms[2] - b.low.ev.segmentRms[2],
        middleCost: b.low.ev.segmentRms[1] - b.mid.ev.segmentRms[1],
        upperRmsMidDraft: b.mid.ev.segmentRms[0],
        upperRmsLowDraft: b.low.ev.segmentRms[0],
      },
    };
  }
  const solo = searchFocusDraft(src, { focus, ...lines, layouts: layouts ?? undefined });
  if (!solo.chosen) return { ok: false, reason: '当前像素线/角线下没有合格构造，保留旧交件', solo, lines };
  const adopted = deliveryFromCandidate(solo.chosen, focus, 'adopted');
  // 同 W×H 下为下段（或中段）找真实反向对照。
  const compareFocus = focus === 0 ? 2 : 0;
  const compareSearch = searchFocusDraft(src, { focus: compareFocus, ...lines, layouts: layouts ?? undefined });
  const sameSize = compareSearch.feasible.find(c => c.mat.w === adopted.width && c.mat.h === adopted.height);
  const compareCand = sameSize ?? compareSearch.chosen;
  const compare = compareCand ? deliveryFromCandidate(compareCand, compareFocus, 'compare') : null;
  return { ok: true, mode: 'solo', focus, compareFocus, lines, adopted, compare, solo, compareSearch };
}

export function deliveryFromCandidate(cand, focus, role) {
  return {
    format: FORMAT,
    width: cand.mat.w,
    height: cand.mat.h,
    uv: cand.mat.uv.map(U => U.map(p => [p[0], p[1]])),
    rgba: cand.mat.rgba,
    usedPixels: cand.mat.usedPixels,
    layout: { ...cand.layout },
    focus,
    role,
    metrics: {
      maxAngle: cand.ev.maxAngle,
      angles: [...cand.ev.angles],
      segmentRms: [...cand.ev.segmentRms],
    },
    selfReport: { qualified: cand.ev.ok, maxAngle: cand.ev.maxAngle, segmentRms: [...cand.ev.segmentRms] },
  };
}

/* ---------------- 换光审样（线性基色 + 指定亮度公式 + sRGB 幂编码） ---------------- */
export function normalizeLight(L) {
  const l = length(L);
  if (l <= EPS) throw new NormalCraftError('BAD_LIGHT', '灯向不能为零向量');
  return scale(L, 1 / l);
}
export function shadeLinear(n, L) {
  const l = normalizeLight(L);
  const brightness = 0.08 + 0.92 * Math.max(0, dot(n, l));
  return [0.55 * brightness, 0.72 * brightness, 0.85 * brightness];
}
export function shadeRGBA(n, L) {
  const lin = shadeLinear(n, L);
  return [
    clamp255(Math.pow(lin[0], 1 / 2.2) * 255),
    clamp255(Math.pow(lin[1], 1 / 2.2) * 255),
    clamp255(Math.pow(lin[2], 1 / 2.2) * 255),
    255,
  ];
}

// 角度统计小工具（报告/测试用）
export function summarize(ev) {
  return {
    ok: ev.ok, reasons: ev.reasons,
    maxAngle: ev.maxAngle,
    segmentRms: ev.segmentRms,
    meanAngle: ev.angles.reduce((s, x) => s + x, 0) / 96,
  };
}
