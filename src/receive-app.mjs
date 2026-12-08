// 独立收件核验页：只以来件实体三角 + 本次工单重放/重核/重切。
import { auditEntity } from './slab/entity.mjs';
import { validateTicket } from './slab/ticket.mjs';
import { renderLayerPNG } from './slab/png.mjs';
import { drawEntityPreview, drawLayerMap } from './slab/draw.mjs';
import { downloadBytes, downloadText, entityGeom, fmt } from './slab/ui.mjs';

const $ = id => document.getElementById(id);
const state = { entityFile: null, ticketFile: null, entity: null, ticket: null, audit: null, layerK: 0 };

function msg(text, kind = 'info') {
  const el = $('audit-message');
  el.className = `msg ${kind}`;
  el.textContent = text;
}

$('entity-file').addEventListener('change', e => {
  state.entityFile = e.target.files[0] ?? null;
  $('entity-name').textContent = state.entityFile ? state.entityFile.name : '未选择';
  $('audit-run').disabled = !state.entityFile;
  if (state.entityFile && state.ticketFile) runAudit();
});
$('ticket-file').addEventListener('change', e => {
  state.ticketFile = e.target.files[0] ?? null;
  $('ticket-name').textContent = state.ticketFile ? state.ticketFile.name : '未选择';
  if (state.entityFile && state.ticketFile) runAudit();
});
$('audit-run').addEventListener('click', runAudit);
$('audit-report-dl').addEventListener('click', () => {
  if (state.audit) downloadText('slab-audit-report.json', JSON.stringify(state.audit), 'application/json');
});

async function readJson(file) {
  return JSON.parse(await file.text());
}

async function runAudit() {
  if (!state.entityFile) { msg('请先选择两材实体 JSON。', 'error'); return; }
  msg('正在从源班档重放、重核支撑并从实际来件三角重切全部层…', 'info');
  $('audit-run').disabled = true;
  await new Promise(r => setTimeout(r, 30));
  try {
    const entity = await readJson(state.entityFile);
    let ticketRaw = null;
    if (state.ticketFile) {
      ticketRaw = await readJson(state.ticketFile);
      validateTicket(ticketRaw); // 先明确拒绝非法工单
    } else {
      ticketRaw = entity.ticket;
    }
    const ticket = validateTicket(ticketRaw);
    const audit = auditEntity(entity, ticket);
    state.entity = entity; state.ticket = ticket; state.audit = audit; state.layerK = 0;
    renderVerdict(audit, ticket, !!state.ticketFile);
    renderViewer();
    $('audit-report-dl').disabled = false;
    msg(audit.ok ? '独立复核通过：来件在本次工单下为真实合格两材成品。' : '独立复核拒收：见下列具体错误。', audit.ok ? 'ok' : 'error');
  } catch (e) {
    state.audit = null;
    $('verdict').innerHTML = `<div class="verdict-box fail">复核无法完成 / 拒收：${e.message}</div>`;
    $('audit-checks').innerHTML = '';
    $('viewer-section').hidden = true;
    msg('文件或工单非法：' + e.message, 'error');
  } finally {
    $('audit-run').disabled = false;
  }
}

function checkRow(ok, label, detail = '') {
  return `<div class="audit-check"><span class="audit-icon ${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✕'}</span><span><b>${label}</b>${detail ? ` <span class="muted">${detail}</span>` : ''}</span></div>`;
}

function renderVerdict(audit, ticket, ticketFromFile) {
  const v = $('verdict');
  v.innerHTML = `<div class="verdict-box ${audit.ok ? 'pass' : 'fail'}">${audit.ok ? '✓ 独立复核合格' : '✕ 独立复核拒收'}</div>`;
  const c = audit.checks ?? {};
  $('audit-checks').innerHTML = [
    checkRow(!!audit.angles, '源班档经原校验与实锁重放', audit.angles ? `骨角 ${audit.angles.join('/')} · 原封 ${audit.seal ?? '—'}` : (audit.errors[0] ?? '')),
    checkRow(c.structuralOk !== false, '原模 98/192 闭边、正体积；支撑逐件闭边/接触/无侵入/用料/投影互斥', `支撑 ${audit.report ? '' : ''}${state.entity?.support?.faceCount ?? 0} 面 · 重算用料 ${fmt(audit.supportVolume ?? 0, 5)} mm³`),
    checkRow(c.heightOk !== false, `床高资格 H=${fmt(audit.height ?? 0, 4)} ≤ ${ticket.max_height}`),
    checkRow(c.volumeOk !== false, `牺牲料资格 V=${fmt(audit.supportVolume ?? 0, 5)} ≤ ${ticket.max_support_volume}`),
    checkRow(c.layersOk !== false, `全 ${audit.layerCount ?? '?'} 层重切格与横向承托`, audit.report ? `失托格 ${audit.report.unsupported.length}` : ''),
    checkRow(true, '资格工单来源', ticketFromFile ? '本次选择的设备单文件（覆盖来件旧工单）' : '未选择工单文件，使用实体内嵌工单（请注意按当前工单复核）'),
    ...audit.errors.map(e => checkRow(false, '错误：' + e)),
    ...audit.issues.map(i => checkRow(true, '提示：' + i)),
  ].join('');
}

