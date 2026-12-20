// Compare every in-range logit from the packaged JavaScript model against
// the quantized NumPy model. Invalid slots must never become notes.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {PianoHarmonics}=require('../piano-v7');
const net=new PianoHarmonics(null,require('../models/v7'));
const read=name=>{
  const b=fs.readFileSync(path.join(process.argv[2],name));
  return new Float32Array(b.buffer,b.byteOffset,b.length/4);
};
const features=read('8.features'),expected=read('prediction.f32');
assert.equal(features.length,4800*1426);assert.equal(expected.length,4800*11);
let max=0,count=0;
for(let i=0;i<4800;i++){
  const input=features.subarray(i*1426+18,(i+1)*1426),out=net.predict(input);
  for(let k=0;k<11;k++){
    if(!input[k*128]){assert.equal(out[k],-Infinity);continue}
    count++;
    max=Math.max(max,Math.abs(out[k]-expected[i*11+k]));
  }
}
console.log('Compared',count,'logits, maximum absolute difference',max);
assert.ok(max<.0005);
