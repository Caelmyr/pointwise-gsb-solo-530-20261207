// 袖管纹理：2 至 32 边长的矩形 RGBA8，横向 repeat、纵向 clamp。
// RGB 字节/255 即本工位工作值，不做额外 gamma。
export function makeTexture(width,height,data){
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<2||width>32||height<2||height>32)throw Error('纹理边长须在 2 至 32 之间');
    if(!(data instanceof Uint8ClampedArray)||data.length!==width*height*4)throw Error('纹理数据须为 RGBA8 字节');
    return {width,height,data:new Uint8ClampedArray(data)};
}
const repeatU=u=>((u%1)+1)%1;
const clampV=v=>Math.min(1,Math.max(0,v));
function byteAt(tex,x,y,c){return tex.data[(y*tex.width+x)*4+c];}
// 取样坐标 (u×宽−.5, v×高−.5)；邻点先按各自 alpha 预乘 RGB，双线性混合后再解预乘，全透明为零。
export function sampleTexture(tex,u,v){
    const fx=repeatU(u)*tex.width-.5;
    const fy=clampV(v)*tex.height-.5;
    let x0=Math.floor(fx), y0=Math.floor(fy);
    const tx=fx-x0, ty=fy-y0;
    const x1=x0+1, y1=y0+1;
    // 横向 repeat 折回；纵向 clamp：越界邻点贴到边。
    const cx=x=>((x%tex.width)+tex.width)%tex.width;
    const cy=y=>Math.min(tex.height-1,Math.max(0,y));
    const wx=[1-tx,tx], wy=[1-ty,ty];
    let r=0,g=0,b=0,a=0;
    for(let j=0;j<2;j++)for(let i=0;i<2;i++){
        const w=wx[i]*wy[j], x=cx(x0+i), y=cy(y0+j);
        const al=byteAt(tex,x,y,3)/255;
        a+=w*al;
        if(al>0){r+=w*(byteAt(tex,x,y,0)/255)*al;g+=w*(byteAt(tex,x,y,1)/255)*al;b+=w*(byteAt(tex,x,y,2)/255)*al;}
    }
    if(a<=1e-12)return {r:0,g:0,b:0,a:0};
    return {r:r/a,g:g/a,b:b/a,a};
}
export const ALPHA_CUT=.5;
