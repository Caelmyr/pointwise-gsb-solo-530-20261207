export const IMAGE=64, CENTER=32;
export const CAMERA_LIMITS={d:[.5,8],f:[8,64],n:[.1,2]};

export function makeCamera(id,yaw=0,d=3,f=24,n=.5){
    if(typeof id!=='string'||!id.trim()||id.length>24)throw Error('相机 id 须为非空短串');
    yaw=Number(yaw);d=Number(d);f=Number(f);n=Number(n);
    for(const v of [yaw,d,f,n])if(!Number.isFinite(v))throw Error('相机参数须为有限数');
    if(d<.5||d>8)throw Error('相机距离 d 须在 [0.5, 8]');
    if(f<8||f>64)throw Error('焦长 f 须在 [8, 64]');
    if(n<.1||n>2)throw Error('近面 n 须在 [0.1, 2]');
    if(!(n<d))throw Error('近面 n 必须小于距离 d');
    return {id:id.trim(),yaw,d,f,n};
}
export function cameraSet(list){
    if(!Array.isArray(list)||list.length<1||list.length>8)throw Error('相机集须含 1 至 8 个相机');
    const ids=new Set();
    const cams=list.map(c=>{
        const ready=c&&typeof c==='object'&&typeof c.id==='string'&&['yaw','d','f','n'].every(k=>Number.isFinite(c[k]));
        return ready?{...c}:makeCamera(c?.id,c?.yaw,c?.d,c?.f,c?.n);
    });
    for(const c of cams){if(ids.has(c.id))throw Error('相机 id 重复：'+c.id);ids.add(c.id);}
    return cams;
}
const rad=d=>d*Math.PI/180;
// 相机坐标：X=x cosθ−y sinθ，Y=z−2，Z=d−x sinθ−y cosθ；yaw 绕原 z 轴。
export function toCamera(p,cam){
    const t=rad(cam.yaw),c=Math.cos(t),s=Math.sin(t);
    return [p[0]*c-p[1]*s,p[2]-2,cam.d-p[0]*s-p[1]*c];
}
export function project(p,cam){
    const [X,Y,Z]=toCamera(p,cam);
    return {cam:[X,Y,Z],sx:CENTER+cam.f*X/Z,sy:CENTER-cam.f*Y/Z,z:Z};
}
export function onScreen(sx,sy){
    // 像素覆盖含边界：屏幕点落在 64×64 像素格内（含边）才算图内。
    return sx>=-1e-9&&sx<=IMAGE+1e-9&&sy>=-1e-9&&sy<=IMAGE+1e-9;
}
