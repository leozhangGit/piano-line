// Extract the same pair features as in the browser. The label (slot zero)
// is copied only to the output table, never passed into feature extraction.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {PianoResidual}=require('../piano-v62'),{PianoHammer}=require('../piano-v63');
const {PianoOctave}=require('../piano-v64');
const h=new PianoHammer(require('../models/v63'),new PianoResidual(require('../models/v62')));
const net=new PianoOctave(h),file=n=>path.join(process.argv[2],n);
const x=new Float32Array(10405),buf=Buffer.from(x.buffer);
const frames=Array.from({length:5},(_,i)=>({
  re:x.subarray(2405+i*800,3205+i*800),im:x.subarray(6405+i*800,7205+i*800),
  mag:new Float32Array(800)
}));
for(const name of ['train','check','hard']){
  const input=fs.openSync(file(name+'.bin'),'r'),output=fs.openSync(file(name+'.features'),'w');
  let width=0,n=0;
  for(;;){
    const read=fs.readSync(input,buf);
    if(!read)break;
    if(read!==buf.length)throw Error('Truncated record');
    for(const {re,im,mag} of frames)for(let b=2;b<800;b++)mag[b]=Math.sqrt(re[b]*re[b]+im[b]*im[b]);
    h.observe(x.subarray(5,805),frames[0].mag,frames[2].mag,frames[4].mag,x.subarray(805,2405));
    const f=net.features(x[1],Array.from(x.subarray(2,5)).filter(Boolean),frames);
    if(!f||!f.every(Number.isFinite))throw Error('Invalid features');
    width=f.length;
    fs.writeSync(output,Buffer.from(Float32Array.of(x[0],...f).buffer));
    n++;
  }
  fs.closeSync(input);fs.closeSync(output);
  const widths={a:net.widthA,b:net.widthB,c:width};
  fs.writeFileSync(file('widths.json'),JSON.stringify(widths));
  console.log(name,n,widths);
}
