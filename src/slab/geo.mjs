// 台式双材分层成型 —— 纯几何核心（浏览器与 node 共用，无 DOM）。
// 所有长度单位在本工位一律为毫米；源坐标即毫米。
import { mesh as sourceMesh } from '../mesh.mjs';

export const TOL = 1e-9;          // 几何/资格容差
export const PLANE_EPS = 1e-10;   // 近平面归零
export const ANGLE_MIN = 0;
export const ANGLE_MAX = 90;

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const norm = a => Math.hypot(a[0], a[1], a[2]);
export const dist3 = (a, b) => norm(sub(a, b));
const eq = (a, b, eps = TOL) => Math.abs(a - b) <= eps;
const finite3 = p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);

// 由原班档重放得到的五骨实角，按任务指定拓扑建 12 圈 × 8 点 + 两端均值封盖。
// 索引约定严格为：a=8i+k, b=8i+(k+1)%8, c=8(i+1)+(k+1)%8, d=8(i+1)+k；
// 侧面 [a,b,c] / [a,c,d]；底端均值点 96、顶端均值点 97，外向三角扇封盖。
export function buildSleeve(angles) {
  if (!Array.isArray(angles) || angles.length !== 5) throw Error('需要五骨实角');
  const rings = sourceMesh(angles); // 12 个真实权圈，每圈 8 点，顺序即原圈顺序
  if (rings.length !== 12 || rings.some(r => r.vertices.length !== 8)) {
    throw Error('原源重放未重建出 12 圈 × 8 点');
  }
  const vertices = rings.flatMap(r => r.vertices.map(p => [p[0], p[1], p[2]]));
  if (vertices.length !== 96 || vertices.some(p => !finite3(p))) throw Error('圈顶点坐标非有限');
  const meanOf = idxs => {
    const m = [0, 0, 0];
    for (const i of idxs) for (let c = 0; c < 3; c++) m[c] += vertices[i][c];
    return mul(m, 1 / idxs.length);
  };
  vertices.push(meanOf(Array.from({ length: 8 }, (_, k) => k)));        // 96 底端盖心
  vertices.push(meanOf(Array.from({ length: 8 }, (_, k) => 88 + k)));    // 97 顶端盖心
  const faces = [];
  for (let i = 0; i <= 10; i++) {
    for (let k = 0; k < 8; k++) {
      const a = 8 * i + k;
      const b = 8 * i + (k + 1) % 8;
      const c = 8 * (i + 1) + (k + 1) % 8;
      const d = 8 * (i + 1) + k;
      faces.push([a, b, c], [a, c, d]);
    }
  }
  for (let k = 0; k < 8; k++) {
    faces.push([96, (k + 1) % 8, k]);                 // 底盖外向（−Z 向）
    faces.push([97, 88 + k, 88 + (k + 1) % 8]);       // 顶盖外向（+Z 向）
  }
  return { vertices, faces, rings };
}

// 绕世界 Y 的指定变换：[x cosθ+z sinθ, y, −x sinθ+z cosθ]，再把最低 z 移到床 z=0。
export function placeOnBed(vertices, thetaDeg) {
  if (!Number.isFinite(thetaDeg) || thetaDeg < ANGLE_MIN - TOL || thetaDeg > ANGLE_MAX + TOL) {
    throw Error('摆放角必须在 [0,90]');
  }
  const t = thetaDeg * Math.PI / 180;
  const c = Math.cos(t), s = Math.sin(t);
  const rotated = vertices.map(([x, y, z]) => [x * c + z * s, y, -x * s + z * c]);
  const zmin = Math.min(...rotated.map(p => p[2]));
  const placed = rotated.map(p => [p[0], p[1], p[2] - zmin]);
  const zmax = Math.max(...placed.map(p => p[2]));
  return { theta: thetaDeg, vertices: placed, zminRaw: zmin, height: zmax };
}

export function triangleNormal(vertices, face) {
  const [a, b, c] = face;
  const u = sub(vertices[b], vertices[a]);
  const v = sub(vertices[c], vertices[a]);
  const n = cross(u, v);
  const l = norm(n);
  return { n: l > 1e-15 ? mul(n, 1 / l) : [0, 0, 0], area: l / 2, raw: n };
}

