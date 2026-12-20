'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {singleKeyDetector,V7Detector}=require('./piano-v2');
const {TrackedTake}=require('./rhythm');
const {octaveExercise}=require('./piano-test');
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
function example(key,rate,gap){
  const clip=k=>{
    const x=samples.get(k);
    return Float32Array.from({length:rate},(_,i)=>{
      const t=i*44100/rate,j=Math.floor(t);
      return x[j]*(1-t+j)+x[j+1]*(t-j);
    });
  };
  return octaveExercise(clip(key),clip(key+gap),rate,440*2**((key+gap-69)/12));
}
test('V7 filters a third harmonic, preserves the real G4 and keeps the original onset timing',()=>{
  for(const rate of [44100,48000]){
    const x=example(48,rate,19);
    const a=play('v7',x,128,rate),baseline=play('v66',x,128,rate);
    assert.deepEqual(a.hits.map(h=>h.notes),[[48],[48,67]]);
    assert.deepEqual(baseline.hits.map(h=>h.notes),[[48,67],[48,67]]);
    assert.deepEqual(a.hits.map(h=>h.at),baseline.hits.map(h=>h.at));
    assert.deepEqual(a.events,play('v7',x,937,rate).events);
    assert.deepEqual(a.hits[0].harmonics.dropped,[67]);
    assert.equal(a.hits[0].harmonics.edits[0].partial,3);
    assert.ok(!Object.hasOwn(a.events[0].ends,67));
    assert.ok(a.events[1].ends[67]>a.events[1].start);
  }
});
test('The harmonic exercises distinguish a single strike from real upper notes',()=>{
  for(const rate of [44100,48000])for(const [low,gap] of [[57,12],[47,24],[45,28],[41,31]]){
    const x=example(low,rate,gap);
    const a=play('v7',x,128,rate);
    assert.deepEqual(a.hits.map(h=>h.notes),[[low],[low,low+gap]]);
  }
});
test('All eleven harmonics use only keys within the piano range',()=>{
  const d=singleKeyDetector(config('v7'));
  assert.ok(d instanceof V7Detector);
  const net=d.octave;
  const {familyOffsets}=require('./piano-v7');
  assert.deepEqual(familyOffsets,[12,19,24,28,31,34,36,38,40,42,43]);
  d.feed(example(48,44100,19).subarray(0,20480),44100,()=>{});
  d.hammer.capture(d,false);
  const frames=[8,6,4,2,0].map(n=>d.frame(d.tick-n));
  for(const low of [21,36,48,60,77,89,96,97,108]){
    const f=net.features(low,[50],frames);
    assert.equal(f.length,11*128);
    assert.ok(f.every(Number.isFinite));
    const scores=net.predict(f);
    assert.equal(scores.length,11);
    for(const [j,offset] of familyOffsets.entries())
      assert.ok(low+offset<=108?Number.isFinite(scores[j]):scores[j]===-Infinity);
  }
});
test('Multiple harmonic removals protect held keys and retriggers. Restoration is limited to one key',()=>{
  const net=singleKeyDetector(config('v7')).octave;
  net.prior=null;
  net.features=()=>[];
  const choose=(keys,protect=[],held=[])=>net.choose(keys,keys,[],protect,held)?.keys;
  net.predict=()=>[-4,-6];
  assert.deepEqual(choose([48,60,67]),[48]);
  assert.deepEqual(choose([48,60,67],[60]),[48,60]);
  assert.equal(choose([48,60,67],[60],[67]),undefined);
  net.predict=()=>[6,7];
  assert.deepEqual(choose([48]),[48,67]);
  assert.deepEqual(choose([48],[],[67]),[48,60]);
  assert.equal(choose([48],[60],[67]),undefined);
  assert.equal(choose([40,41,42,43,44]),undefined);
  assert.equal(choose([97]),undefined);
  net.predict=()=>[NaN,4.5];
  assert.equal(choose([48],[],[42]),undefined);
  net.prior={choose:()=>({keys:[48,60],low:48})};
  assert.deepEqual(choose([48]),[48,60]);
});
test('A queued onset cannot supply a new high note to a preceding attack',()=>{
  const d=singleKeyDetector(config('v7'));
  const f=new Float32Array(1600).fill(.02);
  d.hammer.observe(f,f,f,f,f);
  d.octave.choose=()=>({keys:[60,72],edits:[{low:60,high:72}]});
  const e={note:60,notes:[60],start:1,releases:[],sounding:[60]};
  d.queue.push({start:1.125});
  d.checkAttack(e);
  assert.deepEqual(e.notes,[60]);
  assert.ok(!d.active.has(72));
});
test('V7.0 handles silence, repeated attacks, separate endings and early stops',()=>{
  assert.deepEqual(play('v7',new Float32Array(44100)).events,[]);
  const x=render(clips,[[48,.25,.86],[64,.25,.4],[48,1.85,.93],[64,2.1,.22],[64,2.3,.22],[64,2.5,.22]],3.2).x;
  const a=play('v7',x);
  assert.deepEqual(a.events.map(e=>e.notes),[[48,64],[48],[64],[64],[64]]);
  assert.ok(a.events[0].ends[64]<a.events[0].ends[48]-.25);
  assert.ok(a.events[1].ends[48]>a.events[4].start);
  assert.equal(play('v7',x,128,44100,true).hits[0].forecast,'stopped');
});
