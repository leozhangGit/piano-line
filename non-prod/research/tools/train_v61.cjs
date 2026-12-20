// Mix measured four-frame spectral sequences. Give the verifier plausible
// false pitches as well as genuine soft upper notes, octaves and clusters.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {PianoForecast}=require('../piano-v61');
const dir=process.argv[2],model=JSON.parse(fs.readFileSync(path.join(dir,'forecast.json')));
const verifier=new PianoForecast(model);
const banks=['u1','stein'].map(name=>{
  const b=fs.readFileSync(path.join(dir,name+'.bin'));
  const raw=new Float32Array(b.buffer,b.byteOffset,b.length/4),bank=new Map();
  for(let i=0;i<raw.length;i+=3201){
    const note=raw[i];
    if(!bank.has(note))bank.set(note,[]);
    bank.get(note).push(raw.subarray(i+1,i+3201));
  }
  return bank;
});
let seed=6100;
function random(){return (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296}
const pick=arr=>arr[Math.floor(random()*arr.length)];
const rows=[],offsets=[12,12,12,19,19,24,28,31,-12,-19,1,-1,7,-7];
const x=new Float32Array(3200);
const frames=Array.from({length:4},(_,i)=>x.subarray(800*i,800*(i+1)));
for(let t=0;t<15000;t++){
  const bank=banks[random()<.72?0:1],notes=[...bank.keys()];
  const low=pick(notes.filter(n=>n<=84)),target=new Set([low]);
  const count=pick([1,1,1,2,2,2,3,3,4,5]),upper=low+pick([12,12,19,24]);
  if(count>1&&random()<.42&&bank.has(upper))target.add(upper);
  while(target.size<count)target.add(pick(notes));
  const proposals=new Set(target);
  const total=Math.min(5,count+pick([1,1,1,2]));
  while(proposals.size<total){
    const n=random()<.9?pick([...target])+pick(offsets):pick(notes);
    if(bank.has(n))proposals.add(n);
  }
  x.fill(0);
  for(const n of target){
    const gain=n===low?1:.22+random()*.98,y=pick(bank.get(n));
    const tilt=(random()-.5)*1.5,tail=.75+.5*random();
    for(let k=2;k<800;k++){
      const amp=gain*Math.exp(tilt*(k/800-.2))*(.72+.56*random());
      for(let j=k;j<x.length;j+=800){
        const v=y[j]*amp*(j<1600?1:tail);
        // Incoherent superposition including partial cancellation.
        x[j]=Math.sqrt(x[j]**2+v*v+1.7*(2*random()-1)*x[j]*v)+.0005*random();
      }
    }
  }
  const plan=verifier.prepare([...proposals],frames.slice(0,2));
  const res=verifier.evaluate(plan,frames.slice(2));
  for(const [i,n] of plan.fit.notes.entries())rows.push(+target.has(n),...res.features[i]);
}
fs.writeFileSync(path.join(dir,'trials.bin'),Buffer.from(Float32Array.from(rows).buffer));
console.log(rows.length/21,'candidate checks');
