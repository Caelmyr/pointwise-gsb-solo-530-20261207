import {choices,charges} from './stock.mjs';
import {minimum} from './mesh.mjs';
export function limits(raw){if(!raw||!Number.isInteger(raw.cost)||raw.cost<0||raw.cost>6||!Number.isFinite(raw.radius)||raw.radius<0||raw.radius>1)throw Error('费或截面硬限非法');return {cost:raw.cost,radius:raw.radius};}
export const costOf=a=>a.reduce((s,v,i)=>s+(v!==0?charges[i]:0),0);
function* sequences(prefix){if(prefix.length===5){yield prefix;return;}for(const d of choices('work',prefix.length))yield*sequences([...prefix,d]);}
const cache=new Map();
export function orders(s,raw){
    const cap=limits(raw);if(s.mode!=='work'||s.angles.length>=5)return {eligible:[],front:[]};
    const eligible=[];
    for(const angles of sequences(s.angles)){
        const cost=costOf(angles);if(cost>cap.cost)continue;
        const k=angles.join(',');if(!cache.has(k))cache.set(k,minimum(angles));const radius=cache.get(k);
        if(radius+1e-10<cap.radius)continue;eligible.push({angles,cost,radius});
    }
    const best=new Map();for(const a of eligible){const prior=best.get(a.cost);if(prior===undefined||prior<a.radius)best.set(a.cost,a.radius);}
    let radius=-1;const front=[];for(const cost of [...best.keys()].sort((a,b)=>a-b)){const r=best.get(cost);if(r>radius+1e-10){front.push(...eligible.filter(v=>v.cost===cost&&Math.abs(v.radius-r)<1e-10));radius=r;}}
    return {eligible,front};
}
