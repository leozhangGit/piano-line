// Full continuous sequences. Shard 8 is for model selection. Shard 9
// is the separate generated comparison. Neither is used in weight updates.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {config}=require('./benchmark_v4.cjs'),{score}=require('./benchmark_v6.cjs');
const {singleKeyDetector}=require('../piano-v2'),{passages}=require('./scenes_v71.cjs');
const {TrackedTake}=require('../rhythm'),assert=require('node:assert/strict');
function replay(m,x){
  const d=singleKeyDetector(m),hits=[],take=new TrackedTake([]);
  const send=e=>{
    if(m.memory)for(const r of e.releases)assert.equal(take.open.get(r.note)?.start,r.start);
    take.receive(e);
    if(m.memory)assert.deepEqual(e.sounding,[...take.open.keys()].sort((a,b)=>a-b));
    if(e.note)hits.push(e);
  };
  for(let i=0;i<x.length;i+=128)d.feed(x.subarray(i,i+128),44100,send);
  d.finish(send);
  return hits;
}
function check(dir,id,shard,count,tag){
  if(![8,9].includes(shard))throw Error('Use a development or comparison shard');
  const model=config(id),summary={};
  const rows=['scene,source,pattern,time,target,onset,heard,exact,missingKeys,extraKeys,fromMemory,filtered'];
  const create=()=>({refs:0,exact:0,miss:0,extra:0,keys:0,found:0,added:0});
  for(const {x,refs,source,type,i} of passages(dir,shard,count)){
    const hits=replay(model,x);
    const result=score(hits,refs);
    const bucket=[type,'total',source].map(k=>summary[k]??=create());
    for(const {t,keys=[],hit,exact} of result.rows.concat(result.extras.map(hit=>({hit})))){
      const heard=hit?.notes||[],ok=heard.filter(k=>keys.includes(k)).length;
      for(const a of bucket){
        a.refs+=+(t!=null);a.exact+=+!!exact;a.miss+=+!hit;a.extra+=+(t==null);
        a.keys+=keys.length;a.found+=ok;a.added+=heard.length-ok;
      }
      rows.push([i,source,type,t,keys.join('+'),hit?.start,heard.join('+'),+!!exact,
        keys.length-ok,heard.length-ok,hit?.memory?.added.join('+'),hit?.memory?.removed.join('+')].join(','));
    }
  }
  fs.writeFileSync(path.join(dir,tag+'.csv'),rows.join('\n')+'\n');
  fs.writeFileSync(path.join(dir,tag+'.json'),JSON.stringify(summary,null,2));
  console.table(summary);
}
if(require.main===module){
  const [dir,id,shard='8',count='384',tag=id+'-seq'+shard]=process.argv.slice(2);
  check(dir,id,+shard,+count,tag);
}
module.exports={replay};
