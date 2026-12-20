'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {V6Detector,singleKeyDetector}=require('./piano-v2');
const {TrackedTake,quantize,trackedPlan,performancePlan}=require('./rhythm');
const {followTargets}=require('./follower');
const {config,mix}=require('./tools/benchmark_v4.cjs');
const {render}=require('./tools/benchmark_v6.cjs');
const samples=require('./tools/benchmark_v3.cjs').steinway();
const bank=Array.from({length:88},(_,i)=>samples.has(i+21)?mix([samples.get(i+21)],[1],[0],false):null);
const model=config('v6');

function play(sequence,rate=44100,block=128){
  const {x}=render(bank,sequence,1.7);
  const buf=Float32Array.from({length:Math.round(x.length*rate/44100)},(_,i)=>{
    const t=i*44100/rate,j=Math.floor(t);
    return (x[j]||0)*(1-t+j)+(x[j+1]||0)*(t-j);
  });
  const d=singleKeyDetector(model),take=new TrackedTake([]),updates=[];
  assert.ok(d instanceof V6Detector);
  assert.deepEqual(d.keys.map(k=>k.note),Array.from({length:88},(_,i)=>i+21));
  for(let i=0;i<buf.length;i+=block)d.feed(buf.subarray(i,i+block),rate,e=>{
    take.receive(e);
    updates.push(e);
    assert.deepEqual(e.sounding,[...take.open.keys()].sort((a,b)=>a-b));
  });
  assert.equal(take.open.size,0);
  assert.equal(d.active.size,0);
  return {events:take.events,updates};
}
test('V6 follows both keys of a Steinway attack to independent endings',()=>{
  for(const rate of [44100,48000]){
    const {events,updates}=play([[48,.30,.82],[64,.30,.36]],rate);
    assert.deepEqual(events.map(e=>e.notes),[[48,64]]);
    const {ends}=events[0];
    assert.ok(Math.abs(ends[48]-1.12)<.10);
    assert.ok(Math.abs(ends[64]-.66)<.10);
    assert.deepEqual(updates.map(e=>e.sounding),[[48,64],[48],[]]);
  }
});
test('A held bass continues across three hammer strikes and input block boundaries',()=>{
  const seq=[[48,.30,.88],[64,.55,.18],[64,.75,.18],[64,.95,.18]];
  const {events}=play(seq);
  assert.deepEqual(events.map(e=>e.notes),[[48],[64],[64],[64]]);
  assert.deepEqual(play(seq,44100,703).events,events);
  assert.ok(events[0].ends[48]>events[3].start);
  for(let i=1;i<3;i++)assert.ok(events[i].ends[64]<=events[i+1].start);
  assert.ok(events.every(e=>e.start<e.end&&e.at>=e.start));
});
test('Repeating two keys retains both attacks, silence produces no strikes',()=>{
  assert.deepEqual(play([]).updates,[]);
  const seq=[.30,.55,.80].flatMap(t=>[[48,t,.18],[64,t,.18]]);
  assert.deepEqual(play(seq).events.map(e=>e.notes),[[48,64],[48,64],[48,64]]);
});
test('Overlapping attacks create per-pitch ties and one playback onset per strike',()=>{
  const events=[
    {notes:[48,64],tick:0,start:0,end:2.5,tempo:120,db:-12,ends:{48:2.5,64:.50},takeBpm:120},
    {notes:[64],tick:4,start:.5,end:1,tempo:120,db:-14,ends:{64:1}},
    {notes:[67],tick:12,start:1.5,end:2.25,tempo:120,db:-12,ends:{67:2.25}}
  ];
  const bars=quantize(events,120,4);
  assert.deepEqual(bars[0][1].event.continued,[48]);
  assert.deepEqual(bars[1][0].event.continued,[48,67]);
  const plan=performancePlan(bars,120);
  assert.deepEqual(plan.attacks.map(a=>[a.notes[0],a.start,a.end]),[[48,0,2.5],[64,0,.5],[64,.5,1],[67,1.5,2.25]]);
  const slow=trackedPlan(events,60);
  assert.equal(slow.duration,5);
  assert.equal(slow.tickAt(3),12);
  assert.deepEqual(followTargets(slow).map(t=>t.notes),[[48,64],[64],[67]]);
});
test('Late release cannot close a restrike and recording stop bounds remaining voices',()=>{
  const t=new TrackedTake([]);
  const strike=start=>({notes:[60],note:60,start,at:start+.16,db:-18,releases:[]});
  t.receive(strike(.10));
  t.receive(strike(.25));
  t.receive({releases:[{note:60,start:.10,end:.29}]});
  assert.equal(t.open.size,1);
  t.finish(.35);
  assert.deepEqual(t.events.map(e=>e.ends[60]),[.25,.35]);
});
