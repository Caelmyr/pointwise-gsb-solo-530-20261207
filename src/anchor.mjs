import {parseTri,pointOnTriangle,triKey,compareTri,TRIANGLE_COUNT,RING_GAPS,RING_VERTS} from './surface.mjs';
import {project,onScreen} from './camera.mjs';
import {pickContinuous} from './raster.mjs';
import {sampleTexture,ALPHA_CUT} from './texture.mjs';

export const MAX_ANCHORS=16;
export const GROUPS=['A','B'];
let anchorSeq=0;
export function makeAnchor(tri,weights,name,group){
    const t=typeof tri==='string'?parseTri(tri):parseTri(`${tri.r},${tri.k},${tri.h}`);
    if(!Array.isArray(weights)||weights.length!==3)throw Error('重心权须为三个');
    if(weights.some(w=>!Number.isFinite(w)||w<0))throw Error('重心权须非负有限');
    const sum=weights.reduce((a,b)=>a+b,0);
    if(Math.abs(sum-1)>1e-6)throw Error('重心权和须为 1（容差 1e-6）');
    if(!GROUPS.includes(group))throw Error('检视组须为 A 或 B');
    return {id:`AN-${(anchorSeq++).toString(36).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`,tri:triKey(t),weights:weights.map(w=>w/sum),name:name||'',group,created:new Date().toISOString()};
}
export function anchorTri(anchor){const [r,k,h]=anchor.tri.split(',').map(Number);return {r,k,h};}

// 用相同圈/面/原权在当前完整姿势重新生成三维点（不绑最近的另一面）。
export function anchorWorld(surface,anchor){
    const t=surface.triIndex.get(anchor.tri);
    if(!t)throw Error('锚点原三角号在当前袖管上不存在');
    return pointOnTriangle(t,surface.verts,anchor.weights);
}
// 对锚点连续投影位置用同一实际表面材质与前后深度再求一次命中，比较原表面位置。
// 分别说明：近面后、图外、被挡、材质 alpha 不够、命中。
export function projectAnchor(surface,tex,cam,anchor){
    const t=surface.triIndex.get(anchor.tri);
    const world=anchorWorld(surface,anchor);
    const pr=project(world,cam);
    const base={anchor:anchor.id,tri:anchor.tri,weights:anchor.weights,world,screen:[pr.sx,pr.sy],depth:pr.z};
    if(pr.z<cam.n-1e-9)return {...base,status:'behind-near',reason:`锚点深度 Z=${pr.z.toFixed(4)} 在近面 n=${cam.n} 之后，不参与画面`,hit:null};
    if(!onScreen(pr.sx,pr.sy))return {...base,status:'offscreen',reason:`投影 (${pr.sx.toFixed(2)},${pr.sy.toFixed(2)}) 落在 64×64 图外`,hit:null};
    const any=pickContinuous(surface,tex,cam,pr.sx,pr.sy,'any');
    if(!any)return {...base,status:'no-surface',reason:'投影位置没有任何保留下面片覆盖（可能被近面裁掉）',hit:null};
    const sameTri=any.tri===anchor.tri;
    const nearPoint=Math.hypot(any.world[0]-world[0],any.world[1]-world[1],any.world[2]-world[2])<=1e-6;
    if(!(sameTri&&nearPoint)){
        const blocker=any.pass?`原三角 ${any.tri}`:`原三角 ${any.tri}（自身材质未穿孔）`;
        return {...base,status:'occluded',reason:`被 ${blocker} 挡在前面（锚点 Z=${pr.z.toFixed(4)}，前面 Z=${any.z.toFixed(4)}）`,hit:any};
    }
    if(!any.pass){
        const rgba=sampleTexture(tex,any.uv[0],any.uv[1]);
        return {...base,status:'alpha-fail',reason:`所在材质取样 alpha=${rgba.a.toFixed(4)} 低于穿孔阈值 ${ALPHA_CUT}，不写颜色与命中`,hit:any};
    }
    return {...base,status:'visible',reason:'通过近面、图内、未被挡且材质穿孔，实际可检',hit:any};
}
export function countCheckable(surface,tex,cam,anchors){
    const rows=anchors.map(a=>({group:a.group,...projectAnchor(surface,tex,cam,a)}));
    const counts={A:0,B:0};
    for(const r of rows)if(r.status==='visible')counts[r.group]++;
    return {rows,counts};
}
// 编辑动作流水，撤销按动作逆放；锚点本身只存拓扑位置。
export function applyAction(anchors,action){
    if(action.type==='add'){
        if(anchors.length>=MAX_ANCHORS)throw Error(`表面锚点最多 ${MAX_ANCHORS} 点`);
        if(anchors.some(a=>a.id===action.anchor.id))throw Error('锚点已存在');
        return [...anchors,action.anchor];
    }
    if(action.type==='delete'){
        const target=anchors.find(a=>a.id===action.anchorId);
        if(!target)throw Error('待删锚点不存在');
        action.anchor=target; // 供撤销复原
        return anchors.filter(a=>a.id!==action.anchorId);
    }
    throw Error('未知锚点动作');
}
export function undoAction(anchors,action){
    if(action.type==='add')return anchors.filter(a=>a.id!==action.anchor.id);
    if(action.type==='delete')return [...anchors,action.anchor];
    throw Error('未知锚点动作');
}
export {triKey,compareTri,TRIANGLE_COUNT,RING_GAPS,RING_VERTS};
