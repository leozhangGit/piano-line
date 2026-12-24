'use strict';
// Compare independent detector output with the score only after recognition.
// A written pitch can explain a weak signal, but can never create a hit.
function relatedPitch(a,b){
  return [12,19,24,28,31,36,38,40,43,48].includes(Math.abs(a-b));
}
function pitchEvidence(target,hit){
  const {notes:heard,evidence:e}=hit;
  const expected=target.notes;
  const level=n=>e?.strength?.[n-21]||0;
  const disputed=n=>e?.disputed?.includes(n)||hit.removed?.includes(n);
  const present=expected.filter(n=>heard.includes(n));
  const missing=expected.filter(n=>!heard.includes(n));
  const extra=heard.filter(n=>!expected.includes(n));
  const supported=present.filter(n=>!disputed(n)&&(!e||level(n)>=2||
    e.verified.includes(n)||e.guide===n));
  const possible=missing.filter(n=>level(n)>=2||disputed(n));
  const strong=n=>!!e&&!disputed(n)&&!hit.added?.includes(n)&&
    (level(n)>=2&&e.verified.includes(n)||level(n)===3&&e.guide===n);
  // A related partial, a ringing string, a disputed note or a weak expected
  // note is insufficient evidence of a mistake. Never infer one from silence.
  const clearExtras=extra.filter(n=>strong(n)&&
    ![...expected,...heard,...(hit.sounding||[])].some(k=>relatedPitch(n,k)));
  const clear=extra.length===1&&clearExtras.length===1&&!possible.length&&
    missing.length<=1&&missing.every(n=>!level(n)&&!hit.sounding?.includes(n))&&
    supported.length===present.length&&expected.length<=5;
  // Matching a surrounding note needs less evidence than contradicting
  // the score. Require agreement with either the guide or chord verifier.
  const anchor=supported.some(n=>level(n)>=2&&(e.guide===n||e.verified.includes(n)));
  return {present,supported,missing,extra,possible,clear,anchor,measured:!!e};
}

