// 首页“低模法线材质审样”区块控制器（浏览器原生 ESM，无框架）。
// 生产端：用普通页当前五骨实锁源 → 真实 UV/材质构造 → Canvas 编码 PNG → 解码回读复算 →
// 交付 PNG+JSON；失败不覆盖上一合格件；支持工程保存/冷开复算与 UV 换光审样。

import {
  buildCanonicalSource, constructReviewBundle, curatedLayouts,
  evaluateDelivery,
} from './normalcraft.mjs';
import { buildMaterialDocument, buildProjectDocument } from './material-doc.mjs';
import { decodePngFile, receiveMaterialDocument } from './receive-material.mjs';
import { paintUvReview, paintNormalThumb, paintPlaceholder, lightVector } from './uv-preview.mjs';
import { seal } from './journal.mjs';

const $ = id => document.getElementById(id);
const STORE_KEY = 'sleeve-normal-project-v1';
const FOCUS_NAME = ['上段', '中段', '下段'];
const FOCUS_RANGE = ['面 0–15 · 源圈 0→4', '面 16–31 · 源圈 4→8', '面 32–47 · 源圈 8→11'];
const SEG_COLOR = ['#e8a04c', '#ef5b4b', '#56c2d6'];
const tick = () => new Promise(r => setTimeout(r, 30));

function num(id, fallback, min, max) {
  const v = Number($(id).value);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
}
function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}
async function rgbaToPngBlob(rgba, w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  const copy = new Uint8ClampedArray(rgba);
  ctx.putImageData(new ImageData(copy, w, h), 0, 0);
  const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
  if (!blob) throw new Error('Canvas PNG 编码失败');
  return { blob, canvas };
}

