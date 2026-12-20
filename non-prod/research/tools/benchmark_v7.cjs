// Development tests on paired, time-domain U1 mixtures. No recordings
// beyond the original indexed 88-key calibration are read here.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {take}=require('./benchmark_v22.cjs');
const {mix,config}=require('./benchmark_v4.cjs');
const {score}=require('./benchmark_v6.cjs');
const {singleKeyDetector}=require('../piano-v2');
const {familyOffsets}=require('../piano-v7');
const {boostPartial}=require('../piano-test');
function* scenes(root){
  const clips=take(path.join(root,'u1-recording/keys')).map(y=>mix([y],[1],[0]));
  function render(low,gap,db,gain,rest,delay){
    const keys=[low,...rest];
    if(gain)keys.push(low+gap);
    keys.sort((a,b)=>a-b);
    let lower=clips[low-21];
    if(db)lower=boostPartial(lower,440*2**((low+gap-69)/12),db);
    const x=new Float32Array(35280),upper=clips[low+gap-21];
    let peak=.95;
    for(let i=0;i<23999;i++){
      let y=lower[i]+(i<delay?0:gain*upper[i-delay]);
      for(const other of rest)y+=.8*clips[other-21][i];
      x[i+4410]=y*Math.min(1,(24000-i)/1500);
      peak=Math.max(peak,Math.abs(x[i+4410]));
    }
    if(peak>.95)for(let i=0;i<x.length;i++)x[i]*=.95/peak;
    return {low,gap,db,gain,rest,delay,keys,x};
  }
  for(const [i,gap] of familyOffsets.entries()){
    for(let low=21;low+gap<=108;low++){
      for(const gain of [0,.5,1])yield render(low,gap,12,gain,[],0);
      // Other keys from the same harmonic series can be genuine too.
      const other=low+(i===0?19:12);
      if(other<=108)for(const gain of [0,.65])yield render(low,gap,6,gain,[other],320);
    }
  }
}
function check(root,folder,id){
  const model=config(id);
  const rows=['partial,lower,upper,gain,other,delay,boost,reference,detected,extraAttacks,exact,both,extraUpper'];
  const results={};
  for(const {x,low,gap,db,gain,rest,delay,keys} of scenes(root)){
    const d=singleKeyDetector(model),hits=[];
    const send=e=>{if(e.note)hits.push(e)};
    for(let i=0;i<x.length;i+=128)d.feed(x.subarray(i,i+128),44100,send);
    d.finish(send);
    const s=score(hits,[{keys,t:.145}]),heard=s.rows[0].hit?.notes||[];
    const exact=+(s.exact===1&&!s.extra);
    const upper=heard.includes(low+gap),both=+(upper&&heard.includes(low));
    const err=+(upper&&!gain);
    const category=(rest.length?'chord':gap===12?'octave':gap===19?'twelfth':'higher')+' '+gain;
    const r=results[category]??={n:0,exact:0,both:0,extraUpper:0};
    r.n++;r.exact+=exact;r.both+=both;r.extraUpper+=err;
    rows.push([familyOffsets.indexOf(gap)+2,low,low+gap,gain,rest.join('+'),delay,db,
      keys.join('+'),heard.join('+'),s.extra,exact,both,err].join(','));
  }
  console.log(id,JSON.stringify(results));
  fs.writeFileSync(path.join(folder,id+'-family.csv'),rows.join('\n')+'\n');
}
if(require.main===module)check(...process.argv.slice(2));
module.exports={scenes};