// Work in seconds on the original playback timeline, including written tempo
// changes. A single clock maps that timeline to microphone onset times.
function followTargets(plan,hand=0,split=60){
  const targets=[];
  for(const a of plan.attacks){
    const pitches=a.notes.filter(n=>!hand||hand===(a.staff??(n>=split?1:2)));
    if(!pitches.length)continue;
    const tick=a.tick??Math.round(a.start/plan.seconds);
    let target=targets.at(-1);
    if(!target||Math.abs(target.tick-tick)>1e-6){
      target={tick,start:a.start,notes:[]};
      targets.push(target);
    }
    for(const n of pitches)if(!target.notes.includes(n))target.notes.push(n);
  }
  return targets;
}
function agrees(target,hit){
  if(!target)return false;
  const a=pitchEvidence(target,hit);
  return a.present.length>0&&a.present.length*2>=target.notes.length&&
    (a.present.length>a.extra.length||!a.extra.length);
}
// Following an expected note can use weaker evidence than leaving the
// current passage. One tone of a two-note chord cannot justify a jump.
function supportsJump(target,hit){
  if(!target||hit.evidence?.attack===false)return false;
  const a=pitchEvidence(target,hit);
  return !a.extra.length&&a.supported.length*3>=target.notes.length*2;
}
function exactJump(target,hit){
  return hit.notes.length===target.notes.length&&supportsJump(target,hit);
}
function combineHits(a,b){
  const notes=[...new Set([...a.notes,...b.notes])];
  const hit={notes,start:a.start,sounding:b.sounding};
  if(a.evidence&&b.evidence){
    const x=a.evidence,y=b.evidence;
    // Time a staggered chord from the first attack only.
    hit.evidence={attack:x.attack,guide:x.guide,strength:x.strength.map((v,i)=>Math.max(v,y.strength[i])),
      verified:[...x.verified,...y.verified],disputed:[...x.disputed,...y.disputed]};
  }
  return hit;
}
class ScoreFollower{
  constructor(plan,mode='adaptive',startTick=0,hand=0,split=60){
    this.hand=hand;
    this.wait=mode==='wait';
    this.targets=followTargets(plan,hand,split).filter(t=>t.tick>=startTick-1e-6);
    this.adaptive=mode===true||mode==='adaptive';
    this.index=0;
    this.anchor=null;
    this.speed=this.base=1;
    this.results=[];
    this.revision=0;
    this.streak=0;
    this.resetPulse();
  }
  get next(){return this.targets[this.index]}
  due(target){
    return this.anchor.time+(target.start-this.anchor.start)/this.speed;
  }
  // Allow for a possible pause while waiting for the next onset. This
  // only shifts the cue and deadlines. Timing still uses the original due().
  guideDelay(){
    return Math.max(0,this.pendingTiming?.result.delta??0);
  }
  // Blue is a playing cue, separate from the delayed recognition results.
  // It can advance even while the worklet is verifying the previous chord.
  cueIndex(now){
    let i=this.index;
    if(!this.wait&&this.anchor){
      if(this.adaptive)now-=this.guideDelay();
      while(i+1<this.targets.length&&now>this.due(this.targets[i])+Math.min(.12,this.gap(i)*.3)){
        i++;
        // At most one unconfirmed position ahead, even in a fast run.
        if(this.adaptive)break;
      }
    }
    return i;
  }
  resetPulse(){
    this.previous=null;
    this.beats=0;
    this.probe=null;
    this.alternative=null;
    this.pendingTiming=null;
  }
  setSpeed(speed,now){
    if(this.anchor)this.anchor={start:this.anchor.start+(now-this.anchor.time)*this.speed,time:now};
    this.speed=this.base=speed;
    this.resetPulse();
    this.streak=0;
    if(this.results.length)delete this.results.at(-1).candidate;
  }
  gap(i=this.index){
    const t=this.targets[i],after=this.targets[i+1];
    return ((after?after.start-t.start:t.start-(this.targets[i-1]?.start??0))||.5)/this.speed;
  }
  unknown(){
    this.results.push({target:this.next,kind:'uncertain',heard:[],delta:0});
    this.index++;
    this.streak=0;
    this.resetPulse();
  }
  expire(now,arriving=false){
    if(this.wait||!this.next)return;
    if(this.partial&&now>this.partial.start+this.window()){
      const hit=this.partial;
      this.partial=null;
      this.align(hit);
    }
    // Only Wait can hold a note indefinitely. Keep the learned pace
    // through missing strikes. A deadline never assigns a pitch error.
    if(!this.anchor||this.partial)return;
    while(this.next){
      const before=this.index?this.gap(this.index-1):this.gap();
      // An incoming strike carries its original timestamp. The display
      // clock already gives the detector a separate verification allowance.
      // Protect short hesitations even when the next few notes are very fast.
      const minimum=arriving ? .72 : .46;
      const grace=this.adaptive?Math.min(.75,Math.max(minimum,before*.70,this.gap()*.55)):
        Math.min(.35,Math.max(.12,this.gap()*.55));
      const due=this.due(this.next);
      // Give a tentative strike time to get its corroborating neighbor.
      const deadline=this.adaptive?Math.max(due+this.guideDelay(),this.pending?.start??due):due;
      if(now<=deadline+grace)break;
      if(this.pending){
        const first=this.pending;
        this.commit(first);
        // Preserve a potential two-attack restart after the clock passes it.
        if(this.adaptive)this.probe=first;
      }else this.unknown();
    }
  }
  window(){return Math.min(.115,.42*this.gap())}
  hear(notes,start){this.observe({notes,start})}
  skip(){
    if(!this.wait||!this.next)return;
    const hit=this.partial;
    this.partial=null;
    this.results.push({target:this.next,kind:'skipped',heard:hit?.notes??[],delta:0,
      info:hit?pitchEvidence(this.next,hit):null});
    this.index++;
  }
  waitForKeys(hit){
    if(!hit.notes.some(n=>this.next.notes.includes(n)))return;
    const heard=this.partial?combineHits(this.partial,hit):{...hit};
    const info=pitchEvidence(this.next,heard);
    if(info.missing.length){
      this.partial=heard;
      this.partial.info=info;
      return;
    }
    this.partial=null;
    this.commit(heard);
  }
  observe(hit){
    this.expire(hit.start,true);
    if(!this.next)return;
    if(this.wait)return this.waitForKeys(hit);
    if(this.alternative&&this.confirmAlternative(hit))return;
    if(this.partial){
      hit=combineHits(this.partial,hit);
      this.partial=null;
    }
    // Let slightly staggered attacks complete a written chord. A pair of
    // independent attacks on consecutive beats must not be combined.
    const a=pitchEvidence(this.next,hit);
    if(a.missing.length&&a.present.length&&!a.extra.length){
      this.partial=hit;
      return;
    }
    this.align(hit);
  }
  // Compare nearby two-onset paths. Rewinding requires a matching pair,
  // never just a single stray key. Tie-break on time and proximity.
  locate(first,second){
    let best=-1,cost=Infinity,runnerUp=Infinity;
    for(let j=Math.max(0,this.index-24);j<Math.min(this.targets.length-1,this.index+32);j++){
      const t=this.targets[j],next=this.targets[j+1];
      const match=j>this.index?supportsJump:agrees;
      if(!match(t,first)||!match(next,second))continue;
      const error=Math.abs(Math.log(Math.max(.01,second.start-first.start)/this.gap(j)));
      if(j>this.index&&error>Math.log(2))continue;
      const distance=Math.abs(j-this.index);
      const loss=Math.min(1.5,error)+distance*.055+(j<this.index?.15:0);
      if(loss<cost){runnerUp=cost;cost=loss;best=j}
      else runnerUp=Math.min(runnerUp,loss);
    }
    // Two equally plausible repetitions do not identify a distant passage.
    if(best>this.index+1&&runnerUp-cost<.15)return -1;
    return best;
  }
  relocate(j,from=j){
    if(from<this.index){
      this.results.length=this.index=from;
      this.revision++;
    }
    while(this.index<j)this.unknown();
    this.streak=0;
    this.anchor=null;
    this.resetPulse();
  }
  // An exact match on the running clock is useful when two nearby
  // passages share pitches. Keep the windows disjoint in fast runs.
  beatWindow(j){
    return Math.min(.16,.4*this.gap(j),.4*this.gap(j-1));
  }
  laterMatch(hit){
    const time=hit.start-this.guideDelay();
    for(let j=this.index+1;j<this.targets.length&&j<this.index+32;j++){
      const t=this.targets[j],delta=time-this.due(t);
      if(delta<-.16)break;
      if(Math.abs(delta)<=this.beatWindow(j)&&exactJump(t,hit))return j;
    }
    return -1;
  }
  confirmAlternative(hit){
    const {first,from,j,due,window,matched}=this.alternative;
    this.alternative=null;
    // Keep the nearer reading if both pitches also fit a hesitation.
    if(matched&&agrees(this.targets[from+1],hit))return false;
    if(Math.abs(hit.start-due)>window||!exactJump(this.targets[j+1],hit))return false;
    this.relocate(j,from);
    this.commit(first);
    this.commit(hit);
    return true;
  }
  align(hit){
    const time=hit.start;
    if(this.probe){
      const first=this.probe;
      this.probe=null;
      const j=this.locate(first,hit);
      if(j>=0&&j+1!==this.index&&!agrees(this.next,hit)){
        this.relocate(j);
        this.commit(first);
      }
    }
    if(this.pending){
      const first=this.pending;
      this.pending=null;
      const j=this.adaptive?this.locate(first,hit):-1;
      if(j>=0&&j!==this.index&&!agrees(this.next,hit)){
        this.relocate(j);
        this.commit(first);
      }else if(agrees(this.next,hit)){
        // A self-correction replaces the tentative observation.
        this.streak=0;
        this.resetPulse();
      }else if(agrees(this.targets[this.index+1],hit)||!this.adaptive){
        this.commit(first);
      }else this.streak=0;
    }
    if(!this.next)return;
    const delta=this.anchor?time-this.due(this.next):0;
    const interval=this.index?(this.next.start-this.targets[this.index-1].start)/this.speed:0;
    const fits=agrees(this.next,hit);
    const last=this.results.at(-1);
    if(last?.candidate==='wrong'&&agrees(last.target,hit)&&!fits&&
        this.anchor&&delta<-.35*interval){
      // A quick retry is stronger evidence than a tentative substitution.
      this.index--;
      this.results.pop();
      this.revision++;
      this.streak=0;
      this.resetPulse();
      this.commit(hit);
      return;
    }
    if(this.anchor&&delta < -Math.max(.10,interval*.58)&&(!fits||!this.adaptive))return;
    const a=pitchEvidence(this.next,hit);
    // A strong expected partial next to a related detected octave may
    // locate this beat, but cannot earn green without an actual detection.
    if(!a.present.length&&a.possible.length&&this.anchor&&
        Math.abs(delta)<Math.min(.09,this.gap()*.24)&&
        a.possible.some(n=>hit.notes.some(k=>relatedPitch(n,k)))){
      this.commit(hit);
      return;
    }
    // A single clear, well-timed attack may skip one missed position.
    // A larger move needs a second matching strike. Save the old clock
    // prediction before a plausible late reading can adjust it.
    if(this.adaptive&&this.anchor&&delta>0){
      const j=this.laterMatch(hit);
      const matched=fits&&!a.extra.length&&!a.missing.length;
      if(j===this.index+1&&!matched){
        this.relocate(j);
        this.commit(hit);
        return;
      }
      if(j>=0&&this.targets[j+1]){
        this.alternative={first:hit,from:this.index,j,matched,
          due:this.due(this.targets[j+1])+this.guideDelay(),window:this.beatWindow(j+1)};
        if(!matched){this.pending=hit;return}
      }
    }
    // A stray key before the passage starts should not start the clock.
    if(!this.anchor&&(!this.adaptive||a.present.length))this.anchor={start:this.next.start,time};
    if(!a.present.length)this.pending=hit;
    else this.commit(hit);
  }
  commit(hit){
    const target=this.next,time=hit.start,info=pitchEvidence(target,hit);
    this.pending=null;
    const delta=!this.wait&&this.anchor?time-this.due(target):0;
    const gap=this.gap(),fits=agrees(target,hit);
    const clean=fits&&!info.missing.length&&!info.extra.length&&info.supported.length===target.notes.length;
    const result={target,heard:hit.notes,info,delta,kind:clean?'correct':'uncertain'};
    this.assess(result,clean,gap);
    this.results.push(result);
    this.index++;
    this.streak=clean?this.streak+1:0;
    if(!this.wait)this.trackBeat(result,hit,fits);
  }
  // Timing is evidence about a whole attack. Pitch marks are still decided
  // separately for every tone. Do not learn the pulse from the delivery
  // time of a detector message, or from a release or a suspected echo.
  trackBeat(result,hit,fits){
    const {target,info,delta}=result;
    const time=hit.start;
    const before=this.index>1?this.gap(this.index-2):this.gap(0);
    const after=this.gap(this.index-1);
    const spacing=Math.min(before,after);
    const tolerance=this.adaptive?Math.max(.075,Math.min(.130,.16*spacing)):
      Math.max(.060,Math.min(.105,.13*spacing));
    const attack=hit.evidence?.attack??info.anchor;
    // A partly identified chord at the expected position can supply
    // rhythm even when no individual pitch earns a green marker.
    const located=fits||info.supported.length>0||
      (this.beats>0&&info.present.length>0&&info.extra.length<=1);
    const reliable=attack&&located;
    const error=Math.abs(delta);
    const distinct=error<.49*(delta<0?before:after);
    if(!this.adaptive){
      if(this.beats&&reliable&&error>tolerance&&distinct)this.markTiming(result,delta);
      this.beats=reliable?this.beats+1:0;
      return;
    }
    // Adaptive checks an isolated displacement against the beats on
    // either side. Interpolate in written seconds, including tempo
    // changes and unequal subdivisions. A steady slowdown is not late.
    const held=this.pendingTiming,prev=this.previous;
    this.pendingTiming=null;
    if(held&&prev&&reliable){
      const fraction=(held.result.target.start-prev.start)/(target.start-prev.start);
      const local=held.time-(prev.time+fraction*(time-prev.time));
      const neighborGap=(time-prev.time)*(local<0?fraction:1-fraction);
      const late=held.result.delta;
      // A clean late note followed by the old beat or the old interval
      // is a hesitation. Preserve the measured delay and the learned BPM.
      // A sustained tempo change stretches both intervals proportionally.
      const resumed=Math.min(Math.abs(delta),Math.abs(delta-late))<Math.min(.05,.20*before);
      // In a fast run following a long interval the interpolated error
      // can be small even for a clear pause. Scale it by the written spacing.
      if(held.result.kind==='correct'&&result.kind==='correct'&&late>held.tolerance&&
          resumed&&local>.5*late*(1-fraction)){
        this.markTiming(held.result,late);
        this.revision++;
        this.anchor=this.previous={time,start:target.start};
        this.beats++;
        return;
      }else if(local*held.result.delta>0&&Math.abs(local)>held.tolerance&&Math.abs(local)<.49*neighborGap){
        this.markTiming(held.result,local);
        this.revision++;
      }
    }
    if(!located||hit.evidence&&!attack){
      this.previous=null;
      this.beats=0;
      return;
    }
    if(!held&&prev&&this.beats>=2&&reliable){
      if(this.next&&error>tolerance*.7){
        this.pendingTiming={result,time,tolerance};
        return; // Do not train the running clock on a possible outlier.
      }
      if(!this.next&&distinct&&this.beats>=3&&error>tolerance){
        this.markTiming(result,delta);
        return;
      }
    }
    // Limit the effect of microphone jitter. Larger consistent changes
    // and the opening pickup need a quicker correction than a single tick.
    let phase=1;
    if(prev&&time-prev.time>.09){
      const rate=(target.start-prev.start)/(time-prev.time);
      if(rate>this.base*.45&&rate<this.base*2.2){
        const settling=Math.abs(Math.log(rate/this.speed))>.16||!!held;
        const weight=settling ? .65 : .3;
        this.speed=(1-weight)*this.speed+weight*rate;
        if(!settling&&error<tolerance)phase=.4;
      }
    }
    this.anchor={time:time-(1-phase)*delta,start:target.start};
    this.previous={time,start:target.start};
    this.beats++;
  }
  markTiming(result,offset){
    result.kind='timing';
    result.timing=offset<0?'early':'late';
    result.offset=offset;
  }
  assess(result,clean,gap){
    const {info,delta}=result;
    const previous=this.results.at(-1);
    // Require settled alignment on both sides. The intervening beat stays
    // neutral until another independent attack confirms the score position.
    if(previous?.candidate&&clean&&info.anchor&&Math.abs(delta)<Math.min(.105,.28*gap)){
      previous.kind=previous.candidate;
      this.revision++;
    }
    if(this.streak<2||!previous?.info?.anchor||gap<.26||this.wait)return;
    const error=Math.abs(delta);
    if(info.clear&&(!this.hand||info.missing.length)&&error<Math.min(.10,.25*gap))result.candidate='wrong';
  }
  close(){
    // Retain partial chords on Stop. No speculation about an unplayed tail.
    if(this.partial&&this.next){
      const hit=this.partial;
      this.partial=null;
      if(this.wait)this.commit(hit);
      else this.align(hit);
    }
    if(this.pending&&this.next)this.commit(this.pending);
  }
}
function pitchMark(result,n){
  if(!result.info)return result.kind;
  if(result.info.supported.includes(n)){
    if(result.timing)return 'timing';
    return 'correct';
  }
  if(result.kind==='skipped'&&result.info.missing.includes(n))return 'skipped';
  return result.kind==='wrong'&&result.info.missing.includes(n)?'wrong':'uncertain';
}
if(typeof module!=='undefined')module.exports={ScoreFollower,followTargets,pitchEvidence,pitchMark};
