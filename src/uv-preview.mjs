// UV 展开审样画布渲染（浏览器 Canvas）：用实际解码 PNG 字节 + 交付 UV/TBN 重建世界法线并换光，
// 另画 UV 三角线与 96 探针标注。标线仅为注释，不参与材质资格。

import { reconstructTexelWorld, shadeRGBA } from './normalcraft.mjs';

const SEG_COLOR = ['#e8a04c', '#ef5b4b', '#56c2d6'];

export function lightVector(azDeg, elDeg) {
  const az = azDeg * Math.PI / 180;
  const el = elDeg * Math.PI / 180;
  return [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
}

// 把实际法线 PNG 的 RGB 原样画到缩略 canvas（最近邻由 CSS image-rendering 放大）。
export function paintNormalThumb(canvas, rgba, w, h) {
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const copy = new Uint8ClampedArray(rgba);
  ctx.putImageData(new ImageData(copy, w, h), 0, 0);
}

export function paintPlaceholder(canvas, text = '暂无合格件画面') {
  canvas.width = 220; canvas.height = 220;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#10232e'; ctx.fillRect(0, 0, 220, 220);
  ctx.fillStyle = '#9fc3cf'; ctx.font = '14px system-ui'; ctx.textAlign = 'center';
  ctx.fillText(text, 110, 112);
}

// 主审样图。deliveryLike: {src, doc, rgba}；light: [x,y,z]；overlay: 是否画 UV/探针。
export function paintUvReview(canvas, { src, doc, rgba, light, overlay = true, maxDim = 560 }) {
  const w = doc.texture.width, h = doc.texture.height, uv = doc.uv;
  const small = document.createElement('canvas');
  small.width = w; small.height = h;
  const sctx = small.getContext('2d');
  const img = sctx.createImageData(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const n = reconstructTexelWorld(src, { w, h, rgba, uv }, x, y);
      const c = n ? shadeRGBA(n, light) : [0, 0, 0, 0];
      const i = (y * w + x) * 4;
      img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = c[3];
    }
  }
  sctx.putImageData(img, 0, 0);
  const scale = Math.max(1, Math.min(20, Math.floor(maxDim / Math.max(w, h))));
  const W = w * scale, H = h * scale;
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0c1d28'; ctx.fillRect(0, 0, W, H);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, W, H);
  if (overlay) drawOverlay(ctx, src, doc, scale);
  return { scale, W, H };
}

function drawOverlay(ctx, src, doc, s) {
  const w = doc.texture.width, h = doc.texture.height, uv = doc.uv;
  const focus = Number.isInteger(doc.focus) ? doc.focus : -1;
  const mapX = u => (u * (w - 1) + 0.5) * s;
  const mapY = v => (v * (h - 1) + 0.5) * s;
  for (let fid = 0; fid < 48; fid += 1) {
    const seg = Math.floor(fid / 16);
    const isFocus = seg === focus;
    const U = uv[fid];
    ctx.strokeStyle = isFocus ? 'rgba(255,209,102,.95)' : 'rgba(255,255,255,.28)';
    ctx.lineWidth = isFocus ? Math.max(1.4, s * 0.16) : 1;
    ctx.beginPath();
    ctx.moveTo(mapX(U[0][0]), mapY(U[0][1]));
    ctx.lineTo(mapX(U[1][0]), mapY(U[1][1]));
    ctx.lineTo(mapX(U[2][0]), mapY(U[2][1]));
    ctx.closePath(); ctx.stroke();
  }
  for (const p of src.probes) {
    const U = uv[p.fid];
    const u = U[0][0] * p.beta[0] + U[1][0] * p.beta[1] + U[2][0] * p.beta[2];
    const v = U[0][1] * p.beta[0] + U[1][1] * p.beta[1] + U[2][1] * p.beta[2];
    const seg = Math.floor(p.fid / 16);
    ctx.beginPath();
    ctx.arc(mapX(u), mapY(v), Math.max(1.6, s * 0.22), 0, Math.PI * 2);
    ctx.fillStyle = SEG_COLOR[seg]; ctx.fill();
    if (seg === focus) { ctx.lineWidth = 1; ctx.strokeStyle = '#fff'; ctx.stroke(); }
  }
}

export function metricsTableHtml(ev, focus, angleLimit) {
  const names = ['上段', '中段', '下段'];
  const ranges = ['面 0–15 · 源圈 0→4', '面 16–31 · 源圈 4→8', '面 32–47 · 源圈 8→11'];
  const rows = [0, 1, 2].map(seg => {
    const isFocus = seg === focus;
    const segAngles = ev.angles.filter((_, id) => Math.floor(Math.floor(id / 2) / 16) === seg);
    const segMax = segAngles.length ? Math.max(...segAngles) : Infinity;
    return `<tr class="${isFocus ? 'nc-focus-row' : ''}">
      <td><span class="nc-dot" style="background:${SEG_COLOR[seg]}"></span>${names[seg]}${isFocus ? '（重点）' : ''}</td>
      <td>${ranges[seg]}</td>
      <td class="nc-num">${ev.segmentRms[seg].toFixed(3)}°</td>
      <td class="nc-num">${Number.isFinite(segMax) ? segMax.toFixed(3) + '°' : '—'}</td>
    </tr>`;
  }).join('');
  return `<div class="nc-kpis">
    <div><small>全局 96 探针最大角</small><strong class="${ev.maxAngle <= angleLimit + 1e-9 ? 'nc-good' : 'nc-bad'}">${ev.maxAngle.toFixed(3)}°</strong></div>
    <div><small>接收角线</small><strong>${angleLimit}°</strong></div>
    <div><small>重点段 RMS</small><strong>${ev.segmentRms[focus]?.toFixed(3) ?? '—'}°</strong></div>
    <div><small>复算结论</small><strong class="${ev.ok ? 'nc-good' : 'nc-bad'}">${ev.ok ? '合格' : '超线/缺证'}</strong></div>
  </div>
  <table class="nc-rms"><thead><tr><th>整段</th><th>范围</th><th>32 探针 RMS</th><th>段内最大</th></tr></thead><tbody>${rows}</tbody></table>`;
}
