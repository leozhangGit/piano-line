'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {singleKeyDetector}=require('../piano-v2'),{config}=require('./benchmark_v4.cjs');
const {GenerativeVerifier}=require('../piano-v72');
const d=singleKeyDetector(config('v71')),verifier=new GenerativeVerifier(d.hammer);
const [, ,dir,shard]=process.argv;
const file=ext=>path.join(dir,shard+ext);
const data=new Float32Array(4808),buffer=Buffer.from(data.buffer);
const input=fs.openSync(file('.bin'),'r'),output=fs.openSync(file('.features'),'w');
let count=0;
for(;;){
  const n=fs.readSync(input,buffer);
  if(!n)break;
  assert.equal(n,buffer.length);
  d.hammer.observe(...[0,1,2,3,4].map(i=>data.subarray(8+i*800,i===4?4808:808+i*800)));
  const keys=Array.from(data.subarray(4,8)).filter(Boolean);
  keys.push(data[2]);keys.sort((a,b)=>a-b);
  const item=verifier.reconstruct(keys).find(r=>r.note===data[2]);
  assert.ok(item.features.every(Number.isFinite));
  if(!count)console.log('features',item.features.length);
  const row=Float32Array.from([...data.subarray(0,8),...item.features]);
  fs.writeSync(output,Buffer.from(row.buffer));
  count++;
}
fs.closeSync(input);fs.closeSync(output);
console.log(shard,count,'cases');
