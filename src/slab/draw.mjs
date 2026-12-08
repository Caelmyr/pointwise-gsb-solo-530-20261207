// 原生 Canvas 2D 绘图助手：固定投影实体预览、设备分层格图、任意高度真实三角截线。
// 全部画面来自实际几何/格归属，不使用任何渲染库。
import { faceNormals, sliceTriangleSegments, cellCenter } from './geo.mjs';

const MODEL_FILL = [31, 95, 120];
const MODEL_EDGE = 'rgba(18,58,74,0.85)';
const SUPPORT_FILL = [196, 116, 38];
const SUPPORT_EDGE = 'rgba(122,74,18,0.9)';
const BED = 'rgba(60,90,84,0.5)';

function ctx2d(canvas) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  return ctx;
}

// 固定斜投影（不随交互变化，满足“真实实体预览可固定投影”）。
// 世界坐标 -> 画布坐标；自动按包围盒缩放居中。
function projector(vertices, W, H, pad = 46) {
  // 固定斜投影：屏幕 x 取世界 X 并掺一点 Y；数学上的向上坐标取 +Z 并掺 −Y 深度，
  // 经屏幕 y 翻转后保证世界 +Z 朝上、床 z=0 在下方。
  const raw = vertices.map(([x, y, z]) => [x + 0.28 * y, z - 0.42 * y]);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [sx, sy] of raw) { minX = Math.min(minX, sx); maxX = Math.max(maxX, sx); minY = Math.min(minY, sy); maxY = Math.max(maxY, sy); }
  const scale = Math.min((W - pad * 2) / Math.max(1e-9, maxX - minX), (H - pad * 2) / Math.max(1e-9, maxY - minY));
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  return {
    scale,
    P: ([x, y, z]) => {
      const sx = x + 0.28 * y, sy = z - 0.42 * y;
      return [W / 2 + (sx - cx) * scale, H / 2 - (sy - cy) * scale];
    },
    depth: ([x, y, z]) => 0.32 * x + y + 0.18 * z,
  };
}

function shade(n, light = [-0.35, -0.55, 0.76]) {
  const l = Math.hypot(...light);
  const d = Math.abs((n[0] * light[0] + n[1] * light[1] + n[2] * light[2]) / l);
  const k = 0.55 + 0.45 * d;
  return `rgb(${Math.round(MODEL_FILL[0] * k)},${Math.round(MODEL_FILL[1] * k)},${Math.round(MODEL_FILL[2] * k)})`;
}

