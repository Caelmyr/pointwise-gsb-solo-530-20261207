import {bones,guides,physicalAngle,charges} from './stock.mjs';
import {limits} from './orders.mjs';
export function blank(mode,lot){if(!Object.hasOwn(guides,mode)||typeof lot!=='string'||!/^SR-[A-Z0-9]{5,22}$/.test(lot))throw Error('未知原衣或批号');return {mode,lot,angles:[],entries:[],spent:0};}
export function lock(s,value,raw){
    if(s.angles.length===5)throw Error('五骨已实锁');const i=s.angles.length;physicalAngle(s.mode,i,value);const fee=s.mode==='work'&&value!==0?charges[i]:0;const spent=s.spent+fee;
    if(s.mode==='work'&&spent>limits(raw).cost)throw Error('当前实锁超币价');
    return {...s,angles:[...s.angles,value],entries:[...s.entries,{bone:bones[i],degrees:value,fee,total:spent}],spent};
}
export function replay(raw){let s=blank(raw.mode,raw.lot);for(const angle of raw.angles)s=lock(s,angle,{cost:6,radius:0});if(JSON.stringify(s)!==JSON.stringify(raw))throw Error('原骨实角或费账改变');return s;}
export function seal(s){if(s.angles.length!==5)throw Error('实骨没锁全');let h=2166136261;for(const c of JSON.stringify([s.lot,s.mode,s.entries])){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}return 'SR-'+(h>>>0).toString(16).padStart(8,'0').toUpperCase();}
