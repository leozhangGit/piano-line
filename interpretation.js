'use strict';
// Offline interpretation. One beat has 12 units so a sixteenth (3) and
// an eighth-note triplet (4) are both exact. Keep the live take untouched.
function groupedAttacks(events,beat){
  const groups=[];
  for(const e of events){
    const last=groups.at(-1);
    const join=last&&e.start-last.start<=Math.min(.055,beat*.115)&&
      e.notes.every(n=>!last.notes.includes(n));
    const g=join?last:{start:e.start,notes:[],ends:{},db:e.db};
    g.db=Math.max(g.db,e.db);
    for(const n of e.notes){
      g.notes.push(n);
      g.ends[n]=e.ends?.[n]??e.end;
    }
    if(!join)groups.push(g);
  }
  return groups;
}

// Bounded dynamic programming over beat position and local tempo. The
// tempo can drift gradually. Isolated early/late attacks should cost less
// than writing a syncopation followed immediately by its inverse.
function inferPulse(groups,beat,beats){
  const bar=12*beats;
  let paths=[{at:0,pace:beat,loss:0,span:0}];
  for(let i=1;i<groups.length;i++){
    const gap=groups[i].start-groups[i-1].start;
    const best=new Map();
    for(const prev of paths){
      const units=gap*12/prev.pace;
      const phase=prev.at%12;
      const choices=[];
      if(phase===4)choices.push(4);
      else if(phase===8){
        // The final triplet may be followed by an ordinary rest.
        choices.push(4);
        const rest=Math.max(0,Math.round((units-4)/3)*3);
        for(let n=Math.max(3,rest-3);n<=rest+3;n+=3)choices.push(4+n);
      }else{
        const nearest=Math.max(3,Math.round(units/3)*3);
        for(let n=Math.max(3,nearest-6);n<=nearest+6;n+=3)choices.push(n);
        // A triplet needs three attacks, with the last one allowed to
        // finish the phrase. No isolated triplet fragments.
        if(!phase&&i+1<groups.length&&units<6)choices.push(4);
      }
      for(const span of choices){
        const at=prev.at+span;
        const error=(units-span)/(.65+.085*Math.min(24,span));
        const complexity=span===4?.16:span%12===0?0:span%6===0?.19:.53;
        const offset=at%12;
        const offbeat=offset===0||span===4?0:offset===6?.08:.28;
        const measured=gap*12/span;
        const pace=Math.max(beat*.72,Math.min(beat*1.36,
          prev.pace+Math.min(1,span/12)*.55*(measured-prev.pace)));
        const loss=prev.loss+Math.min(16,error*error)+complexity+offbeat+
          .42*Math.abs(Math.log(pace/beat))+(prev.span&&prev.span!==span?.24:0);
        const key=(at%bar)*100+Math.round(pace/beat*16);
        if(loss>=(best.get(key)?.loss??Infinity))continue;
        best.set(key,{prev,at,pace,loss,span});
      }
    }
    paths=[...best.values()].sort((a,b)=>a.loss-b.loss).slice(0,20);
  }
  let path=paths[0];
  for(let i=groups.length-1;i>=0;i--){
    const g=groups[i];
    g.at=path.at;
    g.pace=path.pace;
    if(path.span===4){
      groups[i-1].triplet=true;
      if(g.at%12)g.triplet=true;
    }
    path=path.prev;
  }
}

// Acoustic tails often overlap the next melody note. Preserve independent
// held voices and bass notes. Only shorten a tail when a same-hand pattern
// provides evidence, and never manufacture another strike.
function interpretedKeys(groups,split){
  const keys=[],nextKey=new Map(),nextHand=[null,null];
  for(let i=groups.length-1;i>=0;i--){
    const g=groups[i],next=groups[i+1];
    for(const n of g.notes){
      const hand=+(n<split),after=nextHand[hand];
      const length=Math.max(0,g.ends[n]-g.start);
      let units=Math.max(3,Math.round(length*4/g.pace)*3);
      let short=false,connected=false;
      if(after){
        const gap=after.start-g.start,span=after.at-g.at;
        const ratio=length/gap;
        short=ratio<.49&&span<=12&&g.notes.length===1&&!g.triplet;
        connected=ratio>=.98&&ratio<=1.08&&span<=12&&!g.triplet&&
          g.notes.length===1&&after.notes.length===1&&n!==after.notes[0];
        if(short||ratio>=.70&&ratio<=1.28)units=span;
        // Many overlapping notes in the same hand suggest pedal resonance.
        if(g.notes.length===1&&next===after&&groups[i+2]?.notes.some(k=>(k<split)===(n<split))&&
            g.ends[n]>groups[i+2].start+.055)units=span;
      }
      if(g.triplet){
        // A bass key struck with the first note may span the whole run.
        // Preserve a long independent voice on the ordinary beat grid.
        const sustain=length>.58*g.pace&&(!after||after.at-g.at>=12);
        units=sustain?Math.max(4,3*Math.round((g.at+units)/3)-g.at):4;
      }else if(!after&&i>0&&length/g.pace<1.23){
        const prior=g.at-groups[i-1].at;
        if([3,6,12].includes(prior)&&Math.abs(units-prior)<=3)units=prior;
      }
      const end=Math.min(g.at+units,nextKey.get(n)??Infinity);
      keys.push({n,start:g.at,end,hand,g,short,connected});
      nextKey.set(n,g.at);
    }
    for(const n of g.notes)nextHand[+(n<split)]=g;
  }
  return keys.sort((a,b)=>a.start-b.start||a.n-b.n);
}

