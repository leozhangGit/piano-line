// J1 and J2 development replays. Only the listed files are read. Use the
// full streams. Timestamps and pitches enter only the scoring pass.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {config}=require('./benchmark_v4.cjs');
const {score}=require('./benchmark_v6.cjs');
const {singleKeyDetector}=require('../piano-v2');
const [root,output,...versions]=process.argv.slice(2);
const summary=[];
for(const group of ['j1','j2']){
  const dir=path.join(root,group);
  const ids=group==='j1'?['1054','1055','1057','1058','1059','1060']:['1063','1064','1065','1067','1068','1069'];
  const refs=JSON.parse(fs.readFileSync(path.join(dir,'refs.json')));
  for(const version of versions){
    const model=config(version),takes=[];
    for(const name of ids){
      const b=fs.readFileSync(path.join(dir,name+'.raw'));
      const x=Float32Array.from(new Int16Array(b.buffer,b.byteOffset,b.length/2),n=>n/32768);
      const detector=singleKeyDetector(model,.008),attacks=[];
      const send=e=>{if(e.note)attacks.push(e)};
      for(let i=0;i<x.length;i+=128)detector.feed(x.subarray(i,i+128),44100,send);
      detector.finish(send);
      const result=score(attacks,refs[name]);
      takes.push({name,...result});
      if(process.env.DETAIL)console.log(name,version,result.exact,result.extra,
        result.rows.map(r=>r.hit?r.hit.notes.join('+')+(r.exact?'':'!')+(r.hit.added?.length?'↑':'')+(r.hit.removed?.length?'↓':'')+(r.hit.forecast==='interrupted'?'*':''):'miss').join(' '));
    }
    const rows=takes.flatMap(t=>t.rows),extras=takes.flatMap(t=>t.extras);
    const exact=rows.filter(r=>r.exact).length;
    const found=rows.reduce((a,r)=>a+r.keys.filter(n=>r.hit?.notes.includes(n)).length,0);
    const total=rows.reduce((a,r)=>a+r.keys.length,0);
    const notes=[...rows.map(r=>r.hit),...extras].reduce((v,e)=>v+(e?.notes.length||0),0);
    const byStrike=takes[0].rows.map((r,i)=>takes.filter(t=>t.rows[i].exact).length);
    const top=takes.flatMap(t=>t.rows.slice(1).map(r=>+!!r.hit?.notes.includes(t.rows[1].keys.at(-1))));
    const totals={exact,byStrike,extras:extras.length,found,total,extraNotes:notes-found};
    if(group==='j2')totals.top=top.reduce((a,b)=>a+b,0);
    summary.push({group,version,totals,takes});
    console.log(group,version,JSON.stringify(totals));
  }
}
fs.writeFileSync(output,JSON.stringify(summary));
