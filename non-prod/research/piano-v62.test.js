'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PianoResidual}=require('./piano-v62');
const {V62Detector,singleKeyDetector}=require('./piano-v2');
const {TrackedTake}=require('./rhythm');
const {config,mix}=require('./tools/benchmark_v4.cjs');
const {render}=require('./tools/benchmark_v6.cjs');
const samples=require('./tools/benchmark_v3.cjs').steinway();
const bank=Array.from({length:88},(_,i)=>samples.has(i+21)?mix([samples.get(i+21)],[1],[0],false):null);
const model=config('v62');

function play(sequence,{rate=44100,block=128,omit,stop=false}={}){
  const {x}=render(bank,sequence,1.85);
  const input=Float32Array.from({length:Math.floor(x.length*rate/44100)},(_,i)=>{
    const t=i*44100/rate,j=Math.floor(t);
    return (x[j]||0)*(1-t+j)+(x[j+1]||0)*(t-j);
  });
  const d=singleKeyDetector(model),take=new TrackedTake([]),updates=[],previews=[];
  assert.ok(d instanceof V62Detector);
  // Fault injection only at the initial proposal. The recovery pass gets
  // ordinary sample audio, no information about the missing pitch.
  const decide=d.decide.bind(d);
  if(omit)d.decide=q=>decide(q)?.filter(n=>n!==omit);
  d.preview=e=>previews.push([e.sounding,take.events.length,d.count/44100]);
  const receive=e=>{
    for(const r of e.releases)assert.equal(take.open.get(r.note)?.start,r.start);
    take.receive(e);
    updates.push(e);
    assert.deepEqual(e.sounding,[...take.open.keys()].sort((a,b)=>a-b));
  };
  for(let i=0;i<input.length;i+=block){
    d.feed(input.subarray(i,i+block),rate,receive);
    if(stop&&previews.length){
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
const held=[[48,.3,.8],[64,.3,.43]];
test('V6.2 recovers a missing E4 from the residual with its original attack and an independent end',()=>{
  for(const rate of [44100,48000]){
    const {previews,hits,events}=play(held,{rate,omit:64});
    assert.equal(previews.length,1);
    assert.deepEqual(previews[0].slice(0,2),[[48],0]);
    assert.equal(hits.length,1);
    assert.equal(hits[0].forecast,'checked');
    assert.deepEqual(hits[0].added,[64]);
    assert.deepEqual(hits[0].removed,[]);
    assert.ok(Math.abs(hits[0].at-previews[0][2]-13*512/44100)<1e-6);
    assert.deepEqual(events.map(e=>e.notes),[[48,64]]);
    assert.ok(Math.abs(events[0].start-.3)<.07);
    assert.ok(Math.abs(events[0].ends[48]-1.10)<.1);
    assert.ok(Math.abs(events[0].ends[64]-.73)<.1);
    assert.deepEqual(play(held,{rate,block:903,omit:64}).events,events);
  }
});
test('V6.2 distinguishes adjacent pitches and leaves complete attacks alone',()=>{
  const cluster=[[60,.3,.8],[61,.3,.43],[62,.3,.43]];
  assert.deepEqual(play(cluster,{omit:62}).hits[0].added,[62]);
  const result=play(held);
  assert.deepEqual(result.hits.map(h=>h.notes),[[48,64]]);
  assert.deepEqual(result.hits[0].added,[]);
  assert.deepEqual(result.hits[0].removed,[]);
});
test('V6.2 no added octave on isolated keys or false repeats over held bass',()=>{
  const seq=[[48,.3,.88],[64,.55,.18],[64,.75,.18],[64,.95,.18]];
  const result=play(seq);
  assert.deepEqual(result.events.map(e=>e.notes),[[48],[64],[64],[64]]);
  assert.ok(result.events[0].ends[48]>result.events[3].start);
});
test('V6.2 Stop and rapid attacks do not use later unrelated audio',()=>{
  const {hits}=play(held,{stop:true,rate:48000});
  assert.equal(hits.length,1);
  assert.equal(hits[0].forecast,'stopped');
  assert.deepEqual(hits[0].notes,[48,64]);
  const rapid=play([.3,.55,.8].flatMap(t=>[[48,t,.18],[64,t,.18]]));
  assert.deepEqual(rapid.hits.map(e=>e.notes),[[48,64],[48,64],[48,64]]);
  assert.ok(rapid.hits.some(e=>e.forecast==='interrupted'));
});
test('V6.2 forecasts the decay of an already held note and subtracts each shared bin once',()=>{
  const net=new PianoResidual(model.residual);
  net.startStream();
  assert.equal(net.prepare(net.attack,net.later),false);
  const a=net.banks[0].columns[48-21].bins,b=net.banks[0].columns[60-21].bins;
  const shared=a.find(k=>b.includes(k));
  assert.ok(shared);
  const fresh=net.banks[0].columns[64-21].bins.find(k=>!a.includes(k)&&!b.includes(k));
  net.spectrum=(delay,out)=>{
    out[shared]=.8**((24-delay)/8);
    out[fresh]=delay?0:.27;
  };
  net.begin([48,60]);
  assert.ok(Math.abs(net.decay[shared]-.8)<.01);
  assert.ok(net.attack[shared]<.02);
  assert.ok(Math.abs(net.attack[fresh]-.27)<.001);
  net.begin([]);
  assert.ok(net.attack[shared]>.5);
  assert.equal(net.decay[shared],0);
});
test('A strong remaining peak cannot retrigger a blocked key or exceed the five-key cap',()=>{
  const net=new PianoResidual(model.residual);
  net.startStream();
  const keys=[48,60,64,67,71];
  const spectrum=(offset,out)=>{
    for(let i=4;i<1600;i++)out[i]=keys.reduce((v,k)=>v+net.banks[0].columns[k-21].c[i+offset],0)**(1/.6);
  };
  spectrum(0,net.attack);
  net.spectrum=(_,out)=>spectrum(1600,out);
  const first=keys.slice(0,4);
  assert.deepEqual(net.recover(first,new Set([71]),new Set(first)),first);
  assert.deepEqual(net.recover(first,new Set(),new Set(first)),keys);
  assert.deepEqual(net.recover(keys,new Set(),new Set(keys)),keys);
});
