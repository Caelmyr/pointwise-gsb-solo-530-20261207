// 独立两文件接件页控制器：全新页面、无生产端状态；只选 PNG+JSON，独立复算收/拒。
import { decodePngFile, receiveMaterialDocument } from './receive-material.mjs';
import { paintUvReview, paintNormalThumb, paintPlaceholder, lightVector, metricsTableHtml } from './uv-preview.mjs';

const $ = id => document.getElementById(id);
const state = { pngFile: null, jsonDoc: null, png: null, last: null, accepted: null };

function lines() {
  return {
    pixelCap: Number($('rv-pixels').value) || 256,
    angleLimit: Number($('rv-angle').value) || 1.4,
  };
}
function syncLightLabels() {
  $('rv-az-v').textContent = `${$('rv-az').value}°`;
  $('rv-el-v').textContent = `${$('rv-el').value}°`;
}

async function loadPng(file) {
  if (!file) return;
  state.pngFile = file;
  state.png = await decodePngFile(file);
  $('rv-png-name').textContent = `${file.name} · ${state.png.width}×${state.png.height}`;
  paintNormalThumb($('rv-normal'), state.png.rgba, state.png.width, state.png.height);
  maybeRun();
}
async function loadJson(file) {
  if (!file) return;
  state.jsonDoc = JSON.parse(await file.text());
  $('rv-json-name').textContent = `${file.name} · format ${state.jsonDoc.format ?? '?'}`;
  $('rv-tamper').disabled = false;
  maybeRun();
}

function maybeRun() {
  if (state.png && state.jsonDoc) runAttempt();
}

function renderMetrics(res) {
  const box = $('rv-metrics');
  if (!res?.ev) { box.dataset.ready = '0'; box.innerHTML = '<p class="nc-empty">复算结果将显示在这里。</p>'; return; }
  box.dataset.ready = '1';
  box.innerHTML = metricsTableHtml(res.ev, res.focus ?? state.jsonDoc?.focus ?? 1, res.lines.angleLimit);
}

function renderAccepted() {
  const a = state.accepted;
  if (!a) { paintPlaceholder($('rv-preview'), '接收合格件后显示换光审样'); return; }
  paintUvReview($('rv-preview'), {
    src: a.res.src, doc: a.doc, rgba: a.png.rgba,
    light: lightVector(Number($('rv-az').value), Number($('rv-el').value)), overlay: true,
  });
  paintNormalThumb($('rv-normal'), a.png.rgba, a.png.width, a.png.height);
  $('rv-png-info').innerHTML = `已接收：${a.doc.pngFile ?? 'normal.png'}<br>原封 ${a.res.seal}<br>重点 ${['上段', '中段', '下段'][a.res.focus] ?? a.res.focus} · 全局最大 ${a.res.ev.maxAngle.toFixed(3)}°`;
  $('rv-keep').textContent = `保留上一合格件：${['上段', '中段', '下段'][a.res.focus] ?? a.res.focus}稿（${a.res.seal}）。新来件被拒时本画面与指标不被覆盖。`;
}

function runAttempt() {
  const ls = lines();
  let res;
  try {
    res = receiveMaterialDocument(state.jsonDoc, state.png, ls);
  } catch (e) {
    res = { ok: false, reasons: [`复算异常：${e.message}`], ev: null, focus: state.jsonDoc?.focus ?? 1, lines: ls };
  }
  state.last = res;
  const verdict = $('rv-verdict');
  verdict.dataset.state = res.ok ? 'accept' : 'reject';
  verdict.className = 'rv-verdict ' + (res.ok ? 'rv-accept' : 'rv-reject');
  verdict.textContent = res.ok
    ? `收：来源/低模位置核对一致，实际 PNG+UV 重算 96 探针全部守线（全局最大 ${res.ev.maxAngle.toFixed(3)}° ≤ ${ls.angleLimit}°）`
    : `拒：${res.reasons.length ? res.reasons[0] : '不满足接收条件'}`;
  $('rv-reasons').innerHTML = res.reasons.map(r => `<li>${r}</li>`).join('');
  renderMetrics(res);
  if (res.ok) {
    state.accepted = { doc: state.jsonDoc, png: state.png, res };
    renderAccepted();
  } else {
    // 拒收：保留上一合格件画面；若此前没有合格件则显示占位。
    if (state.accepted) renderAccepted();
    else paintPlaceholder($('rv-preview'), '尚无合格件画面');
    $('rv-keep').textContent = state.accepted
      ? `本次来件拒收，仍保留上一合格件（${['上段', '中段', '下段'][state.accepted.res.focus]}稿）的画面。`
      : '本次来件拒收，且尚无历史合格件。';
  }
  window.__rvLast = res;
}

