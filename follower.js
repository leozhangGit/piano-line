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
    return this.adaptive?Math.max(0,this.pendingTiming?.result.delta??0):0;
  }
  // Blue is a playing cue, separate from the delayed recognition results.
  // It can advance even while the worklet is verifying the previous chord.
  cueIndex(now){
    let i=this.index;
    if(this.coasting)return i;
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
    this.coasting=false;
    this.pulse=[];
    this.beats=0;
    this.probe=null;
    this.alternative=null;
    this.recovery=null;
    this.pendingTiming=null;
    this.priorBeat=null;
    this.fixedUncertain=this.results.length>0;
  }
  setSpeed(speed,now){
    this.undoCoast();
    if(this.anchor)this.anchor={start:this.anchor.start+(now-this.anchor.time)*this.speed,time:now};
    this.speed=this.base=speed;
    this.pending=null;
    this.fixedMatch=null;
    this.resetPulse();
    this.fixedUncertain=false;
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
  undoCoast(){
    if(!this.coasting)return;
    this.coasting=false;
    this.index--;
    this.results.pop();
    this.revision++;
  }
  // In Fixed the last strike helps identify the next pitch, never its
  // scheduled time. A sequence can stay intact as it drifts past the
  // midpoint between two beats. Bridge two missed detections (or a short
  // run of faster notes) without using them as evidence for timing.
  expireFixed(now,hit){
    while(this.next){
      if(this.fixedMatch&&this.index-this.fixedMatch.index>2&&
         (this.next.start-this.fixedMatch.start)/this.speed>1.5)this.fixedMatch=null;
      const late=now-this.due(this.next),after=this.gap();
      const local=late-(this.fixedMatch?.delta??0);
      if(Math.max(late,local)<=.55*after)break;
      const next=this.targets[this.index+1];
      const before=this.index?this.gap(this.index-1):after;
      // Allow a return to the original beat. For a player already ahead,
      // advance past missed attacks on the local timeline only when a
      // strike arrives. Silence alone must never run ahead of the clock.
      const ahead=local>.55*after&&(late<-.55*before||
        this.fixedMatch?.delta < -before&&hit&&!agrees(this.next,hit));
      const skip=hit&&hit.evidence?.attack!==false&&next&&
        (ahead||exactJump(next,hit)&&!agrees(this.next,hit));
      if(Math.min(late,local)<=.55*after&&!skip)break;
      // Keep the same outer window for anticipation and delay. Give
      // the detector time to identify a distinctive pitch beyond halfway.
      if(!this.pending&&!skip&&(!hit||pitchEvidence(this.next,hit).supported.length)){
        if(Math.min(late,local)<.82*after&&(!hit||!agrees(next,hit)))break;
        // A long interval can lead directly into a very short run.
        const span=this.fixedMatch?(this.next.start-this.fixedMatch.start)/this.speed:before;
        if(local<=.35*span)break;
      }
      if(this.pending)this.commit(this.pending);
      else this.unknown();
      this.fixedUncertain=true;
    }
  }
  expire(now,hit=null){
    if(this.wait||!this.next)return;
    if(this.partial&&now>this.partial.start+this.window()){
      const partial=this.partial;
      this.partial=null;
      this.align(partial);
    }
    // Only Wait can hold a note indefinitely. Keep the learned pace
    // through missing strikes. A deadline never assigns a pitch error.
    if(this.recovery){
      if(now<=this.recovery.deadline)return;
      this.recovery=null;
    }
    if(!this.anchor||this.partial)return;
    if(!this.adaptive)return this.expireFixed(now,hit);
    // While the microphone is quiet the guide can coast one position.
    // Keep that position provisional, with its original prediction intact.
    // An incoming attack and the audio clock use the same score deadlines.
    if(this.coasting&&!hit&&now<=this.coasting.until)return;
    this.undoCoast();
    while(this.next){
      const before=this.index?this.gap(this.index-1):this.gap();
      const minimum=this.pending||this.probe||before<.35 ? .72 : .46;
      const grace=Math.min(.75,Math.max(minimum,before*.70,this.gap()*.55));
      const due=this.due(this.next);
      // Give a tentative strike time to get its corroborating neighbor.
      const deadline=Math.max(due+this.guideDelay(),this.pending?.start??due);
      if(now<=deadline+grace)break;
      // A matching return within two seconds can be a hesitation. The
      // next attack will distinguish it from a skip through repeated notes.
      // A different pitch or continued silence releases the running clock.
      // A long opening beat played at half speed still needs room to land.
      const until=deadline+(this.beats>=2?2.1:Math.min(2.1,Math.max(.9,1.1*before)));
      if(this.beats&&!this.pending&&now<=until){
        if(!hit){
          if(this.targets[this.index+1]){
            this.coasting={until};
            this.results.push({target:this.next,kind:'uncertain',heard:[],delta:0});
            this.index++;
          }
          return;
        }
        if(hit.evidence?.attack!==false&&pitchEvidence(this.next,hit).supported.length)return;
      }
      if(this.pending){
        const first=this.pending;
        this.commit(first);
        // Preserve a potential two-attack restart after the clock passes it.
        this.probe=first;
      }else this.unknown();
    }
  }
  window(){return Math.min(.24,.48*this.gap())}
  completesChord(first,hit){
    // Allow a slower second hand only for a missing tone of this chord.
    // Keep a repeated pitch for the following beat when it is closer to it.
    const remaining=this.next.notes.filter(n=>!first.notes.includes(n));
    const elapsed=hit.start-first.start;
    if(hit.evidence?.attack===false||!hit.notes.some(n=>remaining.includes(n)))return false;
    if(elapsed>.115&&hit.notes.some(n=>!this.next.notes.includes(n)))return false;
    const next=this.targets[this.index+1];
    if(this.anchor&&agrees(next,hit)){
      const untilNext=this.due(next)+this.guideDelay()-hit.start;
      if(Math.abs(untilNext)<=elapsed)return false;
    }
    return true;
  }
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
    if(hit.evidence?.attack===false)return;
    // Verify each attempt independently. Keep only accepted chord tones,
    // so a disputed pitch cannot complete a chord or veto a later retry.
    const {supported}=pitchEvidence(this.next,hit);
    const previous=this.partial?.notes??[];
    const added=supported.filter(n=>!previous.includes(n));
    if(!added.length)return;
    const heard={notes:[...previous,...added],start:this.partial?.start??hit.start};
    if(heard.notes.length<this.next.notes.length){
      this.partial=heard;
      this.partial.info=pitchEvidence(this.next,heard);
      return;
    }
    this.partial=null;
    this.commit(heard);
  }
  observe(hit){
    this.expire(hit.start,hit);
    if(!this.next)return;
    if(this.wait)return this.waitForKeys(hit);
    if(this.recovery&&this.continueRecovery(hit))return;
    if(this.alternative&&this.confirmAlternative(hit))return;
    if(this.partial){
      const first=this.partial;
      this.partial=null;
      if(this.completesChord(first,hit))hit=combineHits(first,hit);
      else{
        this.align(first);
        if(!this.next)return;
      }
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
  // A substitution followed by the expected next note is common. Check that
  // reading before looking for the same pair of pitches in another phrase.
  localPair(first,second,from){
    const here=this.targets[from],next=this.targets[from+1];
    if(!this.anchor||!here||!agrees(next,second))return false;
    const gap=this.gap(from);
    const close=Math.min(.20,Math.max(.06,.45*gap));
    const delay=first.start-this.due(here);
    return Math.abs(delay-this.guideDelay())<=close||
      Math.abs(second.start-first.start-gap)<=close&&Math.abs(delay)<.6*gap;
  }
  // Compare nearby two-onset paths. Longer forward moves need further
  // confirmation before any notes are skipped.
  locate(first,second,from=this.index){
    if(this.localPair(first,second,from))return -1;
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
    this.pending=null;
    this.resetPulse();
  }
  // All forward searches, including clock matches, use the same safeguards.
  // Keep the score in place while checking an unlikely move. The timeout
  // prevents a tentative match from stopping Adaptive during silence.
  recover(j,from,hits){
    const distance=j-from;
    const required=distance>=12?4:distance>=4?3:2;
    if(required>2&&(!this.targets[j+required-1]||
        !hits.every((h,i)=>exactJump(this.targets[j+i],h))))return false;
    if(hits.length<required){
      const gap=this.gap(j+hits.length-1);
      this.recovery={j,from,hits,deadline:hits.at(-1).start+gap+Math.min(.35,gap*.5)};
      this.pending=this.alternative=null;
      return true;
    }
    this.relocate(j,from);
    for(const hit of hits)this.commit(hit);
    return true;
  }
  continueRecovery(hit){
    const {j,from,hits}=this.recovery;
    this.recovery=null;
    const i=hits.length,interval=hit.start-hits.at(-1).start;
    if(agrees(this.next,hit)||!exactJump(this.targets[j+i],hit)||
       interval<this.gap(j+i-1)*.55)return false;
    return this.recover(j,from,[...hits,hit]);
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
    const alternative=this.alternative;
    const {hits,from,j,due,window,matched,deferred}=alternative;
    this.alternative=null;
    const i=hits.length;
    if(Math.abs(hit.start-due)>window||!exactJump(this.targets[j+i],hit)){
      if(deferred&&supportsJump(this.next,hit)){
        this.markTiming(deferred);
        this.revision++;
      }
      return false;
    }
    // Identical repeated chords fit both a pause and a skip. Keep playing
    // locally, but retain the original clock briefly. A distinct chord can
    // then resolve the ambiguity without scoring the repeated attacks twice.
    if(matched&&agrees(this.targets[from+i],hit)){
      if(i<5&&this.targets[j+i+1]&&exactJump(this.targets[from+i],hit)){
        this.alternative={...alternative,hits:[...hits,hit],
          due:due+this.gap(j+i),window:this.beatWindow(j+i+1)};
      }
      return false;
    }
    return this.recover(j,from,[...hits,hit]);
  }
  align(hit){
    const time=hit.start;
    if(this.probe){
      const first=this.probe;
      this.probe=null;
      const j=this.locate(first,hit,this.index-1);
      if(j>=0&&j+1!==this.index&&!agrees(this.next,hit)){
        if(this.recover(j,Math.min(j,this.index-1),[first,hit]))return;
      }
    }
    if(this.pending){
      const first=this.pending;
      this.pending=null;
      const j=this.adaptive?this.locate(first,hit):-1;
      if(j>=0&&j!==this.index&&!agrees(this.next,hit)&&
         this.recover(j,Math.min(j,this.index),[first,hit]))return;
      if(agrees(this.next,hit)){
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
    // A quick retry of the previous key can also match a written repeat.
    // Do not consume the next beat (possibly the last note) on that retry.
    if(this.adaptive&&fits&&interval>=.22&&last?.start!==undefined&&delta<-.5*interval&&
       time-last.start<Math.min(.24,.45*interval)&&hit.notes.every(n=>last.heard.includes(n)))return;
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
    const a=pitchEvidence(this.next,hit);
    if(this.anchor&&this.adaptive&&!fits&&delta < -Math.max(.10,interval*.58))return;
    if(this.anchor&&!this.adaptive&&delta<-.55*interval){
      const distinct=delta>-.82*interval&&!agrees(last?.target,hit);
      const span=this.fixedMatch?(this.next.start-this.fixedMatch.start)/this.speed:interval;
      const local=delta-(this.fixedMatch?.delta??0);
      if(!a.supported.length||(!distinct&&local < -Math.max(.55*interval,.35*span)))return;
    }
    // A strong expected partial next to a related detected octave may
    // locate this beat, but cannot earn green without an actual detection.
    if(!a.present.length&&a.possible.length&&this.anchor&&
        Math.abs(delta)<Math.min(.09,this.gap()*.24)&&
        a.possible.some(n=>hit.notes.some(k=>relatedPitch(n,k)))){
      this.commit(hit);
      return;
    }
    // A single clear, well-timed attack may skip one missed position.
    // Larger moves need corroboration. Save the old clock
    // prediction before a plausible late reading can adjust it.
    if(this.adaptive&&this.anchor&&delta>0){
      const j=this.laterMatch(hit);
      const matched=fits&&!a.extra.length&&!a.missing.length;
      if(j===this.index+1&&!a.present.length){
        this.relocate(j);
        this.commit(hit);
        return;
      }
      if(j>=0&&this.targets[j+1]){
        this.alternative={hits:[hit],from:this.index,j,matched,
          due:this.due(this.targets[j+1])+this.guideDelay(),window:this.beatWindow(j+1)};
        if(!a.present.length){this.pending=hit;return}
      }
    }
    // A stray key before the passage starts should not start the clock.
    if(!this.anchor){
      if(a.supported.length&&hit.evidence?.attack!==false)this.anchor={start:this.next.start,time};
      else if(!this.adaptive||a.present.length)return;
    }
    if(!a.present.length)this.pending=hit;
    else this.commit(hit);
  }
  commit(hit){
    const target=this.next,time=hit.start,info=pitchEvidence(target,hit);
    this.pending=null;
    const delta=!this.wait&&this.anchor?time-this.due(target):0;
    const gap=this.gap(),fits=agrees(target,hit);
    const clean=fits&&!info.missing.length&&!info.extra.length&&info.supported.length===target.notes.length;
    const result={target,start:time,heard:hit.notes,info,delta,kind:clean?'correct':'uncertain'};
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
    const normal=this.adaptive?Math.max(.075,Math.min(.130,.16*spacing)):
      Math.max(.060,Math.min(.105,.13*spacing));
    const attack=hit.evidence?.attack??info.anchor;
    // A partly identified chord at the expected position can supply
    // rhythm even when no individual pitch earns a green marker.
    const located=fits||info.supported.length>0||
      (this.beats>0&&info.present.length>0&&info.extra.length<=1);
    const reliable=attack&&located;
    const error=Math.abs(delta);
    const side=delta<0?before:after;
    const distinct=error<.49*side;
    // In a fast run half a subdivision may be shorter than the ordinary
    // tolerance. A different, clearly identified pitch between two reliable
    // neighbors can place the strike even beyond that midpoint.
    const previous=this.results.at(-2);
    const clear=reliable&&result.kind==='correct';
    const fast=spacing<.20&&clear&&this.next&&this.beats&&previous?.info?.anchor&&
      !agrees(previous.target,hit)&&!agrees(this.next,hit);
    const tolerance=fast?Math.min(normal,Math.max(.040,.34*spacing)):normal;
    if(!this.adaptive){
      const held=this.pendingTiming;
      this.pendingTiming=null;
      // Beyond halfway a repeated pitch can mean either a hesitation or
      // a skip. Keep the pitch evidence, but withhold direction until a
      // change of pitch establishes the position again.
      const changed=clear&&previous?.info?.anchor&&!agrees(previous.target,hit);
      const isolated=changed&&!agrees(this.next,hit);
      if(!reliable||(!distinct&&!isolated))this.fixedUncertain=true;
      else if(distinct&&changed&&this.beats>=3&&this.streak>=4&&Math.abs(previous.delta)<=normal){
        this.fixedUncertain=false;
      }
      const continuing=held&&changed&&delta*held.result.delta>0&&
        Math.abs(delta-held.result.delta)<.30*before;
      if(held&&clear&&(error<=normal||continuing)&&!this.fixedUncertain){
        this.markTiming(held.result);
        this.revision++;
      }
      if(this.beats&&reliable&&!this.fixedUncertain){
        if(error>normal&&distinct)this.markTiming(result);
        else if(isolated&&this.next&&error>tolerance&&error<.82*side)this.pendingTiming={result};
      }
      if(reliable)this.fixedMatch={index:this.index,start:target.start,delta};
      this.beats=reliable?this.beats+1:0;
      return;
    }
    // An uncertain position breaks the chain of timing observations. Keep
    // following the score, but never confirm a warning across that gap.
    const held=this.pendingTiming,prev=this.pulse.at(-1),prior=this.priorBeat;
    this.pendingTiming=this.priorBeat=null;
    if(!located||hit.evidence&&!attack){
      this.pulse=[];
      this.beats=0;
      return;
    }
    const point={time,start:target.start,speed:this.speed};
    if(!held&&this.beats===2&&this.pulse.length===2&&this.settleOpening(point,result,tolerance,reliable))return;
    // Two displaced beats can mimic a new tempo. If the next attack lands
    // on the original pulse, undo the adjustment instead of blaming it.
    if(prior&&reliable&&error>tolerance&&Math.abs(time-prior.due)<tolerance*.7){
      this.speed=prior.speed;
      if(prior.distinct&&Math.abs(prior.result.delta)>prior.tolerance){
        this.markTiming(prior.result);
        this.revision++;
      }
      return this.resumeBeat(point);
    }
    if(held&&reliable){
      // Both offsets use the same clock, frozen BEFORE either strike.
      // Interpolation helps identify a change of pace, never the amount
      // shown to the player. Use written time even for uneven subdivisions.
      const offset=held.result.delta;
      const fraction=(held.point.start-prev.start)/(point.start-prev.start);
      const local=held.point.time-(prev.time+fraction*(time-prev.time));
      const opposite=delta*offset<0&&error>tolerance*.7;
      const returned=error<=tolerance*.7;
      // If the first two intervals conflicted, only the return to the
      // second beat's prediction corroborates a displacement on the third.
      if(held.opening&&!returned)return this.resumeBeat(point);
      const recovering=error<Math.abs(offset)*.65&&offset*delta>0;
      const shifted=Math.abs(delta-offset)<Math.min(.05,.22*before)&&
        local*offset>0&&Math.abs(local)>.5*Math.abs(offset)*(1-fraction);
      const clean=held.result.kind==='correct'&&result.kind==='correct';
      if(!opposite&&!returned&&this.next){
        this.priorBeat={due:this.due(this.next),speed:this.speed,result,tolerance,distinct};
      }
      if(opposite||returned||shifted||recovering){
        if(Math.abs(offset)>held.tolerance&&(held.distinct||clean)&&(!held.fast||clean)){
          // With repeated chords, a later distinct attack may still prove
          // this was a skip. Avoid flashing a warning that would disappear.
          if(this.alternative?.hits.length>1)this.alternative.deferred=held.result;
          else{
            this.markTiming(held.result);
            this.revision++;
          }
        }
        if(opposite){
          // A late/early pair needs two independent judgements. Leave the
          // original prediction in place until the second one is resolved.
          if(this.next)this.pendingTiming={result,point,tolerance,distinct,fast};
          else if(error>tolerance&&(distinct||clean))this.markTiming(result);
          return;
        }
        // A pause (or anticipation) changes the beat position, not the BPM.
        if(!shifted)return this.learnTempo(point,delta,tolerance,false);
        return this.resumeBeat(point);
      }
      // Two intervals stretched in proportion support a genuine new pace.
      // During pickup the first interval may itself have been an outlier.
      // Use the wider span to correct it. Once established, preserve tempo
      // when the direction of the change is still unclear.
      if(this.beats>2&&Math.abs(local)>tolerance*.7)return this.resumeBeat(point);
      this.pulse=[prev];
    }else if(prev&&this.beats>=2&&reliable){
      if(this.next&&error>tolerance*.7){
        this.pendingTiming={result,point,tolerance,distinct,fast};
        return;
      }
      if(!this.next&&distinct&&this.beats>=3&&error>tolerance){
        this.markTiming(result);
        return;
      }
    }
    this.learnTempo(point,delta,tolerance,!!held);
  }
  resumeBeat(point){
    this.anchor=point;
    this.pulse=[point];
    this.beats++;
  }
  settleOpening(point,result,tolerance,reliable){
    const [first,second]=this.pulse;
    const a=second.start-first.start,b=point.start-second.start;
    const elapsed=point.time-first.time;
    const firstGap=a/first.speed;
    const initialError=second.time-first.time-firstGap;
    // A small onset variation under sustain can resemble the beginning
    // of a slowdown. Leave it to the normal multi-beat estimator.
    const small=Math.min(.060,.25*firstGap);
    if(Math.abs(initialError)<Math.max(small,Math.min(.11,.10*firstGap)))return false;
    // Check the ratio of the two performed intervals against the written
    // rhythm, including pickups with unequal subdivisions.
    const rate=(a+b)/elapsed;
    const residual=second.time-first.time-elapsed*a/(a+b);
    const consistent=Math.abs(residual)<=Math.min(.045,.15*Math.min(a,b)/first.speed);
    if(consistent&&rate>this.base*.45&&rate<this.base*2.2){
      this.speed=.15*first.speed+.85*rate;
      this.anchor=point;
      this.pulse.push(point);
      this.beats++;
    }else{
      // One uneven opening interval is insufficient to set a new tempo.
      this.speed=first.speed;
      if(this.next&&reliable&&Math.abs(result.delta)>tolerance){
        this.anchor=second;
        this.pendingTiming={result,point,tolerance,opening:true};
      }else this.resumeBeat(point);
    }
    return true;
  }
  learnTempo(point,delta,tolerance,changed){
    // Measure up to four trusted intervals together. A tiny timing wobble
    // in a fast passage should not produce a large instantaneous BPM change.
    const first=this.pulse[0];
    let phase=1;
    if(first&&point.time-first.time>.09){
      const rate=(point.start-first.start)/(point.time-first.time);
      if(rate>this.base*.45&&rate<this.base*2.2){
        const settling=changed||Math.abs(Math.log(rate/this.speed))>.16;
        const weight=settling ? .65 : .3;
        const update=weight*(rate-this.speed);
        // Limit the first interval to a tentative 3% adjustment. Two
        // consistent intervals can then establish the player's actual pace.
        this.speed+=this.beats===1?Math.max(-.03*this.speed,Math.min(.03*this.speed,update)):update;
        if(!settling&&Math.abs(delta)<tolerance)phase=.4;
      }
    }
    this.anchor={time:point.time-(1-phase)*delta,start:point.start};
    this.pulse.push(point);
    if(this.pulse.length>4)this.pulse.shift();
    this.beats++;
  }
  markTiming(result){
    const offset=result.delta;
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
    this.undoCoast();
    // Retain partial chords on Stop. No speculation about an unplayed tail.
    if(this.partial&&this.next){
      const hit=this.partial;
      this.partial=null;
      if(this.wait)this.commit(hit);
      else this.align(hit);
    }
    if(this.pending&&this.next)this.commit(this.pending);
    this.alternative=this.recovery=this.pendingTiming=this.priorBeat=null;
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
