// Aggregate outputs of compare_v4.cjs. Recheck the same files for latency
// and count forecasts independently of the pitch labels. No training I/O.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {config}=require('./benchmark_v4.cjs');
const {singleKeyDetector}=require('../piano-v2');
const [root,out]=process.argv.slice(2);
const versions=['v62','v63'];
const stats=['references','exact','missingAttacks','extraAttacks','keys','found','missing','extra','extraUpperOctaves'];
const summary=[['take','sensitivity','engine',...stats]];
const detail=[['take','sensitivity','engine','referenceSeconds','referencePitches','estimatedSeconds','detectedPitches','exact']];
const timings=versions.map(()=>[]),info={};
const label=keys=>keys.map(k=>'C C# D D# E F F# G G# A A# B'.split(' ')[k%12]+(Math.floor(k/12)-1)).join(' + ');
for(const name of 'EGHI'){
  const rows=JSON.parse(fs.readFileSync(path.join(out,name+'.json')));
  const input=fs.readFileSync(path.join(root,name==='H'?'pairvalidation':'validation'+name,name+'.raw'));
  const samples=Float32Array.from(new Int16Array(input.buffer,input.byteOffset,input.length/2),v=>v/32768);
  for(const [i,r] of rows.entries()){
    const j=Math.floor(i/3),id=versions[j];
    if(r.version!==id||r.threshold!==[.008,.003,.018][i%3])throw Error('Expected v62 v63 comparison');
    const key=[name,['Medium','High','Low'][i%3],['V6.2','V6.3'][j]];
    const s=Object.fromEntries(stats.map(k=>[k,0]));
    for(const h of r.rows){
      s.references++;s.exact+=+h.exact;s.missingAttacks+=+(h.at==null);
      s.keys+=h.keys.length;s.found+=h.correct;s.missing+=h.keys.length-h.correct;
      s.extra+=h.heard.length-h.correct;
      s.extraUpperOctaves+=h.heard.filter(k=>!h.keys.includes(k)&&h.keys.includes(k-12)).length;
      detail.push([...key,h.t,label(h.keys),h.at,label(h.heard),+h.exact]);
    }
    for(const e of r.extras){
      s.extraAttacks++;s.extra+=e.notes.length;
      detail.push([...key,'','Extra strike',e.start,label(e.notes),0]);
    }
    summary.push([...key,...stats.map(k=>s[k])]);
    if(i%3)continue;
    const detector=singleKeyDetector(config(id),r.threshold);
    const hits=new Map(),counts={};
    const send=e=>{
      if(!e.note)return;
      const reason=e.forecast||(e.notes.length>1?'bypassed':'solo');
      counts[reason]=(counts[reason]||0)+1;
      counts.hammerRejected=(counts.hammerRejected||0)+(e.hammerRejected?.length||0);
      counts.added=(counts.added||0)+(e.added?.length||0);
      counts.removed=(counts.removed||0)+(e.removed?.length||0);
      hits.set(e.start,e);
    };
    for(let b=0;b<samples.length;b+=128)detector.feed(samples.subarray(b,b+128),44100,send);
    if(detector.finish)detector.finish(send);
    else detector.feed(new Float32Array(8820),44100,send);
    for(const h of r.rows)if(h.at!=null){
      const e=hits.get(h.at);
      if(!e||e.notes.join()!==h.heard.join())throw Error('Replay mismatch');
      timings[j].push((e.at-h.t)*1000);
    }
    info[id+name]=counts;
    console.log(summary.at(-1).join(','),JSON.stringify(counts));
  }
}
for(const [j,id] of versions.entries()){
  const d=timings[j].sort((a,b)=>a-b);
  info[id]={matched:d.length,medianMs:d[Math.floor(.5*d.length)],p95Ms:d[Math.floor(.95*d.length)]};
  console.log(id,info[id]);
}
for(const [name,data] of [['validation',summary],['events',detail]]){
  fs.writeFileSync(path.join(out,'V63-'+name+'.csv'),data.map(r=>r.join(',')).join('\n')+'\n');
}
fs.writeFileSync(path.join(out,'V63-timing.json'),JSON.stringify(info,null,2)+'\n');
