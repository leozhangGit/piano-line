// Development data only. Continuous recording tests plus deterministic U1
// timing and independent release exercises. Never enumerate private takes.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {take}=require('./benchmark_v22.cjs'),{config,mix}=require('./benchmark_v4.cjs');
const {singleKeyDetector}=require('../piano-v2');
const rate=44100,frames=s=>Math.round(s*rate);
function run(audio,model){
  const hits=[],d=singleKeyDetector(model),open=new Map();
  function send(e){
    function close(note,end){
      const event=open.get(note);
      if(event)event.ends[note]=end;
      open.delete(note);
    }
    if(e.releases){
      for(const r of e.releases)close(r.note,r.end);
    }else for(const n of open.keys())close(n,e.note?e.start:e.end);
    if(e.note){
      const hit={notes:e.notes,start:e.start,at:e.at,ends:{}};
      hits.push(hit);
      for(const n of e.notes)open.set(n,hit);
    }
  }
  for(let i=0;i<audio.length;i+=128)d.feed(audio.subarray(i,i+128),rate,send);
  if(d.finish)d.finish(send);
  else d.feed(new Float32Array(frames(.3)),rate,send);
  return hits;
}
function score(hits,refs,tolerance=.07){
  const extras=hits.slice();
  const rows=refs.map(({t,keys,ends})=>{
    let best=-1,dist=tolerance+1e-9;
    extras.forEach((e,i)=>{const v=Math.abs(e.start-t);if(v<dist){best=i;dist=v}});
    const h=best===-1?null:extras.splice(best,1)[0];
    return {t,keys,ends,hit:h,exact:h?.notes.join()===keys.join()};
  });
  return {total:rows.length,exact:rows.filter(r=>r.exact).length,extra:extras.length,rows,extras};
}
function render(bank,sequence,seconds){
  const x=new Float32Array(frames(seconds)),refs=[];
  for(const [k,t,d,gain=1] of sequence){
    const clip=bank[k-21],offset=frames(t-.045);
    const stop=frames(d+.045);
    for(let i=0;i<Math.min(stop,clip.length);i++)x[offset+i]+=clip[i]*gain*Math.min(1,(stop-i)/frames(.04));
    if(refs.at(-1)?.t!==t)refs.push({t,keys:[],ends:{}});
    refs.at(-1).keys.push(k);
    refs.at(-1).ends[k]=t+d;
  }
  let peak=0;
  for(const a of x)peak=Math.max(peak,Math.abs(a));
  if(peak>.95)for(let j=0;j<x.length;j++)x[j]*=.95/peak;
  return {x,refs};
}
function source(root,key,file){
  const b=fs.readFileSync(path.join(root,file+'.raw'));
  const x=Float32Array.from(new Int16Array(b.buffer,b.byteOffset,b.length/2),v=>v/32768);
  const csv=fs.readFileSync(path.join(root,key==='D'?'groups/strikes.csv':file+'.csv'),'utf8').trim().split(/\r?\n/);
  const header=csv.shift().split(',');
  const refs=csv.map(line=>{
    const a=Object.fromEntries(line.split(',').map((v,i)=>[header[i],v]));
    const s=a.Note||a['Audio estimate'];
    const n=+a.MIDI||12*(1+Number(s.at(-1)))+'C C# D D# E F F# G G# A A# B'.split(' ').indexOf(s.slice(0,-1));
    return {keys:[n],t:+(a.Start||a['Audio onset s']||a['Onset seconds'])};
  });
  return {x,refs};
}
function check(root,id,parts){
  const m=config(id),data={};
  const bank=take(path.join(root,'u1-recording/keys')).map(c=>mix([c],[1],[0]));
  if(parts.includes('takes')){
    data.takes={};
    for(const [name,file] of Object.entries({A:'decay/A',B:'dynamics/B',C:'repeats/C',D:'groups/D',D2:'pedal/D',F1:'f1/F1',F2:'f2/F2'})){
      const {x,refs}=source(root,name,file);
      const result=score(run(x,m),refs);
      data.takes[name]=result;
      console.log(name,result.exact,result.total,'extra',result.extra,name==='C'?'fast '+result.rows.slice(-19).filter(r=>r.exact).length:'');
    }
  }
  if(parts.includes('speed')){
    data.speed=[];
    const patterns=[[60],[60,64,67,72],[60,62,64,65,67,69,71,72,71,69,67,65,64,62]];
    for(const bpm of [60,80,90,96,120,144]){
      const totals=[];
      for(const pattern of patterns){
        let exact=0,extra=0;
        for(const shift of parts.includes('quick')?[0]:[0,128,256,384]){
          const {x,refs}=render(bank,Array.from({length:32},(_,i)=>[pattern[i%pattern.length],.445+shift/rate+i*15/bpm,.255]),1.2+32*15/bpm);
          const result=score(run(x,m),refs,.05);
          data.speed.push({bpm,pattern,shift,total:32,exact:result.exact,extra:result.extra});
          exact+=result.exact;extra+=result.extra;
        }
        totals.push([exact,extra]);
      }
      console.log(bpm,totals);
    }
  }
  if(parts.includes('release')){
    data.release=[];
    // Known audio endings, including staggered releases within one attack,
    // separated strikes over a sustained bass and a repeated melody tone.
    for(const [a,b] of [[36,64],[43,69],[48,67],[51,72],[53,66],[55,62],[60,64],[61,70],[64,71],[45,57],[48,60],[60,72]]){
      for(const seq of [
        [[a,.3,.82],[b,.3,.36]],
        [[a,.3,.36],[b,.3,.82]],
        [[a,.3,.88],[b,.58,.27],[b+2,.86,.21]],
        [[a,.3,.87],[b,.5,.19],[b,.7,.18],[b,.9,.20]]
      ]){
        const {x,refs}=render(bank,seq,1.65);
        data.release.push(score(run(x,m),refs));
      }
    }
    console.log('release exercises',releaseScore(data.release));
  }
  return data;
}
function releaseScore(trials){
  const rows=trials.flatMap(s=>s.rows);
  const keys=rows.flatMap(r=>r.keys.map(k=>Math.abs(r.hit?.ends[k]-r.ends[k])));
  return {total:rows.length,exact:rows.filter(r=>r.exact).length,extras:trials.reduce((v,r)=>v+r.extra,0),notes:keys.length,endsWithin100ms:keys.filter(x=>x<=.1).length};
}
if(require.main===module){
  const [, ,root,id,out,...parts]=process.argv;
  fs.writeFileSync(out,JSON.stringify(check(root,id,parts.length?parts:['takes','release','speed']),null,2));
}
module.exports={score,run,render,source,releaseScore};
