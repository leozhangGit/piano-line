'use strict';
const fs=require('node:fs'),path=require('node:path');
const {take}=require('./benchmark_v22.cjs');
const {V3Detector}=require('../piano-v2');
const model={onset:require('../models/v2').onset,pairs:require('../models/v3'),verifier:require('../models/v31')};
function mix(a,b,delay=0,gain=1,length=0,fade=true){
  length ||= Math.max(a.length,(b?.length||0)+delay);
  const x=new Float32Array(length);
  for(const [y,offset,g] of [[a,0,1],[b,delay,gain]]){
    if(!y)continue;
    let energy=0;
    for(let i=0;i<8820;i++)energy+=y[i]*y[i];
    const factor=g*.085/Math.sqrt(energy/8820);
    for(let i=0;i<Math.min(length-offset,y.length);i++)x[i+offset]+=y[i]*factor*(fade?Math.max(0,Math.min(1,(i-1323)/441)):1);
  }
  let peak=0;
  for(const v of x)peak=Math.max(peak,Math.abs(v));
  if(peak>.95)for(let i=0;i<x.length;i++)x[i]*=.95/peak;
  return x;
}
function detect(x){
  const hits=[];
  new V3Detector(model).feed(x,44100,e=>{if(e.note)hits.push(e.notes.join('+'))});
  return hits.join('|');
}
function run(name,clips,shift=false){
  const rows=['Expected,Detected,Delay samples,Relative gain'],start=performance.now();
  let exact=0,total=0,singles=0;
  for(const [i,a] of clips){
    if(detect(mix(a,null,0,1,0,name!=='steinway'))===String(i))singles++;
    for(const [j,b] of clips){
      if(i>=j)continue;
      const delay=shift?Math.round(.018*44100):0,g=shift ? .5 : 1;
      const predicted=detect(mix(a,b,delay,g,0,name!=='steinway')),expected=i+'+'+j;
      rows.push([expected,predicted,delay,g].join(','));
      if(expected===predicted)exact++;
      total++;
    }
  }
  console.log(name,{exact,total,singles,keys:clips.size,ms:Math.round(performance.now()-start)});
  return rows.join('\n')+'\n';
}
function steinway(){
  const clips=new Map(),folder=path.join(__dirname,'../samples');
  for(const name of fs.readdirSync(folder).filter(n=>n.endsWith('.wav'))){
    const b=fs.readFileSync(path.join(folder,name)),start=b.indexOf('data')+8;
    clips.set(parseInt(name),Float32Array.from(new Int16Array(b.buffer,b.byteOffset+start,b.readUInt32LE(start-4)/2),v=>v/32768));
  }
  return clips;
}
module.exports={mix,detect,run,steinway};
if(require.main===module){
  const [folder,out]=process.argv.slice(2);
  const u1=new Map(take(folder).map((x,i)=>[i+21,x]));
  fs.mkdirSync(out,{recursive:true});
  for(const [name,clips,offset] of [['steinway',steinway(),false],['u1',u1,false],['staggered',u1,true]])
    fs.writeFileSync(path.join(out,name+'.csv'),run(name,clips,offset));
}

if(require.main===module&&process.argv[4]){
  const [folder,out,additional]=process.argv.slice(2);
  const keys=take(folder),rows=['Take,Time,Key,Partner,Detected'];
  let singles=0,exact=0,count=0;
  for(const row of fs.readFileSync(path.join(additional,'additional.csv'),'utf8').trim().split('\n')){
    const [id,takeName,k,t]=row.split(',');
    const b=fs.readFileSync(path.join(additional,id+'.raw'));
    const x=Float32Array.from(new Int16Array(b.buffer,b.byteOffset,b.length/2),v=>v/32768);
    if(detect(mix(x))===k)singles++;
    for(const delta of [-12,-7,-1,1,7,12]){
      const j=+k+delta;
      if(j<21||j>108)continue;
      const result=detect(mix(x,keys[j-21],0,1,x.length));
      if(result===[+k,j].sort((a,b)=>a-b).join('+'))exact++;
      rows.push([takeName,t,k,j,result].join(','));
      count++;
    }
  }
  console.log('Additional takes',{singles,exact,count});
  fs.writeFileSync(path.join(out,'additional.csv'),rows.join('\n')+'\n');
}

// Pair two reserved attacks from the other takes, without an indexed-key partner.
if(require.main===module&&process.argv[4]){
  const [,out,additional]=process.argv.slice(2);
  const clips=fs.readFileSync(path.join(additional,'additional.csv'),'utf8').trim().split('\n').map(row=>{
    const [id,takeName,k,t]=row.split(',');
    const b=fs.readFileSync(path.join(additional,id+'.raw'));
    return {takeName,k:+k,t,x:Float32Array.from(new Int16Array(b.buffer,b.byteOffset,b.length/2),v=>v/32768)};
  });
  const rows=['Take A,Time A,Take B,Time B,Expected,Detected'];
  let good=0;
  for(const [i,a] of clips.entries())for(const b of clips.slice(i+1)){
    if(a.k===b.k)continue;
    const target=[a.k,b.k].sort((l,r)=>l-r).join('+');
    const detected=detect(mix(a.x,b.x));
    if(detected===target)good++;
    rows.push([a.takeName,a.t,b.takeName,b.t,target,detected]);
  }
  console.log('Both from additional takes',good,rows.length-1);
  fs.writeFileSync(path.join(out,'alternate-pairs.csv'),rows.join('\n')+'\n');
}
