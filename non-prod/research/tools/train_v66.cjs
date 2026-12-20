// Observe the existing streaming detector, without feeding any labels into
// recognition. Collect all eligible octave hypotheses for the matched onset.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {config}=require('./benchmark_v4.cjs');
const {singleKeyDetector}=require('../piano-v2');
const [dir,name,job='0',jobs='1']=process.argv.slice(2);
if(!['fit','check'].includes(name))throw Error('Unknown development set');
const here=file=>path.join(dir,name+'.'+file);
const input=fs.openSync(here('raw'),'r');
const out=fs.openSync(here(job+'.features'),'w');
const y=fs.readFileSync(here('tsv'),'utf8').trim().split('\n');
const model=config('v64c'),samples=new Float32Array(24576),buf=Buffer.from(samples.buffer);
assert.equal(y.length*buf.length,fs.fstatSync(input).size);
let total=0;
const begin=Math.floor(y.length*job/jobs),end=Math.floor(y.length*(+job+1)/jobs);
for(let i=begin;i<end;i++){
  assert.equal(fs.readSync(input,buf,0,buf.length,i*buf.length),buf.length);
  const d=singleKeyDetector(model),cache=new Map(),hits=[];
  d.octave.choose=function(notes,known,frames,protect,held){
    const options=[];
    cache.set(d.lastStrike,options);
    const hasPair=notes.some(n=>notes.includes(n+12));
    for(const low of notes){
      const high=low+12,heard=notes.includes(high);
      if(low>96||held.includes(high)||protect.includes(high))continue;
      if(!heard&&(hasPair||notes.length>=5||d.queue.length))continue;
      const f=this.features(low,notes.filter(k=>k!==low&&k!==high),frames);
      if(!f)continue;
      assert.ok(f.length===235&&f.every(Number.isFinite));
      options.push([low,+heard,+known.includes(high),...f]);
    }
  };
  const send=e=>{if(e.note)hits.push(e)};
  d.feed(samples,44100,send);d.finish(send);
  const h=hits.find(e=>Math.abs(e.start-5632/44100)<.07);
  if(!h)continue;
  const [group,key,state,reserved,...rest]=y[i].split('\t').map(Number);
  assert.equal(group*2+state,i);
  const keys=[key,...rest];
  if(state)keys.push(key+12);
  for(const option of cache.get(h.start)||[]){
    const low=option[0];
    if(!option[1]&&h.forecast==='interrupted')continue;
    const row=Float32Array.of(i,reserved,+(key===low),+keys.includes(low),+keys.includes(low+12),...option);
    fs.writeSync(out,Buffer.from(row.buffer));
    total++;
  }
}
fs.closeSync(input);fs.closeSync(out);
console.log(name,job,end-begin,'clips',total,'candidates');