export function faceNormals(vertices, faces) {
  return faces.map(f => triangleNormal(vertices, f));
}

// 有向四面体体积求和：闭合外向网格给出正体积。
export function signedVolume(vertices, faces) {
  let sum = 0;
  for (const [a, b, c] of faces) {
    const A = vertices[a], B = vertices[b], C = vertices[c];
    sum += dot(A, cross(B, C));
  }
  return sum / 6;
}

export function bbox(vertices) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of vertices) for (let c = 0; c < 3; c++) {
    if (p[c] < lo[c]) lo[c] = p[c];
    if (p[c] > hi[c]) hi[c] = p[c];
  }
  return { lo, hi, size: sub(hi, lo) };
}

// 真实闭边核验：每条无向边必须恰好以两个相反方向出现两次；无退化面；坐标有限。
export function verifyClosedMesh(vertices, faces, { expectFaces = 192, expectVertices = 98 } = {}) {
  const problems = [];
  if (expectVertices && vertices.length !== expectVertices) problems.push(`顶点数 ${vertices.length}≠${expectVertices}`);
  if (expectFaces && faces.length !== expectFaces) problems.push(`面数 ${faces.length}≠${expectFaces}`);
  if (vertices.some(p => !finite3(p))) problems.push('存在非有限顶点坐标');
  const edgeDirs = new Map(); // key -> Map(dirKey -> count)
  let degenerate = 0;
  faces.forEach((f, fi) => {
    if (new Set(f).size !== 3) { degenerate++; problems.push(`面 ${fi} 顶点重复`); }
    const { area } = triangleNormal(vertices, f);
    if (!(area > 1e-12)) { degenerate++; problems.push(`面 ${fi} 退化（面积 ${area}）`); }
    for (let e = 0; e < 3; e++) {
      const u = f[e], v = f[(e + 1) % 3];
      if (u === v) continue;
      const key = u < v ? `${u}-${v}` : `${v}-${u}`;
      const dir = `${u}->${v}`;
      if (!edgeDirs.has(key)) edgeDirs.set(key, new Map());
      const m = edgeDirs.get(key);
      m.set(dir, (m.get(dir) || 0) + 1);
    }
  });
  let badEdges = 0;
  for (const [key, dirs] of edgeDirs) {
    const keys = [...dirs.keys()];
    const [u, v] = key.split('-').map(Number);
    const want = [`${u}->${v}`, `${v}->${u}`];
    const ok = keys.length === 2 && keys.every(k => want.includes(k)) &&
      dirs.get(want[0]) === 1 && dirs.get(want[1]) === 1;
    if (!ok) { badEdges++; if (problems.length < 12) problems.push(`边 ${key} 非双向各一次：${JSON.stringify([...dirs.entries()])}`); }
  }
  if (badEdges) problems.push(`闭边异常边数 ${badEdges}`);
  const vol = signedVolume(vertices, faces);
  if (!(vol > 1e-9)) problems.push(`有向体积非正：${vol}`);
  return { ok: problems.length === 0, problems, edgeCount: edgeDirs.size, degenerate, volume: vol };
}

