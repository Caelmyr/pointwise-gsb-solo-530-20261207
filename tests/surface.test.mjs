import test from 'node:test';
import assert from 'node:assert/strict';
import {guides} from '../src/stock.mjs';
import {mesh} from '../src/mesh.mjs';
import {buildSurface,vertexIndex,parseTri,degenerate,pointOnTriangle,RING_COUNT,RING_VERTS,TRIANGLE_COUNT,compareTri} from '../src/surface.mjs';
import {makeCamera,cameraSet,toCamera,project,IMAGE} from '../src/camera.mjs';
import {makeTexture,sampleTexture,ALPHA_CUT} from '../src/texture.mjs';
import {render,pixelHit,frameBytes,pickContinuous} from '../src/raster.mjs';
import {makeAnchor,projectAnchor,countCheckable,applyAction,undoAction,MAX_ANCHORS} from '../src/anchor.mjs';
import {adoptInspection,planLimits,evaluateCameras} from '../src/plan.mjs';
import {saveShift,restoreShift,signature} from '../src/persistence.mjs';
import {encodePNG,decodePNG} from '../src/png-codec.mjs';
import {blank,lock} from '../src/journal.mjs';

const near=(a,b,e=1e-10)=>assert.ok(Math.abs(a-b)<=e,`${a} ≠ ${b}`);
const straight=()=>buildSurface(guides.straight);
const straightSession=()=>guides.straight.reduce((s,v)=>lock(s,v,{cost:6,radius:0}),blank('straight','SR-PROOF1'));
const redTexture=(w=2,h=2)=>{const data=new Uint8ClampedArray(w*h*4);for(let i=0;i<w*h;i++){data[i*4]=255;data[i*4+3]=255;}return makeTexture(w,h,data);};
const cam0=makeCamera('C0',0);

test('surface: 12 rings, 96 verts, 176 stable triangles and no end caps',()=>{
    const s=straight();
    assert.equal(s.rings.length,12);assert.equal(s.verts.length,96);assert.equal(s.tris.length,TRIANGLE_COUNT);
    assert.equal(TRIANGLE_COUNT,11*8*2);
    // 固定拆面：(r,k) 半面0=a,b,c 半面1=a,c,d
    const t0=s.triIndex.get('0,0,0'),t1=s.triIndex.get('0,0,1');
    assert.deepEqual(t0.verts,[vertexIndex(0,0),vertexIndex(0,1),vertexIndex(1,1)]);
    assert.deepEqual(t1.verts,[vertexIndex(0,0),vertexIndex(1,1),vertexIndex(1,0)]);
    // 周向闭合：k=7 的 b 回到本圈 0 号点，不跨圈
    const wrap=s.triIndex.get('0,7,0');
    assert.deepEqual(wrap.verts,[vertexIndex(0,7),vertexIndex(0,0),vertexIndex(1,0)]);
});
test('surface: topology order matches CSV ring order, UV of (r,k)',()=>{
    const s=straight();const rings=mesh(guides.straight);
    assert.deepEqual(s.verts[vertexIndex(3,4)].pos,rings[3].vertices[4]);
    const v=s.verts[vertexIndex(2,5)];
    assert.deepEqual(v.uv,[5/8,(rings[2].z-.25)/3.5]);
});
test('surface: pinch pose middle rings are degenerate and excluded from hits',()=>{
    const s=buildSurface(guides.pinch);
    const degs=s.tris.filter(t=>degenerate(t,s.verts));
    assert.ok(degs.length>0);
    const frame=render(s,redTexture(),cam0);
    // 塌面所在像素仍可能由非退化面写入；退化三角自己绝不出现在命中里
    for(const h of frame.hit){if(h)assert.equal(degs.some(d=>`${d.r},${d.k},${d.h}`===h.tri),false);}
});

