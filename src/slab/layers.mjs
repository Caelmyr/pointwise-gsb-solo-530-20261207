// 设备分层切片、格中心偶奇判定与相邻层承托资格（纯逻辑）。
import {
  sliceTriangleSegments, pointInSegmentUnion, cellRangeFromSegs,
  cellCenter, cellKey, lateralDistance,
} from './geo.mjs';
import { layerCount, layerZ } from './ticket.mjs';

// 按半开水平射线偶奇规则把一层截线栅格化到格中心。
// 同一行 j 的格中心 y 相同，等价于对每条水平扫描线收集交点后逐列判奇偶；
// 端点 y 左闭右开、交点 x 严格大于格中心，与 pointInSegmentUnion 完全一致。
export function rasterizeCells(segments, pitch, range) {
  const cells = new Set();
  const list = [];
  const { i0, i1, j0, j1 } = range;
  for (let j = j0; j <= j1; j++) {
    const y = (j + 0.5) * pitch;
    const xs = [];
    for (const [x1, y1, x2, y2] of segments) {
      if (Math.abs(y2 - y1) < 1e-15) continue; // 水平边不参与水平射线
      const ylo = Math.min(y1, y2), yhi = Math.max(y1, y2);
      if (y < ylo || y >= yhi) continue; // 端点 y 左闭右开
      const t = (y - y1) / (y2 - y1);
      xs.push(x1 + (x2 - x1) * t);
    }
    xs.sort((a, b) => a - b);
    for (let i = i0; i <= i1; i++) {
      const x = (i + 0.5) * pitch;
      let parity = 0;
      for (const xi of xs) if (xi > x) parity ^= 1; // 交点 x 严格大于格中心
      if (parity) {
        cells.add(cellKey(i, j));
        list.push({ i, j, x, y });
      }
    }
  }
  return { cells, list };
}

// 计算某一层的真实三角截线与格中心物料集合（单次材料）。
// materialFaces: {vertices, faces}；z: 层中心高度。
export function layerCells(mesh, z, pitch, { margin = 1 } = {}) {
  const segments = sliceTriangleSegments(mesh.vertices, mesh.faces, z);
  const range = cellRangeFromSegs(segments, pitch, margin);
  const { cells, list } = rasterizeCells(segments, pitch, range);
  return { z, segments, cells, list, range };
}

export function computeModelLayers(model, ticket) {
  const N = layerCount(model.height, ticket.layer_height);
  const out = [];
  for (let k = 0; k < N; k++) {
    const z = layerZ(k, ticket.layer_height);
    out.push({ k, z, ...layerCells(model, z, ticket.pitch) });
  }
  return out;
}

// 单个牺牲棱柱在各设备层的格集合（层数与实体一致，由调用方传入 N）。
export function prismLayerSets(prism, ticket, N) {
  const sets = [];
  const lists = [];
  for (let k = 0; k < N; k++) {
    const z = layerZ(k, ticket.layer_height);
    const lc = layerCells({ vertices: prism.vertices, faces: prism.prismFaces }, z, ticket.pitch);
    sets.push(lc.cells);
    lists.push(lc.list);
  }
  return { sets, lists };
}

function parseKey(key) {
  const [i, j] = key.split(',').map(Number);
  return { i, j };
}

// 相邻层承托判定：本层每个物料格中心须在上一层并集某格中心 reach 欧氏距离内。
// 返回具体失托格（含材料归属）。偏移按切比雪夫环展开，同索引格（横向距离 0）最先命中。
export function findUnsupported(layerUnions, layerModelSets, ticket) {
  const { pitch, lateral_reach: reach } = ticket;
  const Roff = Math.ceil(reach / pitch) + 1;
  const offsets = [[0, 0]];
  for (let r = 1; r <= Roff; r++) {
    for (let di = -r; di <= r; di++) {
      offsets.push([di, -r], [di, r]);
    }
    for (let dj = -r + 1; dj <= r - 1; dj++) {
      offsets.push([-r, dj], [r, dj]);
    }
  }
  const out = [];
  for (let k = 1; k < layerUnions.length; k++) {
    const prev = layerUnions[k - 1];
    const modelHere = layerModelSets[k];
    for (const key of layerUnions[k]) {
      const [i, j] = key.split(',').map(Number);
      let ok = false;
      for (const [di, dj] of offsets) {
        if (!prev.has(cellKey(i + di, j + dj))) continue;
        const a = cellCenter(i, j, pitch);
        const b = cellCenter(i + di, j + dj, pitch);
        if (lateralDistance(a, b) <= reach + 1e-9) { ok = true; break; }
      }
      if (!ok) {
        const [x, y] = cellCenter(i, j, pitch);
        out.push({ k, i, j, x, y, material: modelHere.has(key) ? 'model' : 'support' });
      }
    }
  }
  return out;
}

// 完整配置评估：modelLayers 为预计算模型层；prismData 为候选/已选棱柱的层集合数据。
// selected: 被采用的棱柱在 prismData 中的下标数组。
export function evaluateConfiguration(modelLayers, prismData, selected, ticket) {
  const N = modelLayers.length;
  const selectedSet = new Set(selected);
  const layerModelSets = modelLayers.map(l => l.cells);
  const layerSupSets = Array.from({ length: N }, () => new Set());
  for (const pi of selected) {
    const pd = prismData[pi];
    for (let k = 0; k < N; k++) pd.layerSets[k].forEach(key => layerSupSets[k].add(key));
  }
  // 模型优先：界面格归模型，不重复计支撑。
  for (let k = 0; k < N; k++) for (const key of layerModelSets[k]) layerSupSets[k].delete(key);
  const layerUnions = modelLayers.map((l, k) => new Set([...l.cells, ...layerSupSets[k]]));
  const unsupported = findUnsupported(layerUnions, layerModelSets, ticket);
  const layers = modelLayers.map((l, k) => ({
    k, z: l.z,
    modelCount: l.cells.size,
    supportCount: layerSupSets[k].size,
    totalCount: layerUnions[k].size,
    modelCells: [...l.cells],
    supportCells: [...layerSupSets[k]],
    segments: l.segments,
  }));
  return { layers, unsupported, layerModelSets, layerSupSets, layerUnions };
}

// 计算某个候选棱柱对当前失托缺口的“直接补救”计数：
// 若加入该棱柱，当前第 k 层失托格 u 能否在第 k-1 层新增的棱柱格中找到 reach 内中心。
export function candidateDeficitScore(unsupported, currentUnions, prismLayerSetsArr, ticket) {
  const { pitch, lateral_reach: reach } = ticket;
  let score = 0;
  const covered = new Set();
  for (const u of unsupported) {
    const prevExisting = currentUnions[u.k - 1];
    let resolved = false;
    // 已有上一层并集仍不覆盖（评估器已判过），只需看新棱柱在 k-1 层的格。
    for (const key of prismLayerSetsArr[u.k - 1] ?? []) {
      const { i, j } = parseKey(key);
      const a = [u.x, u.y];
      const b = cellCenter(i, j, pitch);
      if (lateralDistance(a, b) <= reach + 1e-9) { resolved = true; break; }
    }
    if (resolved) { score++; covered.add(`${u.k}:${u.i},${u.j}`); }
  }
  return { score, covered: [...covered] };
}
