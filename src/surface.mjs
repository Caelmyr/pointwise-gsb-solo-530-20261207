import {mesh} from './mesh.mjs';

export const RING_COUNT=12;
export const RING_VERTS=8;
export const RING_GAPS=RING_COUNT-1;
export const TRIANGLE_COUNT=RING_GAPS*RING_VERTS*2;

// 原拓扑：12 圈 × 每圈 8 顶点，顶点号 (r,k) -> r*8+k，圈按 CSV 原顺序、圈内 0 起编号。
export function vertexIndex(r,k){return r*RING_VERTS+k;}
export function triKey(t){return `${t.r},${t.k},${t.h}`;}
export function parseTri(text){
    const parts=String(text).trim().split(/\s*,\s*/).map(Number);
    if(parts.length!==3||parts.some(v=>!Number.isInteger(v)))throw Error('原三角号应为 r,k,半面');
    const [r,k,h]=parts;
    if(r<0||r>RING_GAPS-1||k<0||k>RING_VERTS-1||(h!==0&&h!==1))throw Error('原三角号越界');
    return {r,k,h};
}
// 稳定三角号排序：先 r 再 k 再半面，与当前坐标无关。
export function compareTri(a,b){return a.r-b.r||a.k-b.k||a.h-b.h;}

export function buildSurface(angles){
    const rings=mesh(angles);
    if(rings.length!==RING_COUNT)throw Error('原页锁全姿势才能建开口袖管');
    const verts=[];
    for(let r=0;r<RING_COUNT;r++){
        for(let k=0;k<RING_VERTS;k++){
            const pos=rings[r].vertices[k];
            verts.push({r,k,pos,uv:[k/RING_VERTS,(rings[r].z-.25)/3.5]});
        }
    }
    const tris=[];
    for(let r=0;r<RING_GAPS;r++){
        for(let k=0;k<RING_VERTS;k++){
            const a=vertexIndex(r,k), b=vertexIndex(r,(k+1)%RING_VERTS);
            const c=vertexIndex(r+1,(k+1)%RING_VERTS), d=vertexIndex(r+1,k);
            // 面级 UV：最后一面越过周向缝时，两个跨缝 k=0 点（b 在 r 圈、c 在 r+1 圈）右端取 u=1，不连回 0 插值。
            const wrapVerts=k===RING_VERTS-1?new Set([b,c]):new Set();
            const faceUV=vi=>{const base=verts[vi].uv;
                if(wrapVerts.has(vi))return [1,base[1]];return [base[0],base[1]];};
            // 固定拆面，号不因坐标排序改变；半面 0=(a,b,c)，半面 1=(a,c,d)
            tris.push({r,k,h:0,verts:[a,b,c],bary:[[1,0,0],[0,1,0],[0,0,1]],uvs:[faceUV(a),faceUV(b),faceUV(c)]});
            tris.push({r,k,h:1,verts:[a,c,d],bary:[[1,0,0],[0,1,0],[0,0,1]],uvs:[faceUV(a),faceUV(c),faceUV(d)]});
        }
    }
    const triIndex=new Map(tris.map(t=>[triKey(t),t]));
    return {rings,verts,tris,triIndex};
}

// 退化三角面（共线/塌面）不参与命中，阈值固定不随姿势放宽。
export function degenerate(t,verts,eps=1e-12){
    const [a,b,c]=t.verts.map(i=>verts[i].pos);
    const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2];
    const vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];
    const cx=uy*vz-uz*vy, cy=uz*vx-ux*vz, cz=ux*vy-uy*vx;
    return cx*cx+cy*cy+cz*cz<eps*eps;
}

// 按原三角重心权在当前姿势上重生成三维点（锚点只存拓扑，不存屏幕坐标）。
export function pointOnTriangle(t,verts,weights){
    const ps=t.verts.map(i=>verts[i].pos);
    const out=[0,0,0];
    for(let c=0;c<3;c++)for(let i=0;i<3;i++)out[c]+=weights[i]*ps[i][c];
    return out;
}