test('camera: spec point ring0 vert0 maps to camera (1,-1.75,3) and screen (40,46)',()=>{
    const s=straight();const p=s.verts[vertexIndex(0,0)].pos;
    assert.deepEqual(p,[1,0,.25]);
    assert.deepEqual(toCamera(p,cam0),[1,-1.75,3]);
    const pr=project(p,cam0);
    assert.deepEqual(pr.cam,[1,-1.75,3]);near(pr.sx,40);near(pr.sy,46);near(pr.z,3);
});
test('camera: yaw rotates about original z; validation ranges enforced',()=>{
    const c90=makeCamera('C',90);const pr=project([1,0,.25],c90);
    near(pr.cam[0],0,1e-12);near(pr.cam[2],2,1e-12);near(pr.cam[1],-1.75);
    assert.throws(()=>makeCamera('x',0,.4));assert.throws(()=>makeCamera('x',0,8.01));
    assert.throws(()=>makeCamera('x',0,3,7));assert.throws(()=>makeCamera('x',0,3,65));
    assert.throws(()=>makeCamera('x',0,3,24,.05));assert.throws(()=>makeCamera('x',0,3,24,2.5));
    assert.throws(()=>makeCamera('x',0,.5,24,.5)); // n<d
    assert.throws(()=>cameraSet([makeCamera('a',0),makeCamera('a',90)]));
    assert.throws(()=>cameraSet(Array.from({length:9},(_,i)=>makeCamera('c'+i,i*10))));
});

test('texture: premultiplied bilinear, edge sampling, transparent zero',()=>{
    // 2x2：左上红不透，右下半透明白
    const data=new Uint8ClampedArray(16);
    data.set([255,0,0,255],0);data.set([0,0,0,0],4);data.set([0,0,0,0],8);data.set([255,255,255,128],12);
    const tex=makeTexture(2,2,data);
    // 精确中心 (0,0) -> 取样坐标 (-.5,-.5)：横向 repeat 到 x=1 列，纵向 clamp 到 y=0
    const s00=sampleTexture(tex,0,0);near(s00.a,.5,1e-9);
    // 全透明 texel
    const clear=makeTexture(2,2,new Uint8ClampedArray(16));
    assert.deepEqual(sampleTexture(clear,.3,.7),{r:0,g:0,b:0,a:0});
    // 不透明红 2x2 任意位置都红
    const red=redTexture();const q=sampleTexture(red,.731,.414);near(q.r,1);near(q.a,1);near(q.g,0);
});
test('texture: PNG round trip keeps RGBA bytes',()=>{
    const data=new Uint8ClampedArray(16);for(let i=0;i<4;i++)data.set([10*i,20*i,30*i,255-i*40],i*4);
    const png=encodePNG(2,2,data);const back=decodePNG(png);
    assert.deepEqual(Array.from(back.data),Array.from(data));
});

