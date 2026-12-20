// Offline evaluation only. Reference lines contain onset seconds and one to
// five MIDI numbers, separated by whitespace. Labels never enter the detector.
'use strict';
const fs=require('node:fs');
const {singleKeyDetector}=require('../piano-v2');
const [audio,reference]=process.argv.slice(2);
const b=fs.readFileSync(audio);
const x=Float32Array.from(new Int16Array(b.buffer,b.byteOffset,b.length/2),v=>v/32768);
const model={onset:require('../models/v2').onset,pairs:require('../models/v3')};
const trials=[];
for(const threshold of [.008,.003,.018])for(const version of ['3.0','3.1','4']){
  const verifier=version==='3.1'?require('../models/v31'):null;
  const config=version==='4'?
    {...model,verifier:require('../models/v4'),decision:require('../models/v4-decision')}:
    {...model,verifier};
  const detector=singleKeyDetector(config,threshold),hits=[];
  const send=e=>{if(e.note)hits.push(e)};
  for(let i=0;i<x.length;i+=128)detector.feed(x.subarray(i,i+128),44100,send);
  detector.feed(new Float32Array(8820),44100,send);
  trials.push({version,threshold,hits});
}
const refs=fs.readFileSync(reference,'utf8').trim().split(/\r?\n/).map(line=>{
  const [t,...keys]=line.trim().split(/\s+/).map(Number);
  if(!Number.isFinite(t)||keys.length<1||keys.length>5||
     keys.some(k=>!Number.isInteger(k)||k<21||k>108))throw Error('Invalid reference row');
  return {t,keys:keys.sort((a,b)=>a-b)};
});
for(const {version,threshold,hits} of trials){
  let exact=0,matched=0,keysFound=0;
  for(const {t,keys} of refs){
    const i=hits.findIndex(e=>Math.abs(e.start-t)<=.07);
    if(i<0)continue;
    const {notes}=hits.splice(i,1)[0];
    matched++;
    if(notes.join()===keys.join())exact++;
    keysFound+=keys.filter(k=>notes.includes(k)).length;
  }
  console.log({version,threshold,total:refs.length,matched,exact,keysFound,extras:hits.length});
}
