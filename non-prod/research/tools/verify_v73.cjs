// Verify offline alignment against the streaming FFT and compare packaged
// network logits against NumPy on every development pair.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {extractor}=require('./extract_v73.cjs');
const {OctaveEvidence,v73Hops}=require('../piano-v73'),{singleKeyDetector}=require('../piano-v2');
const {config}=require('./benchmark_v4.cjs');
const model=require('../models/v73'),v=new OctaveEvidence(model),extract=extractor(model.profile);
const file=f=>path.join(process.argv[2],f);
function read(f){
  const x=fs.readFileSync(file(f));
  return new Float32Array(x.buffer,x.byteOffset,x.length/4);
}
const comparison=process.argv[3]==='compare',shard=comparison?9:8;
const samples=read(shard+'.features');
const fd=fs.openSync(file(shard+'.sounds'),'r');
const expected=comparison?null:read('check.f32');
const data=new Float32Array(24576+12),buf=Buffer.from(data.buffer);
let delta=0,good=0,correct=0,ranked=0,last=0;
const rows=['pair,upperPlayed,low,high,longWindow,reservedSource,upperGain,boost,otherKeys,score'];
assert.equal(samples.length,4800*214);
for(let i=0;i<4800;i++){
  const c=samples.subarray(i*214,(i+1)*214);
  const z=v.net.score(c.subarray(12));
  if(!comparison)delta=Math.max(delta,Math.abs(z-expected[i]));
  if(i%2)ranked+=+(z>last);
  last=z;
  correct+=+((z>=0)===!!c[0]);
  rows.push([c[11],...c.subarray(0,8),z].join(','));
  if(i%40>1)continue;
  assert.equal(fs.readSync(fd,buf,0,buf.length,i*buf.length),buf.length);
  const features=extract(data);
  assert.deepEqual(Float32Array.from(features),c.subarray(12));
  if(i>=320)continue;
  const d=singleKeyDetector(config('v72'));
  // The stream resampler starts with one zero sample at 44.1 kHz.
  // Shift by one sample here to compare identical window boundaries.
  const audio=new Float32Array(24576);
  audio.set(data.subarray(13));
  d.previous=data[12];
  d.feed(audio,44100,()=>{});
  assert.equal(d.tick,48);
  const frames=v73Hops.slice(0,c[3]?10:7).map(j=>d.frame(36+j));
  const x=v.features(v.window(frames),c[1],c[2],c.subarray(8,8+c[7]));
  assert.deepEqual(Float32Array.from(x),c.subarray(12));
  good++;
}
fs.closeSync(fd);
assert.ok(delta<.0005);
console.log({shard,streamWindows:good,checked:4800,correct,ranked,delta});
fs.writeFileSync(file('pairs-'+shard+'.csv'),rows.join('\n')+'\n');
if(!comparison){
  const x=read('8.candidates'),y=read('gate.f32');
  let max=0;
  assert.equal(x.length,y.length*74);
  for(let i=0;i<y.length;i++){
    const z=v.gate.score(x.subarray(i*74+4,(i+1)*74));
    max=Math.max(max,Math.abs(z-y[i]));
  }
  assert.ok(max<.0005);
  console.log('Decision scores',y.length,'max difference',max);
}