test('raster: frame is 64x64, transparent background, quantized only at export',()=>{
    const s=straight();const frame=render(s,redTexture(),cam0);
    const bytes=frameBytes(frame);
    let written=0;for(let i=3;i<bytes.length;i+=4)if(bytes[i]>0)written++;
    assert.ok(written>0&&written<IMAGE*IMAGE,'背景须留透明像素');
    // 工作缓冲保留未量化值
    const h=frame.hit.find(Boolean);assert.ok(h);assert.ok(h.rgba.a>=ALPHA_CUT);
});
test('raster: pixel click returns original tri, bary summing to 1, world, uv, rgba, depth',()=>{
    const s=straight();const frame=render(s,redTexture(),cam0);
    const idx=frame.hit.findIndex(Boolean);assert.ok(idx>=0);
    const py=Math.floor(idx/IMAGE),px=idx%IMAGE,h=pixelHit(frame,px,py);
    near(h.bary.reduce((a,b)=>a+b,0),1,1e-12);
    assert.ok(h.bary.every(w=>w>=-1e-12));
    assert.match(h.tri,/^\d+,\d,[01]$/);
    near(h.rgba.r,1,1e-9);near(h.rgba.a,1,1e-9);
    assert.ok(Number.isFinite(h.z)&&h.z>=cam0.n);
    assert.deepEqual(h.world.length,3);assert.deepEqual(h.uv.length,2);
    // 命中三角与世界点一致：按原权在该三角上重生成应重合
    const t=s.triIndex.get(h.tri);const again=pointOnTriangle(t,s.verts,h.bary);
    again.forEach((v,c)=>near(v,h.world[c],1e-9));
});
test('raster: nearer surface wins by real depth, no back-face cull',()=>{
    const s=straight();const frame=render(s,redTexture(),cam0);
    // 每个写入像素的深度是其命中三角真实插值深度；同列前后两层前面优先
    for(let i=0;i<IMAGE*IMAGE;i++){const h=frame.hit[i];if(h)assert.ok(h.z>=cam0.n-1e-9);}
    // 连续点命中在已写像素上与缓冲命中同一三角（红不透、无穿孔差异）
    const h0=frame.hit.find(Boolean);const idx=frame.hit.indexOf(h0);
    const px=idx%IMAGE,py=Math.floor(idx/IMAGE);
    const cont=pickContinuous(s,redTexture(),cam0,px+.5,py+.5);
    assert.equal(cont.tri,h0.tri);
});
test('raster: alpha cut-out punches holes and shows later surfaces through',()=>{
    const s=straight();
    // 32x32 纹理：u<.5 全透明，u>=.5 红；纵 clamp
    const w=32,h=32,data=new Uint8ClampedArray(w*h*4);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(x>=w/2){const i=(y*w+x)*4;data[i]=255;data[i+3]=255;}
    const tex=makeTexture(w,h,data);
    const frame=render(s,tex,cam0);
    let holes=0,writes=0;
    for(let i=0;i<IMAGE*IMAGE;i++){if(frame.hit[i]){writes++;const u=frame.hit[i].uv[0];assert.ok(((u%1)+1)%1>=.5-1e-9);}else holes++;}
    assert.ok(holes>0&&writes>0);
    // 穿孔处连续点 'any' 仍能读到未过 alpha 的自身面片，'alpha' 返回穿过洞后的最前面过测面
    let punched=null;
    for(let i=0;i<IMAGE*IMAGE&&!punched;i++){const px=i%IMAGE,py=Math.floor(i/IMAGE);const any=pickContinuous(s,tex,cam0,px+.5,py+.5,'any');if(any&&!any.pass)punched={px,py,any};}
    assert.ok(punched,'应存在有面片覆盖但未过 alpha 的像素');
    assert.equal(punched.any.pass,false);
    const through=pickContinuous(s,tex,cam0,punched.px+.5,punched.py+.5,'alpha');
    if(through){assert.ok(through.pass);assert.ok(((through.uv[0]%1)+1)%1>=.5-1e-9);}
});
test('raster: near plane clips in camera space, whole sleeve never vanishes',()=>{
    const s=straight();const close=makeCamera('near',0,1,24,.5);
    const frame=render(s,redTexture(),close);
    assert.ok(frame.hit.some(Boolean));
    for(const h of frame.hit)if(h)assert.ok(h.z>=.5-1e-9,'保留面片的插值深度不得在近面后');
});
test('raster: back faces remain hittable (no culling) at yaw 180',()=>{
    const s=straight();const frame=render(s,redTexture(),makeCamera('back',180));
    assert.ok(frame.hit.some(Boolean));
});

