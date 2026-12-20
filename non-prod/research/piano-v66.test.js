'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {singleKeyDetector,V66Detector}=require('./piano-v2');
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
test('G2 overtone is filtered and an A4 strike is restored without delaying either attack',()=>{
  for(const rate of [44100,48000])for(const k of [43,57]){
    const x=octave(k,rate);
    const a=play('v66',x,128,rate),baseline=play('v65c',x,128,rate);
    assert.deepEqual(a.hits.map(h=>h.notes),[[k],[k,k+12]]);
    assert.deepEqual(a.hits.map(h=>h.at),baseline.hits.map(h=>h.at));
    assert.deepEqual(a.events,play('v66',x,937,rate).events);
    if(k===43){
      assert.deepEqual(play('v64b',x,128,rate).hits[0].notes,[43,55]);
      assert.deepEqual(a.hits[0].octave.dropped,[55]);
      assert.ok(!Object.hasOwn(a.events[0].ends,55));
    }else{
      assert.deepEqual(baseline.hits[1].notes,[57]);
      assert.deepEqual(a.hits[1].octave.restored,[69]);
      assert.ok(a.events[1].ends[69]>a.events[1].start);
    }
  }
});
test('V6.6 shares exactly the B and C input features and model scores',()=>{
  const d=singleKeyDetector(config('v66'));
  assert.ok(d instanceof V66Detector);
  const b=singleKeyDetector(config('v64b')),c=singleKeyDetector(config('v65c'));
  const x=octave(60,44100).subarray(0,20480);
  for(const detector of [d,b,c]){
    detector.feed(x,44100,()=>{});
    detector.hammer.capture(detector,false);
  }
  for(const low of [21,36,60,96]){
    const frames=t=>[8,6,4,2,0].map(n=>t.frame(t.tick-n));
    const f=d.octave.extractor.features(low,[50],frames(d));
    assert.deepEqual(f.slice(0,199),b.octave.features(low,[50],frames(b)));
    assert.deepEqual(f,c.octave.extractor.features(low,[50],frames(c)));
    const z=d.octave.evidence(f,false),s=b.octave.logits(f.slice(0,199));
    assert.equal(z[0],s[3]-Math.max(...s.slice(0,3)));
    assert.equal(z[1],c.octave.score(f));
    for(const present of [true,false])assert.ok(Number.isFinite(d.octave.score(z,present)));
  }
});
test('An octave edit preserves held notes, explicit retriggers, the key range and five-key limit',()=>{
  const net=singleKeyDetector(config('v66')).octave;
  net.extractor.features=()=>Array(235).fill(.1);
  const choose=(keys,protectedKeys=[],held=[])=>net.choose(keys,keys,[],protectedKeys,held)?.keys;
  net.evidence=()=>[2,4,-2];
  net.score=()=>9;
  assert.deepEqual(choose([60]),[60,72]);
  assert.equal(choose([60],[],[43]),undefined);
  net.evidence=()=>[5,4,-2];
  assert.equal(choose([60],[],[72]),undefined);
  assert.equal(choose([60],[72]),undefined);
  assert.equal(choose([60,72]),undefined);
  assert.equal(choose([97]),undefined);
  assert.equal(choose([40,41,42,43,44]),undefined);
  assert.deepEqual(choose([40,43,47,50]),[40,43,47,50,52]);
  net.score=()=>-9;
  net.evidence=()=>[-4,-2,4];
  assert.deepEqual(choose([60,72,84]),[60,84]);
  assert.equal(choose([60,72],[72]),undefined);
  assert.equal(choose([60,72],[],[72]),undefined);
  net.score=()=>NaN;
  assert.equal(choose([60,72]),undefined);
});
test('A queued onset cannot supply a new high note to a preceding attack',()=>{
  const d=singleKeyDetector(config('v66'));
  const f=new Float32Array(1600).fill(.02);
  d.hammer.observe(f,f,f,f,f);
  d.octave.choose=()=>({keys:[60,72],low:60,state:3});
  const e={note:60,notes:[60],start:1,releases:[],sounding:[60]};
  d.queue.push({start:1.125});
  d.checkAttack(e);
  assert.deepEqual(e.notes,[60]);
  assert.ok(!d.active.has(72));
});
test('V6.6 handles silence, repeated attacks, separate endings and early stops',()=>{
  assert.deepEqual(play('v66',new Float32Array(44100)).events,[]);
  const x=render(clips,[[48,.25,.86],[64,.25,.4],[48,1.85,.93],[64,2.1,.22],[64,2.3,.22],[64,2.5,.22]],3.2).x;
  const a=play('v66',x);
  assert.deepEqual(a.events.map(e=>e.notes),[[48,64],[48],[64],[64],[64]]);
  assert.ok(a.events[0].ends[64]<a.events[0].ends[48]-.25);
  assert.ok(a.events[1].ends[48]>a.events[4].start);
  assert.equal(play('v66',x,128,44100,true).hits[0].forecast,'stopped');
});
