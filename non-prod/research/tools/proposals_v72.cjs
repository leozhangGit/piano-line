// Hard examples selected by running the unchanged V7.1 tracker on audio.
// No result from a held-out recording is read here.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {V71Detector}=require('../piano-v2');
const {GenerativeVerifier}=require('../piano-v72');
const {passages}=require('./scenes_v71.cjs');
const {config}=require('./benchmark_v4.cjs'),{score}=require('./benchmark_v6.cjs');
const {boostPartial}=require('../piano-test');
class Proposals extends V71Detector{
  constructor(m){super(m);this.renderer=new GenerativeVerifier(this.hammer)}
  checkAttack(e){
    super.checkAttack(e);
    e.evidence=this.renderer.temporal(this,e,this.renderer.reconstruct(e.notes));
  }
}
const {harmonics}=require('./harmonics_v72.cjs');
const [dir,index,size,mode]=process.argv.slice(2);
const shard=Number(index),model=config('v71');
if(!Number.isInteger(shard)||shard<0||shard>8)throw Error('No comparison shards permitted');
const fd=fs.openSync(path.join(dir,index+(mode==='harmonic'?'.harmonic':'.temporal')),'w');
let seed=72672+shard,correct=0,extra=0,attacks=0;
const random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
for(const {x,refs,i} of (mode==='harmonic'?harmonics:passages)(dir,shard,Number(size))){
  // Encourage difficult proposals with different overtone strengths
  // across the same chord. Only a local band of the audio is modified.
  if(mode!=='harmonic'&&i%3!==0){
    for(const {t,keys} of refs){
      const n=keys[0]+[12,19,24,28][Math.floor(random()*4)];
      if(n>108)continue;
      const first=Math.round((t-.038)*44100),end=Math.min(x.length,first+14112);
      const hz=440*2**((n-69)/12);
      const y=boostPartial(x.subarray(first,end),hz,4+random()*11);
      for(let j=first;j<end;j++){
        const v=x[j]+(y[j-first]-x[j])*Math.min(1,(j-first)/1300,(end-j)/3600);
        x[j]=Math.max(-1,Math.min(1,v));
      }
    }
  }
  if(!x.every(Number.isFinite))throw Error("Invalid input in passage "+i);
  const d=new Proposals(model),hits=[],send=e=>{if(e.note)hits.push(e)};
  d.feed(x,44100,send);d.finish(send);
  for(const {keys,hit} of score(hits,refs).rows){
    if(!hit?.evidence?.length)continue;
    for(const {note,features,temporal} of hit.evidence){
      const played=+keys.includes(note);
      correct+=played;extra+=1-played;
      const row=Float32Array.from([attacks,played,note,+!!hit.memory?.added.includes(note),
        +!!hit.harmonics?.restored.includes(note),+hit.releases.some(r=>r.note===note),
        +!!hit.forecast,hit.notes.length,...features,...temporal]);
      fs.writeSync(fd,Buffer.from(row.buffer));
    }
    attacks++;
  }
}
fs.closeSync(fd);
console.log({shard,attacks,correct,extra});
