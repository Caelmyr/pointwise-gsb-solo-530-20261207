import {bones,stations} from './stock.mjs';
import {mesh} from './mesh.mjs';
import {seal,replay} from './journal.mjs';
import {limits} from './orders.mjs';
import {begin,readNext,receipt} from './receiver.mjs';
export function snapshot(s,raw,runs,selected,adopted,samples){return {format:'sleeve-rig-v1',session:s,limits:limits(raw),runs,selected,adopted,samples};}
export function restore(raw){
    if(raw?.format!=='sleeve-rig-v1'||!Array.isArray(raw.runs)||!Array.isArray(raw.samples))throw Error('不明原衣班档');const session=replay(raw.session),lim=limits(raw.limits);
    if(raw.runs.length>3||new Set(raw.runs.map(r=>r.station)).size!==raw.runs.length)throw Error('重复真接台');
    const runs=raw.runs.map(r=>{let v=begin(session,r.station);for(const _ of r.rows)v=readNext(session,v);if(JSON.stringify(v)!==JSON.stringify(r))throw Error('实际圈权或接台原封不符');return v;});
    if(raw.selected!==null&&!runs.some(r=>r.station===raw.selected))throw Error('原接台号不符');
    const samples=raw.samples.map(x=>{let s=replay(x);seal(s);return s;});
    if(raw.adopted!==null&&(!Array.isArray(raw.adopted)||raw.adopted.length!==5||session.angles.some((v,i)=>v!==raw.adopted[i])))throw Error('工单与已锁骨不同');
    return {session,limits:lim,runs,selected:raw.selected,adopted:raw.adopted,samples};
}
const csv=(h,rs)=>[h,...rs].map(r=>r.map(v=>v===null?'':String(v)).join(',')).join('\n')+'\n';
export function boneCSV(s){return csv(['lot','seal','bone','degrees','fee','cost'],s.entries.map(r=>[s.lot,s.angles.length===5?seal(s):'',r.bone,r.degrees,r.fee,r.total]));}
export function meshCSV(s){return csv(['source','span','weight_right','z','vertex','x','y','radius'],mesh(s.angles).flatMap(r=>r.vertices.map((p,i)=>[seal(s),r.link,r.weight,r.z,i+1,p[0],p[1],Math.hypot(p[0],p[1])])));}
export function gateCSV(s,r){return csv(['source','station','span','local_weight_right','ring_z','vertex','x','y','radius','result'],r.rows.flatMap(v=>v.observed?v.observed.vertices.map((p,i)=>[r.source,stations[r.station].serial,v.span,v.weight,p[2],i+1,p[0],p[1],Math.hypot(p[0],p[1]),receipt(s,r).status]):[[r.source,stations[r.station].serial,v.span,null,null,null,null,null,null,receipt(s,r).status]]));}
export function oldPlot(canvas){const ctx=canvas.getContext('2d');ctx.fillStyle='#243b43';ctx.fillRect(0,0,320,180);ctx.strokeStyle='#89bed2';ctx.lineWidth=5;ctx.beginPath();ctx.moveTo(34,90);ctx.lineTo(286,90);ctx.stroke();ctx.fillStyle='#efd9b1';for(let i=0;i<5;i++){ctx.beginPath();ctx.arc(34+63*i,90,9,0,2*Math.PI);ctx.fill();}}
function point(p){return [55+p[2]*110+12*p[0],155-48*p[1]-12*p[0]];}
export function drawMesh(canvas,a){const ctx=canvas.getContext('2d');ctx.fillStyle='#e5eee9';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.strokeStyle='#71858b';ctx.setLineDash([6,4]);ctx.beginPath();ctx.moveTo(30,155);ctx.lineTo(535,155);ctx.stroke();ctx.setLineDash([]);
    if(a.length===5){const rings=mesh(a);ctx.strokeStyle='#829b9c';ctx.lineWidth=1.4;for(let j=1;j<rings.length;j++)for(let k=0;k<8;k++){const [x,y]=point(rings[j-1].vertices[k]),[X,Y]=point(rings[j].vertices[k]);ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(X,Y);ctx.stroke();}
       rings.forEach(r=>{ctx.strokeStyle=r.radius<.7?'#b64e3b':'#24627a';ctx.lineWidth=2.5;ctx.beginPath();r.vertices.forEach((p,k)=>{const [x,y]=point(p);k?ctx.lineTo(x,y):ctx.moveTo(x,y);});ctx.closePath();ctx.stroke();r.vertices.forEach(p=>{let [x,y]=point(p);ctx.fillStyle=r.radius<.7?'#b64e3b':'#2d486b';ctx.beginPath();ctx.arc(x,y,2.6,0,2*Math.PI);ctx.fill();});});}
    ctx.fillStyle='#3a5b67';ctx.font='bold 18px system-ui';for(let i=0;i<5;i++){ctx.beginPath();ctx.arc(55+110*i,155,5,0,2*Math.PI);ctx.fill();ctx.fillText(bones[i],48+110*i,215);}}