function runTamperSelfCheck() {
  const out = $('rv-tamper-result');
  if (!state.png || !state.jsonDoc) { out.textContent = '请先载入 PNG 与 JSON。'; return; }
  try {
    const tampered = structuredClone(state.jsonDoc);
    tampered.construction = tampered.construction ?? {};
    tampered.construction.selfReport = { ...(tampered.construction.selfReport ?? {}), qualified: true, passed: true };
    // 决定性 UV 篡改：移动当前重点段第一个面的一个角点（仍在 [0,1] 内），
    // 使 UV 布局重叠/采样错位；PNG 保持正确不变，来件仍自报 passed。
    const ff = (Number.isInteger(tampered.focus) ? tampered.focus : 1) * 16;
    tampered.uv[ff][0][0] = (Number(tampered.uv[ff][0][0]) + 0.35) % 1;
    const res = receiveMaterialDocument(tampered, state.png, lines());
    out.className = 'rv-tamper ' + (res.ok ? 'rv-tamper-bad' : 'rv-tamper-ok');
    out.innerHTML = res.ok
      ? '⚠ 篡改 UV 且自报 passed 的来件竟被接收——资格路径失效！'
      : `✓ 篡改件被独立拒收（自报 passed 被忽略）：${res.reasons.slice(0, 3).join('；')}`;
    window.__rvTamper = res;
  } catch (e) {
    out.className = 'rv-tamper rv-tamper-ok';
    out.textContent = `✓ 篡改自检抛错并拒绝：${e.message}`;
  }
}

/* ---------------- 事件 ---------------- */
$('rv-png').addEventListener('change', e => loadPng(e.target.files[0]));
$('rv-json').addEventListener('change', e => loadJson(e.target.files[0]));
for (const id of ['rv-pixels', 'rv-angle']) $(id).addEventListener('change', maybeRun);
$('rv-az').addEventListener('input', () => { syncLightLabels(); if (state.accepted) renderAccepted(); });
$('rv-el').addEventListener('input', () => { syncLightLabels(); if (state.accepted) renderAccepted(); });
$('rv-tamper').addEventListener('click', runTamperSelfCheck);
$('rv-lightpng').addEventListener('click', () => {
  const canvas = $('rv-preview');
  canvas.toBlob(blob => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `rv-light-review-az${$('rv-az').value}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 7000);
  }, 'image/png');
});

// 拖放两件
const drop = $('rv-drop');
for (const ev of ['dragenter', 'dragover']) drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('drag'); });
for (const ev of ['dragleave', 'drop']) drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('drag'); });
drop.addEventListener('drop', async e => {
  e.preventDefault();
  const files = [...(e.dataTransfer?.files ?? [])];
  for (const f of files) {
    if (f.type === 'image/png' || /\.png$/i.test(f.name)) await loadPng(f);
    else if (/\.json$/i.test(f.name)) await loadJson(f);
  }
});

syncLightLabels();
paintPlaceholder($('rv-preview'));
paintNormalThumb($('rv-normal'), new Uint8Array(7 * 34 * 4), 7, 34);
window.__rv = { state, runAttempt, runTamperSelfCheck };
