'use strict';
// Prefer a pulse supported by successive attacks. Octave-equivalent tempi
// are ambiguous, so the tempo field can override this estimate.
function estimateTempo(events){
  const gaps=events.slice(-13).map((e,i,a)=>i?e.start-a[i-1].start:0).filter(v=>v>=.18&&v<=2.1);
  if(gaps.length<3)return null;
  let best, cost=Infinity;
  for(let bpm=55;bpm<=180;bpm++){
    let loss=0;
    for(const gap of gaps){
      const beats=gap*bpm/60;
      loss+=Math.min(...[.5,1,1.5,2,3,4].map(n=>Math.min(.3,Math.abs(beats-n)/n)+(n===1?0:.055)));
    }
    if(loss<cost){cost=loss;best=bpm}
  }
  return cost/gaps.length<.16?best:null;
}
function dynamic(db){
  return db < -40?'pp':db < -34?'p':db < -28?'mp':db < -22?'mf':db < -15?'f':'ff';
}
function pinAttack(events,bpm){
  const e=events.at(-1), prev=events.at(-2);
  e.tempo=bpm;
  e.tick=prev ? prev.tick+Math.max(1,Math.round((e.start-prev.start)*prev.tempo/15)) : 0;
}
// Shared by the live microphone and offline lab. Release messages identify
// the original strike, so a late ending cannot cut off a repeated pitch.
class TrackedTake{
  constructor(events){
    this.events=events;
    this.open=new Map();
  }
  setEnd(event,n,end){
    event.ends[n]=Math.max(event.start,end);
    event.end=Math.max(...Object.values(event.ends));
  }
  receive(e){
    for(const {note,start,end} of e.releases){
      const event=this.open.get(note);
      if(event?.start!==start)continue;
      this.setEnd(event,note,end);
      this.open.delete(note);
    }
    if(!e.note)return;
    const event={notes:e.notes,note:e.note,start:e.start,at:e.at,db:e.db,peak:e.db,
      ends:{},end:e.at};
    for(const n of e.notes){
      const previous=this.open.get(n);
      if(previous)this.setEnd(previous,n,e.start);
      event.ends[n]=e.at;
      this.open.set(n,event);
    }
    this.events.push(event);
    return event;
  }
  extend(t){
    for(const [n,event] of this.open)this.setEnd(event,n,Math.min(this.limit??Infinity,Math.max(event.at,t)));
  }
  finish(duration){
    for(const [n,event] of this.open)this.setEnd(event,n,duration);
    this.open.clear();
    while(this.events.length&&this.events.at(-1).start>=duration)this.events.pop();
    for(const e of this.events)for(const n of e.notes)this.setEnd(e,n,Math.min(duration,e.ends[n]));
  }
}
// A recorded attack owns one end time per pitch. Slice the score at each
// attack, release and bar boundary. Only continuing pitches receive ties.
function trackedBars(events,attacks,bpm,bar){
  const changes=new Map(),bars=[];
  function change(t){
    if(!changes.has(t))changes.set(t,{on:[],off:[]});
    return changes.get(t);
  }
  events.forEach((e,i)=>{
    const start=attacks[i];
    for(const n of e.notes){
      const end=e.ends[n]??e.end;
      const ticks=Math.max(1,Math.round((end-e.start)*(e.tempo??bpm)/15));
      const voice={n,e};
      change(start).on.push(voice);
      change(start+ticks).off.push(voice);
    }
  });
  const active=new Map(),times=[...changes.keys()].sort((a,b)=>a-b);
  for(let i=0;i<times.length-1;i++){
    const start=times[i],end=times[i+1],{on,off}=changes.get(start);
    for(const v of off)if(active.get(v.n)===v)active.delete(v.n);
    for(const v of on)active.set(v.n,v);
    const notes=[...active.keys()].sort((a,b)=>a-b);
    const source=on[0]?.e||active.values().next().value?.e;
    let tick=start;
    while(tick<end){
      const limit=Math.min(bar-tick%bar,end-tick);
      const size=[16,12,8,6,4,3,2,1].find(n=>n<=limit);
      const struck=tick===start?on.map(v=>v.n):[];
      const continued=notes.filter(n=>!struck.includes(n));
      const event=source?{notes,continued,struck,db:source.db,mark:dynamic(source.db)}:null;
      (bars[Math.floor(tick/bar)]??=[]).push({size,event,tied:!!event&&!struck.length});
      tick+=size;
    }
  }
  return bars;
}
function strikeAccent(attack,previous){
  return !!previous&&attack-previous.db>7;
}
function quantize(events,bpm,beats){
  if(!events.length)return [];
  const scale=bpm/15, bar=4*beats, origin=events[0].start;
  const attacks=events.map(e=>e.tick??Math.round((e.start-origin)*scale));
  for(let i=1;i<attacks.length;i++)attacks[i]=Math.max(attacks[i],attacks[i-1]+1);
  if(events[0].ends)return trackedBars(events,attacks,bpm,bar);
  const bars=[];
  function add(start,end,event){
    let tick=start;
    while(tick<end){
      const i=Math.floor(tick/bar), room=bar-tick%bar;
      const size=[16,12,8,6,4,3,2,1].find(n=>n<=room&&n<=end-tick);
      (bars[i]??=[]).push({size,event,tied:!!event&&tick!==start});
      tick+=size;
    }
  }
  events.forEach((e,i)=>{
    const next=events[i+1], start=attacks[i], nextStart=attacks[i+1];
    const length=(e.end-e.start)*(e.tempo??bpm)/15;
    const space=nextStart-start;
    const short=next && space<=4 && length<space*.56;
    const connected=next && next.start-e.end<.085 && !short;
    let end=start+Math.max(1,Math.round(length));
    if(next)end=short||connected?nextStart:Math.min(end,nextStart);
    const accent=strikeAccent(e.peak??e.db,events[i-1]);
    add(start,end,{...e,short,connected,accent,mark:dynamic(e.db)});
    if(next && end<nextStart)add(end,nextStart,null);
  });
  return bars;
}

