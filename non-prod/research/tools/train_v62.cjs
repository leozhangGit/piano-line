// Extract residual features with exactly the same sparse model as in the worklet.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {PianoResidual}=require('../piano-v62');
const dir=process.argv[2],file=name=>path.join(dir,name);
const net=new PianoResidual(JSON.parse(fs.readFileSync(file('profiles.json'))));
const input=fs.openSync(file('mixtures.bin'),'r'),out=fs.openSync(file('features.bin'),'w');
const x=new Float32Array(3205);
const buffer=Buffer.from(x.buffer);
let width,count=0,n=0;
while(fs.readSync(input,buffer,0,buffer.length)===buffer.length){
  if(!net.prepare(x.subarray(5,1605),x.subarray(1605)))continue;
  const target=new Set(x.subarray(0,5));
  const keys=new Set(net.order.slice(0,10));
  for(const k of target)if(k>0){
    keys.add(k-21);
    for(const delta of [12,-12,19,-19,1,-1]){
      const i=k-21+delta;
      if(i>=0&&i<88&&net.selected.dot[i]>.12)keys.add(i);
    }
  }
  const rows=[];
  for(const i of keys){
    const f=net.features(i);
    width=f.length;
    rows.push(+target.has(i+21),...f);
    count++;
  }
  fs.writeSync(out,Buffer.from(Float32Array.from(rows).buffer));n++;
}
fs.closeSync(out);fs.closeSync(input);
fs.writeFileSync(file('width'),String(width));console.log(n,'mixtures',count,'candidates');
