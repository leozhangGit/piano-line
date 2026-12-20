// node tools/check_f1.cjs F1.raw F1.csv [optional soft-only JSON]
'use strict';
const fs=require('node:fs');
const {V2Detector}=require('../piano-v2');
const {V22Prototype}=require('./v22-prototype.cjs');
const model={...require('../models/v2'),decoder:require('../models/v21')};
const [raw,index,bank]=process.argv.slice(2);
if(bank)model.bass=JSON.parse(fs.readFileSync(bank,'utf8'));
const data=fs.readFileSync(raw);
const x=Float32Array.from(new Int16Array(data.buffer,data.byteOffset,data.length/2),v=>v/32768);
const labels=fs.readFileSync(index,'utf8').trim().split(/\r?\n/).slice(1).map(row=>row.split(',').map(Number));
if(labels.length!==80||labels.some(([key,t,pass],i)=>key!==21+i%40||!Number.isFinite(t)||pass!==1+Math.floor(i/40)))
  throw Error('Expected reviewed F1 labels, two ordered passes A0 through C4');
for(const Detector of [V2Detector,V22Prototype]){
  for(const th of [.008,.003,.018]){
    const hits=[],used=new Set(),correct=[0,0];
    new Detector(model,th).feed(x,44100,e=>{if(e.note)hits.push(e)});
    for(const [k,t,pass] of labels){
      const hit=hits.find(h=>!used.has(h)&&Math.abs(t-h.start)<=.07);
      if(hit)used.add(hit);
      if(hit?.note===k)correct[pass-1]++;
    }
    console.log(Detector.name,th,{correct,missed:labels.length-used.size,extra:hits.length-used.size});
  }
}
