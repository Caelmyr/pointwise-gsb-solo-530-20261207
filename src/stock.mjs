export const bones=['A','B','C','D','E'];
export const stations={Bias:{serial:'SR-B20',weights:[.2,.2,.2,.2]},Even:{serial:'SR-E50',weights:[.5,.5,.5,.5]},Covered:{serial:'SR-C20',weights:[.2,.2,.2,null]}};
export const guides={straight:[0,0,0,0,0],pinch:[0,0,180,180,180],work:[0,45,90,135,180]};
export const fractions=[.25,.5,.75];
export const charges=[0,2,1,3,0];
export const working=Array.from({length:13},(_,i)=>i*15);
export function choices(mode,index){if(mode==='work')return index===0?[0]:index===4?[180]:working;return Array.from({length:25},(_,i)=>i*15);}
export function physicalAngle(mode,index,value){if(!Object.hasOwn(guides,mode)||!choices(mode,index).includes(value))throw Error('不合法的本骨实角档');return value;}
