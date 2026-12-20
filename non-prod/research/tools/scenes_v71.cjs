// Deterministic development passages. No performance recordings are read.
// Each shard has its own seed. No clip from the reserved bank enters fit.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const rate=44100;
function bank(dir,name){
  const b=fs.readFileSync(path.join(dir,name+'.f32')),x=new Float32Array(b.buffer,b.byteOffset,b.length/4);
  const clips=new Map();
  for(let i=0;i<x.length;){
    const key=x[i++],n=x[i++];
    if(!clips.has(key))clips.set(key,[]);
    clips.get(key).push(x.subarray(i,i+n));i+=n;
  }
  return clips;
}
function* passages(dir,shard,count){
  if(!Number.isInteger(shard)||shard<0||shard>9)throw Error('Invalid shard');
  const u=bank(dir,'u1'),s=bank(dir,'stein'),a=bank(dir,'extra');
  const test=shard>=8,hold=test?bank(dir,'reserved'):null;
  let seed=719357+shard*773;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const pick=list=>list[Math.floor(random()*list.length)];
  const range=(lo,hi)=>lo+random()*(hi-lo);
  for(let i=0;i<count;i++){
    const type=['repeat','steps','bass','chords','octaves','free','sparse','dense'][i%8];
    const pool=test&&i%16<8?hold:random()<.23?s:u;
    const source=pool===hold?'Reserved':pool===u?'U1':'Steinway';
    const keys=[...pool.keys()].sort((a,b)=>a-b);
    const center=pick(keys);
    const near=keys.filter(k=>Math.abs(k-center)<=15);
    const next=(low,offsets,omit=[])=>{
      const options=offsets.map(d=>low+d).filter(n=>pool.has(n)&&!omit.includes(n));
      return pick(options.length?options:keys.filter(k=>!omit.includes(k)));
    };
    const events=[],refs=[];
    let t=range(.12,.25),last=center;
    const fast=range(.099,.204),gap=range(.17,.38);
    const length=type==='sparse'?4:7;
    const tune=range(.996,1.004),vol=range(.58,1.25);
    for(let j=0;j<length;j++){
      let chord=[];
      if(type==='repeat')chord=[center];
      if(type==='steps')chord=[next(last,[-5,-2,-1,1,2,3,4,5,7])];
      if(type==='bass')chord=[j===0||j===4?center:next(center,[4,7,10,12,14,16,19,24,28])];
      if(type==='octaves')chord=[j%2?next(center,[-12,12,12,19,24]):center];
      if(!chord.length)chord.push(pick(random()<.7?near:keys));
      const size=type==='dense'?pick([3,4,5]):type==='chords'?pick([2,2,3,3,4]):
        type==='free'||type==='sparse'?pick([1,1,1,2,2,3]):type==='octaves'&&random()<.35?2:1;
      while(chord.length<size)chord.push(next(chord[0],random()<.18?[-12,12,19,24,28]:
        [-19,-12,-7,-5,-4,-2,1,2,3,4,5,7,8,9,10,12,14,16,17,19,22,24],chord));
      last=chord[0];chord.sort((a,b)=>a-b);
      refs.push({t,keys:chord});
      for(const k of chord){
        const sound=pick(pool===u&&a.has(k)&&random()<.25?a.get(k):pool.get(k));
        const duration=type==='bass'&&k===center?.75:range(.13,.67);
        events.push({sound,at:Math.round((t+range(-.005,.008))*rate)-1984,
          n:Math.round(duration*rate)+1984,gain:vol*range(.28,1.14),tune:tune+range(-.0007,.0007)});
      }
      t+=type==='sparse'?range(.55,.94):['repeat','steps'].includes(type)?fast*range(.92,1.1):
        type==='dense'?range(.28,.51):gap*range(.75,1.33);
    }
    const x=new Float32Array(Math.ceil(rate*(refs.at(-1).t+.82)));
    for(const {sound,at,n,gain,tune} of events){
      for(let j=0;j<n&&j*tune<sound.length-1;j++){
        const f=j*tune,k=Math.floor(f);
        x[at+j]+=(sound[k]*(1+k-f)+sound[k+1]*(f-k))*Math.min(1,(n-j)/1450)*gain;
      }
    }
    const delay=Math.floor(range(140,1620)),echo=range(-.21,.24),noise=.002*random()**3;
    const bright=range(-.48,.64);
    for(let j=x.length-1;j>=0;j--){
      let y=x[j]+(j>=delay?echo*x[j-delay]:0)+noise*(random()-.5);
      if(j)y+=bright*(x[j]-x[j-1]);
      x[j]=Math.min(.98,Math.max(-.98,y));
    }
    yield {type,source,x,refs,i};
  }
}
module.exports={passages,bank};
