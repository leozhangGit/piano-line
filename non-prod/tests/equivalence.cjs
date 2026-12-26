// Optional private validation. Feed each frozen and packaged detector the same
// stream. Reports counts only. No labels or recordings ship with the app.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const site=path.resolve(process.argv[3]||path.join(__dirname,'../..'));
const original=require('../research/tools/benchmark_v4.cjs').config;
const legacy=require('../research/piano-v2').singleKeyDetector;
const create=require(site+'/recognizer'),base=require(site+'/models/general-1'),motion=require(site+'/models/general-2');
const render=(detector,x)=>{
  const events=[],send=e=>events.push(e);
  detector.preview=send;
  for(let i=0;i<x.length;i+=128)detector.feed(x.subarray(i,i+128),44100,send);
  detector.finish(send);
  return events;
};
for(const take of ['E','G','H','I']){
  const buffer=fs.readFileSync(path.join(process.argv[2],take==='H'?'pairvalidation':'validation'+take,take+'.raw'));
  const x=Float32Array.from(new Int16Array(buffer.buffer,buffer.byteOffset,buffer.length/2),v=>v/32768);
  for(const [id,model] of [['v72',base],['v73strong',{...base,motion}]]){
    // Compare at the frozen benchmark sensitivity even if the app default changes.
    const threshold=.008;
    const expected=render(legacy(original(id),threshold),x),actual=render(create(model,threshold),x);
    assert.deepEqual(actual,expected);
    console.log(take,id,actual.length,'events identical');
  }
}
