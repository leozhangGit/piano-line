// Development only. Input is the original U1 directory of 88 indexed WAVs.
// Each adjacent octave pair is played in both directions with overlapping tails.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {V2Detector}=require('../piano-v2');
const model={...require('../models/v2'),decoder:require('../models/v21')};
function take(folder){
  const files=fs.readdirSync(folder).filter(f=>/^\d\d-.*\.wav$/.test(f)).sort();
  if(files.length!==88)throw Error('Expected the original 88-key calibration WAVs');
  return files.map((file,i)=>{
    const b=fs.readFileSync(path.join(folder,file));
    if(parseInt(file)!==i+1||b.readUInt32LE(24)!==44100||b.readUInt16LE(22)!==1||b.readUInt16LE(34)!==16)
      throw Error('Check calibration WAV '+file);
    const start=b.indexOf('data')+8;
    return Float32Array.from(new Int16Array(b.buffer,b.byteOffset+start,b.readUInt32LE(start-4)/2),v=>v/32768);
  });
}
function exercise(clips,Detector=V2Detector){
  const rows=[];
  for(let k=0;k<76;k++)for(const reverse of [false,true]){
    const seq=reverse?[k+12,k]:[k,k+12];
    const x=new Float32Array(44100);
    seq.forEach((index,n)=>{
      const y=clips[index],start=n*11879;
      for(let j=0;j<Math.min(y.length,22050);j++){
        const tail=Math.exp(-Math.max(0,j-8500)/3400);
        x[start+j]+=y[j]*tail*(n?.42:.76);
      }
    });
    const hits=[];
    new Detector(model).feed(x,44100,e=>{if(e.note)hits.push(e)});
    const used=new Set();
    seq.forEach((idx,n)=>{
      const at=.045+n*11879/44100,expected=idx+21;
      const hit=hits.find(e=>Math.abs(e.start-at)<=.07);
      if(hit)used.add(hit);
      rows.push({expected,actual:hit?.note??null,second:!!n});
    });
    for(const hit of hits)if(!used.has(hit))rows.push({expected:null,actual:hit.note});
  }
  return rows;
}
function metrics(rows){
  return {expected:rows.filter(r=>r.expected).length,matched:rows.filter(r=>r.expected===r.actual).length,
    octave:rows.filter(r=>r.actual&&r.expected&&Math.abs(r.actual-r.expected)===12).length,
    missed:rows.filter(r=>!r.actual).length,extras:rows.filter(r=>!r.expected).length};
}
module.exports={take,exercise,metrics};
if(require.main===module){
  const rows=exercise(take(process.argv[2]));
  console.log('V2.1',metrics(rows),'Bass through middle C',metrics(rows.filter(r=>r.expected&&r.expected<=60)));
  console.log(rows.filter(r=>r.expected!==r.actual).map(r=>r.expected+'→'+r.actual).join(' '));
}
if(require.main===module){
  const {V22Prototype}=require('./v22-prototype.cjs');
  const result=exercise(take(process.argv[2]),V22Prototype);
  console.log('V2.2 prototype',metrics(result),'Bass through middle C',metrics(result.filter(r=>r.expected&&r.expected<=60)));
}
