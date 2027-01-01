import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';

const browser = process.env.SCHEMATIC_EDITOR_BROWSER;
test('Browser: edit, connect, branch, drag bend and undo', { skip: !browser }, async (t) => {
  const page = `<!doctype html><div id="root"></div><script type="module">
 import {mountEditor} from './index.js'
 let state
 const editor=mountEditor(document.querySelector('#root'),{project:{ir:{components:[],nets:{}}},onChange:p=>state=p})
 const click=name=>Array.from(document.querySelectorAll("button")).find(b=>b.textContent===name).click()
 const pointer=(selector,type='pointerdown',dx=0,dy=0,shiftKey=false)=>{
 const el=document.querySelector(selector),box=el.getBoundingClientRect()
 el.dispatchEvent(new PointerEvent(type,{bubbles:true,clientX:box.left+box.width/2+dx,clientY:box.top+box.height/2+dy,shiftKey}))
 }
 click('电阻');click('电容');click('电感')
 pointer('[data-pin="1"]');pointer('[data-pin="2"]')
 pointer('[data-pin="4"]');pointer('[data-wire="0"]')
 if(state.layout.junctions.length!==1)throw Error('missing junction')
 pointer('[data-wire="0"]','pointerdown',0,0,true)
 // Synthetic pointers do not have a native capture session.
 const canvas=document.querySelector('svg')
 canvas.setPointerCapture=()=>{}
 const prev=JSON.stringify(state)
 pointer('[data-bend="0"]')
 pointer('svg','pointermove',90,100)
 pointer('svg','pointerup')
 if(prev===JSON.stringify(state))throw Error('bend did not move')
 click('撤销')
 if(prev!==JSON.stringify(state))throw Error('undo failed')
 const topology=JSON.stringify(state.ir)
 pointer('[data-label="ref"][data-index="0"]')
 pointer('svg','pointermove',45,40)
 pointer('svg','pointerup')
 if(!state.layout.parts[0].labels.ref || JSON.stringify(state.ir)!==topology)throw Error('label drag changed circuit')
 click('自动标注')
 if(state.layout.parts[0].labels)throw Error('label reset failed')
 click('撤销')
 if(!state.layout.parts[0].labels.ref)throw Error('label undo failed')
 pointer('[data-part="0"]')
 pointer('svg','pointerup')
 const reference=document.querySelector('input[aria-label="器件位号"]')
 reference.focus()
 reference.value='C1'
 const unchanged=state
 for(const key of ['r','Delete','Backspace','z','y','d','Enter']){
   const event=new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,ctrlKey:'zyd'.includes(key)})
   reference.dispatchEvent(event)
   if(key!=='Enter' && event.defaultPrevented)throw Error('input key intercepted: '+key)
 }
 if(state!==unchanged)throw Error('typing edited the drawing')
 click('旋转 R')
 if(state.layout.parts[0].rotation!==90)throw Error('locating C1 lost the R1 selection')
 click('撤销')
 reference.value='R1'
 click('定位')
 click('重做')
 if(state.layout.parts[0].rotation!==90)throw Error('locating R1 lost redo history')
 if(!editor.svg().includes('Draft')) throw Error('no draft disclosure')
 editor.destroy()
 const chip = {id:'G1', type:'logic.xor', terminals:{A:'A',B:'B',Y:'SUM'}}
 const reader = mountEditor(document.querySelector('#root'),{
   project:{ir:{components:[chip],nets:{A:{},B:{},SUM:{}}}},
   onChange:()=>{throw Error('changed observed gate')}
 })
 window.prompt=()=>{throw Error('unexpected gate value prompt')}
 document.querySelector('svg').setPointerCapture=()=>{}
 pointer('[data-part="0"]')
 pointer('svg','pointerup')
 click('属性')
 if(!document.querySelector('#root').textContent.includes('Y = SUM'))throw Error('missing gate pin summary')
 reader.destroy()
 const pair=mountEditor(document.querySelector('#root'),{
   project:{ir:{components:['Ref1','REF1'].map(id=>({...chip,id})),nets:{A:{},B:{},SUM:{}}}},
   onChange:()=>{throw Error('changed observed pair')}
 })
 const query=document.querySelector('input[aria-label="器件位号"]')
 query.value='REF1'
 click('定位')
 if(document.querySelector('output').textContent!=='已定位 REF1')throw Error('exact match lost')
 const focused=document.querySelector('svg').getAttribute('viewBox')
 query.value='ref1'
 click('定位')
 if(document.querySelector('svg').getAttribute('viewBox')!==focused || !document.querySelector('output').textContent.includes('大小写'))
   throw Error('ambiguous reference resolved')
 pair.destroy()
 document.body.textContent='PASS'
 </script>`;
  await inBrowser(t, page);
});

