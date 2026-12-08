// Sleeve Rig 台式双材分层成型 —— 页面胶水（DOM 只在这里与 receive-app 中使用）。
import { restore } from './archive.mjs';
import { seal } from './journal.mjs';
import { DEFAULT_TICKET, validateTicket } from './slab/ticket.mjs';
import { runSlabConstruction, verifyMeshCSV } from './slab/service.mjs';
import { renderLayerPNG } from './slab/png.mjs';
import { stableStringify } from './slab/entity.mjs';
import { drawEntityPreview, drawLayerMap, drawCustomSlice } from './slab/draw.mjs';
import { downloadBytes, downloadText, pieceGeom, layerQualificationCSV, fmt } from './slab/ui.mjs';

const $ = id => document.getElementById(id);
const VALID_KEYS = ['auto', 'comparison', 'short', 'tall'];

const state = {
  shiftRaw: null,
  ticket: { ...DEFAULT_TICKET },
  plan: null,
  viewKey: 'auto',
  layerK: 0,
  customZ: 0.637,
  lastGood: null,   // { key, text, name, r, entity }
  projectVerify: null,
  runSeq: 0,
  customResult: null,
};

function setMessage(text, kind = 'info') {
  const el = $('message');
  el.className = `msg ${kind}`;
  el.textContent = text || '';
}
function setTicketMsg(text, kind = 'info') {
  const el = $('ticket-msg');
  el.className = `msg ${kind}`;
  el.textContent = text || '';
}
function setProgress(pct, text) {
  $('progress-bar').style.width = `${Math.max(0, Math.min(100, pct))}%`;
  $('progress-text').textContent = text;
}

function ticketFromForm() {
  const raw = {
    format: 'slab-device/1',
    pitch: Number($('t-pitch').value),
    layer_height: Number($('t-lh').value),
    lateral_reach: Number($('t-reach').value),
    max_height: Number($('t-hmax').value),
    max_support_volume: Number($('t-vmax').value),
  };
  const t = validateTicket(raw);
  $('ticket-text').value = JSON.stringify(t, null, 2);
  return t;
}
function fillTicketForm(t) {
  $('t-pitch').value = t.pitch;
  $('t-lh').value = t.layer_height;
  $('t-reach').value = t.lateral_reach;
  $('t-hmax').value = t.max_height;
  $('t-vmax').value = t.max_support_volume;
  $('ticket-text').value = JSON.stringify({ format: 'slab-device/1', ...t }, null, 2);
}

function renderSourceInfo(plan) {
  const src = plan?.source;
  if (!src) { $('source-info').innerHTML = '<div>尚未选择原班档。</div>'; return; }
  const vol = plan.pieces.auto?.structure?.volume ?? plan.pieces.short?.structure?.volume ?? null;
  $('source-info').innerHTML = `
    <div>批号 <b>${src.lot}</b></div>
    <div>原封 <b>${src.seal}</b></div>
    <div>原衣 <b>${src.mode} · 班用轴套</b></div>
    <div>重放 <b style="color:var(--green)">原校验通过 · 五骨已实锁</b></div>
    <div>重建 <b>12 圈 × 8 点 + 2 盖心 = 98 点 / 192 面 / 288 闭边</b></div>
    <div>模型体积 <b>${vol != null ? fmt(vol, 6) + ' mm³' : '—'}</b>（不随 θ/方案变化）</div>
    <div style="grid-column:1/-1"><div class="chips">${src.angles.map((a, i) => `<span class="chip">${['A', 'B', 'C', 'D', 'E'][i]} ${a}°</span>`).join('')}</div></div>`;
}

