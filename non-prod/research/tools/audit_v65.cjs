// Post-freeze diagnostic replay. Intercept upper-octave decisions without
// changing them. Join against validation labels only after each replay.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {config}=require('./benchmark_v4.cjs');
const {singleKeyDetector}=require('../piano-v2');
const [root,out]=process.argv.slice(2);
const results=[];
for(const name of 'EGHI'){
  const raw=fs.readFileSync(path.join(root,name==='H'?'pairvalidation':'validation'+name,name+'.raw'));
  const samples=Float32Array.from(new Int16Array(raw.buffer,raw.byteOffset,raw.length/2),v=>v/32768);
  const reports=JSON.parse(fs.readFileSync(path.join(out,name+'.json')));
  for(const trial of [reports[6],reports[9],reports[12]]){
    const detector=singleKeyDetector(config(trial.version),.008),net=detector.octave;
    let low,checks;
    const hits=new Map(),choose=net.choose,features=net.extractor.features,score=net.score,check=detector.checkAttack;
    detector.checkAttack=function(e){
      checks=[];
      check.call(this,e);
      hits.set(e.start,checks);
    };
    net.extractor.features=function(n,...args){low=n;return features.call(this,n,...args)};
    net.score=function(f){
      const confidence=score.call(this,f);
      checks.push({low,confidence});
      return confidence;
    };
    net.choose=function(...args){
      const decision=choose.apply(this,args);
      for(const rec of checks)rec.chosen=decision?.low===rec.low;
      return decision;
    };
    const events=new Map();
    const send=e=>{if(e.note)events.set(e.start,e.notes)};
    for(let i=0;i<samples.length;i+=128)detector.feed(samples.subarray(i,i+128),44100,send);
    detector.finish(send);
    const totals={};
    for(const [j,prev] of reports[0].rows.entries()){
      const after=trial.rows[j];
      assert.deepEqual(events.get(after.at)||[],after.heard);
      for(const high of prev.heard){
        if(prev.keys.includes(high)||!prev.keys.includes(high-12))continue;
        const item=hits.get(after.at)?.find(r=>r.low===high-12);
        const winner=item?(item.chosen?'removed':'retained'):'not scored';
        totals[winner]=(totals[winner]||0)+1;
        results.push({name,version:trial.version,t:prev.t,high,winner,score:item?.confidence,
          before:prev.heard,after:after.heard,reference:prev.keys});
      }
    }
    console.log(name,trial.version,totals);
  }
}
fs.writeFileSync(path.join(out,'audit.json'),JSON.stringify(results,null,2));
