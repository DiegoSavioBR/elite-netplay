// SPDX-License-Identifier: GPL-3.0-or-later
// Real online client JS, real WebSockets, two simulated emulation adapters (not a game test).
const vm = require('node:vm');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const source = fs.readFileSync(path.join(__dirname,'../pcsx2-wasm/web/elite-online.js'),'utf8');
const port=18765;
const server=spawn(process.env.PYTHON || 'python3',[path.join(__dirname,'server.py'),'--port',String(port)],{stdio:'ignore'});
const timers=new Set();
const interval=(fn,ms)=>{const t=setInterval(fn,ms);timers.add(t);return t};
function peer(){
  const elements = new Map();
  const get = id => {
    if(!elements.has(id)) elements.set(id,{textContent:'',value:'',disabled:false,hidden:true});
    return elements.get(id);
  };
  const window={};
  let active=false,queue=[],count=0;
  const core={
    files:()=>({disc:new File([new Uint8Array([1,2,3,4])],'test.dat'),bios:new Uint8Array([5,6,7,8]),build:'elite-v01-f68725cc-dev'}),
    matches:()=>true,unlock:()=>{},enable:()=>true,boot:()=>{active=true},stop:()=>{active=false},
    state:()=>active?2:0,consumed:()=>count,waiting:()=>queue.length===0,checkpoint:()=>({f:0,h:0}),
    push:(f,v)=>{queue.push({f,v});return true},sample:()=>Array(25).fill(0),
    selectBios:()=>{},selectDisc:()=>{},fileStatus:()=>'Arquivos simulados'
  };
  vm.runInNewContext(source,{window,document:{getElementById:get},location:{search:'?online=1',protocol:'http:',host:'127.0.0.1:'+port,pathname:'/',reload(){}},URL,URLSearchParams,crypto,WebSocket,File,performance,navigator:{clipboard:{writeText:async()=>{}}},setInterval:interval,clearInterval,Uint8Array,console});
  window.EliteOnline.bind(core);
  interval(()=>{if(active&&queue.length){queue.shift();count++}},16);
  return {get,count:()=>count};
}
async function until(fn,ms=5000){const end=Date.now()+ms;while(Date.now()<end){if(fn())return;await sleep(20)}throw Error('Timeout');}
(async()=>{
  try{
    for(let n=0;n<100;n++){try{if((await fetch('http://127.0.0.1:'+port+'/health')).ok)break}catch{}await sleep(30);}
    let a=peer(),b=peer();
    a.get('elite-create').onclick();
    await until(()=>a.get('elite-code').textContent.length===6);
    b.get('elite-invite').value=a.get('elite-code').textContent;
    b.get('elite-join').onclick();
    await until(()=>b.get('elite-port').textContent==='Controle 2');
    await a.get('elite-ready').onclick();
    await sleep(200);
    assert.equal(a.count(),0);
    await b.get('elite-ready').onclick();
    await until(()=>a.count()>25&&b.count()>25);
    assert.ok(Math.abs(a.count()-b.count())<=10);
    a.get('elite-leave').onclick();
    await until(()=>b.get('elite-status').textContent.includes('Recarregue'));
    console.log('Client/relay test OK:',a.count(),b.count());
  } finally {for(const t of timers)clearInterval(t);server.kill();}
})().catch(e=>{console.error(e);process.exitCode=1});