test(
  'Browser: locate parts across a 100-package sheet at 815px and 405px',
  { skip: !browser },
  async (t) => {
    const { diagram } = JSON.parse(
      readFileSync(
        new URL('../../docs/evidence/hdl/design/edge34-indexed.design.json', import.meta.url),
      ),
    );
    const css = readFileSync(new URL('../../apps/web/style.css', import.meta.url), 'utf8');
    const page = `<!doctype html><style>${css}</style><div id="canvas" style="flex:none;height:460px"></div><script type="module">
 import {mountEditor} from './index.js'
 try {
   const project={ir:${JSON.stringify(diagram).replaceAll('<', '\\u003c')}}
   const original=JSON.stringify(project)
   let changes=0
   const host=document.querySelector('#canvas')
   const editor=mountEditor(host,{project,onChange:()=>changes++})
   const svg=editor.svg()
   const canvas=document.querySelector('svg')
   const toolbar=document.querySelector('[aria-label="编辑工具"]')
   const input=toolbar.querySelector('input[aria-label="器件位号"]')
   const button=name=>Array.from(toolbar.querySelectorAll('button')).find(b=>b.textContent===name)
   const click=name=>button(name).click()
   // Focus or a browser-driven click can scroll a clipped control into view.
   for(const width of [815,405]){
     host.style.width=width+'px'
     const bar=toolbar.getBoundingClientRect()
     if(bar.width!==width || toolbar.scrollLeft || toolbar.scrollWidth>toolbar.clientWidth)
       throw Error('editing toolbar overflows at '+width+'px')
     for(const control of [input,button('定位'),button('适应'),button('＋'),button('−')]){
       const r=control.getBoundingClientRect()
       if(!r.width || !r.height || r.left<bar.left || r.right>bar.right || r.top<bar.top || r.bottom>bar.bottom ||
          document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)!==control)
         throw Error('clipped control at '+width+'px: '+control.outerHTML)
     }
   }
   const view=()=>canvas.getAttribute('viewBox')
   const full=view()
   const first=canvas.querySelector('[data-part="0"]')
   if(canvas.clientWidth!==405 || canvas.viewBox.baseVal.width!==69994 || canvas.querySelectorAll('[data-part]').length!==100)
     throw Error('unexpected sheet size')
   const visible=i=>{
     const frame=canvas.getBoundingClientRect()
     const nodes=canvas.querySelectorAll('[data-part="'+i+'"],[data-index="'+i+'"]')
     if(nodes.length!==3)throw Error('missing package or caption')
     for(const el of nodes){
       const r=el.getBoundingClientRect()
       if(r.left<frame.left || r.top<frame.top || r.right>frame.right || r.bottom>frame.bottom)
         throw Error('clipped '+el.textContent+' '+view())
       if(el.dataset.label && parseFloat(getComputedStyle(el).fontSize)*el.getScreenCTM().a<12)
         throw Error('small caption '+el.textContent+' '+view())
     }
   }
   input.value='U1'
   click('定位')
   visible(0)
   input.focus()
   input.value='u100'
   input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))
   visible(99)
   const last=view()
   input.value='U'
   click('定位')
   if(view()!==last || !document.querySelector('output').textContent.includes('未找到器件'))
     throw Error('a partial reference must not move the view')
   click('适应')
   if(view()!==full)throw Error('fit failed')
   click('＋')
   const zoomed=canvas.viewBox.baseVal.width
   canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:1}))
   if(canvas.viewBox.baseVal.width<=zoomed)throw Error('wheel zoom stopped above 50000')
   if(!first.isConnected || changes || original!==JSON.stringify(project) || svg!==editor.svg())
     throw Error('navigation redrew or edited the sheet')
   editor.destroy()
   document.body.textContent='PASS'
 } catch(error) {document.body.textContent=error.stack}
 </script>`;
    await inBrowser(t, page);
  },
);

async function inBrowser(t, page) {
  const server = createServer((req, res) => {
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html;charset=utf-8');
      res.end(page);
    } else if (req.url === '/logic-devices/sn74hc.js') {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(readFileSync(new URL('../logic-devices/sn74hc.js', import.meta.url)));
    } else if (
      /^\/(index|draw|branches|model|stages|router|labels|fonts\/index|fonts\/core)\.js$/.test(
        req.url,
      )
    ) {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(readFileSync(new URL('.' + req.url, import.meta.url)));
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise((ok, reject) => server.once('error', reject).listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const { stdout } = await promisify(execFile)(
    browser,
    [
      '--headless',
      '--disable-gpu',
      '--disable-background-networking',
      '--window-size=1024,760',
      ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      '--dump-dom',
      'http://127.0.0.1:' + server.address().port,
    ],
    { timeout: 60000 },
  );
  assert.match(stdout.slice(stdout.indexOf('<body>')), /<body>PASS<\/body>/);
}
