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
function peer(latency=0, intervalMs=16){
  const elements = new Map();
  const get = id => {
    if(!elements.has(id)) elements.set(id,{textContent:'',value:'',disabled:false,hidden:true,insertAdjacentHTML(){}});
    return elements.get(id);
  };
  const window={};
  let active=false,queue=[],count=0,mode=null,scoreOn=false,scoreHome=0,scoreAway=0;
  const core={
    files:()=>({disc:new File([new Uint8Array([1,2,3,4])],'test.dat'),bios:new Uint8Array([5,6,7,8]),build:'elite-v04-score-dev'}),
    matches:()=>true,unlock:()=>{},enable:m=>{mode=m;return true},boot:()=>{active=true},stop:()=>{active=false},
    state:()=>active?2:0,consumed:()=>count,waiting:()=>queue.length===0,checkpoint:()=>({f:0,h:0}),
    scoreEnable:v=>{scoreOn=v},scoreSample:()=>scoreOn?((Math.floor(count/30)<<14)|(scoreHome<<7)|scoreAway)>>>0:0,
    push:(f,v)=>{queue.push({f,v});return true},sample:()=>Array(25).fill(0),
    selectBios:()=>{},selectDisc:()=>{},fileStatus:()=>'Arquivos simulados'
  };
  // Add symmetric one-way message latency to simulate a remote participant.
  class DelayedSocket {
    static OPEN=WebSocket.OPEN;
    constructor(url) {
      this.ws=new WebSocket(url);
      this.ws.onopen=()=>this.onopen?.();
      this.ws.onmessage=e=>setTimeout(()=>{if(this.ws.readyState===WebSocket.OPEN)this.onmessage?.(e)},latency);
      this.ws.onclose=()=>this.onclose?.();
      this.ws.onerror=()=>this.onerror?.();
    }
    get readyState(){return this.ws.readyState}
    get bufferedAmount(){return this.ws.bufferedAmount}
    send(m){setTimeout(()=>{if(this.ws.readyState===WebSocket.OPEN)this.ws.send(m)},latency)}
    close(){this.ws.close()}
  }
  vm.runInNewContext(source,{window,document:{getElementById:get},location:{search:'?online=1',protocol:'http:',host:'127.0.0.1:'+port,pathname:'/',reload(){}},URL,URLSearchParams,crypto,WebSocket:latency?DelayedSocket:WebSocket,File,performance,navigator:{clipboard:{writeText:async()=>{}}},setInterval:interval,clearInterval,Uint8Array,console});
  window.EliteOnline.bind(core);
  interval(()=>{if(active&&queue.length){queue.shift();count++}},intervalMs);
  return {get,count:()=>count,mode:()=>mode,score:(h,a)=>{scoreHome=h;scoreAway=a}};
}
async function until(fn,ms=5000){const end=Date.now()+ms;while(Date.now()<end){if(fn())return;await sleep(20)}throw Error('Timeout');}
(async()=>{
  try{
    for(let n=0;n<100;n++){try{if((await fetch('http://127.0.0.1:'+port+'/health')).ok)break}catch{}await sleep(30);}
    let a=peer(),b=peer();
    a.get('elite-name').value='Diego'; b.get('elite-name').value='Amigo';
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
    assert.equal(a.mode(),"fast");assert.equal(b.mode(),"fast");
    a.get('elite-score-side').value='2';
    a.get('elite-score-toggle').onclick();
    await until(()=>a.get('elite-score-home').textContent==='0'&&b.get('elite-score-away').textContent==='0');
    assert.equal(a.get('elite-score-home-name').textContent,'Amigo');
    assert.equal(b.get('elite-score-away-name').textContent,'Diego');
    a.score(2,1); b.score(2,1);
    await until(()=>a.get('elite-score-home').textContent==='2'&&b.get('elite-score-away').textContent==='1');
    b.score(3,1);
    await until(()=>a.get('elite-score-status').textContent.includes('diferentes'));
    assert.equal(a.get('elite-score-home').textContent,'—');
    a.get('elite-score-toggle').onclick();
    await until(()=>b.get('elite-score-status').textContent.includes('desativada'));
    a.get('elite-leave').onclick();
    await until(()=>b.get('elite-status').textContent.includes('Recarregue'));
    console.log('Client/relay test OK:',a.count(),b.count());
    async function benchmark(lead){
      let x=peer(),y=peer(60);
      x.get('elite-lead-choice').value=String(lead);
      x.get('elite-mode-choice').value='strict';
      x.get('elite-create').onclick();
      await until(()=>x.get('elite-code').textContent.length===6);
      y.get('elite-invite').value=x.get('elite-code').textContent;
      y.get('elite-join').onclick();
      await until(()=>y.get('elite-port').textContent==='Controle 2');
      await x.get('elite-ready').onclick(); await y.get('elite-ready').onclick();
      await until(()=>x.count()>5&&y.count()>5);
      const baseline=y.count();
      await sleep(2500);
      const advanced=y.count()-baseline;
      assert.equal(x.get('elite-delay').textContent,lead+' quadros');
      assert.equal(x.mode(),'strict');assert.equal(y.mode(),'strict');
      assert.ok(Math.abs(x.count()-y.count())<=lead+4);
      assert.match(x.get('elite-diag-2').textContent,/Ping .* ms/);
      console.log('Simulated 120 ms RTT, buffer',lead,'advanced',advanced,'frames in 2.5s:',x.get('elite-diag-2').textContent);
      x.get('elite-leave').onclick();
      await until(()=>y.get('elite-status').textContent.includes('Recarregue'));
      return advanced;
    }
    let small=await benchmark(4),large=await benchmark(16);
    assert.ok(large>small*1.2,'Larger input lead should allow more frames when RTT exceeds the buffer');
  } finally {for(const t of timers)clearInterval(t);server.kill();}
})().catch(e=>{console.error(e);process.exitCode=1});
