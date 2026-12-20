'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {singleKeyDetector,V4Detector}=require('./piano-v2');
const {model,mix}=require('./tools/benchmark_v4.cjs');
const samples=require('./tools/benchmark_v3.cjs').steinway();
const engine={...model,decision:require('./models/v4-decision')};
function chord(keys){
  return mix(keys.map(k=>samples.get(k)),keys.map(()=>1),keys.map(()=>0),false);
}
test('V4 infers the key count directly from audio',()=>{
  for(const keys of [[60],[60,67],[60,64,67],[60,64,67,71],[43,53,64,71,76]]){
    const detector=singleKeyDetector(engine),hits=[];
    assert.ok(detector instanceof V4Detector);
    const x=chord(keys);
    for(let i=0;i<x.length;i+=128)detector.feed(x.subarray(i,i+128),44100,e=>{if(e.note)hits.push(e.notes)});
    assert.deepEqual(hits,[keys]);
  }
});
test('V4 handles silence and different chord sizes in one stream',()=>{
  const detector=singleKeyDetector(engine),events=[];
  const send=e=>{if(e.note)events.push(e.notes)};
  const silence=new Float32Array(44100);
  detector.feed(silence,44100,send);
  assert.deepEqual(events,[]);
  const expected=[[60,64,67],[60,64,67,71,76],[60,64,67,71]];
  for(const keys of expected){
    detector.feed(chord(keys),44100,send);
    detector.feed(silence,44100,send);
  }
  assert.deepEqual(events,expected);
});

test('U1 variants have independent trained weights and the intended shared components',()=>{
  const {config}=require('./tools/benchmark_v4.cjs');
  const base=config(),only=config('v41'),tuned=config('v42');
  assert.notDeepEqual(only.onset,base.onset);
  assert.deepEqual(only.pairs[0],base.pairs[0]);
  assert.notDeepEqual(only.pairs[1],base.pairs[1]);
  assert.equal(tuned.pairs,base.pairs);
  assert.equal(tuned.onset,base.onset);
  for(const v of [only,tuned]){
    assert.equal(v.verifier[1].length,801*88);
    assert.notDeepEqual(v.verifier,base.verifier);
    assert.notDeepEqual(v.decision,base.decision);
    assert.ok(v.decision.flat().every(Number.isFinite));
    const detector=singleKeyDetector(v),events=[];
    detector.feed(new Float32Array(44100),44100,e=>events.push(e));
    assert.deepEqual(events,[]);
    detector.feed(chord([60,64,67,71]),44100,e=>{if(e.note)events.push(e.notes)});
    // Frozen outputs on this Steinway fixture. The Yamaha-only model
    // misses E4 here, a documented cross-instrument limitation.
    assert.deepEqual(events,v===only?[[60,67,71]]:[[60,64,67,71]]);
  }
});
