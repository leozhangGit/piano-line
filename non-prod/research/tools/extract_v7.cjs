'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {PianoResidual}=require('../piano-v62'),{PianoHammer}=require('../piano-v63');
const {PianoHarmonics}=require('../piano-v7');
const h=new PianoHammer(require('../models/v63'),new PianoResidual(require('../models/v62')));
const net=new PianoHarmonics(h),file=ext=>path.join(process.argv[2],process.argv[3]+ext);
const header=18,x=new Float32Array(header+10400),buf=Buffer.from(x.buffer);
const frames=Array.from({length:5},(_,i)=>({
  re:x.subarray(header+2400+i*800,header+3200+i*800),
  im:x.subarray(header+6400+i*800,header+7200+i*800),mag:new Float32Array(800)
}));
const input=fs.openSync(file('.bin'),'r'),output=fs.openSync(file('.features'),'w');
const record=new Float32Array(header+11*128);
let count=0;
for(;;){
  const read=fs.readSync(input,buf);
  if(!read)break;
  assert.equal(read,buf.length);
  for(const {re,im,mag} of frames)for(let b=2;b<800;b++)mag[b]=Math.sqrt(re[b]**2+im[b]**2);
  h.observe(x.subarray(header,header+800),frames[0].mag,frames[2].mag,frames[4].mag,x.subarray(header+800,header+2400));
  const f=net.features(x[0],Array.from(x.subarray(1,4)).filter(Boolean),frames);
  if(!f||!f.every(Number.isFinite))throw Error('Invalid family features');
  record.set(x.subarray(0,header));record.set(f,header);
  fs.writeSync(output,Buffer.from(record.buffer));count++;
}
fs.closeSync(input);fs.closeSync(output);
console.log(process.argv[3],count,'harmonic families');
