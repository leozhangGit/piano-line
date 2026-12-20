'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {V2Detector}=require('../piano-v2');
const {OctaveEvidence,v73Hops}=require('../piano-v73');
function extractor(profile){
  const d=new V2Detector({}),v=new OctaveEvidence({profile});
  const frames=v73Hops.map(()=>({re:new Float32Array(800),im:new Float32Array(800)}));
  return row=>{
    const n=row[3]?10:7;
    for(let j=0;j<n;j++){
      const start=12+512*(28+v73Hops[j]);
      d.samples.set(row.subarray(start,start+4096));
      d.spectrum();
      frames[j].re.set(d.real.subarray(0,800));
      frames[j].im.set(d.imag.subarray(0,800));
    }
    const w=v.window(frames.slice(0,n));
    const features=v.features(w,row[1],row[2],row.subarray(8,8+row[7]));
    assert.equal(features.length,202);
    assert.ok(features.every(Number.isFinite));
    return features;
  };
}
if(require.main===module){
  const [folder,id]=process.argv.slice(2);
  const extract=extractor(JSON.parse(fs.readFileSync(path.join(folder,'profile.json'))));
  const input=fs.openSync(path.join(folder,id+'.sounds'),'r');
  const output=fs.openSync(path.join(folder,id+'.features'),'w');
  const row=new Float32Array(24576+12),buf=Buffer.from(row.buffer);
  let count=0;
  while(true){
    const n=fs.readSync(input,buf);
    if(n===0)break;
    assert.equal(n,buf.length);
    const data=Float32Array.from([...row.subarray(0,12),...extract(row)]);
    fs.writeSync(output,Buffer.from(data.buffer));
    count++;
  }
  fs.closeSync(input);fs.closeSync(output);
  console.log(id,count,'feature vectors');
}
module.exports={extractor};