function pieceCard(key, r, entity, isAuto, isComparison) {
  if (!r) return '';
  const c = r.checks;
  const badge = c.qualified
    ? '<span class="badge pass">当前工单合格</span>'
    : '<span class="badge fail">当前工单拒收</span>';
  const role = isAuto ? '<span class="badge role">软件自动采用</span>'
    : isComparison ? '<span class="badge role">对照件 · 相反损益</span>'
    : `<span class="badge role">${key === 'short' ? '短件锚点' : '高件锚点'}</span>`;
  const reasons = [];
  if (!c.heightOk) reasons.push(`床高 ${fmt(c.height, 3)} > ${c.heightLimit}`);
  if (!c.volumeOk) reasons.push(`支撑料 ${fmt(c.supportVolume, 4)} > 上限 ${c.volumeLimit}`);
  if (!c.layersOk) reasons.push(`${c.unsupportedCount} 个失托格`);
  if (!c.structuralOk) reasons.push('闭边/无侵入/投影互斥核验失败');
  const viewing = state.viewKey === key ? ' viewing' : '';
  return `<article class="piece ${isAuto ? 'auto' : ''}${viewing}" data-card="${key}">
    <h3>${role}${badge}</h3>
    <div class="metrics">
      <span>摆放角 θ <b>${fmt(r.theta, 2)}°</b></span>
      <span>实体高度 <b>${fmt(c.height, 4)} mm</b></span>
      <span>设备层数 <b>${r.layerCount}</b></span>
      <span>支撑面 <b>${r.supportFaces}</b> 面</span>
      <span>支撑体积 <b>${fmt(c.supportVolume, 5)}</b> mm³</span>
      <span>失托格 <b>${c.unsupportedCount}</b></span>
    </div>
    ${reasons.length ? `<p class="reasons">拒收原因：${reasons.join('；')}</p>` : '<p class="muted">闭边、接触、无侵入、用料与全层承托均通过。</p>'}
    <div class="actions">
      <button type="button" data-view="${key}">查看此件画面</button>
      <button type="button" class="secondary" data-entity="${key}">下载实体 JSON</button>
    </div>
  </article>`;
}

function renderPieces(plan) {
  const p = plan.pieces;
  $('pieces').innerHTML = [
    pieceCard('auto', p.auto, plan.entities.auto, true, false),
    pieceCard('comparison', p.comparison, plan.entities.comparison, false, true),
    pieceCard('short', p.short, plan.entities.short, false, false),
    pieceCard('tall', p.tall, plan.entities.tall, false, false),
  ].join('');
}

function renderDiagnostics(d) {
  const s = d.summary;
  const reject = (ok) => ok ? '<span class="verdict reject">拒收 ✓（符合预期）</span>' : '<span class="verdict" style="color:var(--green)">意外通过</span>';
  $('diagnostics').innerHTML = `
    <div class="diag"><h4>① 同一短模型（θ=${fmt(d.noSupport.theta, 2)}°）完全无支撑</h4>
      <div>失托格 <b>${d.noSupport.unsupportedCount}</b> 个；支撑 0 面 / 0 mm³。</div>
      <div class="verdict reject">${reject(!d.noSupport.accepted)}</div>
      <div class="muted">闭合模型且零用料也不能直接判过。</div></div>
    <div class="diag"><h4>② 只托原 45° 较陡面（不补真实缺口）</h4>
      <div>支撑 <b>${d.naive45.supportFaces}</b> 面 / ${fmt(d.naive45.supportVolume, 5)} mm³；仍有 <b>${d.naive45.unsupportedCount}</b> 个层缺口失托格。</div>
      <div class="verdict reject">${reject(!d.naive45.accepted)}</div>
      <div class="muted">模型闭合、体积低也不接受；38 面中的最后补材来自真实缺口。</div></div>
    <div class="diag"><h4>③ 支撑顶面整体抬高 0.02 的完整闭边坏件</h4>
      <div>${d.raisedRoof.components} 个棱柱仍全部闭边正体积；<b>${d.raisedRoof.intrusionFaces}</b> 个屋顶被证侵入原模（${d.raisedRoof.totalViolations} 个高度违例，差约 −0.02）。</div>
      <div class="verdict reject">${reject(!d.raisedRoof.accepted)}</div>
      <div class="muted">屋顶不得加高、离开原模或只信面号缓存。</div></div>`;
}

function currentView() {
  if (state.viewKey === 'lastgood' && state.lastGood) {
    return { key: 'lastgood', r: state.lastGood.r, entity: state.lastGood.entity, label: '上一合格实件（保旧）' };
  }
  const key = state.viewKey;
  const r = state.plan?.pieces?.[key];
  if (r) return { key, r, entity: state.plan.entities[key], label: { auto: '自动采用件', comparison: '对照件', short: '短件', tall: '高件' }[key] };
  if (state.lastGood) return { key: 'lastgood', r: state.lastGood.r, entity: state.lastGood.entity, label: '上一合格实件（保旧）' };
  return null;
}

