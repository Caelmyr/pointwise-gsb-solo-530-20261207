// 390px continuation page: opens a sleeve-hybrid-continue-v1 archive and
// performs the remaining claimed segments one at a time, then exports the
// real 12-ring data. Locks and already-done segments cannot be changed here.
import {bones} from './stock.mjs';
import {hybridMesh} from './hybrid.mjs';
import {segmentsDone, poseSeal, methodSeal, repairComplete} from './repair.mjs';
import {createRepairStore} from './hybridStore.mjs';
import {continuationSnapshot, hybridRingCSV, hybridSegmentCSV} from './hybridArchive.mjs';

const $ = id => document.getElementById(id);
const fmt = x => Number(x).toFixed(8);
const download = (name, data, mime) => {
  const blob = new Blob([data], {type: mime});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 7000);
};
const store = createRepairStore(() => 'SR-UNOPENED');
let loaded = false;
const act = change => {
  try { change(); $('message').textContent = ''; render(); }
  catch (error) { $('message').textContent = error.message; }
};

function render() {
  if (!loaded) return;
  const s = store.session;
  const done = segmentsDone(s);
  $('status').textContent = `原姿封 ${poseSeal(s)} · 五骨实角 ${s.angles.join(' / ')}° · 符号 ${s.signs.map(v => v > 0 ? '+' : '−').join(' ')}`;
  $('bones').innerHTML = bones.map((b, i) =>
    `<div class="locked"><small>${b}</small><span>${s.angles[i]}°</span></div>`).join('');
  $('claim').textContent = `领取工单 ${s.claimed} · 已实做 ${done}/4 段 · 实付 ${s.spent} 币`;
  $('progress').textContent = done === 4
    ? `四段实做齐 · 工法封 ${methodSeal(s)} · 可导真实圈数据`
    : `下一段将按领取工法实做：${s.claimed[done]}（${bones[done]}-${bones[done + 1]}）`;
  $('do').disabled = done === 4;
  $('ringcsv').disabled = done !== 4;
  $('segcsv').disabled = done === 0;
  $('save').disabled = done < 1;
  $('segments').innerHTML = s.segmentLedger.map(e =>
    `<tr><td>${e.span + 1}</td><td>${e.link}</td><td>${e.mode}</td><td>${e.fee}</td><td>${e.total}</td></tr>`).join('');
  $('rings').innerHTML = done === 4
    ? hybridMesh(s.angles, s.signs, s.modes).map(r =>
      `<tr><td>${r.link}</td><td>${r.mode}</td><td>${r.weight}</td><td>${r.z}</td><td>${fmt(r.radius)}</td></tr>`).join('')
    : `<tr><td colspan="5">实做满四段后显示 12 个真圈。</td></tr>`;
}

$('open').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text());
    act(() => {
      if (raw.format !== 'sleeve-hybrid-continue-v1') throw Error('这不是混合修复续做原档');
      store.open(raw);
      const s = store.session;
      if (!repairComplete(s) || !s.claimed || segmentsDone(s) < 1 || s.modes[0] !== 'L')
        throw Error('续做原档缺少已锁原姿、领取标识或实首段 L');
      loaded = true;
    });
  } catch (error) { $('message').textContent = error.message; }
  finally { e.target.value = ''; }
};
$('do').onclick = () => act(() => store.doSegment());
$('ringcsv').onclick = () => download('hybrid-12-rings.csv', hybridRingCSV(store.session), 'text/csv');
$('segcsv').onclick = () => download('hybrid-segments.csv', hybridSegmentCSV(store.session), 'text/csv');
$('save').onclick = () => act(() => {
  download('hybrid-continue.json', JSON.stringify(continuationSnapshot(store.session, store.limits), null, 2), 'application/json');
});