// geom: { vertices, faces, supports: [{vertices, faces}] , bedXY?: {minX,...} }
export function drawEntityPreview(canvas, geom, caption = '') {
  const ctx = ctx2d(canvas);
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = '#eef3f0'; ctx.fillRect(0, 0, W, H);
  const allV = [...geom.vertices];
  for (const s of geom.supports ?? []) allV.push(...s.vertices);
  const proj = projector(allV, W, H);

  // 床面 z=0 范围（取所有点 XY 包围盒）与粗格网
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of allV) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
  const corners = [[minX, minY, 0], [maxX, minY, 0], [maxX, maxY, 0], [minX, maxY, 0]].map(proj.P);
  ctx.beginPath(); corners.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath();
  ctx.fillStyle = 'rgba(120,150,140,0.18)'; ctx.fill();
  ctx.strokeStyle = BED; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.strokeStyle = 'rgba(90,120,110,0.25)'; ctx.lineWidth = 1;
  const gridStep = 0.25;
  for (let x = Math.ceil(minX / gridStep) * gridStep; x <= maxX; x += gridStep) {
    const a = proj.P([x, minY, 0]), b = proj.P([x, maxY, 0]);
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
  }
  for (let y = Math.ceil(minY / gridStep) * gridStep; y <= maxY; y += gridStep) {
    const a = proj.P([minX, y, 0]), b = proj.P([maxX, y, 0]);
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
  }
  ctx.fillStyle = '#3a5b67'; ctx.font = '12px system-ui';
  ctx.fillText('床 z=0（毫米）', corners[0][0] + 4, corners[0][1] - 6);

  // 支撑棱柱（先画，琥珀半透明），按组件深度排序
  const supportDraws = [];
  for (const s of geom.supports ?? []) {
    const ns = faceNormals(s.vertices, s.faces);
    s.faces.forEach((f, fi) => {
      const pts = f.map(i => s.vertices[i]);
      const d = pts.reduce((acc, p) => acc + proj.depth(p), 0) / 3;
      supportDraws.push({ pts, n: ns[fi].n, d });
    });
  }
  supportDraws.sort((a, b) => a.d - b.d);
  for (const t of supportDraws) {
    const [p0, p1, p2] = t.pts.map(proj.P);
    ctx.beginPath(); ctx.moveTo(...p0); ctx.lineTo(...p1); ctx.lineTo(...p2); ctx.closePath();
    ctx.fillStyle = `rgba(${SUPPORT_FILL[0]},${SUPPORT_FILL[1]},${SUPPORT_FILL[2]},0.5)`;
    ctx.fill();
    ctx.strokeStyle = SUPPORT_EDGE; ctx.lineWidth = 0.7; ctx.stroke();
  }

  // 模型三角（Lambert 着色 + 画家排序）
  const ns = faceNormals(geom.vertices, geom.faces);
  const modelDraws = geom.faces.map((f, fi) => {
    const pts = f.map(i => geom.vertices[i]);
    const d = pts.reduce((acc, p) => acc + proj.depth(p), 0) / 3;
    return { pts, n: ns[fi].n, d };
  }).sort((a, b) => a.d - b.d);
  for (const t of modelDraws) {
    const [p0, p1, p2] = t.pts.map(proj.P);
    ctx.beginPath(); ctx.moveTo(...p0); ctx.lineTo(...p1); ctx.lineTo(...p2); ctx.closePath();
    ctx.fillStyle = shade(t.n);
    ctx.fill();
    ctx.strokeStyle = MODEL_EDGE; ctx.lineWidth = 0.8; ctx.stroke();
  }

  // 图例与说明
  ctx.font = '13px system-ui';
  ctx.fillStyle = '#142c3e';
  ctx.fillStyle = 'rgb(31,95,120)'; ctx.fillRect(14, H - 30, 16, 10);
  ctx.fillStyle = '#142c3e'; ctx.fillText('真实模型（原袖管，体积不变）', 36, H - 21);
  ctx.fillStyle = 'rgb(196,116,38)'; ctx.fillRect(250, H - 30, 16, 10);
  ctx.fillStyle = '#142c3e'; ctx.fillText('真实牺牲棱柱', 272, H - 21);
  if (caption) { ctx.fillStyle = '#3a5b67'; ctx.font = 'bold 13px system-ui'; ctx.fillText(caption, 14, 22); }
}

