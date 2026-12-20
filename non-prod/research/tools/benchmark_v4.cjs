'use strict';
const fs=require('fs'),path=require('path');
const {V4Detector,V5Detector,V51Detector,singleKeyDetector}=require('../piano-v2');
const {take}=require('./benchmark_v22.cjs'),{steinway}=require('./benchmark_v3.cjs');
function config(id='v4',folder){
  const temp=folder&&path.resolve(folder);
  if(id==='v73strong')return {...config('v73'),strongOctaves:true};
  if(id==='v73')return {...config('v72'),motion:require('../models/v73')};
  if(id==='v72')return {...config('v71'),verification:require('../models/v72')};
  if(id==='v71')return {...config('v7'),memory:require('../models/v71')};
  if(id==='v7')return {...config('v66'),family:require('../models/v7')};
  if(id==='v66')return {...config('v64b'),combined:require('../models/v65'),hybrid:require('../models/v66')};
  if(/^v65[abc]$/.test(id))return {...config('v63'),variant:id.at(-1),verifier65:require('../models/v65')};
  if(/^v64[abc]$/.test(id))return {...config('v63'),variant:id.at(-1),octave:require('../models/'+id)};
  if(id==='v63')return {...config('v62'),hammer:require('../models/v63')};
  if(id==='v62')return {...config('v61'),residual:require('../models/v62')};
  if(id==='v61')return {...config('v6'),predictive:require('../models/v61')};
  if(id==='v6')return {...config('v51'),continuous:{...require('../models/v2'),
    decoder:require('../models/v21'),bass:require('../models/v22-bass.json')}};
  if(id==='v41'){
    if(temp)return {...require(path.join(temp,'yamaha.json')),verifier:require(path.join(temp,'v41.json'))};
    return require('../models/v41');
  }
  const shared={onset:require('../models/v2').onset,pairs:require('../models/v3')};
  if(id==='v42'){
    return {...shared,...(temp?{verifier:require(path.join(temp,'v42.json'))}:require('../models/v42'))};
  }
  if(id==='v51')return {...config('v5'),temporal:temp?require(path.join(temp,'tracks.json')):require('../models/v51')};
  if(id==='v5')return {...config(),generative:temp?require(path.join(temp,'templates.json')):require('../models/v5')};
  if(id!=='v4')throw Error('Unknown model '+id);
  return {...shared,verifier:require('../models/v4'),decision:require('../models/v4-decision')};
}
function mix(clips,gains,offsets,fade=true){
  const x=new Float32Array(Math.max(...clips.map((c,i)=>c.length+offsets[i])));
  clips.forEach((c,i)=>{
    let e=0;
    for(let j=0;j<8820;j++)e+=c[j]*c[j];
    const g=.085*gains[i]/Math.sqrt(e/8820);
    for(let j=0;j<c.length;j++)x[j+offsets[i]]+=g*c[j]*(fade?Math.max(0,Math.min(1,(j-1323)/441)):1);
  });
  let peak=0;
  for(const a of x)peak=Math.max(peak,Math.abs(a));
  if(peak>.95)for(let i=0;i<x.length;i++)x[i]*=.95/peak;
  return x;
}
function rng(seed){return ()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)}
function draw(bank,n,random){
  const keys=new Map();
  while(keys.size<n){
    const [k,x]=bank[Math.floor(random()*bank.length)];
    keys.set(k,x);
  }
  return keys;
}
function training(dir,out,context=false,id='v4',folder){
  const model=config(id,folder),u1Only=id==='v41'||id==='v42';
  const random=rng(context?410:409),rows=[];
  const room=context==='room';
  const banks=(room?['room']:u1Only?['u1']:['u1','stein']).map(name=>fs.readdirSync(path.join(dir,name)).sort().map(file=>{
    const b=fs.readFileSync(path.join(dir,name,file));
    return [parseInt(file),new Float32Array(b.buffer,b.byteOffset,b.length/4)];
  }));
  class Extract extends (id==='v51'?V51Detector:id==='v5'?V5Detector:V4Detector){
    scoreTrajectory(f){rows.push([+target.has(f[12]+21),...f]);return 1}
    estimate(f){if(id==='v51')return super.estimate(f);rows.push([+target.has(f[12]+21),...f]);return 1}
    solve(q){
      if(context&&this.count<(room?10000:13000))return null;
      return super.solve(q);
    }
    classify(f){if(id==='v5'||id==='v51')return super.classify(f);rows.push([+target.has(f[12]+21),...f]);return -1}
  }
  let target;
  for(let i=0;i<(room?2200:context?4500:7500);i++){
    const n=1+Math.floor(random()*5);
    const bank=banks[room||u1Only||random()<.7?0:1];
    target=draw(bank,n,random);
    const clips=[...target.values()];
    if(room){
      const y=new Float32Array(id==='v5'||id==='v51'?15700:14400);
      for(const clip of clips){
        let energy=0;
        for(let j=6500;j<13700;j++)energy+=clip[j]*clip[j];
        const gain=(.045+.05*random())/Math.sqrt(energy/7200);
        const offset=Math.floor(random()*500);
        for(let j=0;j<clip.length;j++)y[j+offset]+=clip[j]*gain;
      }
      new Extract(model).feed(y,44100,()=>{});
      continue;
    }
    const x=mix(clips,clips.map(()=>i%2?1:.4+.6*random()),clips.map(()=>i%2?0:Math.floor(random()*820)));
    const detector=new Extract(model);
    if(context){
      // Allow a decaying earlier attack and low room noise to enter the
      // pre-onset spectrum. Keep the target labels out of the detector.
      const prior=Array.from(draw(bank,1+Math.floor(random()*3),random).values());
      const tail=mix(prior,prior.map(()=>1),prior.map(()=>0));
      const y=new Float32Array(9600+x.length);
      const volume=.015+.75*random()**2,noise=.00002+.002*random();
      for(let j=0;j<y.length;j++)
        y[j]=(random()-.5)*noise+(j<tail.length?tail[j]*volume*Math.min(1,(tail.length-j)/2000):0);
      for(let j=0;j<x.length;j++)y[9600+j]+=x[j];
      detector.feed(y,44100,()=>{});
    }else detector.feed(x,44100,()=>{});
  }
  fs.writeFileSync(out,Buffer.from(Float32Array.from(rows.flat()).buffer));
}
module.exports={mix,config,get model(){return config()}};
if(require.main===module&&['train','context','room'].includes(process.argv[2])){
  const [, ,mode,dir,out,id,folder]=process.argv;
  training(dir,out,mode==='train'?false:mode,id,folder);
}
function check(root,out,id){
  const model=config(id);
  const random=rng(9403);
  const primary=take(path.join(root,'u1-recording/keys')).map((x,i)=>[i+21,x]);
  const dir=path.join(root,'v3/additional');
  const alt=fs.readFileSync(path.join(dir,'additional.csv'),'utf8').trim().split('\n').map(row=>{
    const [id,,k]=row.split(',');
    const b=fs.readFileSync(path.join(dir,id+'.raw'));
    return [+k,Float32Array.from(new Int16Array(b.buffer,b.byteOffset,b.length/2),v=>v/32768)];
  });
  const report=['Source,Keys,Expected,Detected,Matches,Predicted count,Exact,Offsets samples,Relative gains'];
  for(const [name,bank,trials] of [['U1',primary,900],['Close',primary,900],['Varied',primary,900],['Alternate',alt,900],['Steinway',[...steinway()],300],['Controls',primary,300]]){
    let exact=0,correct=0,total=0,predicted=0;
    for(let i=0;i<trials;i++){
      const n=name==='Controls'?1+i%2:3+i%3;
      const start=15+Math.floor(random()*37);
      const target=draw(name==='Close'?bank.slice(start,start+13):bank,n,random),clips=[...target.values()];
      const gains=clips.map(()=>name==='Varied'?.5+.5*random():1);
      const offsets=clips.map(()=>name==='Varied'?Math.round(random()*794):0);
      const x=mix(clips,gains,offsets,name!=='Steinway');
      const hits=[],detector=singleKeyDetector(model);
      const send=e=>{if(e.note)hits.push(e.notes)};
      detector.feed(x,44100,send);
      if(detector.finish)detector.finish(send);
      else detector.feed(new Float32Array(8820),44100,send);
      const expected=[...target.keys()].sort((a,b)=>a-b).join('+'),actual=hits.map(h=>h.join('+')).join('|');
      const matches=(hits[0]||[]).filter(k=>target.has(k)).length;
      report.push([name,n,expected,actual,matches,hits.flat().length,+(expected===actual),offsets.join('|'),gains.map(g=>g.toFixed(4)).join('|')].join(','));
      correct+=matches;total+=n;predicted+=hits.flat().length;
      if(expected===actual)exact++;
    }
    console.log(name,{exact,trials,correct,total,predicted});
  }
  fs.writeFileSync(out,report.join('\n')+'\n');
}
if(require.main===module&&process.argv[2]==='test')check(...process.argv.slice(3));
