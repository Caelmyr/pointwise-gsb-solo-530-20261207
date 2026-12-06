import test from 'node:test';
import assert from 'node:assert/strict';
import {bones,choices,guides,stations,physicalAngle} from '../src/stock.mjs';
import {rotate,ring,mesh,minimum,vertex} from '../src/mesh.mjs';
import {limits,costOf,orders} from '../src/orders.mjs';
import {blank,lock,replay,seal} from '../src/journal.mjs';
import {begin,readNext,receipt} from '../src/receiver.mjs';
import {snapshot,restore,boneCSV,meshCSV,gateCSV,oldPlot,drawMesh} from '../src/archive.mjs';

const defaultLimits={cost:6,radius:.7};
const locked=(mode,angles=guides[mode])=>angles.reduce((s,v)=>lock(s,v,defaultLimits),blank(mode,'SR-SAMPLE1'));
const start=()=>locked('work',[0]);
const end=()=>locked('work');
const inspect=(s,name,count=4)=>Array.from({length:count}).reduce(r=>readNext(s,r),begin(s,name));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} ≠ ${b}`);
const archive=(s,runs=[],picked=null,adopted=null,samples=[])=>snapshot(s,defaultLimits,runs,picked,adopted,samples);
const fakeCanvas=(width,height)=>{
    const commands=[];
    const ctx=new Proxy({}, {get:(_,k)=>(...args)=>commands.push([k,...args]),set:(_,k,v)=>{commands.push([k,v]);return true;}});
    return {width,height,getContext:()=>ctx,commands};
};

test('stock: five named physical bones',()=>assert.deepEqual(bones,['A','B','C','D','E']));
test('stock: three work lockers have 13 real angles each',()=>[1,2,3].forEach(i=>assert.deepEqual(choices('work',i),Array.from({length:13},(_,j)=>15*j))));
test('stock: TRAP-01 fixed axis endpoints and legal slots',()=>assert.deepEqual([choices('work',0),choices('work',4)],[[0],[180]]));
test('stock: reject invalid axis angle and unknown stock',()=>{assert.throws(()=>physicalAngle('work',0,15));assert.throws(()=>physicalAngle('bad',0,0));assert.throws(()=>physicalAngle('straight',0,22));});
test('stock: receiver equipment retains a physical missing weight',()=>assert.deepEqual(Object.values(stations).map(s=>s.weights),[[.2,.2,.2,.2],[.5,.5,.5,.5],[.2,.2,.2,null]]));

test('mesh: ninety degree rotation maps right point to upper point',()=>assert.deepEqual(rotate(1,0,90),[0,1]));
test('mesh: TRAP-02 genuine Pinch collapses all eight middle vertices',()=>{const a=ring(guides.pinch,1,.5);assert.equal(a.vertices.length,8);a.vertices.forEach(p=>assert.deepEqual(p,[0,0,1.5]));assert.equal(a.radius,0);near(minimum(guides.straight),1);});
test('mesh: actual translated ring uses two independent rotated vertices',()=>{const p=vertex(0,90,.25,0,2.25);assert.deepEqual(p,[.75,.25,2.25]);});
test('mesh: TRAP-03 complete physical sleeve contains 12 ordered rings and 96 vertices',()=>{const rs=mesh(guides.work);assert.equal(rs.length,12);assert.equal(rs.flatMap(r=>r.vertices).length,96);assert.deepEqual(rs.slice(0,4).map(r=>[r.link,r.weight,r.z]),[['A-B',.25,.25],['A-B',.5,.5],['A-B',.75,.75],['B-C',.25,1.25]]);});
test('mesh: invalid local read cannot be made out of bounds',()=>{assert.throws(()=>ring(guides.work,4,.5));assert.throws(()=>ring(guides.work,1,-1));});

test('orders: asymmetric real angle fees',()=>assert.deepEqual([[0,15,0,0,180],[0,0,15,0,180],[0,0,0,15,180]].map(costOf),[2,1,3]));
test('orders: TRAP-05 actual first locker has 343 completions and three non-dominated orders',()=>{const r=orders(start(),defaultLimits);assert.equal(r.eligible.length,343);assert.deepEqual(r.front.map(o=>[o.cost,o.angles]),[[3,[0,0,0,90,180]],[4,[0,0,60,120,180]],[6,[0,45,90,135,180]]]);r.front.forEach((o,i)=>near(o.radius,[Math.SQRT1_2,Math.sqrt(3)/2,Math.cos(Math.PI/8)][i]));});
test('orders: stricter budget and safety can yield zero actual completions',()=>assert.deepEqual([[3,.7],[4,.85],[4,.9],[6,.9]].map(([cost,radius])=>orders(start(),{cost,radius}).eligible.length),[1,1,0,1]));
test('orders: TRAP-04 real prefix and actual fee stay fixed',()=>{const s=locked('work',[0,45]);assert.equal(orders(s,{cost:3,radius:.7}).eligible.length,0);assert.ok(orders(s,defaultLimits).eligible.every(o=>o.angles[1]===45));assert.deepEqual(s.angles,[0,45]);});
test('orders: sanity-check hard limits',()=>{assert.deepEqual(limits(defaultLimits),defaultLimits);for(const x of [{cost:7,radius:.9},{cost:3.5,radius:.9},{cost:2,radius:2}])assert.throws(()=>limits(x));});

test('journal: limits apply to real lock operations',()=>{const s=start();assert.throws(()=>lock(s,45,{cost:1,radius:0}));assert.equal(s.spent,0);});
test('journal: timing order and cumulative fees originate at lock',()=>assert.deepEqual(end().entries.map(r=>[r.bone,r.degrees,r.fee,r.total]),[['A',0,0,0],['B',45,2,2],['C',90,1,3],['D',135,3,6],['E',180,0,6]]));
test('journal: no seal for an incomplete physical draft',()=>{assert.throws(()=>seal(start()));assert.throws(()=>lock(end(),180,defaultLimits));});
test('journal: true immutable source differs for visually equal axes',()=>assert.notEqual(seal(locked('straight')),seal(locked('pinch'))));
test('journal: reject tampered source fee and preserve honest replay',()=>{const s=end();assert.deepEqual(replay(s),s);const forged=structuredClone(s);forged.entries[2].fee=0;assert.throws(()=>replay(forged));});

test('receiver: TRAP-06 Bias uses real local 20 percent right weight and accepts',()=>{const s=end(),a=inspect(s,'Bias');const t=receipt(s,a);assert.equal(t.status,'accept');near(t.radius,.9519843328436112);assert.deepEqual(a.rows.map(r=>r.observed.z),[.5,1.5,2.5,3.5]);});
test('receiver: Even uses different real local weights and rejects the same sealed pose',()=>{const s=end(),a=inspect(s,'Even');const t=receipt(s,a);assert.equal(a.source,seal(s));assert.equal(t.status,'reject');near(t.radius,.9238795325112867);});
test('receiver: TRAP-07 covered weight remains missing after the fourth real action',()=>{const s=end(),a=inspect(s,'Covered');assert.equal(a.rows[3].weight,null);assert.equal(receipt(s,a).status,'pending');assert.equal(receipt(s,a).known.length,3);});
test('receiver: partial real reading is pending and independent by station',()=>{const s=end(),a=inspect(s,'Bias',1),b=begin(s,'Even');assert.equal(receipt(s,a).status,'pending');assert.equal(b.rows.length,0);assert.equal(a.rows.length,1);});
test('receiver: same old image never authorizes another source',()=>{const s=locked('straight'),b=locked('pinch'),r=begin(s,'Bias');assert.throws(()=>readNext(b,r));assert.throws(()=>begin(start(),'Bias'));});

test('archive: original mid-plan and physical first lock round-trip',()=>{const s=locked('work',[0,45]),adopted=guides.work;assert.deepEqual(restore(archive(s,[],null,adopted)),{session:s,limits:defaultLimits,runs:[],selected:null,adopted,samples:[]});});
test('archive: TRAP-08 independent partial gate replay verifies observed local raw vertex',()=>{const s=end(),r=inspect(s,'Bias',1),raw=archive(s,[r],'Bias');assert.deepEqual(restore(raw).runs,[r]);const forged=structuredClone(raw);forged.runs[0].rows[0].observed.vertices[0][0]=.99;assert.throws(()=>restore(forged));});
test('archive: CSV outputs each original position and explicit missing evidence',()=>{const s=end(),r=inspect(s,'Covered');assert.equal(boneCSV(s).trim().split('\n').length,6);assert.equal(meshCSV(s).trim().split('\n').length,97);const raw=gateCSV(s,r).trim().split('\n');assert.equal(raw.length,26);assert.equal(raw.at(-1),`${seal(s)},SR-C20,3,,,,,,,pending`);});
test('archive: old explicit axis draw is equal while actual mesh draw diverges',()=>{const a=fakeCanvas(320,180),b=fakeCanvas(320,180);oldPlot(a,guides.straight);oldPlot(b,guides.pinch);assert.deepEqual(a.commands,b.commands);const c=fakeCanvas(550,246),d=fakeCanvas(550,246);drawMesh(c,guides.straight);drawMesh(d,guides.pinch);assert.notDeepEqual(c.commands,d.commands);});
test('archive: tampered source, duplicate gate or adopted prefix is rejected',()=>{const s=end(),r=inspect(s,'Bias',1);assert.throws(()=>restore(archive(s,[r,r],'Bias')));assert.throws(()=>restore(archive(s,[],null,guides.pinch)));const raw=archive(s,[{...r,source:seal(locked('straight'))}],'Bias');assert.throws(()=>restore(raw));});
