// 最小 PNG 编解码：仅 RGBA8、位深 8、过滤 0-4。浏览器可走 createImageBitmap，本模块供 Node 与无依赖出口复用。
import zlib from 'node:zlib';

const CRC_TABLE=(()=>{const t=new Int32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;t[n]=c;}return t;})();
function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=CRC_TABLE[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function chunk(type,data){
    const len=Buffer.alloc(4);len.writeUInt32BE(data.length);
    const body=Buffer.concat([Buffer.from(type,'ascii'),data]);
    const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len,body,crc]);
}
export function encodePNG(width,height,rgba){
    if(rgba.length!==width*height*4)throw Error('PNG 编码数据长度不符');
    const ihdr=Buffer.alloc(13);
    ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);
    ihdr[8]=8;ihdr[9]=6;ihdr[10]=0;ihdr[11]=0;ihdr[12]=0;
    const raw=Buffer.alloc((width*4+1)*height);
    for(let y=0;y<height;y++){raw[y*(width*4+1)]=0;
        Buffer.from(rgba.buffer,rgba.byteOffset,width*height*4).copy(raw,y*(width*4+1)+1,y*4*width,(y+1)*4*width);}
    return Buffer.concat([
        Buffer.from([137,80,78,71,13,10,26,10]),
        chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
export function decodePNG(bytes){
    const buf=Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes);
    if(buf.length<8||!buf.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('不是 PNG 文件');
    let pos=8,width=0,height=0,bitDepth=0,colorType=0,idat=[];
    while(pos<buf.length){
        const len=buf.readUInt32BE(pos);const type=buf.subarray(pos+4,pos+8).toString('ascii');
        const data=buf.subarray(pos+8,pos+8+len);
        if(type==='IHDR'){width=data.readUInt32BE(0);height=data.readUInt32BE(4);bitDepth=data[8];colorType=data[9];}
        else if(type==='IDAT')idat.push(data);
        else if(type==='IEND')break;
        pos+=12+len;
    }
    if(bitDepth!==8||colorType!==6)throw Error('仅支持 RGBA8（位深8、色彩型6）PNG');
    const inflated=zlib.inflateSync(Buffer.concat(idat));
    const stride=width*4+1;
    const out=new Uint8ClampedArray(width*height*4);
    const prev=Buffer.alloc(width*4);
    const pa=(a,b,c)=>{const p=a+b-c;const pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
    for(let y=0;y<height;y++){
        const filter=inflated[y*stride];const line=inflated.subarray(y*stride+1,(y+1)*stride);
        const cur=Buffer.alloc(width*4);
        for(let i=0;i<width*4;i++){
            const x=line[i],a=i>=4?cur[i-4]:0,b=prev[i],c=i>=4?prev[i-4]:0;
            let v;
            switch(filter){case 0:v=x;break;case 1:v=x+a;break;case 2:v=x+b;break;case 3:v=x+((a+b)>>1);break;default:v=x+pa(a,b,c);}
            cur[i]=v&255;
        }
        out.set(cur,y*width*4);cur.copy(prev);
    }
    if(width<1||height<1||width>4096||height>4096)throw Error('PNG 尺寸越界');
    return {width,height,data:out};
}
