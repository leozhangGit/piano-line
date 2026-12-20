// Verify both the feature extractor and the packaged network.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {config}=require('./benchmark_v4.cjs'),{singleKeyDetector}=require('../piano-v2');
const {GenerativeVerifier}=require('../piano-v72');
const d=singleKeyDetector(config('v71')),v=new GenerativeVerifier(d.hammer,require('../models/v72'));
function read(file){
  const b=fs.readFileSync(path.join(process.argv[2],file));
  return new Float32Array(b.buffer,b.byteOffset,b.length/4);
}
const x=read('8.features'),y=read('check.f32'),data=read('8.bin');
assert.equal(y.length,4800);
assert.equal(x.length,163*y.length);
assert.equal(data.length,4808*y.length);
let max=0;
for(let i=0;i<y.length;i++){
  const c=data.subarray(i*4808,(i+1)*4808);
  d.hammer.observe(...[0,1,2,3,4].map(j=>c.subarray(8+800*j,j===4?4808:808+j*800)));
  const keys=[c[2],...c.subarray(4,8)].filter(Boolean).sort((a,b)=>a-b);
  const {features}=v.reconstruct(keys).find(r=>r.note===c[2]);
  assert.deepEqual(Float32Array.from(features),x.subarray(163*i+8,163*(i+1)));
  const score=v.score(features);
  max=Math.max(max,Math.abs(score-y[i]));
}
console.log('Compared',y.length,'feature vectors and scores, maximum absolute score difference',max);
assert.ok(max<.0005);
const expected=read('gate.f32');
let j=0,largest=0;
for(const file of ['8.temporal','8.harmonic']){
  const a=read(file);
  for(let i=0;i<a.length;){
    const count=a[i+7],e={memory:{added:[]},harmonics:{restored:[]},releases:[],forecast:!!a[i+6]},rows=[];
    for(let k=0;k<count;k++,i+=203){
      const note=a[i+2];
      if(a[i+3])e.memory.added.push(note);
      if(a[i+4])e.harmonics.restored.push(note);
      if(a[i+5])e.releases.push({note});
      rows.push({note,features:a.subarray(i+8,i+163),temporal:a.subarray(i+163,i+203)});
    }
    for(const r of v.assess(e,rows))largest=Math.max(largest,Math.abs(r.support-expected[j++]));
  }
}
assert.equal(j,expected.length);
assert.ok(largest<.0005);
console.log('Compared',j,'verification decisions, maximum absolute score difference',largest);
