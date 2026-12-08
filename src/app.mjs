import {bones,choices,guides,stations} from './stock.mjs';
import {mesh,minimum} from './mesh.mjs';
import {limits,orders} from './orders.mjs';
import {blank,lock,seal} from './journal.mjs';
import {begin,readNext,receipt} from './receiver.mjs';
import {snapshot,restore,boneCSV,meshCSV,gateCSV,oldPlot,drawMesh} from './archive.mjs';
import {mountNormalStation} from './normal-station.mjs';

const $=id=>document.getElementById(id);
const fresh=()=>`SR-${crypto.randomUUID().slice(0,8).toUpperCase()}`;
const fmt=x=>x.toFixed(6);
const full=()=>s.angles.length===5;
const current=()=>runs.find(r=>r.station===selected);
let s=blank('work',fresh());
let lim={cost:6,radius:.7};
let runs=[],selected=null,adopted=null,samples=[],offers=[];

function download(name,data,mime){
    const blob=data instanceof Blob?data:new Blob([data],{type:mime});
    const address=URL.createObjectURL(blob),anchor=document.createElement('a');
    anchor.href=address;anchor.download=name;anchor.click();
    setTimeout(()=>URL.revokeObjectURL(address),7000);
}
function act(change){
    try{change();$('message').textContent='';render();}
    catch(error){$('message').textContent=error.message;}
}
function doLock(angle){
    const next=lock(s,angle,lim);
    if(adopted&&adopted[s.angles.length]!==angle)adopted=null;
    s=next;
}
function renderPose(){
    const pos=s.angles.length;
    $('guide').textContent=`原衣角档 ${guides[s.mode].join('° / ')}°`;
    $('bones').innerHTML=bones.map((b,i)=>`<div class="${i<pos?'locked':''}"><small>${b}</small><span>${i<pos?s.angles[i]+'°':'待锁'}</span></div>`).join('');
    $('angle').innerHTML=full()?'':choices(s.mode,pos).map(v=>`<option value="${v}">${v}°</option>`).join('');
    if(!full())$('angle').value=String(guides[s.mode][pos]);
    for(const id of ['angle','lock'])$(id).disabled=full();
    for(const id of ['keep','meshcsv','truepng'])$(id).disabled=!full();
    $('physical').textContent=`已实际锁 ${pos}/5 · 已付 ${s.spent} 币${full()?' · 原封 '+seal(s):''}`;
    oldPlot($('old'));drawMesh($('mesh'),s.angles);
    $('sections').innerHTML=full()?mesh(s.angles).map(r=>`<tr><td>${r.link}</td><td>${r.weight}</td><td>${r.z}</td><td>${fmt(r.radius)}</td></tr>`).join(''):'';
    $('section-status').textContent=full()?`12 个实际权圈 · 最小半径 ${fmt(minimum(s.angles))}`:'实锁五骨后读取截面。';
    $('samples').innerHTML=samples.map(t=>`<p>${t.mode} · ${seal(t)} · ${t.angles.join(' / ')} · 最小半径 ${fmt(minimum(t.angles))}</p>`).join('');
}
function renderOrders(){
    $('max-cost').value=lim.cost;$('min-radius').value=lim.radius;
    const data=orders(s,lim);offers=data.front;
    $('plan-status').textContent=s.mode!=='work'?'班用轴套可开续衣工单。':full()?'五骨均已实锁。':`${data.eligible.length} 份可行 · ${offers.length} 份非劣${offers.length?'':' · 硬限下无续衣方案，原锁保留'}`;
    $('orders').innerHTML=offers.map((o,i)=>`<div class="order"><strong>${o.cost} 币 · ${fmt(o.radius)}</strong><p>${o.angles.join('° / ')}°</p><button data-adopt="${i}">采用</button></div>`).join('');
    $('adopted').textContent=adopted?`已采用 ${adopted.join(' / ')} · 待锁 ${adopted.slice(s.angles.length).join(' / ')||'已齐'}`:'尚未采用工单。';
    $('next').disabled=!adopted||full();$('drop').disabled=!adopted;
}
function renderGate(){
    const r=current();
    $('begin').disabled=!full();$('read').disabled=!r||r.rows.length===4;$('gatecsv').disabled=!r;
    $('receipts').innerHTML=runs.map(v=>`<button data-station="${v.station}">${stations[v.station].serial} · ${v.rows.length}/4</button>`).join('');
    $('gate-status').textContent='实锁五骨后接取原封。';$('readings').innerHTML='';
    if(!r)return;
    const result=receipt(s,r),status={accept:'收',reject:'退',pending:'待补'}[result.status];
    $('gate-status').textContent=`原封 ${r.source} · ${stations[r.station].serial} · 实 ${status}${result.radius===null?'':' · 最小半径 '+fmt(result.radius)} · 硬线 0.94`;
    $('readings').innerHTML=r.rows.map(row=>{
        const r=row.observed;
        return `<tr><td>${row.ordinal}</td><td>${bones[row.span]}-${bones[row.span+1]}</td><td>${r?row.weight:'遮读'}</td><td>${r?r.z:'—'}</td><td>${r?fmt(r.radius):'—'}</td></tr>`;
    }).join('');
}
function render(){renderPose();renderOrders();renderGate();normalStation?.syncSource();}
$('new').onclick=()=>act(()=>{s=blank($('mode').value,fresh());runs=[];selected=null;adopted=null;});
$('lock').onclick=()=>act(()=>doLock(Number($('angle').value)));
$('keep').onclick=()=>act(()=>{if(!samples.some(t=>seal(t)===seal(s)))samples.push(s);});
$('limits').onsubmit=e=>{e.preventDefault();act(()=>{lim=limits({cost:$('max-cost').valueAsNumber,radius:$('min-radius').valueAsNumber});});};
$('orders').onclick=e=>{if(e.target.dataset.adopt!==undefined)act(()=>{adopted=offers[Number(e.target.dataset.adopt)].angles;});};
$('next').onclick=()=>act(()=>doLock(adopted[s.angles.length]));
$('drop').onclick=()=>act(()=>{adopted=null;});
$('begin').onclick=()=>act(()=>{selected=$('station').value;if(!current())runs.push(begin(s,selected));});
$('read').onclick=()=>act(()=>{const r=current();runs=runs.map(v=>v===r?readNext(s,r):v);});
$('receipts').onclick=e=>{if(e.target.dataset.station)act(()=>{selected=e.target.dataset.station;});};
$('oldpng').onclick=()=>$('old').toBlob(b=>download('old-axis.png',b,'image/png'));
$('truepng').onclick=()=>$('mesh').toBlob(b=>download('true-sleeve.png',b,'image/png'));
$('bonecsv').onclick=()=>download('bone-locks.csv',boneCSV(s),'text/csv');
$('meshcsv').onclick=()=>download('sleeve-vertices.csv',meshCSV(s),'text/csv');
$('gatecsv').onclick=()=>download('ring-receipt.csv',gateCSV(s,current()),'text/csv');
$('save').onclick=()=>download('sleeve-shift.json',JSON.stringify(snapshot(s,lim,runs,selected,adopted,samples),null,2),'application/json');
function applyArchive(raw){
    const t=restore(raw);
    s=t.session;lim=t.limits;runs=t.runs;selected=t.selected;adopted=t.adopted;samples=t.samples;
    $('mode').value=s.mode;
    render();
    return t;
}
$('open').onchange=async e=>{
    const file=e.target.files[0];if(!file)return;
    try{
        const raw=JSON.parse(await file.text());
        act(()=>applyArchive(raw));
    }catch(error){$('message').textContent=error.message;}
    finally{e.target.value='';}
};
const normalStation=mountNormalStation(document.getElementById('normal-station'),{
    getSession:()=>s,
    getLimits:()=>lim,
    getArchiveSnapshot:()=>snapshot(s,lim,runs,selected,adopted,samples),
    restoreArchive:applyArchive,
    download,
});
render();