function interpretedBars(events,bpm,beats,split){
  const groups=groupedAttacks(events,60/bpm);
  if(!groups.length)return [];
  inferPulse(groups,60/bpm,beats);
  const keys=interpretedKeys(groups,split),bar=beats*12;
  const triplets=new Set(groups.filter(g=>g.triplet).map(g=>Math.floor(g.at/12)));
  // Snap releases within an inferred triplet to its own subdivision.
  for(const key of keys){
    const beat=Math.floor(key.end/12);
    if(triplets.has(beat))key.end=Math.max(key.start+1,beat*12+4*Math.round((key.end%12)/4));
  }
  const groupsByHand=new Set();
  for(const k of keys)for(const time of [k.start,k.end]){
    if(time%12&&triplets.has(Math.floor(time/12)))groupsByHand.add(Math.floor(time/12)*2+k.hand);
  }
  const duration=keys.reduce((t,k)=>Math.max(t,k.end),0);
  const bars=Array.from({length:Math.ceil(duration/bar)},()=>({hands:[[],[]]}));
  let index=0;
  const active=new Map();
  for(let t=0;t<duration;){
    for(const [n,k] of active)if(k.end<=t)active.delete(n);
    while(keys[index]?.start===t){
      const k=keys[index++];
      active.set(k.n,k);
    }
    const held=[...active.values()].sort((a,b)=>a.n-b.n);
    const tuple=triplets.has(Math.floor(t/12));
    let until=Math.min(duration,t+bar-t%bar,keys[index]?.start??Infinity);
    for(const k of held)until=Math.min(until,k.end);
    if(tuple)until=Math.min(until,t+4);
    const hands=bars[Math.floor(t/bar)].hands;
    for(const hand of [0,1]){
      const part=hands[hand],here=held.filter(k=>k.hand===hand);
      const fresh=here.filter(k=>k.start===t);
      const prev=part.at(-1);
      const pitches=here.map(k=>k.n);
      const last=prev?.event?.notes||[];
      const inTuple=tuple&&groupsByHand.has(Math.floor(t/12)*2+hand);
      const merge=prev&&!inTuple&&!prev.triplet&&!fresh.length&&last.length===pitches.length&&
        pitches.every((n,i)=>n===last[i]);
      if(merge){prev.units+=until-t;continue}
      const g=(fresh[0]||here[0])?.g;
      const event=g?{notes:pitches,continued:here.filter(k=>k.start<t).map(k=>k.n),
        short:fresh.length===1&&here.length===1&&fresh[0].short,mark:dynamic(g.db),
        connected:fresh.length===1&&here.length===1&&fresh[0].connected,
        harmony:held.map(k=>k.n)}:null;
      part.push({event,tied:!!event&&!fresh.length,units:until-t,
        triplet:inTuple?1+t%12/4:0});
    }
    if(!(until>t))throw Error('Invalid beat order');
    t=until;
  }
  for(const measure of bars)for(const [hand,items] of measure.hands.entries()){
    const out=[];
    let at=0;
    for(const item of items){
      let left=item.units;
      if(item.triplet&&left!==4)throw Error('Incomplete triplet');
      while(left>0){
        const size=item.triplet?4/3:[16,12,8,6,4,3,2,1].find(s=>s*3<=left);
        if(!size)throw Error('Unrepresentable rhythmic subdivision');
        let {event,tied}=item;
        if(left!==item.units&&event){event={...event,short:false,continued:event.notes};tied=true}
        out.push({event,tied,size,at,triplet:item.triplet});
        left-=size*3;
        at+=size*3;
      }
    }
    for(const [i,item] of out.entries()){
      const sameBeat=other=>item.size<=2&&other?.size<=2&&item.event&&other.event&&
        Math.floor(other.at/12)===Math.floor(item.at/12);
      const before=sameBeat(out[i-1]),after=sameBeat(out[i+1]);
      if(before||after)item.beam=before?(after?'continue':'end'):'begin';
    }
    measure.hands[hand]=out;
  }
  return bars;
}
if(typeof module!=='undefined')module.exports={groupedAttacks,inferPulse,interpretedBars};
