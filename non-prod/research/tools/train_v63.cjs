// Offline. The classifier sees candidate pitches and spectra. Only the
// output labels use the five ground-truth slots in the training stream.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {PianoResidual}=require('../piano-v62'),{PianoHammer}=require('../piano-v63');
const file=n=>path.join(process.argv[2],n);
const hammer=new PianoHammer(JSON.parse(fs.readFileSync(file('hammer.json'))),
  new PianoResidual(require('../models/v62')));
const x=new Float32Array(4812),buf=Buffer.from(x.buffer);
const input=fs.openSync(file('strikes.bin'),'r'),output=fs.openSync(file('events.bin'),'w');
let width=0,examples=0;
for(;;){
  const read=fs.readSync(input,buf,0,buf.length);
  if(!read)break;
  if(read!==buf.length)throw Error('Truncated strike');
  const notes=Array.from(x.subarray(5,12)).filter(Boolean);
  hammer.observe(...[12,812,1612,2412,3212].map(i=>x.subarray(i)));
  const rows=hammer.features(notes);
  if(!rows)continue;
  const data=[];
  for(const [i,row] of rows.entries()){
    width=row.length;
    data.push(+x.subarray(0,5).includes(notes[i]),...row);
  }
  fs.writeSync(output,Buffer.from(Float32Array.from(data).buffer));
  examples++;
}
fs.closeSync(input);fs.closeSync(output);
fs.writeFileSync(file('width'),String(width));
console.log(examples,'mixtures',width,'inputs');