// 由任意真实屋顶三角（3 个坐标）构造到床 z=0 的竖直牺牲棱柱。
export function makePrismFromTop(top) {
  if (!Array.isArray(top) || top.length !== 3 || top.some(p => !finite3(p))) throw Error('棱柱顶面坐标非法');
  const V = top.map(p => p.slice()); // 局部 0,1,2 = 顶三角
  const bottomIndex = [0, 1, 2];
  for (let i = 0; i < 3; i++) {
    const b = [top[i][0], top[i][1], 0];
    if (Math.abs(top[i][2]) <= 1e-12) {
      bottomIndex[i] = i; // 顶顶点已在床面，与底点焊接
    } else {
      bottomIndex[i] = V.length;
      V.push(b);
    }
  }
  const [b0, b1, b2] = bottomIndex;
  // 一致朝外的棱柱边界三角：顶盖反向于原模型朝下法向；底盖同向（朝下）；侧壁朝外。
  const rawFaces = [
    [2, 1, 0],
    [b0, b1, b2],
    [0, 1, b1], [0, b1, b0],
    [1, 2, b2], [1, b2, b1],
    [2, 0, b0], [2, b0, b2],
  ];
  const prismFaces = [];
  const dropped = [];
  for (const f of rawFaces) {
    if (new Set(f).size !== 3) { dropped.push(f); continue; }
    const { area } = triangleNormal(V, f);
    if (!(area > 1e-12)) { dropped.push(f); continue; }
    prismFaces.push(f);
  }
  const check = verifyClosedMesh(V, prismFaces, { expectFaces: 0, expectVertices: 0 });
  const volume = signedVolume(V, prismFaces);
  const proj = top.map(p => [p[0], p[1]]);
  const projArea = polygonArea2D(proj);
  const roofMeanZ = (top[0][2] + top[1][2] + top[2][2]) / 3;
  return {
    top, bottom: top.map(p => [p[0], p[1], 0]),
    vertices: V, prismFaces,
    volume: Math.abs(volume),
    signedVolume: volume,
    proj, projArea,
    roofMeanZ,
    roofMaxZ: Math.max(...top.map(p => p[2])),
    closed: check.ok,
    closedProblems: check.problems,
    droppedDegenerate: dropped.length,
  };
}

// 一个真实向下模型三角 -> 到床 z=0 的竖直牺牲棱柱。
// 顶面精确是那张真实面；底面为其 XY 投影；三个侧壁真实封闭。
// 接触床面的顶顶点（z≈0）与对应底点坐标重合，做索引焊接；
// 落床边产生的零面积三角直接消去，但每组件仍须封闭正体积。
export function makePrism(placedVertices, faceIndex, modelFaces) {
  const [ia, ib, ic] = modelFaces[faceIndex];
  const top = [placedVertices[ia].slice(), placedVertices[ib].slice(), placedVertices[ic].slice()];
  const p = makePrismFromTop(top);
  return {
    ...p,
    faceIndex,
    topIndices: [ia, ib, ic],
    topNormal: triangleNormal(placedVertices, modelFaces[faceIndex]).n,
  };
}

export function polygonSignedArea2D(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
    s += x1 * y2 - y1 * x2;
  }
  return s / 2;
}
export function polygonArea2D(poly) {
  return Math.abs(polygonSignedArea2D(poly));
}

// 2D 凸/任意多边形裁剪（Sutherland–Hodgman），用于投影重叠域与高度差证明。
// 裁剪多边形方向自动归一为逆时针，使“边左侧为内”的判定对顺/逆时针输入都成立。
export function clipPolygon(subject, clipRaw) {
  let clip = clipRaw.map(p => p.slice());
  if (polygonSignedArea2D(clip) < 0) clip.reverse();
  let out = subject.map(p => p.slice());
  for (let e = 0; e < clip.length; e++) {
    const A = clip[e], B = clip[(e + 1) % clip.length];
    const inside = p => (B[0] - A[0]) * (p[1] - A[1]) - (B[1] - A[1]) * (p[0] - A[0]) >= -1e-12;
    const intersect = (P, Q) => {
      const d = [Q[0] - P[0], Q[1] - P[1]];
      const e2 = [B[0] - A[0], B[1] - A[1]];
      const denom = d[0] * e2[1] - d[1] * e2[0];
      if (Math.abs(denom) < 1e-15) return P.slice();
      const ap = [A[0] - P[0], A[1] - P[1]];
      const t = (ap[0] * e2[1] - ap[1] * e2[0]) / denom;
      return [P[0] + d[0] * t, P[1] + d[1] * t];
    };
    const input = out; out = [];
    if (input.length === 0) break;
    for (let i = 0; i < input.length; i++) {
      const P = input[i], Q = input[(i + 1) % input.length];
      const pIn = inside(P), qIn = inside(Q);
      if (pIn && qIn) out.push(Q);
      else if (pIn && !qIn) out.push(intersect(P, Q));
      else if (!pIn && qIn) { out.push(intersect(P, Q)); out.push(Q); }
    }
  }
  return out;
}