// 分层格图：layer = { k,z,modelCells:[keys], supportCells:[keys], segments? }
export function drawLayerMap(canvas, layer, ticket, unsupported = []) {
  const ctx = ctx2d(canvas);
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = '#f7faf7'; ctx.fillRect(0, 0, W, H);
  const mKeys = new Set(layer.modelCells);
  const sKeys = new Set(layer.supportCells);
  const uKeys = new Set(unsupported.map(u => `${u.i},${u.j}`));
  let iMin = Infinity, iMax = -Infinity, jMin = Infinity, jMax = -Infinity;
  const eat = k => { const [i, j] = k.split(',').map(Number); iMin = Math.min(iMin, i); iMax = Math.max(iMax, i); jMin = Math.min(jMin, j); jMax = Math.max(jMax, j); };
  [...mKeys, ...sKeys].forEach(eat);
  unsupported.forEach(u => { iMin = Math.min(iMin, u.i); iMax = Math.max(iMax, u.i); jMin = Math.min(jMin, u.j); jMax = Math.max(jMax, u.j); });
  if (!Number.isFinite(iMin)) { iMin = -1; iMax = 1; jMin = -1; jMax = 1; }
  const p = ticket.pitch;
  // 物理坐标范围（格中心 + 半格）
  const x0 = (iMin - 0.5) * p, x1 = (iMax + 1.5) * p;
  const y0 = (jMin - 0.5) * p, y1 = (jMax + 1.5) * p;
  const scale = Math.min((W - 70) / Math.max(1e-9, x1 - x0), (H - 70) / Math.max(1e-9, y1 - y0));
  const ox = (W - (x1 - x0) * scale) / 2 - x0 * scale;
  const oy = (H - (y1 - y0) * scale) / 2 + y1 * scale; // y 向上
  const P = (x, y) => [ox + x * scale, oy - y * scale];

  // 格网（淡）
  ctx.strokeStyle = 'rgba(120,140,135,0.18)'; ctx.lineWidth = 1;
  for (let i = iMin; i <= iMax + 1; i++) {
    const x = (i - 0.5) * p;
    const [bx, yBottom] = P(x, y0);
    const [, yTop] = P(x, y1);
    ctx.beginPath(); ctx.moveTo(bx, yBottom); ctx.lineTo(bx, yTop); ctx.stroke();
  }
  for (let j = jMin; j <= jMax + 1; j++) {
    const y = (j - 0.5) * p;
    const [ax, ay] = P(x0, y);
    const [bx] = P(x1, y);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, ay); ctx.stroke();
  }
  // 格块
  const drawCell = (i, j, color) => {
    const [cx, cy] = P((i + 0.5) * p, (j + 0.5) * p);
    const s = p * scale;
    ctx.fillStyle = color;
    ctx.fillRect(cx - s / 2, cy - s / 2, s + 0.4, s + 0.4);
  };
  sKeys.forEach(k => { const [i, j] = k.split(',').map(Number); drawCell(i, j, 'rgba(196,116,38,0.92)'); });
  mKeys.forEach(k => { const [i, j] = k.split(',').map(Number); drawCell(i, j, 'rgba(31,95,120,0.95)'); });
  // 真实三角截线
  if (layer.segments?.length) {
    ctx.strokeStyle = 'rgba(10,35,48,0.55)'; ctx.lineWidth = Math.max(0.6, scale * p * 0.06);
    ctx.beginPath();
    for (const [x1, y1, x2, y2] of layer.segments) {
      const a = P(x1, y1), b = P(x2, y2);
      ctx.moveTo(...a); ctx.lineTo(...b);
    }
    ctx.stroke();
  }
  // 失托格红框 + 叉
  for (const u of unsupported) {
    const [cx, cy] = P(u.x, u.y); const s = p * scale;
    ctx.strokeStyle = '#c0392b'; ctx.lineWidth = 2;
    ctx.strokeRect(cx - s / 2 - 1, cy - s / 2 - 1, s + 2, s + 2);
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.32, cy - s * 0.32); ctx.lineTo(cx + s * 0.32, cy + s * 0.32);
    ctx.moveTo(cx + s * 0.32, cy - s * 0.32); ctx.lineTo(cx - s * 0.32, cy + s * 0.32);
    ctx.stroke();
  }
  // 注册原点与坐标轴
  const [ox0, oy0] = P(0, 0);
  ctx.strokeStyle = '#243b43'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(ox0 - 14, oy0); ctx.lineTo(ox0 + 18, oy0); ctx.moveTo(ox0 + 18, oy0); ctx.lineTo(ox0 + 12, oy0 - 4); ctx.moveTo(ox0 + 18, oy0); ctx.lineTo(ox0 + 12, oy0 + 4); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(ox0, oy0 + 14); ctx.lineTo(ox0, oy0 - 18); ctx.moveTo(ox0, oy0 - 18); ctx.lineTo(ox0 - 4, oy0 - 12); ctx.moveTo(ox0, oy0 - 18); ctx.lineTo(ox0 + 4, oy0 - 12); ctx.stroke();
  ctx.fillStyle = '#243b43'; ctx.font = '11px system-ui';
  ctx.fillText('原点(0,0) X→', ox0 + 20, oy0 + 4); ctx.fillText('Y↑', ox0 + 4, oy0 - 20);
  // 标题/图例
  ctx.font = 'bold 14px system-ui'; ctx.fillStyle = '#142c3e';
  ctx.fillText(`第 ${layer.k} 片 · z=${Number(layer.z).toFixed(4)} mm · pitch=${ticket.pitch}`, 12, 20);
  ctx.font = '12px system-ui';
  ctx.fillStyle = 'rgb(31,95,120)'; ctx.fillRect(12, H - 26, 14, 10);
  ctx.fillStyle = '#142c3e'; ctx.fillText(`模型 ${layer.modelCells.length} 格`, 32, H - 17);
  ctx.fillStyle = 'rgb(196,116,38)'; ctx.fillRect(150, H - 26, 14, 10);
  ctx.fillStyle = '#142c3e'; ctx.fillText(`牺牲 ${layer.supportCells.length} 格`, 170, H - 17);
  ctx.strokeStyle = '#c0392b'; ctx.lineWidth = 2; ctx.strokeRect(292, H - 27, 14, 12);
  ctx.fillStyle = '#142c3e'; ctx.fillText(`失托 ${unsupported.length} 格`, 312, H - 17);
}