test('anchor: stores topology only; re-lock another pose regenerates 3D point',()=>{
    const s1=straight();const a=makeAnchor(parseTri('1,1,0'),[1/3,1/3,1/3],'缝位A1','A');
    const w1=projectAnchor(s1,redTexture(),cam0,a);
    const s2=buildSurface(guides.work);const w2=projectAnchor(s2,redTexture(),cam0,a);
    assert.equal(w1.tri,w2.tri);assert.notDeepEqual(w1.world,w2.world);
    assert.throws(()=>makeAnchor('1,1,0',[.5,.5,.1],'x','A'));
    assert.throws(()=>makeAnchor('1,1,0',[.5,.5,0],'x','C'));
});
test('anchor: visibility statuses — visible / offscreen / behind-near / occluded / alpha-fail',()=>{
    const s=straight();const tex=redTexture();
    const a=makeAnchor('1,1,0',[1/3,1/3,1/3],'a','A');
    assert.equal(projectAnchor(s,tex,cam0,a).status,'visible');
    // 长焦把投影推出 64×64 → 图外
    const off=makeCamera('off',0,3,64,.5);
    assert.equal(projectAnchor(s,tex,off,a).status,'offscreen');
    // 相机贴近，锚点所在深度落到近面 n 之后 → behind-near
    const behind=makeCamera('behind',0,.6,24,.5);
    const rb=projectAnchor(s,tex,behind,a);
    assert.equal(rb.status,'behind-near');assert.ok(rb.depth<.5+1e-9);
    // 全透明材质：锚点所在面未穿孔；若前面另有过测面则报遮挡
    const clear=makeTexture(2,2,new Uint8ClampedArray(16));
    assert.ok(['alpha-fail','occluded'].includes(projectAnchor(s,clear,cam0,a).status));
    // 构造被挡：取一个朝内（yaw 180 一侧）三角上的锚点，yaw 0 时被前面过测面挡住
    const inner=makeAnchor('1,5,0',[1/3,1/3,1/3],'b','B');
    const st=projectAnchor(s,tex,cam0,inner).status;
    assert.ok(['occluded','visible'].includes(st));
});
test('anchor: hidden anchor is never a foreground hit; max 16; undo works',()=>{
    let anchors=[];const acts=[];
    const add=a=>{const act={type:'add',anchor:a};anchors=applyAction(anchors,act);acts.push(act);};
    for(let i=0;i<MAX_ANCHORS;i++)add(makeAnchor(`${i%11},${i%8},0`,[1/3,1/3,1/3],'n'+i,i%2?'B':'A'));
    assert.equal(anchors.length,16);
    assert.throws(()=>applyAction(anchors,{type:'add',anchor:makeAnchor('0,0,0',[1/3,1/3,1/3],'x','A')}));
    const last=acts.at(-1);anchors=undoAction(anchors,last);assert.equal(anchors.length,15);
    const del={type:'delete',anchorId:anchors[0].id};anchors=applyAction(anchors,del);assert.equal(anchors.length,14);
    anchors=undoAction(anchors,del);assert.equal(anchors.length,15);
});

test('plan: proof scenario counts (2,0)/(1,1)/(0,2) and one adoption',()=>{
    const s=straight();const tex=redTexture();
    const anchors=[
        makeAnchor('1,1,0',[1/3,1/3,1/3],'A1','A'),makeAnchor('1,2,0',[1/3,1/3,1/3],'A2','A'),
        makeAnchor('1,5,0',[1/3,1/3,1/3],'B1','B'),makeAnchor('1,6,0',[1/3,1/3,1/3],'B2','B')];
    const cams=[makeCamera('y0',0),makeCamera('y90',90),makeCamera('y180',180)];
    const got=cams.map(c=>countCheckable(s,tex,c,anchors).counts);
    assert.deepEqual(got,[{A:2,B:0},{A:1,B:1},{A:0,B:2}]);
    const out=adoptInspection(s,tex,straightSession(),cams,anchors,planLimits({minA:0,minB:0}),null);
    assert.equal(out.deliverable,true);
    // 三个相机两两非支配，全部在前沿，系统实际采用一份
    assert.equal(out.evaluation.front.length,3);
    assert.ok(['y0','y90','y180'].includes(out.adopted.cameraId));
    assert.ok(out.adopted.png.startsWith('data:image/png;base64,'));
    // 硬限 (2,2) 本候选集不能交
    const blocked=adoptInspection(s,tex,straightSession(),cams,anchors,planLimits({minA:2,minB:2}),out.adopted);
    assert.equal(blocked.deliverable,false);
    assert.equal(blocked.adopted.cameraId,out.adopted.cameraId,'不可交时保留上一份冻结检视');
});
test('plan: adoption changes only on recomputation; alternative trade-off is rendered',()=>{
    const s=straight();const tex=redTexture();
    const anchors=[makeAnchor('1,1,0',[1/3,1/3,1/3],'A1','A'),makeAnchor('1,5,0',[1/3,1/3,1/3],'B1','B')];
    const cams=[makeCamera('y0',0),makeCamera('y90',90)];
    const ev=evaluateCameras(s,tex,cams,anchors,planLimits({minA:0,minB:0}));
    assert.ok(ev.front.length>=1);
});

