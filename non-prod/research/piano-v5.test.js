'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {singleKeyDetector,V5Detector}=require('./piano-v2');
const {config,mix}=require('./tools/benchmark_v4.cjs');
const samples=require('./tools/benchmark_v3.cjs').steinway();
const model=config('v5');
function clip(notes){
  return mix(notes.map(k=>samples.get(k)),notes.map(()=>1),notes.map(()=>0),false);
}
test('V5 generative dictionaries cover all 88 pitches and have finite weights',()=>{
  assert.equal(model.generative.late.length,2);
  for(const [shapes,gram] of model.generative.late){
    assert.equal(shapes.length,88);
    assert.equal(gram.length,3828);
    for(const v of shapes)assert.ok(Math.abs(1-v.reduce((s,[,a])=>s+a*a,0))<.0001);
  }
  assert.equal(model.generative.cost[1].length,24*model.generative.cost[0].length);
  assert.ok(model.generative.cost.flat().every(Number.isFinite));
});
test('V5 refits a remaining template after removing a harmonic competitor',()=>{
  const detector=singleKeyDetector(model);
  assert.ok(detector instanceof V5Detector);
  // First template is the exact signal, second has cosine similarity .8.
  const matrix=new Float32Array(88*88),dot=new Float32Array(88);
  matrix[1]=matrix[88]=.8;dot[0]=1;dot[1]=.8;
  detector.early=detector.late={matrix,dot};
  assert.ok(Math.abs(detector.loss([0,1]))<1e-6);
  assert.ok(Math.abs(detector.loss([0,1],1))<1e-6);
  assert.ok(Math.abs(detector.loss([0,1],0)-.36)<1e-6);
  assert.equal(detector.loss([0],0),1);
});
test('V5 accepts mixed group sizes in one stream with silence between attacks',()=>{
  const detector=singleKeyDetector(model),hits=[];
  const expected=[[60],[60,67],[60,64,67],[60,64,67,71],[60,61,62,63,64]];
  const feed=x=>{
    for(let i=0;i<x.length;i+=128)detector.feed(x.subarray(i,i+128),44100,e=>{
      if(e.note)hits.push(e.notes);
    });
  };
  feed(new Float32Array(44100));
  assert.equal(hits.length,0);
  for(const keys of expected){feed(clip(keys));feed(new Float32Array(44100))}
  assert.deepEqual(hits,expected);
});
test('V5 responds to a five-key attack at 48 kHz and releases it',()=>{
  const detector=singleKeyDetector(model),hits=[],keys=[60,64,67,71,76],x=clip(keys);
  const y=Float32Array.from({length:Math.ceil(x.length*48000/44100)+14400},(_,i)=>{
    const t=i*44100/48000,j=Math.floor(t);
    return (x[j]||0)*(1-t+j)+(x[j+1]||0)*(t-j);
  });
  detector.feed(y,48000,e=>hits.push(e.notes||null));
  assert.deepEqual(hits,[keys,null]);
});
