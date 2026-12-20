// Paired octave tests using only development samples. A narrow boost
// of the lower key's second partial contains no new hammer strike. Also
// challenge the recognizer with an upper note played at half the level.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {config,mix}=require('./benchmark_v4.cjs');
const {take}=require('./benchmark_v22.cjs');
const {run,score}=require('./benchmark_v6.cjs');
const {steinway}=require('./benchmark_v3.cjs');
const {boostPartial}=require('../piano-test');
function* cases(root){
  const u1=take(path.join(root,'u1-recording/keys'));
  const banks=[['U1',new Map(u1.map((x,j)=>[21+j,x]))],['Steinway',steinway()]];
  for(const [name,bank] of banks)for(const [key,low] of bank){
    if(!bank.has(key+12))continue;
    const base=mix([low],[1],[0],name==='U1');
    const top=mix([bank.get(key+12)],[1],[0],name==='U1');
    for(const db of [0,12])for(const level of [0,.5,1]){
      const y=db?boostPartial(base,440*2**((key+12-69)/12),db):base;
      const x=new Float32Array(35280);
      let peak=.95;
      for(let j=0;j<23999;j++){
        x[4410+j]=(y[j]+level*top[j])*Math.min(1,(24000-j)/1500);
        peak=Math.max(peak,Math.abs(x[4410+j]));
      }
      if(peak>.95)for(let i=0;i<x.length;i++)x[i]*=.95/peak;
      const keys=level?[key,key+12]:[key];
      yield {name,key,db,level,x,keys};
    }
  }
}
function check(root,out,versions){
  const rows=[],models=versions.map(configId=>config(configId));
  const sums={};
  for(const {name,key,db,level,x,keys} of cases(root)){
    for(const [i,version] of versions.entries()){
      const hits=run(x,models[i]),result=score(hits,[{t:.145,keys}]);
      const exact=+(result.exact===1&&!result.extra);
      const heard=result.rows[0].hit?.notes||[];
      const upper=+heard.includes(key+12);
      const label=[name,db,level,version].join(' ');
      const total=sums[label]??={count:0,exact:0,upper:0};
      total.count++;total.exact+=exact;total.upper+=upper;
      rows.push({name,key,db,level,version,keys,heard,exact,upper,extras:result.extra});
    }
  }
  fs.writeFileSync(out,JSON.stringify({sums,rows}));
  console.table(sums);
}
if(require.main===module)check(process.argv[2],process.argv[3],process.argv.slice(4));
module.exports={cases};
