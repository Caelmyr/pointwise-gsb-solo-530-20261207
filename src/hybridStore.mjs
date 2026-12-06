// Framework-free UI state machines for the hybrid repair pages. All business
// operations live here so they run both in the browser and under node tests;
// the page modules only bind these actions to DOM elements.
import {
  blankRepair, lockRepairBone, flipSign, currentSigns, poseSeal, methodSeal,
  repairLimits, repairOffers, claimOrder, dropClaim, doNextSegment,
  segmentsDone, repairComplete,
} from './repair.mjs';
import {beginGate, readGateNext, gateVerdict, hybridStations} from './gate.mjs';
import {
  repairSnapshot, continuationSnapshot, restoreRepair, gateSnapshot, restoreGate,
} from './hybridArchive.mjs';

export const defaultRepairLimits = {cost: 6, radius: .70};

export function createRepairStore(lotFactory) {
  return {
    session: blankRepair(lotFactory()),
    limits: {...defaultRepairLimits},
    newLot() { this.session = blankRepair(lotFactory()); },
    lockBone() { this.session = lockRepairBone(this.session); },
    flip(boneIndex) { this.session = flipSign(this.session, boneIndex); },
    applyLimits(raw) { this.limits = repairLimits(raw); },
    offers() { return repairOffers(this.session, this.limits); },
    claim(code) { this.session = claimOrder(this.session, code); },
    drop() { this.session = dropClaim(this.session); },
    doSegment() { this.session = doNextSegment(this.session, this.limits); },
    snapshot() { return repairSnapshot(this.session, this.limits); },
    continuation() { return continuationSnapshot(this.session, this.limits); },
    open(raw) { const back = restoreRepair(raw); this.session = back.session; this.limits = back.limits; },
    poseSealText() { return repairComplete(this.session) ? poseSeal(this.session) : null; },
    methodSealText() { return segmentsDone(this.session) === 4 ? methodSeal(this.session) : null; },
    signs() { return currentSigns(this.session); },
  };
}

export function createGateStore() {
  return {
    runs: [],
    selected: null,
    attach(session) { this.session = session; },
    current() { return this.runs.find(r => r.station === this.selected); },
    begin(station) {
      this.selected = station;
      if (!this.current()) this.runs.push(beginGate(this.session, station));
    },
    read() {
      const run = this.current();
      this.runs = this.runs.map(r => r === run ? readGateNext(this.session, r) : r);
    },
    verdict() { return gateVerdict(this.current()); },
    select(station) { this.selected = station; },
    handoff() { return gateSnapshot(this.session, this.runs, this.selected); },
    openGate(raw) {
      const back = restoreGate(raw);
      this.session = back.session; this.runs = back.runs; this.selected = back.selected;
    },
  };
}

export {hybridStations, gateVerdict};