// 三角形平面 z = f(x,y) 的仿射系数（要求法向 z 分量非零）。
export function planeFromTriangle3(T) {
  const [A, B, C] = T;
  const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
  const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  if (Math.abs(nz) < 1e-14) return null; // 竖直面，XY 投影退化为线
  const ax = -nx / nz, ay = -ny / nz;
  const b0 = A[2] - ax * A[0] - ay * A[1];
  return { ax, ay, b: b0, nz };
}
export function planeZ(vertices, face) {
  return planeFromTriangle3(face.map(i => vertices[i]));
}

export const heightAt = (pl, x, y) => pl.ax * x + pl.ay * y + pl.b;

// 无侵入证明：支撑顶面 T 的投影 P 与任一模型三角 Q 的投影裁剪得正面积域 D，
// 高度差 f_Q - f_T 为仿射；D 各顶点处原模高度都不得低于屋顶（容差 1e-9）。
// 返回 {ok, violations:[{faceIndex, point, roofZ, modelZ, gap}], overlapAreas}。
export function bbox2D(poly) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of poly) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
}

// 对任意给定屋顶三角（3D 坐标）证明模型不存在更低的实际表面。
export function proveRoofExternal(roof3, placedVertices, modelFaces) {
  const roofPl = planeFromTriangle3(roof3);
  if (!roofPl) return { ok: false, violations: [{ reason: '顶面为竖直面' }], overlapArea: 0 };
  const roofTri = roof3.map(p => [p[0], p[1]]);
  const roofBB = bbox2D(roofTri);
  const violations = [];
  let overlapArea = 0;
  for (let qi = 0; qi < modelFaces.length; qi++) {
    const qProj = modelFaces[qi].map(i => [placedVertices[i][0], placedVertices[i][1]]);
    const qBB = bbox2D(qProj);
    if (qBB.maxX < roofBB.minX - 1e-12 || roofBB.maxX < qBB.minX - 1e-12 ||
        qBB.maxY < roofBB.minY - 1e-12 || roofBB.maxY < qBB.minY - 1e-12) continue;
    const qPl = planeZ(placedVertices, modelFaces[qi]);
    const D = clipPolygon(roofTri, qProj);
    const area = D.length >= 3 ? polygonArea2D(D) : 0;
    if (area <= 1e-12) continue;
    overlapArea += area;
    if (!qPl) continue; // 竖直模型面投影退化为线
    for (const [x, y] of D) {
      const roofZ = heightAt(roofPl, x, y);
      const modelZ = heightAt(qPl, x, y);
      const gap = modelZ - roofZ; // 正：原模在屋顶之上；负：原模钻到屋顶下
      if (gap < -TOL) violations.push({ otherFace: qi, x, y, roofZ, modelZ, gap });
    }
  }
  return { ok: violations.length === 0, violations, overlapArea };
}

// 无侵入证明：支撑顶面 T 的投影 P 与任一模型三角 Q 的投影裁剪得正面积域 D，
// 高度差 f_Q - f_T 为仿射；D 各顶点处原模高度都不得低于屋顶（容差 1e-9）。
// 返回 {ok, violations:[{faceIndex, point, roofZ, modelZ, gap}], overlapAreas}。
export function proveSupportExternal(placedVertices, modelFaces, supportFaceIndex) {
  const roof3 = modelFaces[supportFaceIndex].map(i => placedVertices[i]);
  const r = proveRoofExternal(roof3, placedVertices, modelFaces);
  return r;
}

// 支撑组件之间的 XY 投影不得有内部正面积重叠（共同边界允许）。
export function projectionsOverlap(prisms) {
  const overlaps = [];
  for (let i = 0; i < prisms.length; i++) {
    for (let j = i + 1; j < prisms.length; j++) {
      const D = clipPolygon(prisms[i].proj, prisms[j].proj);
      const area = D.length >= 3 ? polygonArea2D(D) : 0;
      if (area > 1e-12) overlaps.push({ i: prisms[i].faceIndex, j: prisms[j].faceIndex, area });
    }
  }
  return overlaps;
}

