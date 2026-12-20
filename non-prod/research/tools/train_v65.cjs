// Apply the unmodified V6.3 decision path and observe proposed octave
// pairs using the same spectral features used by the browser. Group IDs,
// keys and labels are read only after each complete microphone replay.
'use strict';
const path=require('node:path'),fs=require('node:fs');
const {config}=require('./benchmark_v4.cjs');
const {V64Detector}=require('../piano-v2');
const dir=process.argv[2],name=process.argv[3];
if(!['gate','probe'].includes(name))throw Error('Unknown development split');
const file=ext=>path.join(dir,name+'.'+ext);
const input=fs.openSync(file('raw'),'r'),out=fs.openSync(file('features'),'w');
const record=new Float32Array(24579),buf=Buffer.from(record.buffer);
const model=config('v64c');
let count=0,accepted=0,positive=0;
for(;;){
  const size=fs.readSync(input,buf);
  if(!size)break;
  if(size!==buf.length)throw Error('Truncated input');
  const d=new V64Detector(model),cache=new Map(),hits=[];
  // Pass-through observer. Make no V6.4 changes to V6.3's transcription.
  d.octave.choose=function(notes,known,frames,protectedKeys,held){
    const rows=new Map();
    for(const k of notes)if(notes.includes(k+12)&&!protectedKeys.includes(k+12)){
      const rest=notes.filter(n=>n!==k&&n!==k+12);
      rows.set(k,this.features(k,rest,frames));
    }
    cache.set(d.lastStrike,rows);
  };
  const send=e=>{if(e.note)hits.push(e)};
  d.feed(record.subarray(3),44100,send);
  d.finish(send);
  const [group,low,truth]=record;
  const h=hits.find(e=>Math.abs(e.start-5632/44100)<.07);
  const features=h&&cache.get(h.start)?.get(low);
  if(features){
    if(features.length!==235||!features.every(Number.isFinite))throw Error('Invalid feature vector');
    fs.writeSync(out,Buffer.from(Float32Array.of(group,truth,...features).buffer));
    accepted++;
    positive+=truth;
  }
  count++;
  if(count%1500===0)console.log(name,count,accepted,positive);
}
fs.closeSync(input);fs.closeSync(out);
console.log(name,count,'mixtures,',accepted,'proposals,',positive,'real upper strikes');
