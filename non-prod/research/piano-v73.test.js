'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {singleKeyDetector,V73Detector}=require('./piano-v2');
const {config}=require('./tools/benchmark_v4.cjs');
const {replay}=require('./tools/benchmark_v71.cjs');
const {octaveExercise,memoryExercise,memoryPassages}=require('./piano-test');
const samples=require('./tools/benchmark_v3.cjs').steinway();
const {TrackedTake}=require('./rhythm');
function exercise(rate){
  const sample=key=>{
    const x=samples.get(key);
    return Float32Array.from({length:rate},(_,i)=>{
      const j=i*44100/rate,k=Math.floor(j);
      return x[k]*(k+1-j)+x[k+1]*(j-k);
    });
  };
  return octaveExercise(sample(43),sample(55),rate,440*2**(-2/12),18);
}
function stream(id,x,rate,block){
  const d=singleKeyDetector(config(id)),take=new TrackedTake([]),hits=[];
  function send(e){
    for(const r of e.releases)assert.equal(take.open.get(r.note)?.start,r.start);
    take.receive(e);
    assert.deepEqual(e.sounding,[...take.open.keys()].sort((a,b)=>a-b));
    if(e.note)hits.push(e);
  }
  for(let j=0;j<x.length;j+=block)d.feed(x.subarray(j,j+block),rate,send);
  d.finish(send);d.finish(send);
  assert.equal(take.open.size,0);
  return {hits,events:take.events};
}
for(const rate of [44100,48000]){
  test('An overtone in G2 does not add G3, the next true octave keeps both pitches at '+rate,()=>{
    const x=exercise(rate),old=stream('v72',x,rate,128);
    assert.deepEqual(old.hits.map(e=>e.notes),[[43,55],[43,55]]);
    for(const block of [128,1301]){
      const {hits,events}=stream('v73',x,rate,block);
      assert.deepEqual(hits.map(e=>e.notes),[[43],[43,55]]);
      assert.equal(hits[0].verification.motion,true);
      assert.deepEqual(hits[0].verification.dropped,[55]);
      assert.equal(hits[1].verification,undefined);
      assert.deepEqual(hits.map(e=>[e.start,e.at]),old.hits.map(e=>[e.start,e.at]));
      for(const [i,e] of events.entries())for(const n of e.notes)
        assert.equal(e.ends[n],old.events[i].ends[n]);
    }
  });
}
test('V7.3 retains V7.2 decisions and keeps rapid repeated onsets',()=>{
  const x=octaveExercise(samples.get(45),samples.get(73),44100,440*2**(4/12),24);
  assert.deepEqual(replay(config('v73'),x),replay(config('v72'),x));
  for(const {sequence} of Object.values(memoryPassages)){
    const audio=memoryExercise(samples,sequence,44100);
    assert.deepEqual(replay(config('v73'),audio),replay(config('v72'),audio));
  }
});
test('Uncertain lower keys, broad upper support, retriggers and mixed voices are protected',()=>{
  const d=singleKeyDetector(config('v73'));
  assert.ok(d instanceof V73Detector);
  const r={size:2,ringing:.4,low:48,high:60,score:-1,support:-4,upperGate:-1,lowerGate:2,improvement:.07,outside:.01};
  assert.deepEqual(d.motion.decide([r]).dropped,[60]);
  assert.equal(d.motion.decide([{...r,ringing:.01}]),undefined);
  const stronger=singleKeyDetector(config('v73strong'));
  assert.deepEqual(stronger.motion.decide([{...r,ringing:.01}]).dropped,[60]);
  assert.deepEqual(d.motion.decide([{...r,ringing:.01,support:-5}]).dropped,[60]);
  for(const patch of [{repeat:true},{upperGate:0},{lowerGate:0},{size:3},{outside:.04},{score:NaN},{support:-2}]){
    assert.equal(d.motion.decide([{...r,...patch}]),undefined);
  }
  const other={...r,low:36,high:48,support:-6,size:3,full:true};
  assert.equal(d.motion.decide([{...other,full:false}]),undefined);
  assert.deepEqual(d.motion.decide([{...r,size:3,support:-7,full:true},other]).dropped,[60]);
});
test('Interrupted attacks use only the original frame range, including at alternate tuning',()=>{
  const d=singleKeyDetector(config('v73'),.008,442),times=[];
  d.attackTick=40;d.tick=47;
  const fake={re:new Float32Array(800),im:new Float32Array(800)};
  fake.re[35]=1;
  d.frame=t=>{times.push(t);return fake};
  const e={forecast:'interrupted',notes:[21,33],releases:[]};
  const [row]=d.motion.evaluate(d,e);
  assert.ok(Number.isFinite(row.score));
  assert.deepEqual(times,[26,30,32,34,36,38,40]);
  times.length=0;
  d.tick=53;
  const [later]=d.motion.evaluate(d,{...e,forecast:'checked',notes:[96,108]});
  assert.ok(Number.isFinite(later.score));
  assert.deepEqual(times.slice(-3),[44,48,52]);
  assert.equal(d.motion.evaluate(d,{...e,notes:[60]}).length,0);
  assert.equal(d.motion.evaluate(d,{...e,notes:[48,55]}).length,0);
});
