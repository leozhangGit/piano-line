'use strict';
// Time attacks independently of the recognized pitches. The scheduled
// reference for each sample is its 8% amplitude crossing (20 ms of lead-in).
const fs=require('node:fs'),path=require('node:path');
const create=require('../../recognizer'),base=require('../../models/general-1'),motion=require('../../models/general-2');
const {chordTestKeys,memoryExercise}=require('../../piano-test');
const {ScoreFollower}=require('../../follower');
const rate=44100;
const clips=new Map([...new Set([...chordTestKeys,72])].map(n=>{
  const b=fs.readFileSync(path.resolve(__dirname,'../../samples',n+'.wav')),off=b.indexOf('data')+8;
  return [n,Float32Array.from(new Int16Array(b.buffer,b.byteOffset+off,b.readUInt32LE(off-4)/2),v=>v/32768)];
}));
function detect(x,model){
  const d=create(model),hits=[];
  d.practice=true;
  const send=e=>{if(e.note&&e.start<x.length/rate)hits.push(e)};
  for(let i=0;i<x.length;i+=128)d.feed(x.subarray(i,i+128),rate,send);
  d.finish(send);
  return hits;
}
function report(title,runs){
  const errors=[],delays=[],intervals=[];
  let total=0,extras=0,exact=0,within=0;
  for(const {targets,hits} of runs){
    const used=new Set();
    let last;
    for(const {start,notes} of targets){
      total++;
      const hit=hits.find(h=>!used.has(h)&&Math.abs(h.start-start)<=.10);
      if(!hit){last=undefined;continue}
      used.add(hit);
      const offset=hit.start-start;
      errors.push(Math.abs(offset));
      if(Math.abs(offset)<=.05)within++;
      if(last!==undefined)intervals.push(Math.abs(offset-last));
      last=offset;
      if(notes?.length===hit.notes.length&&notes.every(n=>hit.notes.includes(n)))exact++;
      delays.push(hit.at-hit.start);
    }
    extras+=hits.length-used.size;
  }
  function ms(values){
    values.sort((a,b)=>a-b);
    return [.50,.95,1].map(p=>Math.round(10000*values[Math.ceil(p*values.length)-1])/10).join('/');
  }
  console.log(title,{total,matched:errors.length,within50ms:within,extras,exact,
    absMs:ms(errors),gapErrorMs:ms(intervals),confirmationMs:ms(delays)});
}
function feedback(runs,mode){
  let flagged=0,expected=0,reversed=0,unplanned=0,untested=0;
  for(const {targets,hits} of runs){
    const attacks=targets.map(({notes},tick)=>({notes,start:tick*.385,tick}));
    const m=new ScoreFollower({attacks},mode);
    let clock=0;
    for(const hit of hits){
      while(clock<hit.at){m.expire(clock-.4);clock+=.035}
      m.observe(hit);
    }
    m.expire(4);m.close();
    for(const [i,t] of targets.entries()){
      const difference=t.start-targets[0].start-attacks[i].start;
      const label=m.results[i]?.timing;
      if(Math.abs(difference)<.001){
        if(label)unplanned++;
      }else{
        expected++;
        if(!hits.some(h=>Math.abs(h.start-t.start)<.10))untested++;
        if(label===(difference>0?'late':'early'))flagged++;
        else if(label)reversed++;
      }
    }
  }
  console.log(mode,{flagged,expected,reversed,unplanned,untested});
}
const chords=[[48,64,67],[45,60,64],[43,59,62,65],[50,65,69],[53,60,69],[45,60,64,67],[47,62,65],[43,50,58,64,73]];
const melody=[60,62,64,65,67,69,71,72].map(n=>[n]);
for(const [id,model] of [[1,base],[2,{...base,motion}]]){
  for(const [name,keys,length] of [['single',melody,.16],['chord',chords,.18],['ringing',chords,.92]]){
    const runs=[];
    for(let r=0;r<8;r++){
      const seq=[],targets=[];
      for(let i=0;i<6;i++){
        const notes=keys[(r+i)%keys.length];
        const start=.22+i*.385+[0,0,.10,0,-.10,0][i];
        targets.push({start:start+.020,notes});
        for(const n of notes)seq.push([n,start,length,(i%3===1?.5:1)/Math.sqrt(notes.length)]);
      }
      runs.push({targets,hits:detect(memoryExercise(clips,seq,rate),model)});
    }
    report(id+' '+name,runs);
    for(const mode of ['fixed','adaptive'])feedback(runs,mode);
  }
  if(process.argv[2]){
    // Optional Yamaha D1/D3/D4 comparison against independently extracted
    // acoustic peaks (10 ms grid). These are estimates, not MIDI key times.
    const folder=process.argv[2],b=fs.readFileSync(path.join(folder,'D.raw'));
    const x=Float32Array.from(new Int16Array(b.buffer,b.byteOffset,b.length/2),v=>v/32768);
    const hits=detect(x,model);
    const refs=fs.readFileSync(path.join(folder,'strikes.csv'),'utf8').trim().split(/\r?\n/).slice(1).map(l=>{
      const [group,pedal,n,t]=l.split(',');
      return {group,pedal,start:+t,notes:[{C4:60,E4:64,G4:67,C5:72}[n]]};
    });
    const runs=[...new Set(refs.map(r=>r.group))].map(group=>{
      const targets=refs.filter(r=>r.group===group);
      return {targets,hits:hits.filter(h=>h.start>=targets[0].start-.2&&h.start<targets.at(-1).start+.55)};
    });
    for(const pedal of ['True','False'])report(id+' U1 pedal '+pedal,runs.filter(r=>r.targets[0].pedal===pedal));
    console.log('Total U1 strikes including gaps',hits.length);
  }
}
