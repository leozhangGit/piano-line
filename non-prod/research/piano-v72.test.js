'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {singleKeyDetector,V72Detector}=require('./piano-v2');
const {TrackedTake}=require('./rhythm');
const {memoryExercise,memoryPassages,octaveExercise}=require('./piano-test');
const {config}=require('./tools/benchmark_v4.cjs');
const samples=require('./tools/benchmark_v3.cjs').steinway();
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
function challenge(rate){
  const sample=key=>{
    const x=samples.get(key);
    return Float32Array.from({length:rate},(_,i)=>{
      const j=i*44100/rate,k=Math.floor(j);
      return x[k]*(k+1-j)+x[k+1]*(j-k);
    });
  };
  return octaveExercise(sample(45),sample(73),rate,440*2**(4/12),24);
}
for(const rate of [44100,48000]){
  test('V7.2 rejects an overtone, keeps the next real upper key and inherits timing at '+rate,()=>{
    const x=challenge(rate),base=play('v71',x,128,rate);
    assert.deepEqual(base.hits.map(h=>h.notes),[[45,73],[45,73]]);
    for(const block of [128,1543]){
      const {hits,events}=play('v72',x,block,rate);
      assert.deepEqual(hits.map(h=>h.notes),[[45],[45,73]]);
      assert.deepEqual(hits.map(e=>[e.start,e.at]),base.hits.map(e=>[e.start,e.at]));
      assert.deepEqual(hits[0].verification.dropped,[73]);
      assert.equal(hits[1].verification,undefined);
      for(const [i,e] of events.entries())for(const n of e.notes)
        assert.equal(e.ends[n],base.events[i].ends[n]);
    }
  });
}
test('Verified output preserves the three V7.1 memory exercises including rapid repeated keys',()=>{
  for(const key of Object.keys(memoryPassages)){
    const x=demo(key);
    assert.deepEqual(play('v72',x).events,play('v71',x).events);
  }
});
test('Provisional notes at stop are closed consistently',()=>{
  const x=challenge(44100);
  const {previews,hits}=play('v72',x,128,44100,true);
  assert.ok(previews.length);
  assert.equal(hits.length,1);
  assert.ok(hits[0].notes.includes(45));
});
test('Verifier protects singles, explicit repeats, uncertain chords and distributed partial evidence',()=>{
  const d=singleKeyDetector(config('v72'));
  assert.ok(d instanceof V72Detector);
  const v=d.verifier72;
  const low={note:48,score:5,support:4},high={note:60,score:-4,support:-6,parent:1};
  assert.deepEqual(v.decide([low,high]).dropped,[60]);
  assert.equal(v.decide([high]),undefined);
  for(const patch of [{repeat:true},{score:0},{support:NaN},{outside:.04,improvement:.06}])
    assert.equal(v.decide([low,{...high,...patch}]),undefined);
  assert.equal(v.decide([{...low,support:-1},high]),undefined);
  assert.deepEqual(v.reconstruct([48,60]),[]);
  assert.deepEqual(v.reconstruct([48,60,62,64,67,72]),[]);
});
test('A filtered key stays out of snapshots until its release or a genuine retrigger',()=>{
  const d=singleKeyDetector(config('v72'));
  const attack={start:.1,note:72,notes:[60,72],added:[72],sounding:[60,72],releases:[]};
  d.verdicts.set(attack,{dropped:[72]});
  const kept=d.filtered(attack);
  assert.deepEqual(kept.notes,[60]);
  assert.equal(kept.note,60);
  assert.deepEqual(kept.added,[]);
  assert.deepEqual(attack.notes,[60,72]);
  const next={start:.4,note:64,notes:[64],sounding:[60,64,72],releases:[]};
  assert.deepEqual(d.filtered(next).sounding,[60,64]);
  const release={note:72,start:.1,end:.5};
  const rehit={note:72,notes:[72],start:.5,releases:[release],sounding:[60,64,72]};
  const out=d.filtered(rehit);
  assert.deepEqual(out.releases,[]);
  assert.deepEqual(out.sounding,rehit.sounding);
  const close={releases:[{note:72,start:.5,end:.7}],sounding:[60,64]};
  assert.deepEqual(d.filtered(close),close);
  d.filtered(attack);
  assert.equal(d.filtered({sounding:[60],releases:[release]}),undefined);
  assert.equal(d.muted.size,0);
});
