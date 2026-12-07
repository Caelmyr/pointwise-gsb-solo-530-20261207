import {replay,seal} from './journal.mjs';
import {makeTexture} from './texture.mjs';
import {cameraSet} from './camera.mjs';
import {buildSurface,parseTri} from './surface.mjs';
import {makeAnchor,applyAction,undoAction,countCheckable,MAX_ANCHORS,GROUPS} from './anchor.mjs';
import {planLimits} from './plan.mjs';
import {render,frameBytes} from './raster.mjs';

export const INSPECTION_FORMAT='sleeve-rig-inspection-v1';
export function signature(session,tex,cameras,anchors,limits){
    let h=2166136261;
    const body=JSON.stringify([session.lot,session.mode,session.angles,tex.width,tex.height,Array.from(tex.data),
        cameras.map(c=>[c.id,c.yaw,c.d,c.f,c.n]),anchors.map(a=>[a.tri,a.weights,a.group,a.name]),limits.minA,limits.minB]);
    for(const ch of body){h^=ch.charCodeAt(0);h=Math.imul(h,16777619);}
    return 'TX-'+(h>>>0).toString(16).padStart(8,'0').toUpperCase();
}
export function saveShift({session,tex,cameras,anchors,actions,limits,adopted,viewCameraId}){
    if(session.angles.length!==5)throw Error('贴纹检视只保存锁全五骨的原姿');
    const cams=cameraSet(cameras),lim=planLimits(limits);
    if(anchors.length>MAX_ANCHORS)throw Error('锚点数超限');
    return {format:INSPECTION_FORMAT,session:structuredClone(session),
        texture:{width:tex.width,height:tex.height,data:Array.from(tex.data)},
        cameras:cams,anchors:structuredClone(anchors),actions:structuredClone(actions),
        limits:lim,adopted:structuredClone(adopted),viewCameraId:viewCameraId??cams[0].id,savedAt:new Date().toISOString()};
}
export function restoreShift(raw){
    if(raw?.format!==INSPECTION_FORMAT)throw Error('不明贴纹班档');
    const session=replay(raw.session);seal(session);
    const tex=makeTexture(raw.texture.width,raw.texture.height,new Uint8ClampedArray(raw.texture.data));
    const cameras=cameraSet(raw.cameras);
    const lim=planLimits(raw.limits);
    if(!Array.isArray(raw.anchors)||raw.anchors.length>MAX_ANCHORS)throw Error('锚点记录不符');
    const anchors=[];
    for(const a of raw.anchors){
        const t=parseTri(a.tri);
        if(!GROUPS.includes(a.group))throw Error('锚点组别不符');
        anchors.push(makeAnchor(t,a.weights,typeof a.name==='string'?a.name:'',a.group));
    }
    // 编辑动作必须能重放出同一锚点集（按拓扑位置比对，不含易失 id/时间戳）；撤销链同样可回放。
    const key=a=>`${a.tri}|${a.weights.join('/')}|${a.group}|${a.name}`;
    if(Array.isArray(raw.actions)&&raw.actions.length){
        let replay1=[];for(const act of raw.actions)replay1=applyAction(replay1,structuredClone(act));
        if(replay1.length!==anchors.length||JSON.stringify(replay1.map(key).sort())!==JSON.stringify(anchors.map(key).sort()))throw Error('编辑动作与锚点集不符');
    }
    let adopted=raw.adopted??null,adoptedStale=false,staleReasons=[];
    if(adopted){
        adopted=verifyAdopted(adopted);
        // 当前稿（同名换纹理、改姿势、换近面/相机）与冻结输入不一致：旧图仍可打开看，但立即标 stale，不套旧通过结论。
        const f=adopted.frozen;
        if(session.lot!==f.session.lot||session.mode!==f.session.mode||JSON.stringify(session.angles)!==JSON.stringify(f.session.angles))staleReasons.push('当前原姿与冻结原姿不同');
        if(tex.width!==f.texture.width||tex.height!==f.texture.height||tex.data.some((v,i)=>v!==f.texture.data[i]))staleReasons.push('当前纹理真实像素与冻结纹理不同');
        const live=cameras.find(c=>c.id===adopted.cameraId);
        if(!live)staleReasons.push('冻结相机已不在当前相机集');
        else if(JSON.stringify(live)!==JSON.stringify(f.camera))staleReasons.push('冻结相机参数（含近面）已改');
        adoptedStale=staleReasons.length>0;
        adopted={...adopted,stale:adoptedStale,staleReasons};
    }
    const viewCameraId=cameras.some(c=>c.id===raw.viewCameraId)?raw.viewCameraId:cameras[0].id;
    return {session,tex,cameras,anchors,actions:Array.isArray(raw.actions)?raw.actions:[],limits:lim,adopted,adoptedStale,staleReasons,viewCameraId};
}
// 冻结检视必须从原姿、原纹理真实像素、原相机重算；缓存 PNG/可见数不能替代复算。
function verifyAdopted(adopted){
    const f=adopted.frozen;
    if(!f)throw Error('已采用检视缺少冻结输入');
    const session=replay(f.session);
    const tex=makeTexture(f.texture.width,f.texture.height,new Uint8ClampedArray(f.texture.data));
    const cam=cameraSet([f.camera])[0];
    const surface=buildSurface(session.angles);
    const frame=render(surface,tex,cam);
    const expect=frameBytes(frame);
    const got=pngDataURLToBytes(adopted.png);
    if(got.length!==expect.length||got.some((v,i)=>v!==expect[i]))throw Error('冻结检视 PNG 与真实输入复算不符');
    const {counts}=countCheckable(surface,tex,cam,f.anchors);
    if(counts.A!==adopted.counts.A||counts.B!==adopted.counts.B)throw Error('冻结检视可检数与复算不符');
    return adopted;
}
function pngDataURLToBytes(url){
    if(typeof url!=='string'||!url.startsWith('data:image/png;base64,'))throw Error('冻结 PNG 数据缺失');
    const bin=atob(url.slice('data:image/png;base64,'.length));
    return Uint8ClampedArray.from(bin,c=>c.charCodeAt(0));
}
// 撤销在恢复后的实时锚点集上继续可用。
export {applyAction,undoAction};
