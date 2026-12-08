import test from 'node:test';
import assert from 'node:assert/strict';
import {bones,choices,guides,stations,physicalAngle} from '../src/stock.mjs';
import {rotate,ring,mesh,minimum,vertex} from '../src/mesh.mjs';
import {limits,costOf,orders} from '../src/orders.mjs';
import {blank,lock,replay,seal} from '../src/journal.mjs';
import {begin,readNext,receipt} from '../src/receiver.mjs';
import {snapshot,restore,boneCSV,meshCSV,gateCSV,oldPlot,drawMesh} from '../src/archive.mjs';
import {
  buildCanonicalSource, buildMidLowPair, deliveryFromCandidate, evaluateDelivery,
  validateUV, localTBN, encodeNormalRGB, curatedLayouts,
} from '../src/normalcraft.mjs';
import { buildMaterialDocument } from '../src/material-doc.mjs';
import { receiveMaterialDocument } from '../src/receive-material.mjs';
import { encodePNG, decodePNG } from '../src/pngcodec.mjs';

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

/* ===== 低模法线材质审样：拓扑、参考、构造、真实字节资格、接件拒收 ===== */
const craftSrc=()=>buildCanonicalSource(end().angles);
const craftPair=()=>buildMidLowPair(craftSrc(),{pixelCap:256,angleLimit:1.4,layouts:curatedLayouts(256)});
test('normalcraft: canonical 12x8 high mesh and 4-ring low mesh keep stable face numbering',()=>{
  const src=craftSrc();
  assert.equal(src.hp.length,96);assert.equal(src.hpFaces.length,176);
  assert.equal(src.lp.length,32);assert.equal(src.lpFaces.length,48);
  assert.deepEqual(src.lp.map((p,i)=>p),[0,4,8,11].flatMap(r=>Array.from({length:8},(_,c)=>[...src.hp[8*r+c]])));
  assert.deepEqual(src.hpFaces[0],[0,1,8]);assert.deepEqual(src.hpFaces[1],[1,9,8]);
  // 逐面独立按题目公式核对全部 176/48 个稳定面号
  for(let r=0;r<=10;r++)for(let c=0;c<8;c++){
    const a=8*r+c,b=8*r+(c+1)%8,z=8*(r+1)+c,w=8*(r+1)+(c+1)%8;
    assert.deepEqual(src.hpFaces[16*r+2*c],[a,b,z]);
    assert.deepEqual(src.hpFaces[16*r+2*c+1],[b,w,z]);
  }
  for(let r=0;r<=2;r++)for(let c=0;c<8;c++){
    const a=8*r+c,b=8*r+(c+1)%8,z=8*(r+1)+c,w=8*(r+1)+(c+1)%8;
    assert.deepEqual(src.lpFaces[16*r+2*c],[a,b,z]);
    assert.deepEqual(src.lpFaces[16*r+2*c+1],[b,w,z]);
  }
  assert.equal(src.probes.length,96);
  for(let seg=0;seg<3;seg++)assert.equal(src.probes.filter(p=>Math.floor(p.fid/16)===seg).length,32);
  assert.deepEqual(src.probes[0].beta,[.2,.35,.45]);assert.deepEqual(src.probes[1].beta,[.6,.25,.15]);
  assert.ok(src.probes.every(p=>Number.isFinite(p.ref.normal.reduce((a,b)=>a+b,0))&&Math.abs(Math.hypot(...p.ref.normal)-1)<1e-9));
});
test('normalcraft: zero-area Pinch low/high face explicitly rejects the draft',()=>{
  assert.throws(()=>buildCanonicalSource(guides.pinch),/零面积|无法归一|退化/);
  const straight=buildCanonicalSource(guides.straight);
  assert.equal(straight.lpFaces.length,48);
});
test('normalcraft: fixed sample mid/low pair both pass decoded PNG bytes with real regional tradeoff',()=>{
  const src=craftSrc();
  const pair=craftPair();
  assert.ok(pair.best,'curated search must find the shared mid/low pair');
  const row=pair.best;
  const docs={};const decoded={};
  for(const [key,focus,cand] of [['mid',1,row.mid],['low',2,row.low]]){
    const draft=deliveryFromCandidate(cand,focus,'adopted');
    const png=encodePNG(draft.width,draft.height,draft.rgba);
    const back=decodePNG(png);
    assert.equal(back.width,draft.width);assert.equal(back.height,draft.height);
    assert.ok(back.rgba.every((v,i)=>v===draft.rgba[i]),'PNG round-trip must be exact RGBA8');
    const ev=evaluateDelivery(src,{w:draft.width,h:draft.height,rgba:back.rgba,uv:draft.uv},{pixelCap:256,angleLimit:1.4});
    assert.ok(ev.ok,`${key} decoded eval failed: ${ev.reasons.join(';')}`);
    assert.ok(ev.maxAngle<=1.4,`${key} max ${ev.maxAngle}`);
    const doc=buildMaterialDocument({src,draft,focus,lines:{pixelCap:256,angleLimit:1.4},archive:archive(end())});
    const verdict=receiveMaterialDocument(doc,back,{pixelCap:256,angleLimit:1.4});
    assert.ok(verdict.ok,`${key} receiver rejected: ${verdict.reasons.join(';')}`);
    docs[key]=doc;decoded[key]=back;
  }
  const m=row.mid.ev.segmentRms,l=row.low.ev.segmentRms;
  assert.ok(m[1]<0.3,'mid draft anchors middle: '+m[1]);
  assert.ok(l[2]<0.3,'low draft anchors lower: '+l[2]);
  assert.ok(l[2]<m[2]-0.1,'switch mid->lower improves whole lower region');
  assert.ok(l[1]>m[1]+0.3,'switch mid->lower costs middle region');
  assert.notDeepEqual(docs.mid.uv,docs.low.uv);
});
test('normalcraft: tampered UV with self-reported passed is rejected by independent receiver',()=>{
  const src=craftSrc();const pair=craftPair();
  const cand=pair.best.mid;const draft=deliveryFromCandidate(cand,1,'adopted');
  const png=decodePNG(encodePNG(draft.width,draft.height,draft.rgba));
  const doc=buildMaterialDocument({src,draft,focus:1,lines:{pixelCap:256,angleLimit:1.4},archive:archive(end())});
  const tampered=structuredClone(doc);
  tampered.construction.selfReport.qualified=true;tampered.construction.selfReport.passed=true;
  tampered.uv[16][0][0]=Math.min(1,tampered.uv[16][0][0]+0.08);
  const verdict=receiveMaterialDocument(tampered,png,{pixelCap:256,angleLimit:1.4});
  assert.equal(verdict.ok,false);assert.ok(verdict.reasons.length>0);
  // 正确 PNG + 正确 UV 必须仍收
  assert.ok(receiveMaterialDocument(doc,png,{pixelCap:256,angleLimit:1.4}).ok);
});
test('normalcraft: source swap to another locked shift is rejected',()=>{
  const src=craftSrc();const pair=craftPair();
  const cand=pair.best.mid;const draft=deliveryFromCandidate(cand,1,'adopted');
  const png=decodePNG(encodePNG(draft.width,draft.height,draft.rgba));
  const doc=buildMaterialDocument({src,draft,focus:1,lines:{pixelCap:256,angleLimit:1.4},archive:archive(end())});
  const other=locked('straight',guides.straight);
  const swapped=structuredClone(doc);swapped.source.archive=archive(other);
  const verdict=receiveMaterialDocument(swapped,png,{pixelCap:256,angleLimit:1.4});
  assert.equal(verdict.ok,false);
  assert.ok(verdict.reasons.some(r=>/原班档|原封|指纹|锁姿/.test(r)));
});
test('normalcraft: UV validation catches bounds, degeneracy and overlap; mirror flips chirality',()=>{
  const src=craftSrc();const pair=craftPair();
  const uv=pair.best.mid.mat.uv;
  assert.deepEqual(validateUV(uv),[]);
  const badRange=uv.map(U=>U.map(p=>[...p]));badRange[3][0][0]=1.7;
  assert.ok(validateUV(badRange).some(e=>/越界/.test(e)));
  const deg=uv.map(U=>U.map(p=>[...p]));deg[5]=[[0,0],[1,0],[2,0]];
  assert.ok(validateUV(deg).some(e=>/退化/.test(e)));
  // 镜像 UV：行列式变号、T 反向、B 按 sign(det) 改变手性，编码 RGB 不能照抄
  const P=[src.lp[0],src.lp[1],src.lp[8]];
  const N=src.lpVN[0];
  const U0=uv[0];
  const a=localTBN(P,U0,N);
  const Um=U0.map(([u,v])=>[1-u,v]);
  const b=localTBN(P,Um,N);
  assert.ok(a.det*b.det<0);
  assert.ok(Math.abs(a.T[0]+b.T[0])<1e-9&&Math.abs(a.T[1]+b.T[1])<1e-9&&Math.abs(a.T[2]+b.T[2])<1e-9);
  // 镜像改变真实切线手性：沿原 T 的世界法线在镜像基下 R 分量从 +1 变 -1，编码字节 255→0，不能复制原 RGB
  assert.equal(encodeNormalRGB(a.T,a)[0],255);
  assert.equal(encodeNormalRGB(a.T,b)[0],0);
  assert.notDeepEqual(encodeNormalRGB(a.T,a),encodeNormalRGB(a.T,b));
});
test('pngcodec: RGBA8 encode/decode is byte exact',()=>{
  const w=5,h=3,rgba=new Uint8Array(w*h*4);
  for(let i=0;i<rgba.length;i++)rgba[i]=(i*37+11)&255;
  const back=decodePNG(encodePNG(w,h,rgba));
  assert.equal(back.width,w);assert.equal(back.height,h);
  assert.ok(back.rgba.every((v,i)=>v===rgba[i]));
});
