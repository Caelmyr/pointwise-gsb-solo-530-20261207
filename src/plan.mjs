import {cameraSet} from './camera.mjs';
import {countCheckable} from './anchor.mjs';
import {render,frameBytes} from './raster.mjs';

export function planLimits(raw){
    const minA=Number(raw?.minA),minB=Number(raw?.minB);
    if(!Number.isInteger(minA)||!Number.isInteger(minB)||minA<0||minB<0||minA>16||minB>16)throw Error('两组最低可检点数须为 0 至 16 的整数');
    return {minA,minB};
}
function dominates(p,q){ // p 实际可检数支配 q：不少且一项更多
    return p.A>=q.A&&p.B>=q.B&&(p.A>q.A||p.B>q.B);
}
// 对本次有限相机集逐个实算；不接受预置统计，相机 id 不参与排序，只作最后平手的输入序兜底。
export function evaluateCameras(surface,tex,cameras,anchors,lim){
    const cams=cameras;
    const rows=cams.map((cam,index)=>{
        const {counts,rows:anchorRows}=countCheckable(surface,tex,cam,anchors);
        return {index,camera:cam,counts,feasible:counts.A>=lim.minA&&counts.B>=lim.minB,anchorRows};
    });
    const feasible=rows.filter(r=>r.feasible);
    const front=feasible.filter(p=>!feasible.some(q=>dominates(q.counts,p.counts)));
    // 中立确定性采用规则（两组未指定优先级）：总数多 → 短板高 → A 多 → B 多 → 输入序。
    const ranked=[...front].sort((p,q)=>
        (q.counts.A+q.counts.B)-(p.counts.A+p.counts.B)
        ||Math.min(q.counts.A,q.counts.B)-Math.min(p.counts.A,p.counts.B)
        ||q.counts.A-p.counts.A||q.counts.B-p.counts.B||p.index-q.index);
    return {rows,feasible,front,ranked};
}
// 实际采用一份并冻结其全部输入；旧冻结图在不可交时继续保留，不套旧通过结论。
export function adoptInspection(surface,tex,session,cameras,anchors,lim,prevAdopted){
    const cams=cameraSet(cameras);
    const ev=evaluateCameras(surface,tex,cams,anchors,lim);
    if(!ev.ranked.length)return {adopted:prevAdopted??null,evaluation:ev,deliverable:false,
        reason:prevAdopted?'本次相机集无满足硬限者，保留上一份已采用检视（属原姿原材质），当前稿不作通过结论':'本次相机集无满足硬限者，且无上一份已采用检视'};
    const pick=ev.ranked[0];
    const frame=render(surface,tex,pick.camera);
    const adopted={
        cameraId:pick.camera.id,camera:pick.camera,counts:pick.counts,limits:{...lim},
        frozen:{session:structuredClone(session),mode:session.mode,lot:session.lot,angles:[...session.angles],
            texture:{width:tex.width,height:tex.height,data:Array.from(tex.data)},
            anchors:structuredClone(anchors),camera:structuredClone(pick.camera)},
        png:b64(frameBytes(frame)),adoptedAt:new Date().toISOString(),
        alternatives:ev.ranked.slice(1).map(r=>({cameraId:r.camera.id,camera:r.camera,counts:r.counts,
            trade:tradeWords(pick.counts,r.counts)}))
    };
    return {adopted,evaluation:ev,deliverable:true,reason:'已实际采用一份非支配检视'};
}
function tradeWords(a,b){
    const dA=a.A-b.A,dB=a.B-b.B;
    const parts=[];
    if(dA>0)parts.push(`对照图 A 组少 ${dA} 点`);
    if(dB>0)parts.push(`对照图 B 组少 ${dB} 点`);
    if(dA<0)parts.push(`对照图 A 组多 ${-dA} 点`);
    if(dB<0)parts.push(`对照图 B 组多 ${-dB} 点`);
    return parts.join('，')||'可检数相同';
}
// 按需为对照相机实渲一张实际 PNG（同一材质与深度流程）。
export function renderAlternative(surface,tex,camera){
    const frame=render(surface,tex,camera);
    return {png:b64(frameBytes(frame)),frame};
}
export function b64(bytes){
    let bin='';for(const b of bytes)bin+=String.fromCharCode(b);
    return 'data:image/png;base64,'+btoa(bin);
}