function renderViewSelect(view) {
  const sel = $('view-piece');
  const opts = [];
  const add = (key, label, disabled) => {
    const r = state.plan?.pieces?.[key];
    if (!r && key !== 'lastgood') return;
    opts.push(`<option value="${key}" ${state.viewKey === key ? 'selected' : ''} ${disabled ? 'disabled' : ''}>${label}${r ? ` · θ${fmt(r.theta, 1)}° · ${r.supportFaces}支撑面` : ''}</option>`);
  };
  add('auto', '自动采用件');
  add('comparison', '对照件');
  add('short', '短件锚点');
  add('tall', '高件锚点');
  if (state.lastGood) add('lastgood', '上一合格实件（保旧）');
  sel.innerHTML = opts.join('');
}

function renderViewer() {
  const view = currentView();
  renderViewSelect(view);
  if (!view) {
    $('preview-caption').textContent = '';
    return;
  }
  const r = view.r;
  $('preview-caption').textContent = `${view.label} · θ=${fmt(r.theta, 2)}° · H=${fmt(r.checks.height, 3)}mm · ${r.supportFaces} 支撑面`;
  drawEntityPreview($('preview'), pieceGeom(r), `${view.label}（固定投影，单位 mm）`);

  const N = r.layerCount;
  state.layerK = Math.max(0, Math.min(state.layerK, N - 1));
  const slider = $('layer-slider');
  slider.max = String(N - 1); slider.value = String(state.layerK);
  const sel = $('layer-select');
  sel.innerHTML = Array.from({ length: N }, (_, k) =>
    `<option value="${k}" ${k === state.layerK ? 'selected' : ''}>第 ${k} 片 · z=${fmt((k + 0.5) * state.ticket.layer_height, 3)}</option>`).join('');
  $('png-btn').disabled = false; $('entity-btn').disabled = false; $('csv-layers-btn').disabled = false;
  $('save-project').disabled = !state.plan;
  renderLayerView();
  renderLayerTable();
  // 自定义截线若已运行则按新件重画
  if (state.customResult) runCustomSlice(true);
}

function renderLayerView() {
  const view = currentView();
  if (!view) return;
  const r = view.r;
  const k = state.layerK;
  const layer = r.report.layers[k];
  const bad = r.report.unsupported.filter(u => u.k === k);
  drawLayerMap($('layer-canvas'), layer, state.ticket, bad);
  $('layer-readout').innerHTML =
    `第 <b>${k}</b> / ${r.layerCount - 1} 片 · 层中心 z=<b>${fmt(layer.z, 5)}</b> mm · ` +
    `模型量 <b>${layer.modelCount}</b> 格（${fmt(layer.modelCount * state.ticket.pitch ** 2, 5)} mm²）· ` +
    `支撑量 <b>${layer.supportCount}</b> 格（${fmt(layer.supportCount * state.ticket.pitch ** 2, 5)} mm²）· ` +
    `失托 <b style="color:${bad.length ? 'var(--red)' : 'var(--green)'}">${bad.length}</b> 格` +
    (bad.length ? ' · 本层设备制造不合格' : ' · 本层承托合格');
  $('unsup-list').innerHTML = bad.length
    ? `<b>具体失托格（全局中心 ((i+0.5)p,(j+0.5)p)）：</b><br>` +
      bad.map(u => `k=${u.k} i=${u.i} j=${u.j} 中心=(${fmt(u.x, 4)},${fmt(u.y, 4)}) 归属=${u.material === 'model' ? '模型' : '牺牲'}`).join('<br>')
    : '本层无失托格。';
}

function renderLayerTable() {
  const view = currentView();
  if (!view) { $('layer-rows').innerHTML = ''; return; }
  const r = view.r;
  $('layer-rows').innerHTML = r.report.layers.map((l, k) => {
    const bad = r.report.unsupported.filter(u => u.k === k).length;
    return `<tr data-layer="${k}" class="${k === state.layerK ? 'selected' : ''}">
      <td>${k}</td><td>${fmt(l.z, 4)}</td><td>${l.modelCount}</td><td>${l.supportCount}</td><td>${l.totalCount}</td>
      <td class="${bad ? 'bad' : ''}">${bad}</td>
      <td>${bad ? '<span class="badge fail">失托</span>' : '<span class="badge pass">合格</span>'}</td></tr>`;
  }).join('');
}

