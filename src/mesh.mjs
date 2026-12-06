import {fractions,bones} from './stock.mjs';
const rad=d=>d*Math.PI/180;
const exactZero=n=>Math.abs(n)<1e-12?0:n;
export function rotate(x,y,angle){let c=Math.cos(rad(angle)),s=Math.sin(rad(angle));return [exactZero(c*x-s*y),exactZero(s*x+c*y)];}
export function vertex(a,b,t,phi,z){const x=Math.cos(rad(phi)),y=Math.sin(rad(phi));const u=rotate(x,y,a),v=rotate(x,y,b);return [exactZero((1-t)*u[0]+t*v[0]),exactZero((1-t)*u[1]+t*v[1]),z];}
export function ring(angles,span,weight,z=span+weight){
    if(!Array.isArray(angles)||angles.length!==5||!Number.isInteger(span)||span<0||span>3||!Number.isFinite(weight)||weight<0||weight>1)throw Error('真骨或当地权数据不齐');
    const vertices=Array.from({length:8},(_,i)=>vertex(angles[span],angles[span+1],weight,45*i,z));
    const radius=Math.min(...vertices.map(p=>Math.hypot(p[0],p[1])));
    return {span,link:bones[span]+'-'+bones[span+1],weight,z,vertices,radius:exactZero(radius)};
}
export const mesh=angles=>Array.from({length:4},(_,i)=>fractions.map(t=>ring(angles,i,t))).flat();
export const minimum=angles=>Math.min(...mesh(angles).map(r=>r.radius));
