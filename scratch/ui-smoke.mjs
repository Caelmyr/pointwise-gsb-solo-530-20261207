// 最小浏览器 API 垫片：验证 inspect.mjs 的事件流与渲染调用链；真实像素流程由纯逻辑测试覆盖。
const elements={};
const listeners={};
function makeEl(id){if(elements[id])return elements[id];const el={
    id,value:'',textContent:'',innerHTML:'',disabled:false,files:[],dataset:{},
    width:512,height:512,onclick:null,onchange:null,
    addEventListener:(ev,fn)=>{listeners[id+':'+ev]=fn;},
    getContext:()=>new Proxy({},{get:()=>()=>{},set:()=>true}),
    getBoundingClientRect:()=>({left:0,top:0,width:512,height:512}),click(){},
};elements[id]=el;return el;}
globalThis.document={getElementById:makeEl,createElement:()=>({width:0,height:0,
    getContext:()=>({drawImage(){},putImageData(){},clearRect(){}}),
    toBlob:cb=>cb(new Blob([new Uint8Array([1,2,3])],{type:'image/png'}))})};
globalThis.ImageData=class{constructor(data,w,h){this.data=data;this.width=w;this.height=h;}};
globalThis.URL={createObjectURL:()=>'blob:x',revokeObjectURL(){}};
globalThis.Blob=class{constructor(parts,opts){this.parts=parts;this.type=opts?.type;}};
globalThis.atob=s=>Buffer.from(s,'base64').toString('binary');
globalThis.btoa=s=>Buffer.from(s,'binary').toString('base64');

const {blank,lock}=await import('../src/journal.mjs');
const {guides}=await import('../src/stock.mjs');
const {initInspection}=await import('../src/inspect.mjs');
const session=guides.straight.reduce((x,v)=>lock(x,v,{cost:6,radius:0}),blank('straight','SR-UITEST'));
const api=initInspection(()=>session);
const fire=id=>elements[id].onclick&&elements[id].onclick();
api.refresh();
console.log('initial:',elements['inspect-state'].textContent.slice(0,70)+'...');
fire('tex-alpha');console.log('alpha texture:',elements['tex-info'].textContent);
fire('cam-reset');console.log('camera options:',elements['cam-select'].innerHTML.split('<option').length-1);
listeners['view:click']({target:elements['view'],clientX:200,clientY:200});
console.log('pick head:',elements['pick-report'].textContent.split('\n')[0]);
console.log('has an-name?',!!document.getElementById('an-name'),Object.keys(elements).filter(k=>k.startsWith('an')).length);
document.getElementById('an-name').value='缝A';document.getElementById('an-group').value='A';
document.getElementById('an-tri').value='1,1,0';document.getElementById('an-w').value='0.34,0.33,0.33';fire('an-add-manual');
document.getElementById('an-tri').value='1,5,0';document.getElementById('an-group').value='B';fire('an-add-manual');
console.log('anchor rows:',elements['anchor-rows'].innerHTML.split('<tr').length-1);
fire('adopt');console.log('plan:\n'+elements['plan-report'].textContent);
fire('an-undo');console.log('after undo rows:',elements['anchor-rows'].innerHTML.split('<tr').length-1);
// 重新加回两个锚点再做 (2,2) 硬限
document.getElementById('an-tri').value='1,5,0';document.getElementById('an-group').value='B';fire('an-add-manual');
document.getElementById('min-a').value=2;document.getElementById('min-b').value=2;
fire('adopt');console.log('hard(2,2) message:',elements['inspect-msg'].textContent);
// 保存班档并从真实输入重开
fire('dl-shift');console.log('shift saved blob click ok');
// 对照图下拉
const alt=document.getElementById('alt-select');
if(alt.innerHTML.includes('option value=')){alt.value=alt.innerHTML.match(/value="([^"]+)"/)[1];fire('alt-show');console.log('alt shown:',elements['inspect-msg'].textContent.slice(0,40));}
console.log('UI SMOKE OK');
