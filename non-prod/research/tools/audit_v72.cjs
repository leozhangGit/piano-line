// Score the actual V7.1 proposals without changing them. Training never
// reads these reports. No validation recordings or reference files here.
'use strict';
const path=require('node:path'),fs=require('node:fs');
const {GenerativeVerifier,v72Intervals}=require('../piano-v72');
const {V71Detector}=require('../piano-v2');
const {config,mix}=require('./benchmark_v4.cjs'),{render,score,source}=require('./benchmark_v6.cjs');
const {passages}=require('./scenes_v71.cjs'),{take}=require('./benchmark_v22.cjs');
const {scenes}=require('./benchmark_v7.cjs');
const model=config('v71'),weights=require('../models/v72');
class Inspect extends V71Detector{
  constructor(){super(model);this.v=new GenerativeVerifier(this.hammer,weights)}
  checkAttack(e){
    super.checkAttack(e);
    if(e.notes.length<2)return;
    e.audit=this.v.evaluate(this,e).map(({features,temporal,...f})=>({
      ...f,score:this.v.score(features),memory:+!!e.memory?.added.includes(f.note),
      repeat:+e.releases.some(r=>r.note===f.note),parents:e.notes.filter(k=>v72Intervals.includes(f.note-k)),
      ringing:features[2]
    }));
  }
}
const [root,out,mode]=process.argv.slice(2);
const rows=[];
function run(x,refs,group){
  const d=new Inspect(),hits=[],send=e=>{if(e.note)hits.push(e)};
  d.feed(x,44100,send);d.finish(send);
  const result=score(hits,refs);
  for(const r of result.rows){
    const e=r.hit;
    if(!e?.audit)continue;
    for(const f of e.audit)rows.push({...f,group,played:r.keys.includes(f.note),notes:e.notes,
      expected:r.keys,start:e.start,forecast:e.forecast||'direct',exact:r.exact});
  }
}
if(mode==='stream'){
  for(const {type,refs,x} of passages(out,8,384))run(x,refs,type);
}else if(mode==='family'){
  for(const {x,keys,gain,rest} of scenes(root))run(x,[{keys,t:.145}],rest.length?'chord':gain?'pair':'solo');
}else if(mode==='u1'){
  const bank=take(path.join(root,'u1-recording/keys')).map(y=>mix([y],[1],[0]));
  let seed=7250;
  const rng=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for(const size of [1,2,3]){
    for(let i=0;i<32;i++){
      const sequence=[];
      let at=.22;
      for(let j=0;j<20;j++){
        const low=21+Math.floor(rng()*(size===1?88:63)),keys=[low];
        while(keys.length<size){
          const k=low+(rng()<.27?[12,19,24][Math.floor(rng()*3)]:1+Math.floor(23*rng()));
          if(!keys.includes(k))keys.push(k);
        }
        for(const k of keys.sort((a,b)=>a-b))sequence.push([k,at,.24+.38*rng(),.4+.6*rng()]);
        at+=.17+.3*rng();
      }
      const {x,refs}=render(bank,sequence,at+.7);
      run(x,refs,'u1-'+size);
    }
  }
}else if(mode==='control'){
  for(const [name,file] of Object.entries({A:'decay/A',B:'dynamics/B',C:'repeats/C',D:'groups/D',D2:'pedal/D',F1:'f1/F1',F2:'f2/F2'})){
    const {x,refs}=source(root,name,file);
    run(x,refs,name);
  }
  for(const group of ['j1','j2']){
    const dir=path.join(root,group),refs=JSON.parse(fs.readFileSync(path.join(dir,'refs.json')));
    for(const key of group==='j1'?['1054','1055','1057','1058','1059','1060']:['1063','1064','1065','1067','1068','1069']){
      const b=fs.readFileSync(path.join(dir,key+'.raw'));
      run(Float32Array.from(new Int16Array(b.buffer,b.byteOffset,b.length/2),v=>v/32768),refs[key],group);
    }
  }
}else throw Error('Unknown development mode');
fs.writeFileSync(path.join(out,'audit-'+mode+'.json'),JSON.stringify(rows));
for(const kind of [true,false]){
  const test=rows.filter(r=>!!r.parents.length===kind&&!r.repeat);
  console.log(mode,kind?'harmonic':'other','real',test.filter(r=>r.played).length,'false',test.filter(r=>!r.played).length);
  for(const limit of [-7,-6,-5,-4,-3,-2,-1,0]){
    const deny=test.filter(r=>r.support<limit);
    console.log(limit,'correct',deny.filter(r=>!r.played).length,'lost',deny.filter(r=>r.played).length);
  }
}
