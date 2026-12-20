'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {singleKeyDetector,V3Detector}=require('./piano-v2');
const {mix,detect,steinway}=require('./tools/benchmark_v3.cjs');
const model={onset:require('./models/v2').onset,pairs:require('./models/v3'),verifier:require('./models/v31')};
const samples=steinway();
function pair(a,b){return mix(samples.get(a),samples.get(b),0,1,0,false)}
test('V3 model covers every unordered pair and stores normalized spectra',()=>{
  for(const [templates,gram] of model.pairs){
    assert.equal(templates.length,88);
    assert.equal(gram.length,3828);
    assert.ok(gram.every(v=>v>=0&&v<1));
    for(const template of templates){
      assert.ok(Math.abs(1-template.reduce((n,[,v])=>n+v*v,0))<.0001);
    }
  }
});
test('V3 identifies adjacent, octave, wide and ordinary pairs in mixed Steinway audio',()=>{
  for(const [a,b] of [[60,61],[60,72],[41,76],[60,67]]){
    assert.equal(detect(pair(a,b)),a+'+'+b);
    assert.equal(detect(pair(b,a)),a+'+'+b);
  }
});
test('V3 keeps silence empty and accepts a single note',()=>{
  assert.equal(detect(new Float32Array(44100)),'');
  assert.equal(detect(samples.get(60)),'60');
});
test('V3 retains both notes through block boundaries, resampling and release',()=>{
  const x=pair(60,67);
  for(const rate of [44100,48000]){
    const samples=Float32Array.from({length:rate*2.3},(_,i)=>{
      const p=i*44100/rate,j=Math.floor(p);
      return (x[j]||0)*(1-p+j)+(x[j+1]||0)*(p-j);
    });
    const hits=[],detector=singleKeyDetector(model);
    assert.ok(detector instanceof V3Detector);
    for(let i=0;i<samples.length;i+=128)detector.feed(samples.subarray(i,i+128),rate,e=>hits.push(e));
    assert.deepEqual(hits.map(e=>e.notes||null),[[60,67],null]);
    assert.ok(hits[1].end>hits[0].start);
  }
});
test('V3.1 verifier covers 88 keys with one bias per key',()=>{
  const [scale,weights]=model.verifier;
  assert.ok(scale>0&&Number.isFinite(scale));
  assert.equal(weights.length,801*88);
  assert.ok(weights.every(w=>Number.isInteger(w)&&Math.abs(w)<=127));
});
test('V3.1 accepts single keys without forcing a second pitch',()=>{
  for(const key of [41,48,60,67,76]){
    assert.equal(detect(mix(samples.get(key),null,0,1,0,false)),String(key));
  }
});
