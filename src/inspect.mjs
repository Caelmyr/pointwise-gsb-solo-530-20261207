import {buildSurface,parseTri} from './surface.mjs';
import {makeCamera,cameraSet,IMAGE} from './camera.mjs';
import {makeTexture,ALPHA_CUT} from './texture.mjs';
import {render,pixelHit,pickContinuous,frameBytes} from './raster.mjs';
import {makeAnchor,projectAnchor,applyAction,undoAction,MAX_ANCHORS} from './anchor.mjs';
import {adoptInspection,planLimits,evaluateCameras,renderAlternative} from './plan.mjs';
import {saveShift,restoreShift,signature,INSPECTION_FORMAT} from './persistence.mjs';
import {seal} from './journal.mjs';

const $=id=>document.getElementById(id);
const SCALE=8;
const red2=()=>{const d=new Uint8ClampedArray(16);for(let i=0;i<4;i++){d[i*4]=255;d[i*4+3]=255;}return makeTexture(2,2,d);};
const alpha4=()=>{const w=4,h=4,d=new Uint8ClampedArray(w*h*4);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(y*w+x)*4;const solid=(x+y)%2===0;
        d[i]=solid?40+x*50:0;d[i+1]=solid?30+y*50:0;d[i+2]=200;d[i+3]=solid?255:0;}
    return makeTexture(w,h,d);};
const fmt=(x,n=5)=>Number.isFinite(x)?Number(x).toFixed(n):String(x);
const statusCN={visible:'实际可检',occluded:'被挡',offscreen:'图外','behind-near':'近面后','alpha-fail':'材质未穿孔','no-surface':'无保留面片'};