// 平面 z=z0 与三角网格求交，返回去零长/去重后的无向线段 [[x1,y1,x2,y2],...]。
// 严格按任务规则：近平面距 ≤1e-10 归零；边按“非正到严格正侧”求交。
export function sliceTriangleSegments(vertices, faces, z0) {
  const raw = [];
  const eps = PLANE_EPS;
  for (const f of faces) {
    const pts = f.map(i => vertices[i]);
    const d = pts.map(p => p[2] - z0);
    const sd = d.map(v => (Math.abs(v) <= eps ? 0 : v)); // 近平面归零
    const crossings = [];
    for (let e = 0; e < 3; e++) {
      const i = e, j = (e + 1) % 3;
      const di = sd[i], dj = sd[j];
      // 非正 -> 严格正 才求交（含端点落在平面上的半开约定，避免同一顶点重复）
      if (di <= 0 && dj > 0) {
        const t = di === 0 ? 0 : di / (di - dj);
        crossings.push([
          pts[i][0] + (pts[j][0] - pts[i][0]) * t,
          pts[i][1] + (pts[j][1] - pts[i][1]) * t,
          z0,
        ]);
      } else if (dj <= 0 && di > 0) {
        const t = dj === 0 ? 0 : dj / (dj - di);
        crossings.push([
          pts[j][0] + (pts[i][0] - pts[j][0]) * t,
          pts[j][1] + (pts[i][1] - pts[j][1]) * t,
          z0,
        ]);
      }
    }
    if (crossings.length === 2) {
      const [A, B] = crossings;
      if (dist3(A, B) > 1e-12) raw.push([A[0], A[1], B[0], B[1]]);
    }
    // 平面恰好包含整条三角边时，crossings 可能为 0/1 个点；
    // 若三角形整体在平面内（三个距离归零），把三条边作为截线候选交给去重。
    if (sd.every(v => v === 0)) {
      for (let e = 0; e < 3; e++) {
        const A = pts[e], B = pts[(e + 1) % 3];
        if (dist3(A, B) > 1e-12) raw.push([A[0], A[1], B[0], B[1]]);
      }
    }
  }
  return dedupSegments(raw);
}

export function dedupSegments(segs) {
  const seen = new Set();
  const out = [];
  for (const s of segs) {
    const p1 = [s[0], s[1]], p2 = [s[2], s[3]];
    const k1 = `${p1[0].toFixed(9)},${p1[1].toFixed(9)}`;
    const k2 = `${p2[0].toFixed(9)},${p2[1].toFixed(9)}`;
    const key = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

// 半开水平射线偶奇规则点在多边形内：端点 y 左闭右开，射线交点 x 严格大于测点 x。
// segs 为无向线段集合（构成截面轮廓）。
export function pointInSegmentUnion(x, y, segs) {
  let inside = false;
  for (const [x1, y1, x2, y2] of segs) {
    if (Math.abs(y2 - y1) < 1e-15) continue; // 水平边不参与射线
    // y 落在 [min,max) 的半开区间
    const ylo = Math.min(y1, y2), yhi = Math.max(y1, y2);
    if (y < ylo - 0 || y >= yhi) continue;
    const t = (y - y1) / (y2 - y1);
    const xi = x1 + (x2 - x1) * t;
    if (xi > x) inside = !inside; // 交点 x 严格大于格中心
  }
  return inside;
}

// 覆盖一组 2D/3D 点所需的整数格索引范围（全局中心 ((i+.5)*p,(j+.5)*p)）。
export function cellRangeFromPoints(points, pitch, margin = 1) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
  }
  return {
    i0: Math.floor(minX / pitch) - margin,
    i1: Math.ceil(maxX / pitch) + margin,
    j0: Math.floor(minY / pitch) - margin,
    j1: Math.ceil(maxY / pitch) + margin,
  };
}
export function cellRangeFromSegs(segs, pitch, margin = 1) {
  return cellRangeFromPoints(segs.flatMap(s => [[s[0], s[1]], [s[2], s[3]]]), pitch, margin);
}
// 兼容旧调用名。
export function cellIndexRange(geometry, pitch) {
  if (geometry.length && Array.isArray(geometry[0]) && geometry[0].length === 4) return cellRangeFromSegs(geometry, pitch);
  return cellRangeFromPoints(geometry, pitch);
}

export const cellCenter = (i, j, pitch) => [(i + 0.5) * pitch, (j + 0.5) * pitch];
export const cellKey = (i, j) => `${i},${j}`;

// 欧氏（横向 XY）距离。
export function lateralDistance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}