// The same sixteenth-note clock drives both engraving and playback.
// Join tied fragments before scheduling audio so there is only one attack.
function performancePlan(bars,bpm){
  const seconds=15/bpm;
  let tick=0;
  const attacks=[];
  const sounding=new Map();
  for(const bar of bars)for(const {size,event,tied} of bar){
    if(event){
      if(event.continued){
        for(const n of event.notes){
          let voice=sounding.get(n);
          if(!event.continued.includes(n)||!voice){
            voice={notes:[n],db:event.db,start:tick*seconds,voices:event.struck.length};
            sounding.set(n,voice);
            attacks.push(voice);
          }
          voice.end=(tick+size)*seconds;
        }
      }else if(tied && attacks.length)attacks.at(-1).end=(tick+size)*seconds;
      else attacks.push({notes:event.notes,db:event.db,accent:event.accent,short:event.short,
        start:tick*seconds,end:(tick+size)*seconds});
    }
    tick+=size;
  }
  for(const e of attacks)if(e.short)e.end=e.start+(e.end-e.start)*.45;
  return {seconds,attacks,duration:tick*seconds};
}

// Recording retains performed timing. Scale all voices from the original tempo,
// independent of changes to the engraving grid during live tempo detection.
function trackedPlan(events,bpm){
  const origin=events[0].start,scale=(events[0].takeBpm||bpm)/bpm;
  const attacks=[];
  let duration=0;
  for(const e of events){
    for(const n of e.notes){
      const end=(e.ends[n]-origin)*scale;
      duration=Math.max(duration,end);
      attacks.push({notes:[n],voices:e.notes.length,db:e.db,tick:e.tick,
        start:(e.start-origin)*scale,end});
    }
  }
  function tickAt(time){
    const t=time/scale+origin;
    const i=Math.max(0,events.findLastIndex(e=>e.start<=t));
    const a=events[i],b=events[i+1];
    const rate=b?(b.tick-a.tick)/(b.start-a.start):a.tempo/15;
    return a.tick+(t-a.start)*rate;
  }
  return {attacks,duration,tickAt,seconds:15/bpm};
}
if(typeof module!=='undefined')module.exports={TrackedTake,estimateTempo,quantize,pinAttack,performancePlan,trackedPlan};
