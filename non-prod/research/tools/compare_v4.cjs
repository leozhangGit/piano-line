// Validation only. Read raw audio and labels from external files, never from
// training inputs. Score each reference at most once within 70 ms.
'use strict';
const fs=require('node:fs');
const {config}=require('./benchmark_v4.cjs');
const {singleKeyDetector}=require('../piano-v2');
const [audio,reference,out,...variants]=process.argv.slice(2);
const b=fs.readFileSync(audio);
const x=Float32Array.from(new Int16Array(b.buffer,b.byteOffset,b.length/2),v=>v/32768);
const trials=[];
const versions=variants.length?variants:['v4','v41','v42'];
for(const version of versions)for(const threshold of [.008,.003,.018]){
  const detector=singleKeyDetector(config(version),threshold),hits=[];
  const send=e=>{if(e.note)hits.push(e)};
  for(let i=0;i<x.length;i+=128)detector.feed(x.subarray(i,i+128),44100,send);
  if(detector.finish)detector.finish(send);
  else detector.feed(new Float32Array(8820),44100,send);
  trials.push({version,threshold,hits});
}
const refs=fs.readFileSync(reference,'utf8').trim().split(/\r?\n/).map(line=>{
  const [t,...keys]=line.trim().split(/\s+/).map(Number);
  if(!Number.isFinite(t)||!keys.length||keys.length>5||keys.some(k=>!Number.isInteger(k)||k<21||k>108))
    throw Error('Invalid reference');
  return {t,keys:keys.sort((a,b)=>a-b)};
});
const results=trials.map(({version,threshold,hits})=>{
  const rows=refs.map(({t,keys})=>{
    let index=-1,dist=.070000001;
    hits.forEach((h,j)=>{const d=Math.abs(h.start-t);if(d<dist){dist=d;index=j}});
    const hit=index<0?null:hits.splice(index,1)[0],heard=hit?.notes||[];
    return {t,keys,at:hit?.start??null,heard,exact:keys.join()===heard.join(),correct:keys.filter(k=>heard.includes(k)).length};
  });
  const exact=rows.filter(r=>r.exact).length;
  console.log(version,threshold,exact,refs.length,hits.length);
  return {version,threshold,rows,extras:hits};
});
fs.writeFileSync(out,JSON.stringify(results));
