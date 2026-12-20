// Run the paired replay completely before looking at its labels. These
// scenes come exclusively from the development pool. No user takes here.
'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const {config}=require('./benchmark_v4.cjs'),{singleKeyDetector}=require('../piano-v2');
const [dir,name,id]=process.argv.slice(2);
assert.ok(['check','stress'].includes(name)&&['v64b','v65c','v66','v7'].includes(id));
const base=path.join(dir,name);
const audio=fs.openSync(base+'.raw','r'),x=new Float32Array(24576),buf=Buffer.from(x.buffer);
const hits=[],model=config(id);
for(;;){
  const n=fs.readSync(audio,buf);
  if(!n)break;
  assert.equal(n,buf.length);
  const d=singleKeyDetector(model),events=[],send=e=>{if(e.note)events.push(e)};
  for(let k=0;k<x.length;k+=128)d.feed(x.subarray(k,k+128),44100,send);
  d.finish(send);
  hits.push(events);
}
fs.closeSync(audio);
const refs=fs.readFileSync(base+'.tsv','utf8').trim().split('\n');
assert.equal(refs.length,hits.length);
const table=['group,reserved,low,upperPlayed,reference,heard,extraAttacks,bothDetected,extraUpper,exact,change'];
const totals={scenes:refs.length/2,correctPairs:0,falsePairs:0,falseUpper:0,exact:0,exactBoth:0};
let last;
for(const [i,events] of hits.entries()){
  const [group,low,state,reserved,...rest]=refs[i].split('\t').map(Number),high=low+12;
  assert.equal(group*2+state,i);
  const keys=[low,...rest];if(state)keys.push(high);keys.sort((a,b)=>a-b);
  const hit=events.find(e=>Math.abs(e.start-5632/44100)<.07);
  const heard=hit?.notes||[],extra=events.length-Number(!!hit);
  const pair=heard.includes(low)&&heard.includes(high),wrong=!state&&heard.includes(high);
  const exact=!extra&&heard.join()===keys.join();
  if(pair)totals[state?'correctPairs':'falsePairs']++;
  if(wrong)totals.falseUpper++;
  if(exact)totals.exact++;
  if(state&&last&&exact)totals.exactBoth++;
  last=exact;
  const change=hit?.harmonics||hit?.octave;
  table.push([group,reserved,low,state,keys.join('+'),heard.join('+'),extra,+pair,+wrong,+exact,
    change?'add '+change.restored.join('+')+' drop '+change.dropped.join('+'):''].join(','));
}
fs.writeFileSync(base+'-'+id+'.csv',table.join('\n')+'\n');
console.log(name,id,JSON.stringify(totals));