export function mountNormalStation(section, api) {
  const state = {
    busy: false,
    sourceKey: null,
    src: null,
    projectSrc: null,
    autoBuiltKey: null,
    good: { 0: null, 1: null, 2: null }, // 每个重点最近一次“实际 PNG 回读复算通过”的交付
    current: null, // {focus,lines,adopted,compare}
  };

  function setStatus(text, kind = '') {
    const el = $('nc-status');
    el.textContent = text;
    el.className = 'nc-status' + (kind ? ' nc-' + kind : '');
    section.dataset.state = state.busy ? 'busy' : kind === 'bad' ? 'error' : (state.current ? 'ready' : 'idle');
  }

  function currentSource() {
    const sess = api.getSession();
    if (sess && Array.isArray(sess.angles) && sess.angles.length === 5) {
      const key = `${sess.mode}|${sess.lot}|${sess.angles.join(',')}`;
      if (state.sourceKey !== key || !state.src) {
        state.sourceKey = key;
        state.src = buildCanonicalSource(sess.angles);
      }
      state.projectSrc = null;
      return state.src;
    }
    return state.projectSrc;
  }

  function syncSource() {
    const sess = api.getSession();
    const line = $('nc-source');
    const buildBtn = $('nc-build');
    if (sess && sess.angles.length === 5) {
      let sn = '';
      try { sn = seal(sess); } catch { sn = '?'; }
      line.innerHTML = `普通页当前源：<strong>${sess.mode === 'work' ? '班用轴套' : sess.mode}</strong> · 批号 ${sess.lot} · 原封 ${sn} · 五骨实角 [${sess.angles.join(',')}]° —— 审样直接使用这件源。`;
      buildBtn.disabled = state.busy;
      const key = state.sourceKey || `${sess.mode}|${sess.lot}|${sess.angles.join(',')}`;
      if (state.autoBuiltKey !== key && !state.busy) {
        state.autoBuiltKey = key;
        runBuild({ auto: true });
      }
    } else if (state.projectSrc) {
      line.innerHTML = '当前源来自已打开/冷开的普通工程（内嵌真实原班档，已复算）。';
      buildBtn.disabled = state.busy;
    } else {
      line.textContent = '普通页源尚未实锁五骨：请在上方选“班用轴套”、点“上新衣”，按 [0,45,90,135,180] 逐骨实锁；或用“打开工程”恢复。';
      buildBtn.disabled = true;
    }
  }

  function withMetrics(draft, ev) {
    return { ...draft, metrics: { maxAngle: ev.maxAngle, segmentRms: ev.segmentRms, angles: ev.angles } };
  }

  async function prepareDraft(src, draft, lines) {
    const { blob } = await rgbaToPngBlob(draft.rgba, draft.width, draft.height);
    const decoded = await decodePngFile(blob); // 浏览器实际解码该 PNG 文件字节
    const ev = evaluateDelivery(src, { w: draft.width, h: draft.height, rgba: decoded.rgba, uv: draft.uv }, lines);
    const dataUrl = await blobToDataURL(blob);
    return { draft, blob, decoded, ev, dataUrl };
  }

  async function runBuild({ auto = false } = {}) {
    if (state.busy) return;
    const src = currentSource();
    if (!src) { setStatus('没有可用源：先在普通页实锁五骨或打开工程。', 'bad'); return; }
    const focus = Number($('nc-focus').value);
    const lines = {
      pixelCap: num('nc-pixels', 256, 16, 4096),
      angleLimit: num('nc-angle', 1.4, 0.1, 10),
    };
    state.busy = true;
    $('nc-build').disabled = true;
    $('nc-build').textContent = '构造中…';
    setStatus(auto ? '源已齐：自动构造重点审样（真实 UV/PNG + 字节复算，约 1 秒）…' : '正在从本次真实几何构造逐角点 UV、采样分配、尺寸与 RGBA8 法线 PNG，并按实际解码字节复算…');
    await tick();
    try {
      const bundle = constructReviewBundle(src, { focus, ...lines, layouts: curatedLayouts(lines.pixelCap) });
      if (!bundle.ok) {
        setStatus(`构造未取得合格稿：${bundle.reason || '无可行构造'}；保留上一合格件与画面。`, 'bad');
        renderAll();
        return;
      }
      const preparedAdopted = await prepareDraft(src, bundle.adopted, lines);
      if (!preparedAdopted.ev.ok) {
        setStatus(`采用稿经实际 PNG 回读复算仍不过线（${preparedAdopted.ev.reasons.slice(0, 2).join('；')}）；保留上一合格件。`, 'bad');
        renderAll();
        return;
      }
      const archive = api.getArchiveSnapshot();
      const docAdopted = buildMaterialDocument({
        src, draft: withMetrics(preparedAdopted.draft, preparedAdopted.ev), focus, lines, archive,
      });
      const goodAdopted = {
        focus, lines, doc: docAdopted, blob: preparedAdopted.blob, dataUrl: preparedAdopted.dataUrl,
        decoded: preparedAdopted.decoded, ev: preparedAdopted.ev, src,
      };
      state.good[focus] = goodAdopted;

      let goodCompare = null;
      if (bundle.compare) {
        const pc = await prepareDraft(src, bundle.compare, lines);
        if (pc.ev.ok) {
          const cf = bundle.compareFocus;
          const docCmp = buildMaterialDocument({ src, draft: withMetrics(pc.draft, pc.ev), focus: cf, lines, archive });
          goodCompare = { focus: cf, lines, doc: docCmp, blob: pc.blob, dataUrl: pc.dataUrl, decoded: pc.decoded, ev: pc.ev, src };
          state.good[cf] = goodCompare;
        }
      }
      state.current = { focus, lines, adopted: goodAdopted, compare: goodCompare };
      persistAutosave(goodAdopted);
      renderAll();
      const e = goodAdopted.ev;
      setStatus(`已构造并采用${FOCUS_NAME[focus]}重点稿：${docAdopted.texture.width}×${docAdopted.texture.height}（覆盖 ${docAdopted.construction.usedPixels} px）；实际 PNG 解码复算全局最大角 ${e.maxAngle.toFixed(3)}° / 硬线 ${lines.angleLimit}°，重点段 RMS ${e.segmentRms[focus].toFixed(3)}°。`, 'ok');
    } catch (err) {
      setStatus(`构造异常：${err.message}；保留上一合格件。`, 'bad');
      renderAll();
    } finally {
      state.busy = false;
      $('nc-build').disabled = false;
      $('nc-build').textContent = '构造并采用审样材质';
      syncSource();
    }
  }

  function persistAutosave(good) {
    try {
      const project = buildProjectDocument({
        materialDoc: good.doc, pngDataUrl: good.dataUrl, light: currentLight(),
        ui: { focus: good.focus, pixelCap: good.lines.pixelCap, angleLimit: good.lines.angleLimit },
      });
      localStorage.setItem(STORE_KEY, JSON.stringify(project));
    } catch { /* 存储不可用时不影响交付 */ }
  }

  function currentLight() {
    const az = Number($('nc-az').value) * Math.PI / 180;
    const el = Number($('nc-el').value) * Math.PI / 180;
    return { az: Number($('nc-az').value), el: Number($('nc-el').value), L: [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)] };
  }

  /* ---------------- 渲染 ---------------- */
  function fmt(x, d = 3) { return Number.isFinite(x) ? x.toFixed(d) : '—'; }

  function renderMetrics() {
    const box = $('nc-metrics');
    const cur = state.current?.adopted;
    if (!cur) { box.dataset.ready = '0'; box.innerHTML = '<p class="nc-empty">尚无实际交付；构造后这里只显示从 PNG 字节复算的指标。</p>'; return; }
    const ev = cur.ev;
    const L = cur.lines.angleLimit;
    const rows = [0, 1, 2].map(seg => {
      const isFocus = seg === cur.focus;
      return `<tr class="${isFocus ? 'nc-focus-row' : ''}">
        <td><span class="nc-dot" style="background:${SEG_COLOR[seg]}"></span>${FOCUS_NAME[seg]}${isFocus ? '（本次重点）' : ''}</td>
        <td>${FOCUS_RANGE[seg]}</td>
        <td class="nc-num">${fmt(ev.segmentRms[seg])}°</td>
        <td class="nc-num">${Math.max(...ev.angles.filter((_, id) => Math.floor(Math.floor(id / 2) / 16) === seg)).toFixed(3)}°</td>
      </tr>`;
    }).join('');
    box.dataset.ready = '1';
    box.innerHTML = `
      <div class="nc-kpis">
        <div><small>实际纹理</small><strong>${cur.doc.texture.width}×${cur.doc.texture.height} = ${cur.doc.texture.width * cur.doc.texture.height} px</strong></div>
        <div><small>实际覆盖像素</small><strong>${cur.doc.construction.usedPixels}</strong></div>
        <div><small>全局 96 探针最大角</small><strong class="${ev.maxAngle <= L ? 'nc-good' : 'nc-bad'}">${fmt(ev.maxAngle)}°</strong></div>
        <div><small>共同硬线</small><strong>${L}°（像素上限 ${cur.lines.pixelCap}）</strong></div>
        <div><small>资格判定（解码复算）</small><strong class="${ev.ok ? 'nc-good' : 'nc-bad'}">${ev.ok ? '合格 · 可交付' : '拒收'}</strong></div>
      </div>
      <table class="nc-rms"><thead><tr><th>整段</th><th>低模面 / 源圈</th><th>32 探针 RMS</th><th>段内最大角</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  function renderCards() {
    const cur = state.current?.adopted;
    const cmp = state.current?.compare;
    $('nc-adopted-focus').textContent = cur ? `${FOCUS_NAME[cur.focus]} · ${cur.doc.texture.width}×${cur.doc.texture.height}` : '—';
    $('nc-adopted-stats').innerHTML = cur
      ? `全局最大 <b>${fmt(cur.ev.maxAngle)}°</b> · 重点 RMS <b>${fmt(cur.ev.segmentRms[cur.focus])}°</b><br>三段 RMS：${cur.ev.segmentRms.map((x, i) => `${FOCUS_NAME[i]} ${fmt(x)}`).join(' / ')}`
      : '尚未构造。';
    $('nc-dl-png').disabled = !cur;
    $('nc-dl-json').disabled = !cur;
    $('nc-compare-focus').textContent = cmp ? `${FOCUS_NAME[cmp.focus]} · ${cmp.doc.texture.width}×${cmp.doc.texture.height}` : '—';
    $('nc-compare-stats').innerHTML = cmp
      ? `全局最大 <b>${fmt(cmp.ev.maxAngle)}°</b> · 该段 RMS <b>${fmt(cmp.ev.segmentRms[cmp.focus])}°</b><br>三段 RMS：${cmp.ev.segmentRms.map((x, i) => `${FOCUS_NAME[i]} ${fmt(x)}`).join(' / ')}`
      : (state.current ? '该成本下未取得同尺寸合格对照。' : '构造后给出同像素、同全局硬线下确有区域反向损益的另一稿。');
    $('nc-dl-cmp-png').disabled = !cmp;
    $('nc-dl-cmp-json').disabled = !cmp;
    $('nc-tradeoff').textContent = tradeoffText();
    renderSwitchTable();
    renderThumb();
    renderPreview();
  }

  function tradeoffText() {
    const m = state.good[1]?.ev;
    const l = state.good[2]?.ev;
    if (!m || !l) return '';
    const lowerGain = m.segmentRms[2] - l.segmentRms[2];
    const midCost = l.segmentRms[1] - m.segmentRms[1];
    return `真实区域取舍（均由两份实际 PNG 解码复算）：中段重点稿把中段 32 探针 RMS 压到 ${m.segmentRms[1].toFixed(3)}°；切换为下段重点稿并重新构造后，下段 RMS 由 ${m.segmentRms[2].toFixed(3)}° 改善到 ${l.segmentRms[2].toFixed(3)}°（−${lowerGain.toFixed(3)}°，保住下段），代价是中段 RMS 由 ${m.segmentRms[1].toFixed(3)}° 升至 ${l.segmentRms[1].toFixed(3)}°（+${midCost.toFixed(3)}°，牺牲中段余量）；两稿全局最大角 ${m.maxAngle.toFixed(3)}° / ${l.maxAngle.toFixed(3)}° 均守硬线。`;
  }

  function renderSwitchTable() {
    const box = $('nc-switch');
    const rows = [1, 2].map(f => {
      const g = state.good[f];
      if (!g) return `<tr><td>${FOCUS_NAME[f]}重点稿</td><td colspan="5">尚未构造</td></tr>`;
      return `<tr>
        <td><span class="nc-dot" style="background:${SEG_COLOR[f]}"></span>${FOCUS_NAME[f]}重点稿
          <button class="nc-mini" data-dl-focus="${f}" data-kind="png">PNG</button>
          <button class="nc-mini" data-dl-focus="${f}" data-kind="json">JSON</button></td>
        <td class="nc-num">${g.doc.texture.width}×${g.doc.texture.height}</td>
        <td class="nc-num">${g.ev.maxAngle.toFixed(3)}°</td>
        ${g.ev.segmentRms.map(x => `<td class="nc-num">${x.toFixed(3)}°</td>`).join('')}
      </tr>`;
    }).join('');
    box.innerHTML = `<h3>中段 ↔ 下段 真实切换留档（两份独立 PNG+UV，非标签互换）</h3>
      <table class="nc-rms"><thead><tr><th>交付稿 / 下载</th><th>尺寸</th><th>全局最大</th><th>上段 RMS</th><th>中段 RMS</th><th>下段 RMS</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  function renderThumb() {
    const canvas = $('nc-normal-thumb');
    const cur = state.current?.adopted;
    if (!cur) { paintPlaceholder(canvas, '无法线 PNG'); return; }
    paintNormalThumb(canvas, cur.decoded.rgba, cur.doc.texture.width, cur.doc.texture.height);
  }

  function renderPreview() {
    const canvas = $('nc-preview');
    const cur = state.current?.adopted;
    if (!cur) { paintPlaceholder(canvas); return; }
    paintUvReview(canvas, {
      src: cur.src, doc: cur.doc, rgba: cur.decoded.rgba,
      light: lightVector(Number($('nc-az').value), Number($('nc-el').value)),
      overlay: $('nc-overlay').checked,
    });
  }

  function renderAll() { renderMetrics(); renderCards(); }

  /* ---------------- 工程保存/打开/冷开 ---------------- */
  function downloadGood(g, kind) {
    if (!g) return;
    const base = `sleeve-normal-${FOCUS_NAME[g.focus]}-${g.doc.texture.width}x${g.doc.texture.height}`;
    if (kind === 'png') api.download(`${base}.png`, g.blob);
    else api.download(`${base}.material.json`, JSON.stringify(g.doc, null, 2), 'application/json');
  }

  async function openProjectObject(obj, { silent = false } = {}) {
    try {
      if (!obj || obj.format !== 'sleeve-normal-project-v1' || !obj.material) throw new Error('不是低模法线普通工程');
      const mat = obj.material;
      const dataUrl = obj.pngDataUrl;
      if (!dataUrl) throw new Error('工程缺少内嵌实际 PNG');
      const bytes = dataUrlToBytesSafe(dataUrl);
      const blob = new Blob([bytes], { type: 'image/png' });
      const png = await decodePngFile(blob);
      const lines = {
        pixelCap: Number(obj.ui?.pixelCap ?? mat.limits?.pixelCap ?? 256),
        angleLimit: Number(obj.ui?.angleLimit ?? mat.limits?.angleLimit ?? 1.4),
      };
      const verdict = receiveMaterialDocument(mat, png, lines);
      if (!verdict.ok) {
        setStatus(`工程复算拒收：${verdict.reasons.slice(0, 2).join('；')}；当前合格件与画面保留。`, 'bad');
        return false;
      }
      // 同步恢复普通页原班档（旧班档继续按原业务打开）；标记该源已由工程复算，避免重复自动构造。
      const archivedSession = mat.source?.archive?.session;
      if (archivedSession) state.autoBuiltKey = `${archivedSession.mode}|${archivedSession.lot}|${archivedSession.angles.join(',')}`;
      if (api.restoreArchive && mat.source?.archive) {
        try { await api.restoreArchive(mat.source.archive); } catch { /* 站点源仍可用 verdict.src */ }
      }
      state.projectSrc = verdict.src;
      const focus = verdict.focus;
      $('nc-focus').value = String(focus);
      $('nc-pixels').value = String(lines.pixelCap);
      $('nc-angle').value = String(lines.angleLimit);
      if (obj.light) { $('nc-az').value = String(obj.light.az ?? 35); $('nc-el').value = String(obj.light.el ?? 24); syncLightLabels(); }
      const good = { focus, lines, doc: mat, blob, dataUrl, decoded: png, ev: verdict.ev, src: verdict.src };
      state.good[focus] = good;
      state.current = { focus, lines, adopted: good, compare: null };
      renderAll();
      setStatus(silent ? '冷开工程已依据内嵌真实 PNG/UV 复算通过（未信任缓存通过）。' : `工程已打开并按真实文件复算通过：${FOCUS_NAME[focus]}稿全局最大 ${verdict.ev.maxAngle.toFixed(3)}°。`, 'ok');
      return true;
    } catch (err) {
      setStatus(`打开工程失败：${err.message}；保留当前件。`, 'bad');
      return false;
    }
  }
  function dataUrlToBytesSafe(dataUrl) {
    const b64 = String(dataUrl).split(',')[1] || '';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  /* ---------------- 事件 ---------------- */
  $('nc-build').addEventListener('click', () => runBuild());
  $('nc-focus').addEventListener('change', () => { markStale(); if (currentSource()) runBuild(); });
  for (const id of ['nc-pixels', 'nc-angle']) $(id).addEventListener('input', markStale);
  function markStale() {
    if (state.current) setStatus('条件（重点/像素线/角线）已改变：点“构造并采用”重新生成；若新稿不合格，旧交付与画面保留。', '');
  }
  function syncLightLabels() {
    $('nc-az-v').textContent = `${$('nc-az').value}°`;
    $('nc-el-v').textContent = `${$('nc-el').value}°`;
  }
  $('nc-az').addEventListener('input', () => { syncLightLabels(); renderPreview(); });
  $('nc-el').addEventListener('input', () => { syncLightLabels(); renderPreview(); });
  $('nc-overlay').addEventListener('change', renderPreview);
  $('nc-dl-png').addEventListener('click', () => downloadGood(state.current?.adopted, 'png'));
  $('nc-dl-json').addEventListener('click', () => downloadGood(state.current?.adopted, 'json'));
  $('nc-dl-cmp-png').addEventListener('click', () => downloadGood(state.current?.compare, 'png'));
  $('nc-dl-cmp-json').addEventListener('click', () => downloadGood(state.current?.compare, 'json'));
  $('nc-switch').addEventListener('click', e => {
    const btn = e.target.closest('button[data-dl-focus]');
    if (!btn) return;
    downloadGood(state.good[Number(btn.dataset.dlFocus)], btn.dataset.kind);
  });
  $('nc-lightpng').addEventListener('click', () => {
    const canvas = $('nc-preview');
    canvas.toBlob(blob => api.download(`uv-light-review-${FOCUS_NAME[Number($('nc-focus').value)]}-az${$('nc-az').value}.png`, blob, 'image/png'), 'image/png');
  });
  $('nc-project-save').addEventListener('click', () => {
    const cur = state.current?.adopted;
    if (!cur) { setStatus('还没有已复算合格的交付，不能保存工程。', 'bad'); return; }
    const project = buildProjectDocument({
      materialDoc: cur.doc, pngDataUrl: cur.dataUrl, light: currentLight(),
      ui: { focus: cur.focus, pixelCap: cur.lines.pixelCap, angleLimit: cur.lines.angleLimit },
    });
    api.download('sleeve-normal-project.json', JSON.stringify(project, null, 2), 'application/json');
    setStatus('普通工程已保存（含真实原班档、重点、硬限、实际 PNG 与 UV；重开后将重新复算）。', 'ok');
  });
  $('nc-project-open').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try { await openProjectObject(JSON.parse(await file.text())); }
    catch (err) { setStatus(`工程文件无法解析：${err.message}；保留当前件。`, 'bad'); }
  });

  // 冷开：同源 localStorage 中的上次工程，依据真实文件复算。
  (async function coldStart() {
    syncLightLabels();
    renderAll();
    syncSource();
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) await openProjectObject(JSON.parse(raw), { silent: true });
    } catch { /* 无存储或解析失败时停留在普通页 */ }
  })();

  window.__normalStation = {
    state,
    async build() { await runBuild(); },
    async openProject(obj) { return openProjectObject(obj); },
    summary() {
      return {
        busy: state.busy, currentFocus: state.current?.focus ?? null,
        good: [0, 1, 2].map(f => state.good[f] ? {
          focus: f, max: state.good[f].ev.maxAngle, rms: state.good[f].ev.segmentRms,
          ok: state.good[f].ev.ok, size: [state.good[f].doc.texture.width, state.good[f].doc.texture.height],
        } : null),
      };
    },
  };

  return { syncSource, runBuild };
}
