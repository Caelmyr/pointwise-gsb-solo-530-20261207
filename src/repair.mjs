// Hybrid repair work order journal: physical bone locking with traceable
// archived entry signs, distinct claim vs. do operations, segment work,
// pose/method seals, hard limits and the eight L/Q completion offers.
import {bones} from './stock.mjs';
import {repairAngles, repairSigns, qFees, inputQ, modeCost, validateSigns, validateModes} from './quat.mjs';
import {hybridMinimum} from './hybrid.mjs';

const lotPattern = /^SR-[A-Z0-9]{5,22}$/;
const fnv1a = text => {
  let h = 2166136261;
  for (const c of text) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0').toUpperCase();
};

export function blankRepair(lot) {
  if (typeof lot !== 'string' || !lotPattern.test(lot)) throw Error('混合修复批号非法');
  return {
    kind: 'hybrid-repair',
    lot,
    angles: [],          // physically locked bone angles, in lock order
    signs: [],           // entry sign actually used at each lock
    signLog: [],         // every equivalent-sign switch, for traceability
    entries: [],         // per-bone lock ledger
    modes: [],           // done segment methods, indexed by span
    segmentLedger: [],   // per-segment do ledger with fees
    claimed: null,       // claimed 4-letter code, distinct from doing
    spent: 0,
  };
}
export const repairComplete = s => s.angles.length === 5;
export const segmentsDone = s => s.modes.length;

export function lockRepairBone(s) {
  if (s.angles.length === 5) throw Error('五骨已实锁');
  const i = s.angles.length;
  const degrees = repairAngles[i];
  const sign = repairSigns[i];
  return {
    ...s,
    angles: [...s.angles, degrees],
    signs: [...s.signs, sign],
    entries: [...s.entries, {
      bone: bones[i], degrees, sign, inputQ: inputQ(degrees, sign),
    }],
  };
}
// Switching a bone's equivalent input sign never changes the physical rotation;
// it is recorded separately so the started order's angle slot and source stay traceable.
export function flipSign(s, boneIndex) {
  if (!Number.isInteger(boneIndex) || boneIndex < 0 || boneIndex >= s.signs.length)
    throw Error('该骨尚未实锁，无等价符号可切');
  const signs = s.signs.map((v, i) => i === boneIndex ? -v : v);
  return {
    ...s,
    signs,
    signLog: [...s.signLog, {bone: bones[boneIndex], sign: signs[boneIndex], at: Date.now()}],
  };
}
export function currentSigns(s) {
  return repairAngles.map((_, i) => i < s.signs.length ? s.signs[i] : repairSigns[i]);
}

// Fixed source identifier of the physically locked original pose.
export function poseSeal(s) {
  if (!repairComplete(s)) throw Error('原姿未实锁全');
  // Only physical pose content (bone, angle, entry signature), so the same
  // original pose has one fixed identifier regardless of lot number.
  return 'HR-' + fnv1a(JSON.stringify(s.entries.map(e => [e.bone, e.degrees, e.sign])));
}
// Method seal fixes the same pose together with the four segment methods.
export function methodSeal(s) {
  if (segmentsDone(s) !== 4) throw Error('四段尚未实做齐');
  return 'HM-' + fnv1a(JSON.stringify([poseSeal(s), s.modes, s.segmentLedger.map(e => [e.span, e.mode, e.fee])]));
}

export function repairLimits(raw) {
  if (!raw || !Number.isInteger(raw.cost) || raw.cost < 0 || raw.cost > 6
    || !Number.isFinite(raw.radius) || raw.radius < 0 || raw.radius > 1)
    throw Error('混合修复硬限非法');
  return {cost: raw.cost, radius: raw.radius};
}

const allCombos = (() => {
  const out = [];
  for (const a of ['L', 'Q']) for (const b of ['L', 'Q']) for (const c of ['L', 'Q'])
    out.push(['L', a, b, c]);
  return out;
})();

// The eight offers that can complete the physically locked pose, with hard
// limits, eligibility, non-dominated front and the remaining (not-yet-done) part.
export function repairOffers(s, raw) {
  const cap = repairLimits(raw);
  const done = segmentsDone(s);
  const offers = allCombos.map(modes => {
    const code = modes.join('');
    const cost = modeCost(modes);
    const radius = hybridMinimum(repairAngles, currentSigns(s), modes);
    // Compatible only when every already-done segment matches the offer at
    // the same span; not-yet-done spans (i >= done) are unconstrained.
    const prefixOk = s.modes.every((m, i) => modes[i] === m);
    return {
      modes, code, cost, radius,
      eligible: cost <= cap.cost && radius + 1e-10 >= cap.radius,
      prefixOk,
      remaining: modes.slice(done),
    };
  });
  const eligible = offers.filter(o => o.eligible && o.prefixOk);
  const pareto = eligible.filter(a => !eligible.some(b => b !== a
    && b.cost <= a.cost && b.radius >= a.radius && (b.cost < a.cost || b.radius > a.radius)));
  return {offers, eligible, pareto, cap};
}