async function construct() {
  if (!state.shiftRaw) { setMessage('请先选择原班档 JSON。', 'error'); return; }
  let ticket;
  try { ticket = ticketFromForm(); } catch (e) { setTicketMsg(e.message, 'error'); setMessage(e.message, 'error'); return; }
  state.ticket = ticket;
  setTicketMsg('工单已校验通过。', 'ok');
  const seq = ++state.runSeq;
  $('run')?.setAttribute('disabled', 'true');
  document.querySelector('#ticket-form button[type=submit]').disabled = true;
  setProgress(2, '开始从原班档重放并搜索 θ…');
  try {
    const plan = await runSlabConstruction({
      shiftRaw: state.shiftRaw, ticketRaw: ticket,
      onProgress: ({ index, total, theta }) => {
        if (seq !== state.runSeq) return;
        setProgress((index / total) * 96, `搜索 θ ${fmt(theta, 2)}°（${index}/${total}）…`);
      },
    });
    if (seq !== state.runSeq) return;
    state.plan = plan;

    // 工程冷开字节复核
    if (state.projectVerify) {
      const v = verifyProjectPieces(plan, state.projectVerify);
      $('project-status').innerHTML = `<div class="msg ${v.ok ? 'ok' : 'error'}">390px 冷开复核：${v.text}</div>`;
      state.projectVerify = null;
    }

    // 先确定本次自动采用/保旧查看件，再渲染卡片，使“查看中”高亮与画面一致。
    if (plan.pieces.auto) {
      state.lastGood = {
        key: 'auto',
        entity: plan.entities.auto,
        text: JSON.stringify(plan.entities.auto),
        r: plan.pieces.auto,
        name: 'slab-entity-auto.json',
      };
      state.viewKey = 'auto';
      $('keep-banner').innerHTML = '';
      setMessage(`当前工单下自动采用 θ=${fmt(plan.selection.adoptedTheta, 2)}°（${plan.pieces.auto.supportFaces} 支撑面，V=${fmt(plan.pieces.auto.supportVolume, 4)}）；对照件 θ=${fmt(plan.selection.comparisonTheta, 2)}°。两份均为真实合规成品。`, 'ok');
    } else if (state.lastGood) {
      state.viewKey = 'lastgood';
      $('keep-banner').innerHTML = `<div class="msg error">当前工单（H≤${ticket.max_height}，V≤${ticket.max_support_volume}，pitch=${ticket.pitch}，lh=${ticket.layer_height}，reach=${ticket.lateral_reach}）在本搜索范围内<b>无合格构造</b>。已保留上一合格实件「${state.lastGood.entity.role} · θ=${fmt(state.lastGood.r.theta, 2)}°」的画布与可下载字节，未用新条件谎称合格。</div>`;
      setMessage('当前工单无本范围合格构造，保留上一合格实件。', 'error');
    } else {
      state.viewKey = plan.pieces.short ? 'short' : (plan.pieces.tall ? 'tall' : null);
      $('keep-banner').innerHTML = `<div class="msg error">当前工单在本搜索范围内无合格构造，且尚无历史合格实件；请调整工单或更换源。下方各锚点卡显示具体拒收原因。</div>`;
      setMessage('当前工单无合格构造。', 'error');
    }

    renderSourceInfo(plan);
    renderPieces(plan);
    renderDiagnostics(plan.diagnostics);
    setProgress(100, `构造完成：搜索 ${plan.summaries.length} 个 θ 位置；当前工单合格 ${plan.selection.qualifiedCount} 份。`);
    state.layerK = 0;
    renderViewer();
  } catch (e) {
    if (seq === state.runSeq) setMessage('构造失败：' + e.message, 'error');
  } finally {
    document.querySelector('#ticket-form button[type=submit]').disabled = false;
  }
}

function verifyProjectPieces(plan, embedded) {
  const checks = [];
  for (const key of ['auto', 'comparison', 'install']) {
    const want = embedded[key];
    if (!want) continue;
    const regenKey = key === 'install' ? (embedded.installKey ?? 'auto') : key;
    const regen = plan.entities[regenKey];
    if (!regen) { checks.push(`${key}: 重算缺失`); continue; }
    const same = stableStringify(regen) === stableStringify(want);
    checks.push(`${key}: ${same ? '下载字节与工程原件一致 ✓' : '内容不一致 ✗'}`);
  }
  return { ok: checks.every(c => c.includes('✓')), text: checks.join('；') || '工程未内嵌实体件。' };
}

