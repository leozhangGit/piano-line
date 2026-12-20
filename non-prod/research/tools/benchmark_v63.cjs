// Development stress tests. Only the isolated U1 bank is read. The weak
// resonance is a simulated mode, not an acoustic measurement of the U1.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {take}=require('./benchmark_v22.cjs');
const {config,mix}=require('./benchmark_v4.cjs');
const {run,score,render}=require('./benchmark_v6.cjs');
const rate=44100;
function cases(clips){
  const bank=clips.map(c=>mix([c],[1],[0]));
  const rows=[];
  for(let root=28;root<88;root++){
    const upper=root+12;
    const base=[[root,.21,.65]];
    // The comparison stays paired. The bass strike and weak tone are
    // identical in both trials. Only the upper key's hammer changes.
    for(const struck of [false,true]){
      const seq=struck?[...base,[upper,.21,.57,.55]]:base;
      const {x,refs}=render(bank,seq,1.12);
      const hz=440*2**((upper-69)/12);
      for(let i=0;i<x.length;i++){
        const t=i/rate-.227;
        if(t<=0)continue;
        const a=2*Math.PI*hz*t;
        x[i]+=.032*(1-Math.exp(-t/.046))*Math.exp(-3*t)*(Math.sin(a+.65)+.16*Math.sin(a*2.001));
      }
      rows.push({root,name:struck?'Real octave + simulated ring':'Simulated ring only',x,refs});
    }
    const {x,refs}=render(bank,[...base,[upper,.64,.35,.62]],1.25);
    rows.push({root,name:'Later upper strike',x,refs});
  }
  return rows;
}
function check(root,out,ids){
  const trials=cases(take(path.join(root,'u1-recording/keys')));
  const rows=[];
  for(const version of ids){
    const model=config(version),totals={};
    for(const {x,name,refs,root:key} of trials){
      const result=score(run(x,model),refs);
      const summary=totals[name]??={attacks:0,exact:0,extraStrikes:0,extraPitches:0,missing:0};
      summary.attacks+=result.total;summary.exact+=result.exact;
      summary.extraStrikes+=result.extra;
      summary.extraPitches+=result.extras.reduce((v,h)=>v+h.notes.length,0);
      for(const r of result.rows){
        const heard=r.hit?.notes||[];
        summary.extraPitches+=heard.filter(n=>!r.keys.includes(n)).length;
        summary.missing+=r.keys.filter(n=>!heard.includes(n)).length;
      }
      rows.push({version,name,key,...result});
    }
    console.log(version,JSON.stringify(totals));
  }
  fs.writeFileSync(out,JSON.stringify(rows));
}
if(require.main===module)check(process.argv[2],process.argv[3],process.argv.slice(4));
module.exports={cases};
