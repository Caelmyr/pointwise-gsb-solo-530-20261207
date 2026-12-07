import {writeFileSync} from 'node:fs';
import {guides} from '../src/stock.mjs';
import {buildSurface,vertexIndex} from '../src/surface.mjs';
import {makeCamera,project} from '../src/camera.mjs';
import {makeTexture} from '../src/texture.mjs';
import {render,pixelHit,pickContinuous,frameBytes} from '../src/raster.mjs';
import {makeAnchor,countCheckable,projectAnchor} from '../src/anchor.mjs';
import {adoptInspection,planLimits} from '../src/plan.mjs';
import {blank,lock} from '../src/journal.mjs';
import {encodePNG} from '../src/png-codec.mjs';

const red=()=>{const d=new Uint8ClampedArray(16);for(let i=0;i<4;i++){d[i*4]=255;d[i*4+3]=255;}return makeTexture(2,2,d);};
const s=buildSurface(guides.straight);
const p0=s.verts[vertexIndex(0,0)].pos;
const pr=project(p0,makeCamera('C0',0));
console.log('ring0v0 world',p0,'cam',pr.cam,'screen',[pr.sx,pr.sy]);
const anchors=[['1,1,0','A'],['1,2,0','A'],['1,5,0','B'],['1,6,0','B']].map(([t,g])=>makeAnchor(t,[1/3,1/3,1/3],t,g));
for(const yaw of [0,90,180])console.log('yaw',yaw,JSON.stringify(countCheckable(s,red(),makeCamera('y'+yaw,yaw),anchors).counts));

const w=4,hgt=4,data=new Uint8ClampedArray(w*hgt*4);
for(let y=0;y<hgt;y++)for(let x=0;x<w;x++){const i=(y*w+x)*4;const solid=(x+y)%2===0;
 data[i]=solid?40+x*50:0;data[i+1]=solid?30+y*50:0;data[i+2]=200;data[i+3]=solid?255:0;}
const tex=makeTexture(w,hgt,data);
const cam=makeCamera('C0',0);
const frame=render(s,tex,cam);
const bytes=frameBytes(frame);
writeFileSync('scratch/proof-red.png',encodePNG(64,64,frameBytes(render(s,red(),cam))));
writeFileSync('scratch/proof-alpha.png',encodePNG(64,64,bytes));
let solidPx=0,holePx=0;for(let q=3;q<bytes.length;q+=4){if(bytes[q]===255)solidPx++;else if(bytes[q]===0)holePx++;}
console.log('alpha frame solid/transparent pixels',solidPx,holePx);
const idx=frame.hit.findIndex(Boolean);const hit=pixelHit(frame,idx%64,Math.floor(idx/64));
console.log('sample hit',{tri:hit.tri,bary:hit.bary.map(x=>+x.toFixed(5)),uv:hit.uv.map(x=>+x.toFixed(5)),
 rgba:Object.fromEntries(Object.entries(hit.rgba).map(([k,v])=>[k,+v.toFixed(4)])),z:+hit.z.toFixed(5)});
let punched=null;
for(let i=0;i<4096&&!punched;i++){const px=i%64,py=Math.floor(i/64);const any=pickContinuous(s,tex,cam,px+.5,py+.5,'any');if(any&&!any.pass)punched={px,py,any};}
const through=pickContinuous(s,tex,cam,punched.px+.5,punched.py+.5,'alpha');
console.log('punched pixel',punched.px,punched.py,'front-fail tri',punched.any.tri,'uv',punched.any.uv.map(x=>+x.toFixed(4)),
 'through',through?`${through.tri} @z${through.z.toFixed(4)}`:'none');

const close=makeCamera('near',0,1,24,.5);
const cf=render(s,red(),close);
let cnt=0,minZ=Infinity;for(const hh of cf.hit)if(hh){cnt++;minZ=Math.min(minZ,hh.z);}
console.log('near clip written pixels',cnt,'min depth',+minZ.toFixed(4),'(>=0.5)');
console.log('near anchor B1 status:',projectAnchor(s,red(),close,anchors[2]).status);

const session=guides.straight.reduce((x,v)=>lock(x,v,{cost:6,radius:0}),blank('straight','SR-PROOF1'));
const cams=[makeCamera('y0',0),makeCamera('y90',90),makeCamera('y180',180)];
const out=adoptInspection(s,red(),session,cams,anchors,planLimits({minA:0,minB:0}),null);
console.log('adopted',out.adopted.cameraId,JSON.stringify(out.adopted.counts),
 'alts',out.adopted.alternatives.map(a=>`${a.cameraId}:${JSON.stringify(a.counts)} ${a.trade}`));
const blocked=adoptInspection(s,red(),session,cams,anchors,planLimits({minA:2,minB:2}),out.adopted);
console.log('hard(2,2) deliverable',blocked.deliverable,'kept',blocked.adopted.cameraId);