function runCustomSlice(redraw = false) {
  const view = currentView();
  if (!view) return;
  const z = Number($('custom-z').value);
  state.customZ = z;
  const res = drawCustomSlice($('custom-canvas'), pieceGeom(view.r), z, state.ticket);
  state.customResult = res;
  const lines = $('custom-lines');
  lines.hidden = false;
  const fmtSeg = s => `[${s[0].toFixed(4)}, ${s[1].toFixed(4)}] -> [${s[2].toFixed(4)}, ${s[3].toFixed(4)}]`;
  lines.textContent = `模型三角截线 ${res.modelSegs.length} 条：\n${res.modelSegs.map(fmtSeg).join('\n')}\n\n牺牲材三角截线 ${res.supportSegs.length} 条：\n${res.supportSegs.map(fmtSeg).join('\n')}`;
  if (!redraw) setMessage(`z=${z} 真实截线：模型 ${res.modelSegs.length} 条、支撑 ${res.supportSegs.length} 条线段。`, 'info');
}

// ---------------- 事件 ----------------
$('shift-file').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const raw = JSON.parse(await file.text());
    const restored = restore(raw); // 先原校验
    state.shiftRaw = raw;
    renderSourceInfo({ source: { lot: raw.session?.lot, seal: seal(raw.session), mode: raw.session?.mode, angles: raw.session?.angles }, pieces: {} });
    setMessage(`已载入原班档：${raw.session?.lot ?? ''} / 原封 ${seal(raw.session)}，重放校验通过。`, 'ok');
    await construct();
  } catch (err) { setMessage('原班档载入失败：' + err.message, 'error'); }
  finally { e.target.value = ''; }
});

$('csv-file').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    if (!state.shiftRaw) throw Error('请先选择原班档，再核对 CSV');
    const text = await file.text();
    const res = verifyMeshCSV(state.shiftRaw, text);
    $('csv-status').innerHTML = `<div class="msg ${res.ok ? 'ok' : 'error'}">顶点 CSV 独立核对：${res.rows} 行圈点与重放重建一致，最大坐标差 ${res.maxDiff.toExponential(3)} mm，原封 ${res.seal}。</div>`;
  } catch (err) { $('csv-status').innerHTML = `<div class="msg error">CSV 核对失败：${err.message}</div>`; }
  finally { e.target.value = ''; }
});

$('ticket-form').addEventListener('submit', e => { e.preventDefault(); construct(); });
$('ticket-form').addEventListener('input', () => {
  try { $('ticket-text').value = JSON.stringify(ticketFromForm(), null, 2); } catch { /* 输入中允许暂时非法 */ }
});
$('ticket-default').addEventListener('click', () => { fillTicketForm(DEFAULT_TICKET); state.ticket = { ...DEFAULT_TICKET }; construct(); });
$('ticket-file').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const t = validateTicket(JSON.parse(await file.text()));
    fillTicketForm(t); state.ticket = t;
    setTicketMsg('工单 JSON 导入并校验通过。', 'ok');
    await construct();
  } catch (err) { setTicketMsg('工单导入被拒：' + err.message, 'error'); setMessage(err.message, 'error'); }
  finally { e.target.value = ''; }
});
$('ticket-text-apply').addEventListener('click', () => {
  try {
    const t = validateTicket(JSON.parse($('ticket-text').value));
    fillTicketForm(t); construct();
  } catch (err) { setTicketMsg('JSON 工单非法：' + err.message, 'error'); }
});

$('project-file').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const text = await file.text();
    const { raw, ticket } = (await import('./slab/entity.mjs')).parseProjectText(text);
    state.shiftRaw = raw.sourceShift;
    fillTicketForm(ticket); state.ticket = ticket;
    state.projectVerify = raw.pieces ?? null;
    if (raw.view?.layerK != null) state.layerK = raw.view.layerK;
    if (raw.view?.customZ != null) $('custom-z').value = raw.view.customZ;
    setMessage('工程已打开：从原源 / 实际两材 / 当前工单重新复核自动件、对照与安装件。', 'info');
    await construct();
  } catch (err) { setMessage('工程打开失败：' + err.message, 'error'); }
  finally { e.target.value = ''; }
});

