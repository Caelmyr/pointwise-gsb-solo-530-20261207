// 390px gate continuation page: opens a sleeve-hybrid-gate-v1 archive and
// continues reading the remaining local rings. Foreign seals, changed local
// weights and changed raw vertices are refused by restoreGate/replayGate.
import {bones} from './stock.mjs';
import {repairThreshold} from './quat.mjs';
import {gateVerdict, hybridStations} from './gate.mjs';
import {createGateStore} from './hybridStore.mjs';
import {gateSnapshot, gateCSV} from './hybridArchive.mjs';

const $ = id => document.getElementById(id);
const fmt = x => Number(x).toFixed(8);
const download = (name, data, mime) => {
  const blob = new Blob([data], {type: mime});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 7000);
};
const gate = createGateStore();
let loaded = false;
const act = change => {
  try { change(); $('message').textContent = ''; render(); }
  catch (error) { $('message').textContent = error.message; }
};

function render() {
  if (!loaded) return;
  const r = gate.current();
  $('status').textContent = `原姿封 ${r.source} · 工法封 ${r.method} · 封件 ${r.code}`;
  $('receipts').innerHTML = gate.runs.map(v =>
    `<button data-gate="${v.station}" class="${v.station === gate.selected ? 'picked' : ''}">${hybridStations[v.station].serial} · ${v.station} · ${v.rows.length}/4</button>`).join('');
  $('read').disabled = !r || r.rows.length === 4;
  $('gatecsv').disabled = !r;
  $('save').disabled = !r;
  const verdict = gate.verdict();
  $('verdict').textContent =
    `台号 ${hybridStations[r.station].serial} · 判定 ${({accept: '收', reject: '退', pending: '待补'})[verdict.status]}`
    + (verdict.radius === null ? '' : ` · 实最小半径 ${fmt(verdict.radius)} · 硬线 ${repairThreshold}`);
  $('verdict').className = 'readout ' + (verdict.status === 'accept' ? 'ok' : verdict.status === 'reject' ? 'bad' : 'pend');
  $('readings').innerHTML = r.rows.map(row => {
    const obs = row.observed;
    return `<tr><td>${row.ordinal}</td><td>${bones[row.span]}-${bones[row.span + 1]}</td>`
      + `<td>${obs ? row.weight : '遮读'}</td><td>${obs ? obs.z : '—'}</td>`
      + `<td>${obs ? fmt(obs.radius) : '—'}</td></tr>`;
  }).join('');
}

$('open').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text());
    act(() => {
      if (raw.format !== 'sleeve-hybrid-gate-v1') throw Error('这不是混合修复接台原读档');
      gate.openGate(raw);
      loaded = true;
    });
  } catch (error) { $('message').textContent = error.message; }
  finally { e.target.value = ''; }
};
$('receipts').onclick = e => { if (e.target.dataset.gate) act(() => gate.select(e.target.dataset.gate)); };
$('read').onclick = () => act(() => gate.read());
$('gatecsv').onclick = () => download('hybrid-gate-receipt.csv', gateCSV(gate.session, gate.current()), 'text/csv');
$('save').onclick = () => act(() => {
  download('hybrid-gate-continue.json', JSON.stringify(gate.handoff(), null, 2), 'application/json');
});
