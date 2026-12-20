'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {singleKeyDetector,V71Detector}=require('./piano-v2');
const {TrackedTake}=require('./rhythm');
const {memoryExercise,memoryPassages}=require('./piano-test');
const {config,mix}=require('./tools/benchmark_v4.cjs');
const {render}=require('./tools/benchmark_v6.cjs');
const samples=require('./tools/benchmark_v3.cjs').steinway();
const clips=Array.from({length:88},(_,i)=>samples.has(i+21)?mix([samples.get(i+21)],[1],[0],false):null);
function play(id,x,block=128,rate=44100,stop=false){
  const d=singleKeyDetector(config(id)),take=new TrackedTake([]),hits=[],previews=[];
  d.preview=e=>previews.push(e.sounding.slice());
  const receive=e=>{
    for(const r of e.releases)assert.equal(take.open.get(r.note)?.start,r.start);
    take.receive(e);
    if(e.note)hits.push(e);
    assert.deepEqual(e.sounding,[...take.open.keys()].sort((a,b)=>a-b));
  };
  for(let i=0;i<x.length;i+=block){
    d.feed(x.subarray(i,i+block),rate,receive);
    if(stop&&previews.length)break;
  }
  d.finish(receive);d.finish(receive);
  if(!stop)assert.equal(take.open.size,0);
  return {hits,events:take.events,previews};
}
function demo(code,rate=44100){
  const bank=new Map();
  const {sequence}=memoryPassages[code];
  for(const [key] of sequence){
    const clip=samples.get(key);
    if(bank.has(key))continue;
    bank.set(key,Float32Array.from({length:rate},(_,i)=>{
      const t=i*44100/rate,j=Math.floor(t);
      return clip[j]*(1-t+j)+clip[j+1]*(t-j);
    }));
  }
  return memoryExercise(bank,sequence,rate);
}
for(const code of ['bass','repeat','steps']){
  test('V7.1 hears each '+code+' attack at both input rates with consistent block timing',()=>{
    const {sequence}=memoryPassages[code];
    for(const rate of [44100,48000]){
      const x=demo(code,rate);
      const a=play('v71',x,128,rate),b=play('v71',x,937,rate);
      assert.deepEqual(a.events,b.events);
      assert.deepEqual(a.hits.map(h=>h.notes),sequence.map(([k])=>[k]));
      for(const [i,h] of a.hits.entries()){
        assert.ok(Math.abs(h.start-sequence[i][1])<=.07);
        assert.ok(a.events[i].ends[h.note]>h.start);
      }
      if(code==='steps')assert.ok(a.hits.some(h=>h.memory?.removed.includes(64)));
      else assert.ok(a.hits.some(h=>h.memory?.added.length));
      if(code==='bass'){
        assert.deepEqual(play('v7',x,128,rate).hits.map(h=>h.notes),[[48],[64]]);
        assert.ok(a.events[0].ends[48]>a.events[3].start);
        assert.ok(a.events[1].ends[64]<=a.events[2].start);
      }
    }
  });
}
test('A continuing, coherent partial leaves much less residual than a fresh attack',()=>{
  const d=singleKeyDetector(config('v71'));
  assert.ok(d instanceof V71Detector);
  const f=24,amp=55,omega=Math.PI*.19;
  const m=d.memory;
  m.decay[f]=1;
  for(let t=1;t<=31;t++){
    const frame=d.frame(t);
    frame.mag[f]=amp/4096;frame.re[f]=amp*Math.cos(omega*t);frame.im[f]=amp*Math.sin(omega*t);
    d.tick=t;m.update(d);
  }
  m.project(d,24);
  const stable=m.frames[3].norm;
  d.frame(30).re[f]*=-1;d.frame(30).im[f]*=-1;
  m.project(d,24);
  assert.ok(stable*6<m.frames[3].norm);
  assert.equal(m.states.length,32);
});
test('A recovered pulse cannot duplicate a queued hammer or fire in silence',()=>{
  const d=singleKeyDetector(config('v71'));
  d.tick=110;d.lastStrike=.5;
  d.memory.pending.push({anchor:98,start:1.09});
  d.queue.push({start:1.1});
  d.memory.pulse(d);
  assert.equal(d.memory.pending.length,0);
  assert.equal(d.queue.length,1);
  assert.equal(d.memory.decide(d,{start:1.1,anchor:98},null),null);
});
test('A long single C4 has one attack. Memory is local to a detector and fades in silence',()=>{
  const d=singleKeyDetector(config('v71')),other=singleKeyDetector(config('v71'));
  const hits=[],send=e=>{if(e.note)hits.push(e)};
  const audio=new Float32Array(44100*4);
  audio.set(clips[60-21].subarray(0,44100),11025);
  d.feed(audio.subarray(0,22050),44100,send);
  const tail=()=>d.memory.states[d.tick&31].tail[60-21];
  const level=tail();
  assert.ok(level>.001);
  assert.equal(other.memory.states[other.tick&31].tail[60-21],0);
  d.feed(audio.subarray(22050),44100,send);
  assert.ok(tail()<.03*level);
  d.finish(send);
  assert.deepEqual(hits.map(e=>e.notes),[[60]]);
});
test('A provisional release is resolved on the same hop as its interrupted forecast',()=>{
  const d=singleKeyDetector(config('v71'));
  const e={notes:[48,60],note:60,start:.5,sounding:[48,60],releases:[]};
  d.waiting={event:e,delayed:[],tick:0};
  d.lastStrike=.5;
  d.checkAttack=event=>{event.notes=[48];event.sounding=[48];event.note=48};
  const received=[];d.publish=ev=>received.push(ev);
  d.waiting.delayed.push({at:1,releases:[{note:48,start:.5,end:.9},{note:60,start:.5,end:.9}],sounding:[]});
  d.confirm('interrupted');
  assert.equal(received.length,2);
  assert.deepEqual(received[1].releases.map(r=>r.note),[48]);
});
test('V7.1 handles silence, repeated attacks, separate endings and early stops',()=>{
  assert.deepEqual(play('v71',new Float32Array(44100)).events,[]);
  const x=render(clips,[[48,.25,.86],[64,.25,.4],[48,1.85,.93],[64,2.1,.22],[64,2.3,.22],[64,2.5,.22]],3.2).x;
  const a=play('v71',x);
  assert.deepEqual(a.events.map(e=>e.notes),[[48,64],[48],[64],[64],[64]]);
  assert.ok(a.events[0].ends[64]<a.events[0].ends[48]-.25);
  assert.ok(a.events[1].ends[48]>a.events[4].start);
  assert.equal(play('v71',x,128,44100,true).hits[0].forecast,'stopped');
});