function currentLayer() {
  return state.audit?.reportFull?.layers?.[state.layerK] ?? null;
}

function renderViewer() {
  $('viewer-section').hidden = false;
  drawEntityPreview($('r-preview'), entityGeom(state.entity), `来件 ${state.entity.format} · θ=${state.entity.placement?.theta ?? '?'}°（独立重绘）`);
  const N = state.audit.reportFull.layers.length;
  const slider = $('r-layer-slider'); slider.max = String(N - 1); slider.value = String(state.layerK);
  const sel = $('r-layer-select');
  sel.innerHTML = state.audit.reportFull.layers.map((l, k) => `<option value="${k}" ${k === state.layerK ? 'selected' : ''}>第 ${k} 片 · z=${fmt(l.z, 3)}</option>`).join('');
  renderLayer();
  $('r-layer-rows').innerHTML = state.audit.reportFull.layers.map((l, k) => {
    const bad = state.audit.reportFull.unsupported.filter(u => u.k === k).length;
    return `<tr data-rlayer="${k}" class="${k === state.layerK ? 'selected' : ''}">
      <td>${k}</td><td>${fmt(l.z, 4)}</td><td>${l.modelCount}</td><td>${l.supportCount}</td>
      <td class="${bad ? 'bad' : ''}">${bad}</td><td>${bad ? '<span class="badge fail">失托</span>' : '<span class="badge pass">合格</span>'}</td></tr>`;
  }).join('');
}

function renderLayer() {
  const layer = currentLayer();
  if (!layer) return;
  const bad = state.audit.reportFull.unsupported.filter(u => u.k === state.layerK);
  drawLayerMap($('r-layer-canvas'), layer, state.ticket, bad);
  $('r-layer-readout').innerHTML =
    `第 <b>${layer.k}</b> 片 · z=<b>${fmt(layer.z, 5)}</b> · 模型 ${layer.modelCells.length} 格 · 支撑 ${layer.supportCells.length} 格 · 失托 <b style="color:${bad.length ? 'var(--red)' : 'var(--green)'}">${bad.length}</b> 格`;
  $('r-unsup').innerHTML = bad.length
    ? bad.map(u => `k=${u.k} i=${u.i} j=${u.j} (${fmt(u.x, 4)},${fmt(u.y, 4)}) ${u.material === 'model' ? '模型' : '牺牲'}`).join('<br>')
    : '本层无失托格。';
}

$('r-layer-slider').addEventListener('input', e => { state.layerK = Number(e.target.value); $('r-layer-select').value = String(state.layerK); renderLayer(); markRows(); });
$('r-layer-select').addEventListener('change', e => { state.layerK = Number(e.target.value); $('r-layer-slider').value = String(state.layerK); renderLayer(); markRows(); });
$('r-layer-prev').addEventListener('click', () => { state.layerK = Math.max(0, state.layerK - 1); syncR(); });
$('r-layer-next').addEventListener('click', () => { state.layerK = Math.min(state.audit.reportFull.layers.length - 1, state.layerK + 1); syncR(); });
$('r-layer-rows').addEventListener('click', e => { const tr = e.target.closest('tr[data-rlayer]'); if (!tr) return; state.layerK = Number(tr.dataset.rlayer); syncR(); });
function syncR() { $('r-layer-slider').value = String(state.layerK); $('r-layer-select').value = String(state.layerK); renderLayer(); markRows(); }
function markRows() { document.querySelectorAll('#r-layer-rows tr').forEach((tr, k) => tr.classList.toggle('selected', k === state.layerK)); }

$('r-png-btn').addEventListener('click', () => {
  const layer = currentLayer(); if (!layer) return;
  const png = renderLayerPNG(layer, state.ticket, { seal: state.audit.seal ?? '', theta: state.entity.placement?.theta });
  downloadBytes(`receiver-layer-k${layer.k}.png`, png.bytes, 'image/png');
});