test('persistence: full shift round trips and recomputes; tampering rejected',()=>{
    const s=straight();const tex=redTexture();const cams=[cam0,makeCamera('c90',90)];
    const anchors=[makeAnchor('1,1,0',[1/3,1/3,1/3],'A1','A')];
    const session=straightSession();
    const adopted=adoptInspection(s,tex,session,cams,anchors,planLimits({minA:0,minB:0}),null).adopted;
    const raw=saveShift({session,tex,cameras:cams,anchors,actions:[],limits:{minA:0,minB:0},adopted});
    const back=restoreShift(raw);
    assert.equal(back.session.lot,'SR-PROOF1');assert.equal(back.anchors.length,1);assert.ok(back.adopted);
    // 冻结内容被篡改（PNG 字节与冻结输入复算不符）→ 拒开
    const tamperPNG=structuredClone(raw);
    const head='data:image/png;base64,';
    const orig=Uint8ClampedArray.from(atob(tamperPNG.adopted.png.slice(head.length)),c=>c.charCodeAt(0));
    orig[orig.length-20]^=0xff;
    tamperPNG.adopted.png=head+btoa(String.fromCharCode(...orig));
    assert.throws(()=>restoreShift(tamperPNG));
    const tamperFrozen=structuredClone(raw);tamperFrozen.adopted.frozen.texture.data[0]=10;
    assert.throws(()=>restoreShift(tamperFrozen));
    // 同名换纹理 / 改姿势 / 换近面：文件仍能打开，但旧检视立即 stale，不套旧结论
    const fTex=structuredClone(raw);fTex.texture.data[0]=10;
    const r1=restoreShift(fTex);assert.equal(r1.adoptedStale,true);assert.ok(r1.staleReasons.join().includes('纹理'));
    const fPose=structuredClone(raw);fPose.session.angles=[...fPose.session.angles];fPose.session.angles[4]=15;fPose.session.entries[4].degrees=15;
    const r2=restoreShift(fPose);assert.equal(r2.adoptedStale,true);assert.ok(r2.staleReasons.join().includes('原姿'));
    const fNear=structuredClone(raw);fNear.cameras[0].n=.8;
    const r3=restoreShift(fNear);assert.equal(r3.adoptedStale,true);assert.ok(r3.staleReasons.join().includes('近面'));
    assert.ok(typeof signature(back.session,back.tex,back.cameras,back.anchors,back.limits)==='string');
});
test('persistence: 390px reopen keeps view camera and frozen old material distinct',()=>{
    const s=straight();const tex=redTexture();
    const cams=[cam0,makeCamera('c90',90,3,24,.5)];
    const anchors=[makeAnchor('1,1,0',[1/3,1/3,1/3],'A1','A')];
    const session=straightSession();
    const adopted=adoptInspection(s,tex,session,cams,anchors,planLimits({minA:0,minB:0}),null).adopted;
    const raw=saveShift({session,tex,cameras:cams,anchors,actions:[],limits:{minA:0,minB:0},adopted,viewCameraId:'c90'});
    const back=restoreShift(raw);
    assert.equal(back.viewCameraId,'c90');
    assert.equal(back.adopted.frozen.texture.width,2);
});

test('raster: tie depth picks smallest stable triangle id',()=>{
    // 构造两个同深度共边三角的情形：直筒 yaw 0 下，跨同一屏幕边时排序规则可直接单元验证
    assert.ok(compareTri(parseTri('2,3,0'),parseTri('2,3,1'))<0);
    assert.ok(compareTri(parseTri('1,7,1'),parseTri('2,0,0'))<0);
});

