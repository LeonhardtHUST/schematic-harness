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
 document.body.textContent='PASS'
 </script>`;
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
      ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      '--dump-dom',
      'http://127.0.0.1:' + server.address().port,
    ],
    { timeout: 20000 },
  );
  assert.match(stdout, /<body>PASS<\/body>/);
});
