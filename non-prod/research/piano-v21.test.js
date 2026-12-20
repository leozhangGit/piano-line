'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {V2Detector}=require('./piano-v2');
const base=require('./models/v2');
const model={...base,decoder:require('./models/v21')};

test('V2.1 has normalized sparse attack pairs covering all 88 keys',()=>{
  assert.equal(model.decoder.length,88);
  for(const pairs of model.decoder){
    assert.equal(pairs.length,3);
    for(const pair of pairs){
      assert.ok(pair.every(([i,v])=>i>=0&&i<1600&&v>0));
      assert.ok(Math.abs(pair.reduce((n,[,v])=>n+v*v,0)-1)<.02);
    }
  }
  assert.equal(new V2Detector(base).bank,undefined);
});
test('Reconstruction recovers each generated pitch from a wrong octave at varied levels',()=>{
  const d=new V2Detector(model);
  for(const [index,pairs] of model.decoder.entries()){
    for(const gain of [.001,.1]){
      d.earlier[0].fill(0);
      d.mag.fill(0);
      for(const [bin,v] of pairs[1]){
        (bin<800?d.earlier[0]:d.mag)[bin%800]=v*v*gain;
      }
      const key=index+21;
      assert.equal(d.reconstruct(key>96?key-12:key+12),key);
    }
  }
});
test('V2.1 leaves an unexplained or silent residual with the original classifier',()=>{
  const d=new V2Detector(model);
  assert.equal(d.reconstruct(60),60);
  d.mag.fill(.05);
  assert.equal(d.reconstruct(60),60);
});
