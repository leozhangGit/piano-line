// Separate end-to-end comparison. No labels are supplied to the detector.
// Each passage includes four solo strikes and four true octaves in
// shuffled order. Reuse the same audio, gain and room for both engines.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {config}=require('./benchmark_v4.cjs'),{score}=require('./benchmark_v6.cjs');
const {replay}=require('./benchmark_v71.cjs'),{bank}=require('./scenes_v71.cjs');
const {boostPartial}=require('../piano-test');
function* octaves(dir,fresh){
  const u=bank(dir,'u1'),s=bank(dir,'stein'),r=bank(dir,'reserved');
  let seed=fresh?73516432:73993075;
  const random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  const range=(a,b)=>a+random()*(b-a);
  const pick=a=>a[Math.floor(random()*a.length)];
  for(let i=0;i<(fresh?600:480);i++){
    const [source,pool]=[['U1',u],['Steinway',s],['Reserved',r]][i%3];
    const roots=[...pool.keys()].filter(k=>pool.has(k+12));
    const refs=[],meta=[],x=new Float32Array(44100*5);
    const order=[0,0,0,0,.25,.45,.7,1];
    for(let j=7;j>0;j--){
      const p=Math.floor(random()*(j+1));
      [order[p],order[j]]=[order[j],order[p]];
    }
    let t=.18;
    const tune=range(.996,1.004),echo=range(-.25,.25),delay=Math.floor(range(140,1920));
    for(const gain of order){
      const low=pick(roots),high=low+12,keys=gain?[low,high]:[low];
      const db=pick([0,0,6,9,12,15,18]),vol=range(.46,.91);
      const hz=440*2**((high-69)/12)*range(.99,1.01);
      for(const key of keys){
        const base=pick(pool.get(key));
        const y=db&&key===low?boostPartial(base,hz,db):base;
        const n=Math.min(y.length-230,Math.round(44100*range(.16,.57)));
        const pos=Math.round((t+(key===low?0:range(-.008,.017)))*44100)-1984;
        for(let j=0;j<n;j++){
          const f=j*tune,k=Math.floor(f);
          x[pos+j]+=vol*(key===low?1:gain)*(y[k]*(k+1-f)+y[k+1]*(f-k))*Math.min(1,(n-j)/1450);
        }
      }
      refs.push({t,keys});meta.push({low,high,gain,db});
      t+=range(.24,.53);
    }
    for(let j=x.length-1;j>=delay;j--)x[j]=Math.min(.98,Math.max(-.98,x[j]+echo*x[j-delay]));
    assert.ok(x.every(Number.isFinite));
    yield {i,source,x:x.subarray(0,Math.ceil((t+.52)*44100)),refs,meta};
  }
}
function run(dir,id,stage){
  const fresh=stage==='fresh';
  const m=config(id),rows=['scene,source,time,low,high,upperGain,boost,at,heard,exact,extraUpper,correctUpper,both,missed,extra'];
  const result={references:0,exact:0,extraUpper:0,correctUpper:0,both:0,missed:0,extra:0};
  for(const {i,source,x,refs,meta} of octaves(dir,fresh)){
    const s=score(replay(m,x),refs);
    for(const [j,r] of s.rows.entries()){
      const {low,high,gain,db}=meta[j],a=r.hit?.notes||[];
      const fp=+(!gain&&a.includes(high)),tp=+(!!gain&&a.includes(high)),both=+(!!tp&&a.includes(low));
      const missed=r.keys.filter(k=>!a.includes(k)).length,extra=a.filter(k=>!r.keys.includes(k)).length;
      rows.push([i,source,r.t,low,high,gain,db,r.hit?.start,a.join('+'),+r.exact,fp,tp,both,missed,extra].join(','));
      result.references++;result.exact+=+r.exact;result.extraUpper+=fp;result.correctUpper+=tp;
      result.both+=both;result.missed+=missed;result.extra+=extra;
    }
    for(const hit of s.extras){
      rows.push([i,source,'','','','','',hit.start,hit.notes.join('+'),0,0,0,0,0,hit.notes.length].join(','));
      result.extra+=hit.notes.length;
    }
  }
  console.log(id,JSON.stringify(result));
  fs.writeFileSync(path.join(dir,id+(fresh?'-fresh.csv':'-octaves.csv')),rows.join('\n')+'\n');
}
if(require.main===module)run(...process.argv.slice(2));
