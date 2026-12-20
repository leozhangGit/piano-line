// Practice cases with a moving bass line and strong lower-note overtones.
// The high note is either absent or independently struck, including softly.
'use strict';
const {bank}=require('./scenes_v71.cjs'),{boostPartial}=require('../piano-test');
function* harmonics(dir,shard,count){
  if(shard<0||shard>8)throw Error('Development only');
  const piano=bank(dir,'u1'),extra=bank(dir,'extra'),other=bank(dir,'stein');
  const reserved=shard===8?bank(dir,'reserved'):null;
  let seed=7217+shard*1039;
  const random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  const pick=a=>a[Math.floor(random()*a.length)];
  const range=(a,b)=>a+random()*(b-a);
  for(let i=0;i<count;i++){
    const pool=reserved&&i%2===0?reserved:random()<.22?other:piano;
    const keys=[...pool.keys()],tune=range(.995,1.005),echo=range(-.25,.3);
    const delay=Math.floor(range(75,1650)),noise=.0017*random()**2,bright=range(-.47,.67);
    const refs=[],x=new Float32Array(44100*5);
    let t=range(.14,.24);
    for(let j=0;j<10;j++){
      const offsets=[12,12,12,19,19,19,24,28];
      const gap=pick(offsets.filter(a=>keys.some(k=>pool.has(k+a))));
      const low=pick(keys.filter(k=>pool.has(k+gap))),high=low+gap;
      const play=random()<.35,chord=[low];
      if(play)chord.push(high);
      if(random()<.28)chord.push(pick(keys.filter(k=>k!==low&&k!==high&&Math.abs(k-low)<24)));
      const vol=range(.35,1.12);
      for(const k of chord){
        let y=pick(pool===piano&&extra.has(k)&&random()<.35?extra.get(k):pool.get(k));
        const pos=Math.round((t+range(-.004,.006))*44100)-1984;
        const n=Math.min(y.length-200,Math.round(range(11000,24500))),gain=vol*(k===low?1:range(.19,1.08));
        if(k===low){
          const hz=440*2**((high-69)/12)*range(.984,1.02);
          y=boostPartial(y.subarray(0,n+200),hz,range(4,18));
          if(random()<.52)y=boostPartial(y,hz*pick([2,3]),range(2,9));
        }
        for(let l=0;l<n;l++){
          const f=l*tune,b=Math.floor(f);
          x[pos+l]+=(y[b]*(b+1-f)+y[b+1]*(f-b))*Math.min(1,(n-l)/1600)*gain;
        }
      }
      refs.push({t,keys:chord.sort((a,b)=>a-b)});t+=range(.19,.43);
    }
    for(let j=Math.floor(44100*(t+.58));j>0;j--)
      x[j]=Math.min(.98,Math.max(-.98,x[j]+bright*(x[j]-x[j-1])+
        (j>=delay?echo*x[j-delay]:0)+noise*(random()-.5)));
    yield {x:x.subarray(0,Math.floor(44100*(t+.58))),refs,i};
  }
}
module.exports={harmonics};
