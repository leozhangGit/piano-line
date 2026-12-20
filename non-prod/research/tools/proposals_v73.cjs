'use strict';
// Hard examples are candidate octaves surviving V7.2 on generated audio.
// The reference is matched after replay and never passed to the detector.
const path=require('node:path'),fs=require('node:fs');
const {OctaveEvidence}=require('../piano-v73');
const {V72Detector}=require('../piano-v2');
const {harmonics}=require('./harmonics_v72.cjs');
const {config}=require('./benchmark_v4.cjs'),{score}=require('./benchmark_v6.cjs');
const model=config('v72'),weights=require('../models/v73');
class Inspect extends V72Detector{
  constructor(){
    super(model);
    this.specialist=new OctaveEvidence(weights);
  }
  verifyAttack(e,rows){
    const decision=super.verifyAttack(e,rows);
    if(decision||!rows.length)return decision;
    e.audit=this.specialist.evaluate(this,e).map(f=>{
      const hi=rows.find(x=>x.note===f.high),lo=rows.find(x=>x.note===f.low);
      return {...f,inputs:this.specialist.inputs(this,e,f,rows),upperPair:hi.score,
        upperGate:hi.support,lowerPair:lo.score,lowerGate:lo.support};
    });
  }
}
module.exports={Inspect};
if(require.main===module){
  const [dir,index,count]=process.argv.slice(2),shard=+index;
  if(!Number.isInteger(shard)||shard<0||shard>8)throw Error('Use a training or development shard');
  const fd=fs.openSync(path.join(dir,index+'.candidates'),'w');
  let good=0,bad=0;
  for(const {x,refs,i} of harmonics(dir,shard,+count)){
    const d=new Inspect(),hits=[],send=e=>{if(e.note)hits.push(e)};
    d.feed(x,44100,send);d.finish(send);
    for(const {keys,hit} of score(hits,refs).rows)for(const r of hit?.audit||[]){
      if(r.inputs.length!==70||!r.inputs.every(Number.isFinite))throw Error('Invalid feature vector');
      const yes=+keys.includes(r.high);
      good+=yes;bad+=1-yes;
      const a=Float32Array.from([i,yes,r.low,r.high,...r.inputs]);
      fs.writeSync(fd,Buffer.from(a.buffer));
    }
  }
  fs.closeSync(fd);
  console.log({shard,good,bad});
}
