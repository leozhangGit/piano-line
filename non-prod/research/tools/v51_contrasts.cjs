// Contrast unusually strong overtones with actual upper notes. Keep this
// training generator separate from the reference recordings and benchmarks.
const fs=require('node:fs'),path=require('node:path');
const {mix,config}=require('./benchmark_v4.cjs');
const {V51Detector}=require('../piano-v2');
const [dir,folder,out]=process.argv.slice(2);
const model=config('v51',folder),rows=[];
let seed=511;
function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
function pick(items){return items[Math.floor(random()*items.length)]}
const sources=['u1','stein'].map(name=>{
  const bank=new Map();
  for(const file of fs.readdirSync(path.join(dir,name)).sort()){
    const b=fs.readFileSync(path.join(dir,name,file)),k=parseInt(file);
    if(!bank.has(k))bank.set(k,[]);
    bank.get(k).push(new Float32Array(b.buffer,b.byteOffset,b.length/4));
  }
  return bank;
});
class Extract extends V51Detector{
  scoreTrajectory(f){rows.push([+this.target.includes(f[12]+21),...f]);return 1}
}
for(let trial=0;trial<4800;trial++){
  const bank=sources[random()<.82?0:1];
  const all=[...bank.keys()];
  const root=pick(all.filter(k=>k<=90));
  const target=[root],upper=root+pick([12,12,19,24]);
  const octave=random()<.21&&bank.has(upper);
  if(octave)target.push(upper);
  const n=pick([1,1,1,2,2,3,3,4,5]);
  const near=all.filter(k=>Math.abs(k-root)<=9);
  while(target.length<n){
    const k=pick(near);
    if(!target.includes(k))target.push(k);
  }
  const gains=target.map((_,j)=>j===0?1:j===1&&octave ? .32+.55*random():.45+.55*random());
  const x=mix(target.map(k=>pick(bank.get(k))),gains,target.map(()=>Math.floor(random()*550)),false);
  // Broad random peaks/dips in the mic response, then soft saturation.
  for(let p=0;p<3;p++){
    const freq=100*Math.pow(45,random()),a=Math.sin(2*Math.PI*freq/44100)/3;
    const b=2*Math.cos(2*Math.PI*freq/44100),g=2**(2*random()-1)-1;
    let x1=0,x2=0,y1=0,y2=0;
    for(let i=0;i<x.length;i++){
      const v=x[i],y=(a*(v-x2)+b*y1-(1-a)*y2)/(1+a);
      x[i]=v+g*y;
      x2=x1;x1=v;y2=y1;y1=y;
    }
  }
  const drive=.4+3.5*random(),noise=.00005+.001*random();
  for(let i=0;i<x.length;i++)x[i]=Math.tanh(x[i]*drive)+(random()-.5)*noise;
  const detector=new Extract(model);
  detector.target=target;detector.feed(x,44100,()=>{});
}
fs.writeFileSync(out,Buffer.from(Float32Array.from(rows.flat()).buffer));
