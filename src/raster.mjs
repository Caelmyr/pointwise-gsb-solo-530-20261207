import {toCamera,onScreen,IMAGE,CENTER} from './camera.mjs';
import {degenerate,triKey,compareTri} from './surface.mjs';
import {sampleTexture,ALPHA_CUT} from './texture.mjs';

const EPS=1e-12;
// 顶点属性：世界坐标、面级 UV、原三角重心、相机空间坐标。1/Z 在光栅时按各点单独取。
function cameraVertex(vert,uv,cam,bary){
    const camPos=toCamera(vert.pos,cam);
    return {pos:vert.pos,uv,bary,cam:camPos};
}
// 在相机空间按 Z>=n 裁剪（单遍 Sutherland–Hodgman），保留原三角重心与纹理坐标；不能先透视再夹屏幕点。
function clipNear(verts,n){
    let poly=verts;
    const next=[];
    for(let i=0;i<poly.length;i++){
        const A=poly[i],B=poly[(i+1)%poly.length];
        const inA=A.cam[2]>=n-EPS,inB=B.cam[2]>=n-EPS;
        if(inA&&inB)next.push(B);
        else if(inA&&!inB)next.push(interp(A,B,(n-A.cam[2])/(B.cam[2]-A.cam[2])));
        else if(!inA&&inB){next.push(interp(A,B,(n-A.cam[2])/(B.cam[2]-A.cam[2])));next.push(B);}
    }
    return next.length>=3?next:[];
}
function interp(A,B,t){
    const lerp=(a,b)=>a+(b-a)*t;
    return {
        pos:[lerp(A.pos[0],B.pos[0]),lerp(A.pos[1],B.pos[1]),lerp(A.pos[2],B.pos[2])],
        uv:[lerp(A.uv[0],B.uv[0]),lerp(A.uv[1],B.uv[1])],
        bary:[lerp(A.bary[0],B.bary[0]),lerp(A.bary[1],B.bary[1]),lerp(A.bary[2],B.bary[2])],
        cam:[lerp(A.cam[0],B.cam[0]),lerp(A.cam[1],B.cam[1]),lerp(A.cam[2],B.cam[2])]
    };
}
function screen(v,f){return [CENTER+f*v.cam[0]/v.cam[2],CENTER-f*v.cam[1]/v.cam[2]];}

// 屏幕重心（屏幕三角形内的面积权），仅用于定位；透视量按各点 1/Z 归一化。
function screenBary(sx,sy,p0,p1,p2){
    const den=(p1[1]-p2[1])*(p0[0]-p2[0])+(p2[0]-p1[0])*(p0[1]-p2[1]);
    if(Math.abs(den)<1e-15)return null;
    const l0=((p1[1]-p2[1])*(sx-p2[0])+(p2[0]-p1[0])*(sy-p2[1]))/den;
    const l1=((p2[1]-p0[1])*(sx-p2[0])+(p0[0]-p2[0])*(sy-p2[1]))/den;
    const l2=1-l0-l1;
    return [l0,l1,l2];
}
// 透视校正后的表面权（UV、原三角重心、深度共用同一归一化）。
// 入参 w* 已是各顶点 1/Z；屏幕重心 lam 只用于按 1/Z 重归一化，本身不当表面权。
function perspectiveWeights(lam,invZ){
    const parts=lam.map((l,i)=>l*invZ[i]);
    const sum=parts.reduce((a,b)=>a+b,0);
    return {weights:parts.map(v=>v/sum),invZSum:sum};
}
function interpolate(lam,verts){
    const inv=verts.map(v=>1/v.cam[2]);
    const {weights:w,invZSum}=perspectiveWeights(lam,inv);
    const pos=[0,0,0],uv=[0,0],bary=[0,0,0];
    for(let i=0;i<3;i++){
        for(let c=0;c<3;c++)pos[c]+=w[i]*verts[i].pos[c];
        for(let c=0;c<2;c++)uv[c]+=w[i]*verts[i].uv[c];
        for(let c=0;c<3;c++)bary[c]+=w[i]*verts[i].bary[c];
    }
    // 深度也由 1/Z 归一化得到真实插值，不拿屏幕重心当表面权。
    const z=1/invZSum;
    return {pos,uv,bary,z,w};
}
// 遍历一个相机空间裁剪后子三角的所有覆盖像素（像素取中心，含边界）。
function* coveredPixels(poly,f){
    const sp=poly.map(v=>screen(v,f));
    let minX=Math.floor(Math.min(...sp.map(p=>p[0]))-.5+EPS),maxX=Math.ceil(Math.max(...sp.map(p=>p[0]))+.5-EPS);
    let minY=Math.floor(Math.min(...sp.map(p=>p[1]))-.5+EPS),maxY=Math.ceil(Math.max(...sp.map(p=>p[1]))+.5-EPS);
    minX=Math.max(0,minX);minY=Math.max(0,minY);maxX=Math.min(IMAGE-1,maxX);maxY=Math.min(IMAGE-1,maxY);
    for(let py=minY;py<=maxY;py++)for(let px=minX;px<=maxX;px++){
        const lam=screenBary(px+.5,py+.5,sp[0],sp[1],sp[2]);
        if(lam&&lam.every(v=>v>=-EPS))yield {px,py,lam};
    }
}

