// Browser controller for the hybrid repair workbench section. It binds the
// framework-free state machine in hybridStore to the main page's DOM.
import {bones} from './stock.mjs';
import {repairAngles, repairSigns, inputQuaternions, repairThreshold} from './quat.mjs';
import {hybridMesh, hybridMinimum} from './hybrid.mjs';
import {segmentsDone, repairComplete} from './repair.mjs';
import {gateVerdict, hybridStations} from './gate.mjs';
import {createRepairStore, createGateStore} from './hybridStore.mjs';
import {hybridRingCSV, hybridLedgerCSV, hybridSegmentCSV, gateCSV} from './hybridArchive.mjs';

const $ = id => document.getElementById(id);
const fresh = () => `SR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
const fmt = x => Number(x).toFixed(8);
const download = (name, data, mime) => {
  const blob = new Blob([data], {type: mime});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 7000);
};

export function mountHybrid(flash) {
  const store = createRepairStore(fresh);
  const gate = createGateStore();

  const act = change => {
    try { change(); flash(''); render(); }
    catch (error) { flash(error.message); }
  };
  const session = () => store.session;

  function renderPose() {
    const s = session();
    const pos = s.angles.length;
    $('hr-pose').textContent = repairComplete(s)
      ? `五骨已实锁 · 原姿封 ${store.poseSealText()} · 实锁费 0 币 · 当前符号 ${store.signs().map(v => v > 0 ? '+' : '−').join(' ')}`
      : `已实际逐骨锁姿 ${pos}/5 · 下一骨 ${bones[pos]} 实角 ${repairAngles[pos] ?? '—'}° · 入档符号 ${repairSigns[pos] > 0 ? '+' : '−'}`;
    $('hr-bones').innerHTML = bones.map((b, i) =>
      `<div class="${i < pos ? 'locked' : ''}"><small>${b}</small><span>${i < pos ? s.angles[i] + '°' : '待锁'}</span></div>`).join('');
    $('hr-lock').disabled = repairComplete(s);
    $('hr-signs').innerHTML = bones.map((b, i) => {
      const lockedNow = i < pos;
      const sign = store.signs()[i];
      return `<button data-sign="${i}" ${lockedNow ? '' : 'disabled'} title="切换 ${b} 的等价输入符号">${b} : ${sign > 0 ? '+' : '−'}</button>`;
    }).join('');
  }

  function renderOffers() {
    const s = session();
    $('hr-max-cost').value = store.limits.cost;
    $('hr-min-radius').value = store.limits.radius;
    if (!repairComplete(s)) {
      $('hr-offer-status').textContent = '实锁五骨后列出当前能完成的工单。';
      $('hr-offers').innerHTML = '';
      return;
    }
    const data = store.offers();
    const done = segmentsDone(s);
    $('hr-offer-status').textContent =
      `硬限 费≤${data.cap.cost} 且 最小半径≥${data.cap.radius} · 符合 ${data.eligible.length} 份 · 非劣 ${data.pareto.length} 份 · 已实做 ${done}/4 段，硬限不改动已实锁姿与已实做段`;
    $('hr-offers').innerHTML = data.offers.map(o => {
      const ok = o.eligible && o.prefixOk;
      const pareto = data.pareto.includes(o);
      return `<tr class="${ok ? '' : 'denied'}"><td>${o.code}${pareto ? ' <b>非劣</b>' : ''}</td><td>${o.cost}</td><td>${fmt(o.radius)}</td>`
        + `<td>${o.eligible ? (o.prefixOk ? '可行' : '与已实做段冲突') : '超硬限'}</td>`
        + `<td>${o.remaining.length ? o.remaining.join('') : '已齐'}</td>`
        + `<td><button data-claim="${o.code}" ${ok ? '' : 'disabled'}>领取</button></td></tr>`;
    }).join('');
  }

  function renderWork() {
    const s = session();
    const done = segmentsDone(s);
    $('hr-claim').textContent = s.claimed
      ? `已领取工单 ${s.claimed}（领取≠实做）· 待实做 ${s.claimed.slice(done) || '已齐'}`
      : '尚未领取工单。';
    $('hr-do').disabled = !s.claimed || done === 4 || !repairComplete(s);
    $('hr-drop').disabled = !s.claimed;
    $('hr-continue').disabled = !repairComplete(s) || !s.claimed || done < 1;
    $('hr-ringcsv').disabled = done !== 4;
    $('hr-ledgercsv').disabled = !repairComplete(s);
    $('hr-segcsv').disabled = done === 0;
    $('hr-segment-status').textContent = done
      ? `已实做 ${done}/4 段 · 实付 ${s.spent} 币${done === 4 ? ` · 工法封 ${store.methodSealText()}` : ''}`
      : '实首段 A-B 必须按 L 锁定。';
    $('hr-segments').innerHTML = s.segmentLedger.map(e =>
      `<tr><td>${e.span + 1}</td><td>${e.link}</td><td>${e.mode}</td><td>${e.fee}</td><td>${e.total}</td></tr>`).join('');
    if (done === 4) {
      const rings = hybridMesh(s.angles, s.signs, s.modes);
      const qs = inputQuaternions(s.angles, s.signs);
      $('hr-rings').innerHTML = rings.map(r => {
        const p = r.vertices[0];
        return `<tr><td>${r.link}</td><td>${r.mode}</td><td>${r.weight}</td><td>${r.z}</td><td>${fmt(r.radius)}</td>`
          + `<td>${fmt(p[0])}, ${fmt(p[1])}, ${fmt(p[2])}<br><small>左q ${qs[r.span].map(v => fmt(v)).join(' ')}<br>右q ${qs[r.span + 1].map(v => fmt(v)).join(' ')}</small></td></tr>`;
      }).join('');
    } else {
      $('hr-rings').innerHTML = `<tr><td colspan="6">实做满四段后显示 12 个真圈的模式、原签名输入、顶点和半径（当前 LLLL 参考最小半径 ${repairComplete(s) ? fmt(hybridMinimum(repairAngles, store.signs(), ['L', 'L', 'L', 'L'])) : '—'}）。</td></tr>`;
    }
  }

  function renderGate() {
    const s = session();
    const ready = repairComplete(s) && segmentsDone(s) === 4 && s.modes.join('') === 'LQQL';
    gate.attach(s);
    $('hr-begin').disabled = !ready;
    const run = gate.current();
    $('hr-read').disabled = !run || run.rows.length === 4;
    $('hr-gatecsv').disabled = !run;
    $('hr-gate-continue').disabled = !ready || gate.runs.length === 0;
    $('hr-receipts').innerHTML = gate.runs.map(r =>
      `<button data-gate="${r.station}" class="${r.station === gate.selected ? 'picked' : ''}">${hybridStations[r.station].serial} · ${r.station} · ${r.rows.length}/4</button>`).join('');
    if (!run) {
      $('hr-gate-status').textContent = ready ? 'LQQL 封件可送 Bias / Even / Covered。' : '实做完成 LQQL 后才能封件接台。';
      $('hr-readings').innerHTML = '';
      return;
    }
    const verdict = gate.verdict();
    const label = {accept: '收', reject: '退', pending: '待补'}[verdict.status];
    $('hr-gate-status').textContent =
      `原姿封 ${run.source} · 工法封 ${run.method} · ${hybridStations[run.station].serial} · 判定 ${label}`
      + (verdict.radius === null ? '' : ` · 实最小半径 ${fmt(verdict.radius)} · 硬线 ${repairThreshold}`);
    $('hr-readings').innerHTML = run.rows.map(row => {
      const obs = row.observed;
      const v = gateVerdict(run).status;
      return `<tr><td>${row.ordinal}</td><td>${bones[row.span]}-${bones[row.span + 1]}</td>`
        + `<td>${obs ? row.weight : '遮读'}</td><td>${obs ? obs.z : '—'}</td>`
        + `<td>${obs ? fmt(obs.radius) : '—'}</td><td>${v === 'pending' ? '待补' : v === 'accept' ? '收' : '退'}</td></tr>`;
    }).join('');
  }

  function render() { renderPose(); renderOffers(); renderWork(); renderGate(); }

  $('hr-new').onclick = () => act(() => { store.newLot(); gate.runs = []; gate.selected = null; });
  $('hr-lock').onclick = () => act(() => store.lockBone());
  $('hr-signs').onclick = e => {
    if (e.target.dataset.sign === undefined) return;
    act(() => store.flip(Number(e.target.dataset.sign)));
  };
  $('hr-limits').onsubmit = e => {
    e.preventDefault();
    act(() => store.applyLimits({cost: $('hr-max-cost').valueAsNumber, radius: $('hr-min-radius').valueAsNumber}));
  };
  $('hr-offers').onclick = e => {
    if (e.target.dataset.claim === undefined) return;
    act(() => store.claim(e.target.dataset.claim));
  };
  $('hr-do').onclick = () => act(() => store.doSegment());
  $('hr-drop').onclick = () => act(() => store.drop());
  $('hr-continue').onclick = () => act(() => {
    download('hybrid-continue.json', JSON.stringify(store.continuation(), null, 2), 'application/json');
  });
  $('hr-ringcsv').onclick = () => download('hybrid-12-rings.csv', hybridRingCSV(session()), 'text/csv');
  $('hr-ledgercsv').onclick = () => download('hybrid-pose-ledger.csv', hybridLedgerCSV(session()), 'text/csv');
  $('hr-segcsv').onclick = () => download('hybrid-segments.csv', hybridSegmentCSV(session()), 'text/csv');
  $('hr-begin').onclick = () => act(() => gate.begin($('hr-station').value));
  $('hr-read').onclick = () => act(() => gate.read());
  $('hr-receipts').onclick = e => { if (e.target.dataset.gate) act(() => gate.select(e.target.dataset.gate)); };
  $('hr-gatecsv').onclick = () => download('hybrid-gate-receipt.csv', gateCSV(session(), gate.current()), 'text/csv');
  $('hr-gate-continue').onclick = () => act(() => {
    download('hybrid-gate-continue.json', JSON.stringify(gate.handoff(), null, 2), 'application/json');
  });
  $('hr-save').onclick = () => act(() => {
    download('hybrid-shift.json', JSON.stringify(store.snapshot(), null, 2), 'application/json');
  });
  $('hr-open').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text());
      act(() => { store.open(raw); gate.runs = []; gate.selected = null; });
    } catch (error) { flash(error.message); }
    finally { e.target.value = ''; }
  };

  render();
}
