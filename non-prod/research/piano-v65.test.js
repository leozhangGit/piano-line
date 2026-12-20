'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {singleKeyDetector,V65Detector}=require('./piano-v2');
const {TrackedTake}=require('./rhythm');
const {octaveExercise}=require('./piano-test');
const {config,mix}=require('./tools/benchmark_v4.cjs');
const {render}=require('./tools/benchmark_v6.cjs');
const samples=require('./tools/benchmark_v3.cjs').steinway();
const clips=Array.from({length:88},(_,i)=>samples.has(i+21)?mix([samples.get(i+21)],[1],[0],false):null);
const ids=['v65a','v65b','v65c'];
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
test('V6.5-A and C separate a strong C4 overtone from a real C5 without extra delay',()=>{
  for(const rate of [44100,48000]){
    const x=octave(60,rate);
    const base=play('v63',x,128,rate);
    assert.deepEqual(base.hits.map(e=>e.notes),[[60,72],[60,72]]);
    for(const id of ['v65a','v65c']){
      const result=play(id,x,128,rate);
      assert.deepEqual(result.hits.map(e=>e.notes),[[60],[60,72]]);
      assert.deepEqual(result.hits[0].octave.dropped,[72]);
      assert.deepEqual(result.hits.map(e=>e.at),base.hits.map(e=>e.at));
      assert.deepEqual(result.events,play(id,x,937,rate).events);
      assert.ok(!Object.hasOwn(result.events[0].ends,72));
    }
  }
});
test('V6.5 heads cover both ends of the piano, accept silent input and keep separate endings',()=>{
  const x=render(clips,[[48,.25,.86],[64,.25,.4],[48,1.85,.93],[64,2.1,.22],[64,2.3,.22],[64,2.5,.22]],3.2).x;
  for(const id of ids){
    const d=singleKeyDetector(config(id));
    assert.ok(d instanceof V65Detector);
    const net=d.octave;
    const f=new Float32Array(1600);
    d.hammer.observe(f,f,f,f,f);
    assert.equal(net.extractor.features(21,[],[]),undefined);
    assert.deepEqual(play(id,new Float32Array(44100)).hits,[]);
    f.fill(.01);
    d.hammer.observe(f,f,f,f,f);
    for(const n of [21,48,96]){
      const row=net.extractor.features(n,[],d.ring.slice(0,5));
      assert.equal(row.length,235);
      assert.equal(net.mode,id.at(-1));
      assert.ok(Number.isFinite(net.score(row)));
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
test('V6.5 can remove only one proposed upper key and protects held or repeated keys',()=>{
  for(const id of ids){
    const net=singleKeyDetector(config(id)).octave;
    net.extractor.features=low=>[low];
    net.score=([low])=>-low;
    const check=(keys,held=[],protect=[])=>net.choose(keys,[48,60,72],[],protect,held)?.keys;
    assert.deepEqual(check([48,60,72]),[48,60]);
    assert.deepEqual(check([48,60,72],[72]),[48,72]);
    assert.deepEqual(check([60,64,72]),[60,64]);
    assert.equal(check([60,72],[],[72]),undefined);
    assert.equal(check([60,72],[72]),undefined);
    assert.equal(check([60]),undefined);
    assert.equal(check([60,67]),undefined);
    net.score=()=>NaN;
    assert.equal(check([60,72]),undefined);
    net.score=()=>0;
    assert.equal(check([60,72]),undefined);
  }
});
