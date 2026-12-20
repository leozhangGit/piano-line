'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {singleKeyDetector,V63Detector}=require('./piano-v2');
const {TrackedTake}=require('./rhythm');
const {config,mix}=require('./tools/benchmark_v4.cjs');
const {render}=require('./tools/benchmark_v6.cjs');
const samples=require('./tools/benchmark_v3.cjs').steinway();
const clips=Array.from({length:88},(_,i)=>samples.has(i+21)?mix([samples.get(i+21)],[1],[0],false):null);
function paired(){
  const x=new Float32Array(44100*3.2);
  for(let i=0;i<44100;i++){
    const t=Math.max(0,i/44100-.035);
    const hz=440*2**(7/12),ring=.085*Math.sin(2*Math.PI*hz*t)*(1-Math.exp(-t/.05))*Math.exp(-2.6*t);
    const y=clips[64-21][i]+ring,fade=Math.min(1,(44100-i)/(.045*44100));
    x[11025+i]=y*fade;
    x[81585+i]=(y+.65*clips[76-21][i])*fade;
  }
  return x;
}
function play(x,{rate=44100,block=128,id='v63',stop=false}={}){
  const d=singleKeyDetector(config(id)),take=new TrackedTake([]),previews=[],hits=[];
  if(id==='v63')assert.ok(d instanceof V63Detector);
  const y=rate===44100?x:Float32Array.from({length:Math.round(x.length*rate/44100)},(_,i)=>{
    const t=i*44100/rate,j=Math.floor(t);
    return (x[j]||0)*(1-t+j)+(x[j+1]||0)*(t-j);
  });
  d.preview=e=>previews.push(e.sounding);
  const receive=e=>{
    for(const r of e.releases)assert.equal(take.open.get(r.note)?.start,r.start);
    take.receive(e);
    if(e.note)hits.push(e);
    assert.deepEqual(e.sounding,[...take.open.keys()].sort((a,b)=>a-b));
  };
  for(let i=0;i<y.length;i+=block){
    d.feed(y.subarray(i,i+block),rate,receive);
    if(stop&&previews.length)break;
  }
  d.finish(receive);d.finish(receive);
  if(!stop)assert.equal(take.open.size,0);
  return {hits,previews,events:take.events};
}
test('V6.3 rejects the slow E5 resonance while keeping the actual upper key on the next strike',()=>{
  const x=paired(),base=play(x,{id:'v62'});
  assert.deepEqual(base.hits.map(e=>e.notes),[[64,76],[64,76]]);
  for(const rate of [44100,48000]){
    const actual=play(x,{rate});
    assert.deepEqual(actual.hits.map(e=>e.notes),[[64],[64,76]]);
    assert.deepEqual(actual.hits[0].hammerRejected,[76]);
    assert.deepEqual(actual.hits[1].hammerRejected,[]);
    assert.ok(!Object.hasOwn(actual.events[0].ends,76));
    assert.deepEqual(actual.events,play(x,{rate,block:941}).events);
  }
});
test('V6.3 keeps independent releases, rapid attacks and onset times without a new waiting period',()=>{
  const {x}=render(clips,[[48,.25,.86],[64,.25,.4],[48,1.85,.93],[64,2.1,.22],[64,2.3,.22],[64,2.5,.22]],3.2);
  const result=play(x);
  assert.deepEqual(result.events.map(e=>e.notes),[[48,64],[48],[64],[64],[64]]);
  assert.ok(result.events[0].ends[64]<result.events[0].ends[48]-.25);
  assert.ok(result.events[1].ends[48]>result.events[4].start);
  assert.deepEqual(result.hits.map(e=>e.at),play(x,{id:'v62'}).hits.map(e=>e.at));
});
test('V6.3 still accepts the C4 that V6.2 recovered from a three-key mixture',()=>{
  const x=mix([41,47,60].map(n=>samples.get(n)),[1,1,1],[0,0,0],false);
  const {hits}=play(x);
  assert.deepEqual(hits.map(e=>e.notes),[[41,47,60]]);
  assert.deepEqual(hits[0].added,[60]);
});
test('V6.3 abstains on silence, ambiguous sets and explicit repeated strikes',()=>{
  const d=singleKeyDetector(config('v63')),h=d.hammer;
  const zero=new Float32Array(1600);
  h.observe(zero,zero,zero,zero,zero);
  assert.equal(h.features([48,60]),null);
  assert.deepEqual(h.select([48,60],[-5,-10],[]),[48,60]);
  assert.deepEqual(h.select([48,60],[4,-10],[{note:60}]),[48,60]);
  assert.deepEqual(play(new Float32Array(44100)).hits,[]);
});
test('Stop keeps the real attack and cannot create a second strike from the padded tail',()=>{
  const x=render(clips,[[48,.3,.8],[64,.3,.6]],1.4).x;
  const result=play(x,{stop:true});
  assert.equal(result.previews.length,1);
  assert.equal(result.hits.length,1);
  assert.deepEqual(result.hits[0].notes,[48,64]);
  assert.equal(result.hits[0].forecast,'stopped');
});