export function initInspection(getSession){
    const st={
        tex:red2(),cameras:cameraSet([makeCamera('y0',0),makeCamera('y90',90),makeCamera('y180',180)]),
        anchors:[],actions:[],limits:{minA:0,minB:0},adopted:null,viewCameraId:'y0',
        lastPick:null,surface:null,session:null,frame:null,altFrame:null,showAlt:false,lotToken:null
    };
    const msg=t=>{$('inspect-msg').textContent=t||'';};
    const download=(name,data,mime)=>{const blob=data instanceof Blob?data:new Blob([data],{type:mime});
        const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();
        setTimeout(()=>URL.revokeObjectURL(url),7000);};
    const currentCam=()=>st.cameras.find(c=>c.id===st.viewCameraId)??st.cameras[0];

    function ensureSession(){
        const session=getSession();
        if(!session||session.angles.length!==5){st.surface=null;st.session=null;return null;}
        // 原姿变化（含同名换批号）立即重建真表面，旧锚点留在原拓扑上。
        const token=seal(session);
        if(!st.surface||st.lotToken!==token){st.surface=buildSurface(session.angles);st.session=session;st.lotToken=token;}
        else st.session=session;
        return st.session;
    }
    function drawFrame(bytes){
        const cv=$('view'),ctx=cv.getContext('2d');
        const img=new ImageData(new Uint8ClampedArray(bytes),IMAGE,IMAGE);
        const off=document.createElement('canvas');off.width=IMAGE;off.height=IMAGE;
        off.getContext('2d').putImageData(img,0,0);
        ctx.imageSmoothingEnabled=false;ctx.clearRect(0,0,cv.width,cv.height);
        ctx.drawImage(off,0,0,IMAGE,IMAGE,0,0,cv.width,cv.height);
        drawAnchorMarks(ctx);
    }
    function drawAnchorMarks(ctx){
        if(!st.surface)return;
        const cam=st.showAlt&&st.altCam?st.altCam:currentCam();
        const rows=st.anchors.map(a=>({a,r:projectAnchor(st.surface,st.tex,cam,a)}));
        rows.forEach(({a,r})=>{
            if(r.status!=='visible')return; // 隐藏锚点绝不画成前景可点标签
            const x=r.screen[0]*SCALE,y=r.screen[1]*SCALE;
            ctx.save();ctx.strokeStyle=a.group==='A'?'#ffe08a':'#9ad8ff';ctx.lineWidth=2;
            ctx.beginPath();ctx.arc(x,y,7,0,2*Math.PI);ctx.stroke();
            ctx.fillStyle='#10222e';ctx.font='bold 12px system-ui';ctx.fillText(a.name||a.group,x+9,y-8);ctx.restore();
        });
    }
    function renderView(){
        const session=ensureSession();
        if(!session){$('inspect-state').textContent='先在上方实锁完整五骨姿势，才建立开口袖管真表面。';clearCanvas();return;}
        const cam=currentCam();
        if(st.showAlt&&st.altFrame){drawFrame(st.altBytes);}
        else{st.frame=render(st.surface,st.tex,cam);st.altFrame=null;st.altCam=null;drawFrame(frameBytes(st.frame));}
        $('inspect-state').textContent=`原封 ${seal(session)} · 相机 ${cam.id} yaw=${cam.yaw}° d=${cam.d} f=${cam.f} n=${cam.n} · 纹理 ${st.tex.width}×${st.tex.height} · 锚点 ${st.anchors.length}/${MAX_ANCHORS} · 输入签名 ${signature(session,st.tex,st.cameras,st.anchors,st.limits)}`;
        renderCamControls();renderAnchorTable();renderPlan(false);
    }
    function clearCanvas(){const cv=$('view'),ctx=cv.getContext('2d');ctx.clearRect(0,0,cv.width,cv.height);}
    function renderCamControls(){
        const sel=$('cam-select');sel.innerHTML=st.cameras.map(c=>`<option value="${c.id}"${c.id===st.viewCameraId?' selected':''}>${c.id} · yaw ${c.yaw}° · d${c.d} f${c.f} n${c.n}</option>`).join('');
        const c=currentCam();$('cam-yaw').value=c.yaw;$('cam-d').value=c.d;$('cam-f').value=c.f;$('cam-n').value=c.n;
        $('tex-info').textContent=`${st.tex.width}×${st.tex.height} RGBA8 · 横 repeat 纵 clamp · 穿孔 α≥${ALPHA_CUT}`;
    }
    function renderAnchorTable(){
        if(!st.surface){$('anchor-rows').innerHTML='';return;}
        const cam=currentCam();
        $('anchor-rows').innerHTML=st.anchors.map((a,i)=>{const r=projectAnchor(st.surface,st.tex,cam,a);
            return `<tr class="${r.status==='visible'?'ok':'hidden'}"><td>${a.name||'—'}</td><td>${a.group}</td><td>${a.tri}</td>
            <td>${a.weights.map(w=>fmt(w,4)).join(', ')}</td><td><strong>${statusCN[r.status]}</strong><br><small>${r.reason}</small></td>
            <td><button data-del="${i}" type="button">删</button></td></tr>`;}).join('');
    }
    function renderPlan(flash){
        if(!st.surface)return;
        const ev=evaluateCameras(st.surface,st.tex,st.cameras,st.anchors,st.limits);
        const lines=ev.rows.map(r=>`${r.camera.id}: A=${r.counts.A} B=${r.counts.B}${r.feasible?' ✔硬限':' ✘硬限'}`);
        const front=ev.front.map(r=>`${r.camera.id}(${r.counts.A},${r.counts.B})`).join(' ');
        $('plan-report').textContent=`各机实际可检：${lines.join('　')}\n非支配前沿：${front||'（空）'}\n硬限 A≥${st.limits.minA} B≥${st.limits.minB} · 可行机 ${ev.feasible.length}/${ev.rows.length}`;
        $('alt-select').innerHTML=st.adopted?[`<option value="">已采用 ${st.adopted.cameraId} ${JSON.stringify(st.adopted.counts)}</option>`,
            ...st.adopted.alternatives.map(a=>`<option value="${a.cameraId}">${a.cameraId} ${JSON.stringify(a.counts)}：${a.trade}</option>`)].join(''):'';
        if(st.adopted){const stale=st.adopted.stale?`\n注意：${st.adopted.staleReasons.join('；')}，旧图属原姿原材质，当前稿需重新采用。`:'';
            $('plan-report').textContent+=`\n已采用 ${st.adopted.cameraId}（${new Date(st.adopted.adoptedAt).toLocaleString()}）${stale}`;}
        if(flash)$('plan-report').textContent+=`\n${flash}`;
    }

    // 点像素：读最前面通过 alpha 测试的真实归属；连续位置另查被挡/未穿孔面。
    $('view').addEventListener('click',e=>{
        if(!st.surface)return;
        const rect=e.target.getBoundingClientRect();
        const sx=(e.clientX-rect.left)/rect.width*IMAGE,sy=(e.clientY-rect.top)/rect.height*IMAGE;
        const px=Math.floor(sx),py=Math.floor(sy);
        const cam=st.showAlt&&st.altFrame?st.altCam:currentCam();
        const activeFrame=st.showAlt&&st.altFrame?st.altFrame:st.frame;
        const buf=pixelHit(activeFrame,px,py);
        const any=pickContinuous(st.surface,st.tex,cam,sx,sy,'any');
        const alpha=pickContinuous(st.surface,st.tex,cam,sx,sy,'alpha');
        if(!any){$('pick-report').textContent=`屏幕 (${fmt(sx,2)},${fmt(sy,2)}) 像素 [${px},${py}]：无任何保留面片覆盖（背景/近面裁空）。`;st.lastPick=null;return;}
        st.lastPick={px,py,sx,sy,buf,any,alpha};
        const lines=[`屏幕连续点 (${fmt(sx,3)},${fmt(sy,3)}) → 像素 [${px},${py}]`,
            `最前面覆盖：原三角 ${any.tri}`,
            `原三角重心：(${any.bary.map(v=>fmt(v,6)).join(', ')}) 和=${fmt(any.bary.reduce((a,b)=>a+b,0),9)}`,
            `世界坐标：(${any.world.map(v=>fmt(v,5)).join(', ')})`,
            `UV：(${any.uv.map(v=>fmt(v,5)).join(', ')})`,
            `未取整 RGBA：(${['r','g','b','a'].map(k=>fmt(any.rgba[k],4)).join(', ')})`,
            `真实深度 Z=${fmt(any.z,6)}（近面 n=${cam.n}）`,
            buf?`深度缓冲命中：原三角 ${buf.tri}（通过 α 测试）`:`该像素无通过 α 测试的写入（穿孔），后面表面可见`,
            alpha&&alpha.tri!==any.tri?`穿孔后最前面过测面：${alpha.tri} Z=${fmt(alpha.z,5)}`:''];
        $('pick-report').textContent=lines.filter(Boolean).join('\n');
    });

    $('tex-red').onclick=()=>{st.tex=red2();st.showAlt=false;invalidateAdopted();msg('已装入不透明校样红 2×2。');renderView();};
    $('tex-alpha').onclick=()=>{st.tex=alpha4();st.showAlt=false;invalidateAdopted();msg('已装入带透明与非均匀颜色的 4×4 纹理。');renderView();};
    $('tex-file').onchange=async e=>{
        const file=e.target.files[0];e.target.value='';if(!file)return;
        try{
            const bmp=await createImageBitmap(file);
            if(bmp.width<2||bmp.width>32||bmp.height<2||bmp.height>32)throw Error('纹理边长须在 2 至 32 之间');
            const cv=document.createElement('canvas');cv.width=bmp.width;cv.height=bmp.height;
            const ctx=cv.getContext('2d');ctx.drawImage(bmp,0,0);
            const data=ctx.getImageData(0,0,bmp.width,bmp.height).data;
            st.tex=makeTexture(bmp.width,bmp.height,new Uint8ClampedArray(data));st.showAlt=false;invalidateAdopted();
            msg(`已导入实际纹理 ${bmp.width}×${bmp.height}。`);renderView();
        }catch(err){msg(err.message);}
    };
    function invalidateAdopted(){if(st.adopted&&!st.adopted.stale){st.adopted={...st.adopted,stale:true,staleReasons:['当前输入已改，旧冻结图仅留存对照']};}}

    $('cam-select').onchange=e=>{st.viewCameraId=e.target.value;st.showAlt=false;renderView();};
    $('cam-apply').onclick=()=>guard(()=>{const c=currentCam();
        const next=makeCamera(c.id,Number($('cam-yaw').value),Number($('cam-d').value),Number($('cam-f').value),Number($('cam-n').value));
        st.cameras=st.cameras.map(x=>x.id===c.id?next:x);st.viewCameraId=next.id;invalidateAdopted();renderView();});
    $('cam-add').onclick=()=>guard(()=>{if(st.cameras.length>=8)throw Error('最多 8 个相机');
        let id='cam'+(st.cameras.length+1);while(st.cameras.some(c=>c.id===id))id+='x';
        st.cameras=[...st.cameras,makeCamera(id,Number($('cam-yaw').value)||0,Number($('cam-d').value)||3,Number($('cam-f').value)||24,Number($('cam-n').value)||.5)];
        st.viewCameraId=id;renderView();});
    $('cam-del').onclick=()=>guard(()=>{if(st.cameras.length<=1)throw Error('至少保留 1 个相机');
        st.cameras=st.cameras.filter(c=>c.id!==st.viewCameraId);st.viewCameraId=st.cameras[0].id;invalidateAdopted();renderView();});
    $('cam-reset').onclick=()=>{st.cameras=cameraSet([makeCamera('y0',0),makeCamera('y90',90),makeCamera('y180',180)]);st.viewCameraId='y0';st.showAlt=false;invalidateAdopted();renderView();};

    $('an-add-pick').onclick=()=>guard(()=>{
        if(!st.lastPick||!st.lastPick.alpha)throw Error('先点一个通过 alpha 测试的实际表面像素');
        const h=st.lastPick.alpha;
        addAnchor(makeAnchor(parseTri(h.tri),h.bary,$('an-name').value.trim(),$('an-group').value));
        msg(`已在原三角 ${h.tri} 建表面锚点（拓扑位置，非屏幕坐标）。`);
    });
    $('an-add-manual').onclick=()=>guard(()=>{
        const tri=parseTri($('an-tri').value);
        const w=$('an-w').value.split(',').map(Number);
        addAnchor(makeAnchor(tri,w,$('an-name').value.trim(),$('an-group').value));msg('已按原三角号与原权重建锚。');
    });
    function addAnchor(anchor){const act={type:'add',anchor};st.anchors=applyAction(st.anchors,act);st.actions.push(act);invalidateAdopted();renderView();}
    $('anchor-rows').onclick=e=>{if(e.target.dataset.del===undefined)return;guard(()=>{
        const i=Number(e.target.dataset.del),anchorId=st.anchors[i].id;
        const act={type:'delete',anchorId};st.anchors=applyAction(st.anchors,act);st.actions.push(act);invalidateAdopted();renderView();});};
    $('an-undo').onclick=()=>guard(()=>{if(!st.actions.length)throw Error('没有可撤销的动作');
        const act=st.actions.pop();st.anchors=undoAction(st.anchors,act);invalidateAdopted();renderView();msg('已撤销上一锚点动作。');});

    $('adopt').onclick=()=>guard(()=>{
        const lim=planLimits({minA:Number($('min-a').value),minB:Number($('min-b').value)});st.limits=lim;
        const out=adoptInspection(st.surface,st.tex,st.session,st.cameras,st.anchors,lim,st.adopted);
        if(out.deliverable){st.adopted=out.adopted;st.showAlt=false;msg(`已实际采用 ${out.adopted.cameraId}，可检 ${JSON.stringify(out.adopted.counts)}。`);}
        else msg(out.reason);
        renderView();
    });
    $('adopt-proof').onclick=()=>{$('min-a').value=2;$('min-b').value=2;$('adopt').click();};
    $('alt-show').onclick=()=>guard(()=>{const id=$('alt-select').value;if(!id)return;
        const alt=st.adopted.alternatives.find(a=>a.cameraId===id);const cam=st.cameras.find(c=>c.id===id)??alt.camera;
        const {png,frame}=renderAlternative(st.surface,st.tex,cam);
        st.altBytes=Uint8ClampedArray.from(atob(png.slice(png.indexOf(',')+1)),c=>c.charCodeAt(0));
        st.altFrame=frame;st.altCam=cam;st.showAlt=true;drawFrame(st.altBytes);
        msg(`对照实际图 ${id}：${alt.trade}。切回相机选择即回当前稿。`);});

    $('dl-png').onclick=()=>guard(async()=>{const bytes=frameBytes(st.frame);
        const blob=await pngBlob(bytes);download(`inspection-${currentCam().id}.png`,blob,'image/png');});
    $('dl-adopted-png').onclick=()=>guard(()=>{if(!st.adopted)throw Error('尚无已采用检视');
        download(`adopted-${st.adopted.cameraId}.png`,dataURLBlob(st.adopted.png),'image/png');});
    $('dl-anchor-csv').onclick=()=>guard(()=>{
        const cam=currentCam();
        const head=['name','group','tri_r','tri_k','half','w0','w1','w2','world_x','world_y','world_z','screen_sx','screen_sy','depth_z','status','reason','camera'];
        const rows=st.anchors.map(a=>{const r=projectAnchor(st.surface,st.tex,cam,a);
            return [a.name,a.group,...a.tri.split(','),...a.weights,...r.world,...r.screen,r.depth,r.status,r.reason,cam.id];});
        download('surface-anchors.csv',[head,...rows].map(r=>r.map(v=>`"${String(v).replaceAll('"','""')}"`).join(',')).join('\n')+'\n','text/csv');
    });
    $('dl-shift').onclick=()=>guard(()=>{
        const raw=saveShift({session:st.session,tex:st.tex,cameras:st.cameras,anchors:st.anchors,actions:st.actions,
            limits:st.limits,adopted:st.adopted,viewCameraId:st.viewCameraId});
        download(`sleeve-inspection-${st.session.lot}.json`,JSON.stringify(raw,null,2),'application/json');});
    $('open-shift').onchange=async e=>{const file=e.target.files[0];e.target.value='';if(!file)return;
        try{const raw=JSON.parse(await file.text());
            if(raw.format!==INSPECTION_FORMAT)throw Error('这不是贴纹检视班档（旧班档请用页首“打开原班档”）');
            const back=restoreShift(raw);
            st.session=back.session;st.lotToken=seal(back.session);st.surface=buildSurface(back.session.angles);
            st.tex=back.tex;st.cameras=back.cameras;st.anchors=back.anchors;st.actions=back.actions;
            st.limits=back.limits;st.adopted=back.adopted;st.viewCameraId=back.viewCameraId;st.showAlt=false;
            $('min-a').value=st.limits.minA;$('min-b').value=st.limits.minB;
            msg(`已从真实输入重算画面与可检数${back.adoptedStale?'；旧采用图已标 stale：'+back.staleReasons.join('，'):''}。`);
            renderView();
        }catch(err){msg(err.message);}};

    function guard(fn){try{const r=fn();if(r&&typeof r.catch==='function')r.catch(err=>msg(err.message));}catch(err){msg(err.message);}}
    function pngBlob(bytes){const cv=document.createElement('canvas');cv.width=IMAGE;cv.height=IMAGE;
        cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(bytes),IMAGE,IMAGE),0,0);
        return new Promise(r=>cv.toBlob(r));}
    function dataURLBlob(url){const bin=atob(url.slice(url.indexOf(',')+1));const arr=Uint8Array.from(bin,c=>c.charCodeAt(0));
        return new Blob([arr],{type:'image/png'});}
    return {refresh:renderView};
}