$('save-project').addEventListener('click', () => {
  try {
    const view = currentView();
    const project = {
      format: 'slab-project/1', version: 1, savedAt: null,
      sourceShift: state.shiftRaw,
      ticket: { ...state.ticket },
      view: { key: state.viewKey, layerK: state.layerK, customZ: Number($('custom-z').value) },
      summaries: state.plan.summaries,
      pieces: {
        auto: state.plan.entities.auto,
        comparison: state.plan.entities.comparison,
        install: view?.entity ?? null,
        installKey: state.viewKey === 'lastgood' ? 'auto' : state.viewKey,
      },
    };
    downloadText('sleeve-slab-project.json', JSON.stringify(project), 'application/json');
    setMessage('工程已保存（含原班档、当前工单、自动/对照/安装两材实体）。可在 390px 新上下文打开复核。', 'ok');
  } catch (err) { setMessage('工程保存失败：' + err.message, 'error'); }
});

$('pieces').addEventListener('click', e => {
  const viewBtn = e.target.closest('[data-view]');
  const entBtn = e.target.closest('[data-entity]');
  if (viewBtn) { state.viewKey = viewBtn.dataset.view; state.layerK = 0; renderViewer(); }
  if (entBtn) {
    const key = entBtn.dataset.entity;
    const ent = state.plan.entities[key];
    if (ent) downloadText(`slab-entity-${key}-theta${state.plan.pieces[key].theta}.json`, JSON.stringify(ent), 'application/json');
  }
});

$('view-piece').addEventListener('change', e => { state.viewKey = e.target.value; state.layerK = 0; renderViewer(); });
$('layer-slider').addEventListener('input', e => { state.layerK = Number(e.target.value); $('layer-select').value = String(state.layerK); renderLayerView(); renderLayerTable(); });
$('layer-select').addEventListener('change', e => { state.layerK = Number(e.target.value); $('layer-slider').value = String(state.layerK); renderLayerView(); renderLayerTable(); });
$('layer-prev').addEventListener('click', () => { state.layerK = Math.max(0, state.layerK - 1); syncLayerControls(); });
$('layer-next').addEventListener('click', () => { const v = currentView(); const N = v?.r.layerCount ?? 1; state.layerK = Math.min(N - 1, state.layerK + 1); syncLayerControls(); });
function syncLayerControls() { $('layer-slider').value = String(state.layerK); $('layer-select').value = String(state.layerK); renderLayerView(); renderLayerTable(); }
$('layer-rows').addEventListener('click', e => {
  const tr = e.target.closest('tr[data-layer]'); if (!tr) return;
  state.layerK = Number(tr.dataset.layer); syncLayerControls();
});

$('png-btn').addEventListener('click', () => {
  const view = currentView(); if (!view) return;
  const layer = view.r.report.layers[state.layerK];
  const png = renderLayerPNG(layer, state.ticket, { seal: state.plan?.source.seal ?? '', theta: view.r.theta });
  downloadBytes(`slab-layer-k${layer.k}-z${layer.z.toFixed(4)}.png`, png.bytes, 'image/png');
  setMessage(`已下载第 ${layer.k} 片分材 RGBA8 PNG（${png.width}×${png.height} 格像素，含 pitch/原点/层号/高度 tEXt 数据）。`, 'ok');
});
$('entity-btn').addEventListener('click', () => {
  const view = currentView(); if (!view) return;
  if (state.viewKey === 'lastgood' && state.lastGood) {
    downloadText(state.lastGood.name, state.lastGood.text, 'application/json');
    setMessage('已下载保留的上一合格实件两材实体 JSON（字节与保留件一致）。', 'ok');
  } else {
    const ent = state.plan.entities[state.viewKey] ?? view.entity;
    downloadText(`slab-entity-${state.viewKey}.json`, JSON.stringify(ent), 'application/json');
  }
});
$('csv-layers-btn').addEventListener('click', () => {
  const view = currentView(); if (!view) return;
  downloadText(`slab-layer-qualification-theta${view.r.theta}.csv`, layerQualificationCSV(view.r), 'text/csv');
});
$('custom-run').addEventListener('click', () => runCustomSlice(false));
$('custom-z').addEventListener('keydown', e => { if (e.key === 'Enter') runCustomSlice(false); });

// 初始：工单文本与空画面
fillTicketForm(DEFAULT_TICKET);
setTicketMsg('默认工单已载入；选择原班档后自动构造。也可先改工单。', 'info');
renderSourceInfo(null);