// 普通非设备层高：只画真实三角截线，按材料分色（不把内部接边当外轮廓）。
export function drawCustomSlice(canvas, geom, z, ticket) {
  const ctx = ctx2d(canvas);
  const W = canvas.width, H = canvas.height;
  ctx.fillStyle = '#f7faf7'; ctx.fillRect(0, 0, W, H);
  const modelSegs = sliceTriangleSegments(geom.vertices, geom.faces, z);
  const supportSegs = [];
  for (const s of geom.supports ?? []) supportSegs.push(...sliceTriangleSegments(s.vertices, s.faces, z));
  const all = [...modelSegs, ...supportSegs];
  if (!all.length) {
    ctx.fillStyle = '#8f3b28'; ctx.font = 'bold 16px system-ui';
    ctx.fillText(`z=${z} 处与当前实体无真实三角交线（超出该件高度或位于空腔）`, 20, H / 2);
    return { modelSegs, supportSegs };
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const s of all) { minX = Math.min(minX, s[0], s[2]); maxX = Math.max(maxX, s[0], s[2]); minY = Math.min(minY, s[1], s[3]); maxY = Math.max(maxY, s[1], s[3]); }
  const pad = 60;
  const scale = Math.min((W - pad * 2) / Math.max(1e-9, maxX - minX), (H - pad * 2) / Math.max(1e-9, maxY - minY));
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const P = (x, y) => [W / 2 + (x - cx) * scale, H / 2 - (y - cy) * scale];
  const stroke = (segs, color, width) => {
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath();
    for (const [x1, y1, x2, y2] of segs) { const a = P(x1, y1), b = P(x2, y2); ctx.moveTo(...a); ctx.lineTo(...b); }
    ctx.stroke();
  };
  stroke(supportSegs, 'rgba(196,116,38,0.95)', 1.6);
  stroke(modelSegs, 'rgba(31,95,120,0.95)', 1.8);
  ctx.font = 'bold 14px system-ui'; ctx.fillStyle = '#142c3e';
  ctx.fillText(`普通层高 z=${z} mm 的真实三角截线（非设备层）`, 12, 22);
  ctx.font = '12px system-ui';
  ctx.fillStyle = 'rgb(31,95,120)'; ctx.fillRect(12, H - 26, 14, 10);
  ctx.fillStyle = '#142c3e'; ctx.fillText(`模型线段 ${modelSegs.length}`, 32, H - 17);
  ctx.fillStyle = 'rgb(196,116,38)'; ctx.fillRect(170, H - 26, 14, 10);
  ctx.fillStyle = '#142c3e'; ctx.fillText(`牺牲材线段 ${supportSegs.length}`, 190, H - 17);
  return { modelSegs, supportSegs };
}

// 供 UI 读取格中心（保留导出便于测试/复用）。
export { cellCenter };
