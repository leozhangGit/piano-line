'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {V61Detector,singleKeyDetector}=require('./piano-v2');
const {TrackedTake}=require('./rhythm');
const {config,mix}=require('./tools/benchmark_v4.cjs');
const {render}=require('./tools/benchmark_v6.cjs');
const samples=require('./tools/benchmark_v3.cjs').steinway();
const bank=Array.from({length:88},(_,i)=>samples.has(i+21)?mix([samples.get(i+21)],[1],[0],false):null);
const model=config('v61');

test('V6.1 forecasts are frozen before later harmonics confirm or refute an upper pitch',()=>{
  const d=singleKeyDetector(model);
  assert.ok(d instanceof V61Detector);
  const p=d.forecast;
  const root=p.column(0,48).values,upper=p.column(0,67).values;
  const frame=(j,gain)=>Float32Array.from(root.subarray(j*800,(j+1)*800),(v,i)=>v+gain*upper[j*800+i]);
  const early=[frame(0,.16),frame(1,.16)];
  const plan=p.prepare([48,67],early);
  plan.initial=[5,-2];
  const original=plan.full.slice(),without=plan.without[1].slice();
  early[0].fill(0);
  const single=d.verifyLater(plan,[frame(2,0),frame(3,0)]);
  assert.ok(single.usable);
  assert.deepEqual(single.notes,[48]);
  const chord=d.verifyLater(plan,[frame(2,.16),frame(3,.16)]);
  assert.ok(chord.usable);
  assert.deepEqual(chord.notes,[48,67]);
  assert.ok(chord.features[1][10]>single.features[1][10]);
  assert.deepEqual(plan.full,original);
  assert.deepEqual(plan.without[1],without);
  assert.deepEqual(plan.fit.notes,[48,67]);
  plan.initial[1]=3;
  assert.deepEqual(d.verifyLater(plan,[frame(2,0),frame(3,0)]).notes,[48,67]);
});
test('V6.1 abstains on silence and unusable future energy',()=>{
  const d=new V61Detector(model),p=d.forecast;
  const blank=[new Float32Array(800),new Float32Array(800)];
  assert.equal(p.prepare([48,60],blank),null);
  const x=p.column(0,48).values;
  const plan=p.prepare([48,60],[x.slice(0,800),x.slice(800,1600)]);
  plan.initial=[5,-2];
  const result=d.verifyLater(plan,blank);
  assert.equal(result.usable,false);
  assert.deepEqual(result.notes,[48,60]);
});
function play(seq,{rate=44100,block=128,id='v61',early=false}={}){
  const {x}=render(bank,seq,1.85);
  const input=Float32Array.from({length:Math.floor(x.length*rate/44100)},(_,i)=>{
    const t=i*44100/rate,j=Math.floor(t);
    return (x[j]||0)*(1-t+j)+(x[j+1]||0)*(t-j);
  });
  const d=singleKeyDetector(config(id)),take=new TrackedTake([]),updates=[],previews=[];
  d.preview=e=>previews.push([e.sounding,take.events.length,d.count/44100]);
  const receive=e=>{
    assert.ok(!e.preview);
    take.receive(e);
    updates.push(e);
    assert.deepEqual(e.sounding,[...take.open.keys()].sort((a,b)=>a-b));
  };
  for(let i=0;i<input.length;i+=block){
    d.feed(input.subarray(i,i+block),rate,receive);
    if(early&&previews.length){
      assert.equal(take.events.length,0);
      d.finish(receive);
      d.finish(receive);
      break;
    }
  }
  assert.equal(take.open.size,0);
  assert.equal(d.active.size,0);
  return {updates,events:take.events,previews,hits:updates.filter(e=>e.note)};
}
const held=[[48,.3,.82],[64,.3,.36]];
test('V6.1 previews once and commits one checked attack with independent releases',()=>{
  for(const rate of [44100,48000]){
    const {previews,hits,events}=play(held,{rate});
    assert.equal(previews.length,1);
    assert.deepEqual(previews[0].slice(0,2),[[48,64],0]);
    assert.equal(hits.length,1);
    assert.equal(hits[0].forecast,'checked');
    assert.deepEqual(hits[0].removed,[]);
    assert.ok(Math.abs(hits[0].at-previews[0][2]-13*512/44100)<1e-6);
    assert.deepEqual(events.map(e=>e.notes),[[48,64]]);
    assert.ok(Math.abs(events[0].ends[48]-1.12)<.1);
    assert.ok(Math.abs(events[0].ends[64]-.66)<.1);
    assert.deepEqual(play(held,{rate,block:903}).events,events);
  }
});
test('Stop during the forecast keeps both keys without scoring padded silence',()=>{
  const {hits}=play(held,{early:true,rate:48000});
  assert.equal(hits.length,1);
  assert.equal(hits[0].forecast,'stopped');
  assert.deepEqual(hits[0].notes,[48,64]);
});
test('V6.1 defers to the tracker when the next attack interrupts a forecast',()=>{
  const seq=[.3,.55,.8].flatMap(t=>[[48,t,.18],[64,t,.18]]);
  const {hits}=play(seq);
  assert.deepEqual(hits.map(e=>e.notes),[[48,64],[48,64],[48,64]]);
  assert.ok(hits.some(e=>e.forecast==='interrupted'));
  assert.ok(hits.every((e,i)=>!i||e.start>hits[i-1].start));
});
test('V6.1 adds no delay to a repeated solo line over a held bass',()=>{
  const seq=[[48,.3,.88],[64,.55,.18],[64,.75,.18],[64,.95,.18]];
  const result=play(seq);
  assert.deepEqual(result.previews,[]);
  assert.deepEqual(result.events,play(seq,{id:'v6'}).events);
  assert.deepEqual(result.events.map(e=>e.notes),[[48],[64],[64],[64]]);
});
