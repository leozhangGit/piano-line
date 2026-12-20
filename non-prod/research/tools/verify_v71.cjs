'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {config}=require('./benchmark_v4.cjs'),{singleKeyDetector}=require('../piano-v2');
const mem=singleKeyDetector(config('v71')).memory;
function read(file){
  const b=fs.readFileSync(path.join(process.argv[2],file));
  return new Float32Array(b.buffer,b.byteOffset,b.length/4);
}
const x=read('8.seq'),y=read('check.f32');
assert.ok(y.length>0&&y.length%12===0);
assert.equal(x.length,131*y.length);
let max=0;
for(let i=0;i<y.length;i++){
  const score=mem.score(x.subarray(131*i+3,131*(i+1)));
  max=Math.max(max,Math.abs(score-y[i]));
}
console.log('Compared',y.length,'scores, maximum absolute difference',max);
assert.ok(max<.0005);