// Claiming only records the chosen order; it never performs a segment.
export function claimOrder(s, code) {
  if (!repairComplete(s)) throw Error('先实锁五骨再领取工单');
  const target = allCombos.find(m => m.join('') === code);
  if (!target) throw Error('未知混合修复工单');
  if (!target.every((m, i) => i >= s.modes.length || s.modes[i] === m))
    throw Error('该工单与已实做段冲突');
  return {...s, claimed: code};
}
export function dropClaim(s) {
  return {...s, claimed: null};
}

// Doing the next segment is a separate, fee-charging operation. Hard limits and
// existing locks/done segments are never mutated.
export function doNextSegment(s, raw) {
  if (!repairComplete(s)) throw Error('原姿未实锁，不能实做段');
  if (!s.claimed) throw Error('先领取工单再实做');
  const span = s.modes.length;
  if (span === 4) throw Error('四段已实做齐');
  const target = s.claimed.split('');
  if (!target.every((m, i) => i >= span || s.modes[i] === m)) throw Error('已实做段与领取工单不符');
  const mode = target[span];
  validateModes(['L', ...target.slice(1)]);
  const fee = mode === 'Q' ? qFees[span] : 0;
  const cap = repairLimits(raw);
  if (s.spent + fee > cap.cost) throw Error('实做该段会突破费用硬限');
  const modes = [...s.modes, mode];
  return {
    ...s,
    modes,
    spent: s.spent + fee,
    segmentLedger: [...s.segmentLedger, {span, link: `${bones[span]}-${bones[span + 1]}`, mode, fee, total: s.spent + fee}],
  };
}

// Rebuild a journal from stored data, proving the pose, signs and ledgers were
// not tampered with. Applying hard limits cannot reach into this replay.
export function replayRepair(raw) {
  if (raw?.kind !== 'hybrid-repair') throw Error('不明混合修复原档');
  let s = blankRepair(raw.lot);
  for (const entry of raw.entries) {
    const before = s.entries.length;
    s = lockRepairBone(s);
    const want = s.entries[s.entries.length - 1];
    const qOk = want.inputQ.length === entry.inputQ.length
      && want.inputQ.every((v, k) => Math.abs(v - entry.inputQ[k]) < 1e-12);
    if (want.bone !== entry.bone || want.degrees !== entry.degrees || want.sign !== entry.sign || !qOk)
      throw Error('实骨角档或入档符号被改动');
    if (s.entries.length !== before + 1) throw Error('实锁顺序不符');
  }
  if (JSON.stringify(s.angles) !== JSON.stringify(raw.angles)) throw Error('原姿实锁记录不符');
  if (raw.signLog.some(x => !bones.includes(x.bone) || (x.sign !== 1 && x.sign !== -1)
    || typeof x.at !== 'number')) throw Error('等价符号追踪记录被改动');
  s.signLog = raw.signLog.map(x => ({...x}));
  validateSigns(raw.signs);
  if (raw.signs.length !== s.signs.length) throw Error('等价符号状态不符');
  s.signs = [...raw.signs];
  let spent = 0;
  if (!Array.isArray(raw.modes) || raw.modes.length > 4 || raw.modes.some(m => m !== 'L' && m !== 'Q'))
    throw Error('实做工法账不符');
  if (raw.modes.length && raw.modes[0] !== 'L') throw Error('实首段必须为 L');
  raw.modes.forEach((mode, span) => {
    if (span !== raw.segmentLedger[span]?.span || mode !== raw.segmentLedger[span].mode)
      throw Error('实做工法账不符');
    const fee = mode === 'Q' ? qFees[span] : 0;
    if (fee !== raw.segmentLedger[span].fee) throw Error('工法费账被改动');
    spent += fee;
  });
  if (spent !== raw.spent) throw Error('实付总币账不符');
  s.modes = [...raw.modes];
  s.segmentLedger = raw.segmentLedger.map(x => ({...x}));
  s.spent = spent;
  if (raw.claimed !== null && (typeof raw.claimed !== 'string' || !allCombos.some(m => m.join('') === raw.claimed)))
    throw Error('领取工单标识不符');
  if (raw.claimed !== null && !raw.claimed.split('').every((m, i) => i >= s.modes.length || s.modes[i] === m))
    throw Error('领取工单与已实做段冲突');
  s.claimed = raw.claimed;
  validateSigns(s.signs);
  return s;
}
