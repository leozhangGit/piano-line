// Extract streaming proposals before matching to any labels. The replay
// uses V7.0 tracker state, with the same auxiliary pulse gate as V7.1.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {passages}=require('./scenes_v71.cjs'),{config}=require('./benchmark_v4.cjs');
const {V7Detector}=require('../piano-v2'),{StringMemory}=require('../piano-v71');
class Extract extends V7Detector{
  constructor(model){super(model);this.memory=new StringMemory(this);this.attempts=[]}
  measure(){const fresh=super.measure();this.memory.update(this);return fresh}
  propose(guide,fresh){super.propose(guide,fresh);this.memory.pulse(this)}
  decide(q){
    const view=this.memory.analyze(this,q);
    const notes=q.pulse&&!q.guide?null:super.decide(q);
    if(view)this.attempts.push({view,q,notes:notes||[]});
    return notes;
  }
}
const [, ,dir,index,size]=process.argv;
const shard=Number(index),model=config('v7');
const fd=fs.openSync(path.join(dir,index+'.seq'),'w');
let samples=0,positives=0,asked=0,covered=0,targets=0,seconds=0;
const t0=performance.now();
for(const {x,refs} of passages(dir,shard,Number(size))){
  const d=new Extract(model);
  d.feed(x,44100,()=>{});
  d.finish(()=>{});
  seconds+=x.length/44100;
  targets+=refs.reduce((n,r)=>n+r.keys.length,0);
  const marked=new Set();
  for(const {view,q,notes} of d.attempts){
    let ref=null,dist=.061;
    for(const r of refs){
      const dt=Math.abs(r.t-q.start);
      if(dt<dist){dist=dt;ref=r}
    }
    asked++;
    for(const {note,v} of view.rows){
      assert.equal(v.length,128);assert.ok(v.every(Number.isFinite));
      const label=+(ref?.keys.includes(note)??false);
      if(label)marked.add(ref.t+'-'+note);
      positives+=label;samples++;
      const row=Float32Array.from([label,+notes.includes(note),+!!q.pulse,...v]);
      fs.writeSync(fd,Buffer.from(row.buffer));
    }
  }
  covered+=marked.size;
}
fs.closeSync(fd);
console.log({shard,samples,positives,asked,covered,targets,seconds,elapsed:(performance.now()-t0)/1000});