// 真实软件渲染：每像素独立颜色、深度与命中缓冲；背景透明。
export function render(surface,tex,cam){
    const color=new Float32Array(IMAGE*IMAGE*4);
    const depth=new Float64Array(IMAGE*IMAGE).fill(Infinity);
    const hit=new Array(IMAGE*IMAGE).fill(null);
    const ordered=[...surface.tris].sort(compareTri);
    for(const t of ordered){
        if(degenerate(t,surface.verts))continue;
        const cvs=t.verts.map((vi,i)=>cameraVertex(surface.verts[vi],t.uvs[i],cam,t.bary[i]));
        if(cvs.some(v=>!Number.isFinite(v.cam[2])||v.cam[2]<=0))continue;
        const poly=clipNear(cvs,cam.n);
        if(poly.length<3)continue;
        // 裁剪多边形以首点为扇心固定拆三角，原三角号与重心对应随属性保留。
        for(let i=1;i<poly.length-1;i++){
            const sub=[poly[0],poly[i],poly[i+1]];
            for(const {px,py,lam} of coveredPixels(sub,cam.f)){
                const inter=interpolate(lam,sub);
                const rgba=sampleTexture(tex,inter.uv[0],inter.uv[1]);
                if(rgba.a<ALPHA_CUT)continue; // 穿孔：未过 alpha 测试不写颜色/深度/命中，后面表面继续显现
                const idx=py*IMAGE+px;
                if(inter.z<depth[idx]-1e-8){
                    depth[idx]=inter.z;
                    color[idx*4]=rgba.r;color[idx*4+1]=rgba.g;color[idx*4+2]=rgba.b;color[idx*4+3]=rgba.a;
                    hit[idx]={tri:triKey(t),bary:inter.bary,world:inter.pos,uv:inter.uv,rgba,z:inter.z};
                }else if(Math.abs(inter.z-depth[idx])<=1e-8){
                    // 同深度（1e-8 内）取按 r、k、半面排序最小的原三角号；无背面剔除。
                    const cur=surface.triIndex.get(hit[idx].tri);
                    if(compareTri(t,cur)<0){
                        color[idx*4]=rgba.r;color[idx*4+1]=rgba.g;color[idx*4+2]=rgba.b;color[idx*4+3]=rgba.a;
                        hit[idx]={tri:triKey(t),bary:inter.bary,world:inter.pos,uv:inter.uv,rgba,z:inter.z};
                    }
                }
            }
        }
    }
    return {color,depth,hit,cam,size:IMAGE};
}
export function pixelHit(frame,px,py){
    if(!Number.isInteger(px)||!Number.isInteger(py)||px<0||px>=IMAGE||py<0||py>=IMAGE)throw Error('像素坐标越界');
    return frame.hit[py*IMAGE+px];
}
// 量化为 RGBA8 字节（显示/PNG 最后才量化；背景透明）。
export function frameBytes(frame){
    const out=new Uint8ClampedArray(IMAGE*IMAGE*4);
    for(let i=0;i<out.length;i++)out[i]=Math.round(frame.color[i]*255);
    return out;
}

// 连续屏幕点命中：按真实材质与深度再求一次，不拿最近像素中心深度做等值比较。
// mode: 'alpha' 只接受通过 alpha 测试的最前面；'any' 返回最前面覆盖点（含未过 alpha 的自身面）。
export function pickContinuous(surface,tex,cam,sx,sy,mode='alpha'){
    if(!onScreen(sx,sy))return null;
    const winners=[];
    const ordered=[...surface.tris].sort(compareTri);
    for(const t of ordered){
        if(degenerate(t,surface.verts))continue;
        const cvs=t.verts.map((vi,i)=>cameraVertex(surface.verts[vi],t.uvs[i],cam,t.bary[i]));
        if(cvs.some(v=>!Number.isFinite(v.cam[2])||v.cam[2]<=0))continue;
        const poly=clipNear(cvs,cam.n);
        if(poly.length<3)continue;
        for(let i=1;i<poly.length-1;i++){
            const sub=[poly[0],poly[i],poly[i+1]];
            const sp=sub.map(v=>screen(v,cam.f));
            const lam=screenBary(sx,sy,sp[0],sp[1],sp[2]);
            if(!lam||lam.some(v=>v<-EPS))continue;
            const inter=interpolate(lam,sub);
            const rgba=sampleTexture(tex,inter.uv[0],inter.uv[1]);
            winners.push({tri:triKey(t),t,bary:inter.bary,world:inter.pos,uv:inter.uv,rgba,z:inter.z,pass:rgba.a>=ALPHA_CUT});
        }
    }
    if(!winners.length)return null;
    winners.sort((a,b)=>{const dz=a.z-b.z;if(Math.abs(dz)>1e-8)return dz;return compareTri(a.t,b.t);});
    const front=winners[0];
    if(mode==='any')return front;
    return winners.find(w=>w.pass)??null;
}
