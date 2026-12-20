// Continuous take diagnostics. No raw audio is written or sent anywhere.
const fs=require('node:fs'),path=require('node:path');
const {V3Detector}=require('../piano-v2');
const model={onset:require('../models/v2').onset,pairs:require('../models/v3'),verifier:require('../models/v31')};
const dir=process.argv[2];
for(const file of ['decay/A','dynamics/B','repeats/C','groups/D','pedal/D','f1/F1','f2/F2','u1-recording/nocturne/music']){
  const b=fs.readFileSync(path.join(dir,file+'.raw'));
  const x=Float32Array.from(new Int16Array(b.buffer,b.byteOffset,b.length/2),v=>v/32768);
  const hits=[];
  const start=performance.now();
  new V3Detector(model).feed(x,44100,e=>{if(e.note)hits.push(e)});
  const ms=performance.now()-start;
  console.log(file,JSON.stringify({events:hits.length,pairs:hits.filter(e=>e.notes.length===2).length,
    audioSeconds:+(x.length/44100).toFixed(2),computeMs:Math.round(ms)}));
}
