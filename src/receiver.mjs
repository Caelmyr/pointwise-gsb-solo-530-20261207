import {stations} from './stock.mjs';
import {ring} from './mesh.mjs';
import {seal} from './journal.mjs';
export function begin(s,station){if(!Object.hasOwn(stations,station))throw Error('未知实圈检台');return {source:seal(s),station,rows:[]};}
export function readNext(s,r){if(r.source!==seal(s)||r.rows.length>=4)throw Error('原封不同或检完');const i=r.rows.length,w=stations[r.station].weights[i];const sample=w===null?null:ring(s.angles,i,w,i+.5);
    return {...r,rows:[...r.rows,{ordinal:i+1,span:i,weight:w,observed:sample}]};}
export function receipt(s,r){const radii=r.rows.filter(x=>x.observed).map(x=>x.observed.radius);if(r.rows.length!==4||r.rows.some(x=>x.weight===null))return {status:'pending',radius:null,known:radii};const value=Math.min(...radii);return {status:value+1e-10>=.94?'accept':'reject',radius:value,known:radii};}
