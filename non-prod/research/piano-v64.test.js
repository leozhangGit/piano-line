'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {singleKeyDetector,V64Detector}=require('./piano-v2');
const {TrackedTake}=require('./rhythm');
const {octaveExercise}=require('./piano-test');
const {config,mix}=require('./tools/benchmark_v4.cjs');
const {render}=require('./tools/benchmark_v6.cjs');
const samples=require('./tools/benchmark_v3.cjs').steinway();
const clips=Array.from({length:88},(_,i)=>samples.has(i+21)?mix([samples.get(i+21)],[1],[0],false):null);
const ids=['v64a','v64b','v64c'];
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
function octave(key,rate){
  const clip=k=>{
    const x=samples.get(k);
    return Float32Array.from({length:rate},(_,i)=>{
      const t=i*44100/rate,j=Math.floor(t);
      return x[j]*(1-t+j)+x[j+1]*(t-j);
    });
  };
  return octaveExercise(clip(key),clip(key+12),rate,440*2**((key+12-69)/12));
}
test('V6.4-B and C separate a strong C4 overtone from a real C5 without extra delay',()=>{
  for(const rate of [44100,48000]){
    const x=octave(60,rate);
    const base=play('v63',x,128,rate);
    assert.deepEqual(base.hits.map(e=>e.notes),[[60,72],[60,72]]);
    for(const id of ['v64b','v64c']){
      const result=play(id,x,128,rate);
      assert.deepEqual(result.hits.map(e=>e.notes),[[60],[60,72]]);
      assert.deepEqual(result.hits[0].octave.dropped,[72]);
      assert.deepEqual(result.hits.map(e=>e.at),base.hits.map(e=>e.at));
      assert.deepEqual(result.events,play(id,x,937,rate).events);
      assert.ok(!Object.hasOwn(result.events[0].ends,72));
    }
  }
});
test('All three heads use their own widths, accept silent input and keep separate endings',()=>{
  const x=render(clips,[[48,.25,.86],[64,.25,.4],[48,1.85,.93],[64,2.1,.22],[64,2.3,.22],[64,2.5,.22]],3.2).x;
  for(const [i,id] of ids.entries()){
    const d=singleKeyDetector(config(id));
    assert.ok(d instanceof V64Detector);
    const net=d.octave;
    const f=new Float32Array(1600);
    d.hammer.observe(f,f,f,f,f);
    assert.equal(net.features(21,[],[]),undefined);
    assert.deepEqual(play(id,new Float32Array(44100)).hits,[]);
    f.fill(.01);
    d.hammer.observe(f,f,f,f,f);
    for(const n of [21,48,96]){
      const row=net.features(n,[],d.ring.slice(0,5));
      assert.equal(row.length,[150,199,235][i]);
      assert.equal(net.weights.w.length,net.weights.bias.length*row.length);
      assert.ok(net.logits(row).every(Number.isFinite));
    }
    const result=play(id,x);
    assert.deepEqual(result.events.map(e=>e.notes),[[48,64],[48],[64],[64],[64]]);
    assert.ok(result.events[0].ends[64]<result.events[0].ends[48]-.25);
    assert.ok(result.events[1].ends[48]>result.events[4].start);
    const stopped=play(id,x,128,44100,true);
    assert.equal(stopped.hits.length,1);
    assert.equal(stopped.hits[0].forecast,'stopped');
  }
});
test('The four states can remove, restore or swap keys, while protecting retriggers and held notes',()=>{
  const d=singleKeyDetector(config('v64b')),net=d.octave;
  const f=new Float32Array(1600).fill(.02);
  d.hammer.observe(f,f,f,f,f);
  let winner=0;
  net.features=k=>k===60?Array(199).fill(0):null;
  net.logits=()=>[0,1,2,3].map(state=>state===winner?10:0);
  const check=(keys,held=[],protect=[])=>net.choose(keys,[48,60,72],[],protect,held)?.keys;
  assert.deepEqual(check([48,60,72]),[48]);
  assert.equal(check([60,72]),undefined);
  winner=1;
  assert.deepEqual(check([48,72]),[48,60]);
  assert.equal(check([60,72],[],[72]),undefined);
  winner=2;
  assert.deepEqual(check([48,60]),[48,72]);
  winner=3;
  assert.deepEqual(check([60]),[60,72]);
  assert.equal(check([60],[72]),undefined);
  assert.equal(check([24,36,48,50,60]),undefined);
  net.logits=()=>[0,1,1,1];
  assert.equal(check([60,72]),undefined);
});
test('A queued next strike cannot be retrospectively added to the current event',()=>{
  const d=singleKeyDetector(config('v64b'));
  const f=new Float32Array(1600).fill(.02);
  d.hammer.observe(f,f,f,f,f);
  d.octave.choose=()=>({keys:[60,72],low:60,state:3});
  const event={note:60,notes:[60],start:1,releases:[],sounding:[60]};
  d.queue.push({start:1.125});
  d.checkAttack(event);
  assert.deepEqual(event.notes,[60]);
  d.queue.length=0;
  d.checkAttack(event);
  assert.deepEqual(event.notes,[60,72]);
  assert.equal(d.active.get(72).last,1);
  assert.deepEqual(event.added,[72]);
});
test('Inter-frame complex products distinguish drift even at identical magnitudes',()=>{
  const net=singleKeyDetector(config('v64b')).octave;
  const measure=shift=>{
    const frames=Array.from({length:5},(_,i)=>{
      const re=new Float32Array(800),im=new Float32Array(800);
      re[50]=Math.cos(i*shift);im[50]=Math.sin(i*shift);return {re,im};
    });
    const stats=[0,0,0,0,0];
    net.phase(frames,100,1,1,stats,[]);
    return stats[1]/stats[0];
  };
  // Bin 100 of the fine FFT advances by 25 pi per two-hop interval.
  assert.ok(Math.abs(measure(Math.PI))<1e-5);
  assert.ok(Math.abs(measure(1.2*Math.PI)-.2)<1e-5);
});