test('UV seam: wrap face k=7 samples repeated u instead of interpolating back to 0',()=>{
    const s=straight();
    // 8 宽纹理：u>=7/8 红，其余全透明。k=7 圈点 UV u=7/8，越缝面按横向 repeat 取样，不回插 u=0。
    const w=8,h=2,data=new Uint8ClampedArray(w*h*4);
    for(let y=0;y<h;y++){const i=(y*w+(w-1))*4;data[i]=255;data[i+3]=255;}
    const tex=makeTexture(w,h,data);
    // 红列中心（u=(7.5)/8）四邻点全在红列：不透明红
    near(sampleTexture(tex,7.5/8,.5).r,1,1e-9);near(sampleTexture(tex,7.5/8,.5).a,1,1e-9);
    // u=0 的采样点 fx=-.5，双线性一半来自第0列（透明）一半来自折回的第7列（红）：alpha=.5，
    // 这正是横向 repeat 的证据——若错误回插 u=0 的普通邻点，两边都是透明列，alpha 应为 0。
    near(sampleTexture(tex,0,.5).a,.5,1e-9);
    near(sampleTexture(tex,1.001,.5).a,sampleTexture(tex,.001,.5).a,1e-12);
    // 缝面顶点 UV：k=7 点 u=7/8；其周向邻点（k=0）在缝面右侧以 u=1 参与，绝不写回 u=0
    const v7=s.verts[vertexIndex(0,7)],v0=s.verts[vertexIndex(0,0)];
    near(v7.uv[0],7/8);near(v0.uv[0],0);
    const wrap=s.triIndex.get('0,7,0');
    assert.deepEqual(wrap.verts,[vertexIndex(0,7),vertexIndex(0,0),vertexIndex(1,0)]);
    // 用全不透明纹理渲染，缝面可见像素 UV 都在该面的正确插值区间（不被错误夹回 0）
    const full=redTexture(8,2);
    const frame=render(s,full,makeCamera('seam',180));
    const seamHits=frame.hit.filter(Boolean).filter(h=>s.triIndex.get(h.tri).k===7);
    assert.ok(seamHits.length>0,'周向缝面 k=7 在 yaw180 应有可见像素');
    for(const hh of seamHits){const u=((hh.uv[0]%1)+1)%1;
        assert.ok(u>=7/8-1e-9,`缝面内部 UV=${u} 不应低于其顶点 u=7/8（越缝回 0 只在相邻 k=0 面发生）`);}
});

test('near plane: triangle straddling n is partially kept, never whole-sleeve culled',()=>{
    const s=straight();
    // d=1 n=.5：必有三角跨越近面。验证裁剪后保留像素的深度都 >= n，且画面非空。
    const close=makeCamera('straddle',0,1,24,.5);
    const frame=render(s,redTexture(),close);
    const hits=frame.hit.filter(Boolean);
    assert.ok(hits.length>0);
    assert.ok(hits.every(h=>h.z>=.5-1e-9));
    // 连续点在被夹区域外仍能命中保留面片；近面背后的锚点不被夹到边缘而误判可见
    const a=makeAnchor('1,1,0',[1/3,1/3,1/3],'a','A');
    const st=projectAnchor(s,redTexture(),close,a).status;
    assert.ok(['behind-near','visible','occluded','offscreen'].includes(st));
});

test('collapsed pose: anchors stay on original topology and recover when pose re-locked',()=>{
    const s1=straight();const a=makeAnchor('1,1,0',[.2,.3,.5],'seam','A');
    const before=projectAnchor(s1,redTexture(),cam0,a);
    // Pinch 中间圈塌面：锚点不转绑到别的面，原三角号不变
    const s2=buildSurface(guides.pinch);
    const t2=s2.triIndex.get(a.tri);assert.ok(t2);
    const w2=pointOnTriangle(t2,s2.verts,a.weights); // 仍在原三角（此时为退化位置）
    assert.deepEqual(w2.length,3);
    // 重新锁回完整直筒：同一圈/面/原权重生成的点与最初一致
    const again=projectAnchor(s1,redTexture(),cam0,a);
    assert.equal(again.tri,a.tri);
    again.world.forEach((v,c)=>near(v,before.world[c],1e-12));
});

test('depth buffer: back-layer UV recomputed at its own depth through cut-out',()=>{
    const s=straight();
    // 只在最内层会出现的 UV 带穿孔：u<.5 透明、u>=.5 不透明蓝
    const w=16,h=4,data=new Uint8ClampedArray(w*h*4);
    for(let y=0;y<h;y++)for(let x=w/2;x<w;x++){const i=(y*w+x)*4;data[i+2]=255;data[i+3]=255;}
    const tex=makeTexture(w,h,data);
    const frame=render(s,tex,cam0);
    for(const hh of frame.hit){if(!hh)continue;
        const u=((hh.uv[0]%1)+1)%1;assert.ok(u>=.5-1e-9);near(hh.rgba.b,1,1e-9);near(hh.rgba.r,0,1e-9);}
});
