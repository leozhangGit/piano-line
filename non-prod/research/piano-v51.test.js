'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {singleKeyDetector,V51Detector}=require('./piano-v2');
const {config,mix}=require('./tools/benchmark_v4.cjs');
const samples=require('./tools/benchmark_v3.cjs').steinway();
const model=config('v51');

test('V5.1 includes three measured levels per harmonic, for every pitch',()=>{
  const {tracks,cost}=model.temporal;
  assert.equal(tracks.length,2);
  for(const bank of tracks){
    assert.equal(bank.length,88);
    for(const modes of bank){
      assert.ok(modes.length>0&&modes.length<=12);
      for(const [bin,...levels] of modes){
        assert.ok(bin>=2&&bin<800);
        assert.equal(levels.length,3);
        assert.ok(levels.every(v=>Number.isFinite(v)&&v>=0));
      }
    }
  }
  assert.equal(cost[1].length,40*cost[0].length);
  assert.ok(cost.flat().every(Number.isFinite));
});
test('V5.1 discounts a shared harmonic and retains independent octave energy',()=>{
  const d=singleKeyDetector(model);
  assert.ok(d instanceof V51Detector);
  d.tracks=[Array.from({length:88},()=>[])];
  d.tracks[0][39]=[[24,1,.8,.6],[48,.7,.5,.3]];
  d.tracks[0][51]=[[48,1,.95,.9],[96,.65,.6,.55]];
  function measure(level){
    for(let t=0;t<3;t++){
      d.frames[t][24]=1-.2*t;
      d.frames[t][48]=.7-.2*t+level*(1-.05*t);
      d.frames[t][96]=level*(.65-.05*t);
    }
    d.prepareTracks([39,51],0);
    return Array.from(d.support(51,0));
  }
  const ringing=measure(0),struck=measure(.8);
  assert.ok(ringing[25]<.01&&struck[25]>.2);
  assert.ok(struck[30]>ringing[30]);
  assert.ok(ringing[34]>struck[34]);
  assert.ok(ringing[32]>struck[32]);
});
test('V5.1 uses V5 timing with no carryover between attacks',()=>{
  for(const rate of [44100,48000]){
    const events=[];
    const d=singleKeyDetector(model);
    const feed=x=>{
      for(let i=0;i<x.length;i+=128)d.feed(x.subarray(i,i+128),rate,e=>{if(e.note)events.push(e)});
    };
    for(const notes of [[60],[60,64,67],[60,64,67,71,76]]){
      const x=mix(notes.map(k=>samples.get(k)),notes.map(()=>1),notes.map(()=>0),false);
      feed(Float32Array.from({length:Math.ceil(x.length*rate/44100)+rate},(_,i)=>{
        const t=i*44100/rate,j=Math.floor(t);
        return (x[j]||0)*(1-t+j)+(x[j+1]||0)*(t-j);
      }));
    }
    assert.deepEqual(events.map(e=>e.notes),[[60],[60,64,67],[60,64,67,71,76]]);
    assert.ok(events.every(e=>e.at-e.start<.18));
  }
});
test('V5.1 rechecks harmonic competitors when a lower candidate is removed',()=>{
  const d=singleKeyDetector(model);
  d.trackKeys=[24,36,37];
  d.levels[0]=.8;
  d.dependence[36]=.9;
  d.dependence[37]=.9;
  assert.ok(d.harmonicPenalty(36,[24,36,37])>0);
  assert.equal(d.harmonicPenalty(36,[36,37]),0);
  assert.equal(d.harmonicPenalty(37,[24,36,37]),0);
  d.dependence[36]=0;
  assert.equal(d.harmonicPenalty(36,[24,36]),0);
});
