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
// Replacing the first beat changes every later timing judgement in Fixed.
// A general position match is too weak here, especially when the only
// difference between two chords is a disputed or inferred bass note.
function openingMatch(target,hit){
  return !!target&&hit.evidence?.attack!==false&&hit.notes.length===target.notes.length&&
    pitchEvidence(target,hit).supported.length===target.notes.length;
}
function distinctiveOpeningPitch(target,hit){
  const e=hit.evidence;
  return hit.notes.some(n=>!target.notes.includes(n)&&!hit.added?.includes(n)&&
    (!e||e.strength?.[n-21]>=2&&(e.guide===n||e.verified.includes(n))));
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
const followLookahead=32;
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
    this.waitAttempts=0;
    this.streak=0;
    this.resetPulse();
  }
  get next(){return this.targets[this.index]}
  due(target){
    return this.anchor.time+(target.start-this.anchor.start)/this.speed;
  }
  // Use the last aligned strike to find the next pitch even if the
  // performance has drifted. This never changes the timing reference.
  alignmentOffset(){
    return this.adaptive?Math.max(0,this.pendingTiming?.result.delta??0):this.fixedMatch?.delta??0;
  }
  // Compare a possible skip with the recent local spacing. Only use a
  // different spacing after two consistent intervals. Fixed still judges
  // every strike against due(), including the strikes after a skip.
  matchTime(target){
    const last=this.fixedMatch;
    if(!last)return this.due(target)+this.alignmentOffset();
    return last.time+(target.start-last.start)*last.spacing/this.speed;
  }
  // Only a detector observation can suggest an advance before commitment.
  // A preview is display-only. No score, tempo or feedback state changes.
  preview(hit){
    const prior=this.verifying;
    this.verifying=null;
    if(!hit||this.wait||!this.targets[this.index+1]||this.partial||this.opening||
        this.pending||this.recovery||this.alternative||hit.evidence?.attack===false)return;
    const same=prior?.index===this.index&&prior.start===hit.start;
    if(hit.early){
      if(this.next.notes.length!==1||this.gap()>.30+1e-6||hit.evidence?.guide!==this.next.notes[0])return;
    }else if(!this.anchor&&!same)return;
    const a=pitchEvidence(this.next,hit);
    if(a.supported.length!==this.next.notes.length)return;
    if(a.extra.length&&(!same||!a.extra.every(n=>a.supported.some(k=>relatedPitch(n,k)))))return;
    // The slower verifier can confirm the early opening preview before
    // the first beat is established. Keep the original onset and deadline.
    const last=this.results.at(-1);
    if(last?.start!==undefined&&hit.notes.every(n=>last.heard.includes(n))&&
        hit.start-last.start<Math.min(.24,.45*this.gap(this.index-1)))return;
    this.verifying={index:this.index,start:hit.start,until:hit.start+.40};
  }
  cueIndex(now){
    return this.verifying?.index===this.index&&now<=this.verifying.until?this.index+1:this.index;
  }
  resetPulse(){
    this.verifying=null;
    this.opening=null;
    this.openingRun=null;
    this.pulse=[];
    this.beats=0;
    this.alternative=null;
    this.recovery=null;
    this.pendingTiming=null;
    this.priorBeat=null;
    this.paceHint=null;
    this.fixedUncertain=this.results.length>0;
  }
  setSpeed(speed,now){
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
  expire(now){
    if(this.wait||!this.next)return;
    // Only finish attacks that actually arrived. Quiet microphone frames
    // cannot consume positions, scroll the page or finish the passage.
    if(this.partial&&now>this.partial.start+this.window()){
      const partial=this.partial;
      this.partial=null;
      this.align(partial);
    }
    if(this.recovery&&now>this.recovery.deadline)this.recovery=null;
    if(this.pending&&this.next&&now>this.pending.start+Math.max(2.1,2*this.gap())){
      this.pending=this.alternative=null;
    }
  }
  window(){
    // Two hands can land more than half a subdivision apart. Leave room
    // for the other hand, but never wait through the next written attack.
    const gap=this.gap();
    const next=this.targets[this.index+1];
    // Two independently measured hands can differ by another analysis
    // frame or two. Reserve that margin only for shared chord tones.
    const shared=next?.notes.length>1&&next.notes.some(n=>this.next.notes.includes(n));
    return Math.min(.24,Math.max(.48*gap,shared?Math.min(.22,.82*gap):Math.min(.18,.76*gap)));
  }
  chordExtras(hit,extra){
    // An unverified overtone or a disputed pitch must not force a new
    // beat. Keep the original reports for conservative pitch feedback.
    const e=hit.evidence;
    return extra.every(n=>e&&(e.disputed.includes(n)||(!e.verified.includes(n)&&
      this.next.notes.some(k=>relatedPitch(k,n)))));
  }
  completesChord(first,hit){
    // Allow a slower second hand only for a missing tone of this chord.
    // Keep a repeated pitch for the following beat when it is closer to it.
    const remaining=this.next.notes.filter(n=>!first.notes.includes(n));
    const elapsed=hit.start-first.start;
    if(hit.evidence?.attack===false||!hit.notes.some(n=>remaining.includes(n)))return false;
    // The second packet may include keys still sounding from the first.
    // Look for pitches outside the entire chord, not just its missing part.
    const extra=hit.notes.filter(n=>!this.next.notes.includes(n));
    if(elapsed>.115&&!this.chordExtras(hit,extra))return false;
    const next=this.targets[this.index+1];
    if(agrees(next,hit)){
      const untilNext=this.anchor?this.matchTime(next)-hit.start:this.gap()-elapsed;
      // A shared subset is weaker evidence for the next chord than for
      // completing this one. A full repeated beat still wins at midpoint.
      const margin=exactJump(next,hit)?elapsed:Math.min(elapsed,.15*this.gap());
      if(Math.abs(untilNext)<=margin)return false;
    }
    return true;
  }
  hear(notes,start){this.observe({notes,start})}
  skip(now){
    if(!this.wait||!this.next)return;
    this.skipThrough=Math.max(this.skipThrough??-Infinity,now??-Infinity);
    this.waitAttempts=0;
    const hit=this.partial;
    this.partial=null;
    this.results.push({target:this.next,kind:'skipped',heard:hit?.notes??[],delta:0,
      info:hit?pitchEvidence(this.next,hit):null});
    this.index++;
  }
  repeatedKey(hit){
    // Accept a separate, measured repeat only for a written repetition of
    // the last confirmed key. A strong competing pitch always wins.
    const e=hit.evidence,n=e?.restrike,last=this.results.at(-1);
    if(!n||!e.attack||this.next.notes.length!==1||this.next.notes[0]!==n||
        last?.kind!=='correct'||!last.heard.includes(n)||hit.start-last.start<.085||
        hit.start-last.start>.60||e.disputed.includes(n)||hit.removed?.includes(n))return false;
    return (hit.notes.includes(n)||e.guide===n)&&hit.notes.every(k=>k===n||
      e.disputed.includes(k)||relatedPitch(n,k)&&!e.verified.includes(k)&&e.strength[k-21]<2);
  }
  returningKey(hit){
    // Only Wait may use a pitch-specific rise without a global attack.
    // Require a recent confirmed A-B-A figure with distinct single keys.
    const n=hit.evidence?.localRise,a=this.results.at(-2),b=this.results.at(-1);
    return n&&this.next.notes.length===1&&this.next.notes[0]===n&&
      hit.notes.length===1&&hit.notes[0]===n&&!hit.added?.includes(n)&&
      hit.evidence.strength[n-21]>=2&&a?.kind==='correct'&&b.kind==='correct'&&
      a.heard.length===1&&a.heard[0]===n&&b.heard.length===1&&b.heard[0]!==n&&
      !relatedPitch(n,b.heard[0])&&hit.start-b.start>=.085&&hit.start-a.start<=.60;
  }
  waitForKeys(hit){
    // Verification can finish after Skip even when the strike preceded it.
    if(hit.start<=this.skipThrough)return;
    this.waitAttempts++;
    if(hit.evidence?.attack===false&&!this.returningKey(hit))return;
    // Verify each attempt independently. Keep only accepted chord tones,
    // so a disputed pitch cannot complete a chord or veto a later retry.
    const {supported}=pitchEvidence(this.next,hit);
    if(!supported.length&&this.repeatedKey(hit))supported.push(hit.evidence.restrike);
    const previous=this.partial?.notes??[];
    const added=supported.filter(n=>!previous.includes(n));
    if(!added.length)return;
    this.waitAttempts=0;
    const heard={notes:[...previous,...added],start:this.partial?.start??hit.start};
    if(heard.notes.length<this.next.notes.length){
      this.partial=heard;
      this.partial.info=pitchEvidence(this.next,heard);
      return;
    }
    this.partial=null;
    this.commit(heard);
  }
  // The only alternate start in Fixed is the second written position.
  // Replay the confirmed observations once, retaining the original times.
  useSecondBeat(hits){
    if(this.index){
      this.results.length=this.index=0;
      this.revision++;
    }
    this.fixedMatch=null;
    this.unknown();
    this.anchor={start:this.next.start,time:hits[0].start};
    this.fixedUncertain=false;
    for(const h of hits)this.commit(h);
  }
  // In A-B-A-B... a first B could be a stray before a clean restart
  // on A. Keep following that local reading until a distinctive change
  // (including a new bass pitch) proves which opening was played.
  continueOpening(hit){
    const run=this.openingRun;
    this.openingRun=null;
    const i=run.length;
    if(!openingMatch(this.targets[i+1],hit))return false;
    const ratio=(hit.start-run.at(-1).start)/this.gap(i);
    if(ratio<.60||ratio>1.55)return false;
    const local=pitchEvidence(this.next,hit);
    const initialClue=distinctiveOpeningPitch(this.targets[0],run[0]);
    const newPitch=distinctiveOpeningPitch(this.next,hit);
    run.push(hit);
    // If the first two chords were identical, a single added pitch can
    // still be an early bass over the correct chord. Keep the local beat.
    if(!local.missing.length&&(!local.extra.length||!initialClue)){
      this.openingRun=run;
      return false;
    }
    // A missing tone alone cannot prove a skip. An opening chord with a
    // confirmed extra tone can also be resolved by unequal opening gaps.
    const differentRhythm=initialClue&&i===1&&!local.extra.length&&Math.abs(ratio-1)<=.2&&
      Math.abs(hit.start-this.due(this.next))>this.beatWindow(this.index);
    if(!newPitch&&!differentRhythm){
      // A subset may still be completed by the other hand. Wait for a
      // change of pitch that distinguishes the two readings.
      if(!local.extra.length)this.openingRun=run;
      return false;
    }
    this.partial=null;
    this.useSecondBeat(run);
    return true;
  }
  missedOpening(hit){
    const [first,second,third]=this.targets;
    const prior=this.opening;
    this.opening=null;
    if(!third||hit.evidence?.attack===false)return false;
    // Count a fully heard first chord immediately, even if an extra pitch
    // makes it sound just like chord two. Keep that alternative separately.
    const matches=t=>openingMatch(t,hit);
    if(matches(first)||(!prior&&pitchEvidence(first,hit).supported.length===first.notes.length)){
      if(prior?.length===1&&matches(third)){
        const ratio=(hit.start-prior[0].start)/this.gap(1);
        if(ratio>=.60&&ratio<=1.55)this.openingRun=[prior[0],hit];
      }else if(matches(second))this.openingRun=[hit];
      return false;
    }
    if(prior){
      const i=prior.length;
      const ratio=(hit.start-prior.at(-1).start)/this.gap(i);
      if(matches(this.targets[i+1])&&ratio>=.60&&ratio<=1.55){
        if(i===1&&(matches(second)||agrees(first,hit))){
          // A retry or part of the first chord is ambiguous. Wait for a third.
          if(this.targets[3])this.opening=[...prior,hit];
          return true;
        }
        this.useSecondBeat([...prior,hit]);
        return true;
      }
    }
    if(!matches(second)||!distinctiveOpeningPitch(first,hit))return false;
    this.opening=[hit];
    return true;
  }
  observe(hit){
    this.verifying=null;
    this.expire(hit.start);
    if(!this.next)return;
    if(this.wait)return this.waitForKeys(hit);
    if(hit.evidence?.attack===false){
      const supported=pitchEvidence(this.next,hit).supported;
      const last=this.results.at(-1);
      // A disputed tail cannot consume a beat, including the last one.
      if(!supported.length||supported.every(n=>last?.heard.includes(n)))return;
    }
    if(this.openingRun&&this.continueOpening(hit))return;
    if(!this.adaptive&&!this.anchor&&!this.partial&&this.missedOpening(hit))return;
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
    if(a.missing.length&&a.present.length&&this.chordExtras(hit,a.extra)){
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
    return Math.abs(delay-this.alignmentOffset())<=close||
      Math.abs(second.start-first.start-gap)<=close&&Math.abs(delay)<.6*gap;
  }
  // Compare nearby two-onset paths. Longer forward moves need further
  // confirmation before any notes are skipped.
  locate(first,second,from=this.index){
    if(this.localPair(first,second,from))return -1;
    let best=-1,cost=Infinity,runnerUp=Infinity;
    for(let j=Math.max(0,this.index-24);j<Math.min(this.targets.length-1,this.index+followLookahead);j++){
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
    if(this.adaptive)this.anchor=null;
    this.pending=null;
    this.resetPulse();
  }
  // All forward searches, including clock matches, use the same safeguards.
  // Discard an unconfirmed move on timeout and keep the local position.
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
    // A pitch provisionally held as part of the local chord is already
    // accounted for in the confirmed sequence. Never count it twice.
    this.partial=null;
    this.relocate(j,from);
    for(const hit of hits)this.commit(hit);
    return true;
  }
  continueRecovery(hit){
    const {j,from,hits}=this.recovery;
    this.recovery=null;
    const i=hits.length,interval=hit.start-hits.at(-1).start;
    if(!exactJump(this.targets[j+i],hit)||interval<this.gap(j+i-1)*.55)return false;
    const run=[...hits,hit];
    // Prefer a local correction when both passages share this pitch,
    // unless the entire sequence also fits the later beats.
    if(agrees(this.next,hit)){
      if(!this.anchor||from!==this.index)return false;
      if(!run.every((h,k)=>Math.abs(h.start-this.matchTime(this.targets[j+k]))<=this.beatWindow(j+k)))return false;
    }
    return this.recover(j,from,run);
  }
  // An exact match on the running clock is useful when two nearby
  // passages share pitches. Keep the windows disjoint in fast runs.
  beatWindow(j){
    return Math.min(.16,.4*this.gap(j),.4*this.gap(j-1));
  }
  laterMatch(hit){
    for(let j=this.index+1;j<this.targets.length&&j<this.index+followLookahead;j++){
      const t=this.targets[j],delta=hit.start-this.matchTime(t);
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
    // A repeated figure can fit both a pause and a skip for many beats.
    // Keep the local reading (including partial chords) until a distinct
    // attack resolves it. Check the other reading at its original pace.
    const local=this.targets[from+i];
    if(matched&&(agrees(local,hit)||hit.notes.every(n=>local.notes.includes(n)))){
      const next=this.targets[j+i+1];
      if(i<followLookahead&&next){
        this.alternative={...alternative,hits:[...hits,hit],
          due:due+(next.start-this.targets[j+i].start)*alternative.spacing,window:this.beatWindow(j+i+1)};
      }
      return false;
    }
    return this.recover(j,from,[...hits,hit]);
  }
  align(hit){
    const time=hit.start;
    if(this.pending){
      const first=this.pending;
      this.pending=null;
      const j=this.locate(first,hit);
      if(j>=0&&j!==this.index&&(this.adaptive||j>this.index)&&!agrees(this.next,hit)&&
         this.recover(j,Math.min(j,this.index),[first,hit]))return;
      if(agrees(this.next,hit)){
        // A self-correction replaces the tentative observation.
        this.streak=0;
        this.resetPulse();
      }else if(agrees(this.targets[this.index+1],hit)){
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
    if(this.anchor&&!this.adaptive){
      const span=this.fixedMatch?(this.next.start-this.fixedMatch.start)/this.speed:interval;
      const local=delta-this.alignmentOffset();
      if(delta<-.55*interval&&local < -Math.max(.55*interval,.35*span)&&
         (!a.supported.length||delta<=-.82*interval||agrees(last?.target,hit)))return;
    }
    // A strong expected partial next to a related detected octave may
    // locate this beat, but cannot earn green without an actual detection.
    if(!a.present.length&&a.possible.length&&this.anchor&&
        Math.abs(delta)<Math.min(.09,this.gap()*.24)&&
        a.possible.some(n=>hit.notes.some(k=>relatedPitch(n,k)))){
      this.commit(hit);
      return;
    }
    // A matching return after a long break resumes at this note. Adaptive
    // starts a new phrase at its learned speed. Fixed retains its original
    // clock, even when the player has fallen several measures behind.
    if(this.adaptive&&this.anchor&&delta-this.alignmentOffset()>2.1&&
        hit.evidence?.attack!==false&&a.supported.length){
      this.resetPulse();
      this.anchor=null;
      this.streak=0;
    }
    // A single clear, well-timed attack may skip one missed position.
    // Larger moves need corroboration. Save the old clock
    // prediction before a plausible late reading can adjust it.
    if(this.anchor&&delta>this.alignmentOffset()){
      const j=this.laterMatch(hit);
      const matched=fits&&!a.extra.length&&!a.missing.length;
      if(j===this.index+1&&(!a.present.length||!this.adaptive&&a.extra.length)){
        this.relocate(j);
        this.commit(hit);
        return;
      }
      if(j>=0&&this.targets[j+1]){
        this.alternative={hits:[hit],from:this.index,j,matched,spacing:(this.fixedMatch?.spacing??1)/this.speed,
          due:this.matchTime(this.targets[j+1]),window:this.beatWindow(j+1)};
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
  // Once the player has drifted beyond a beat, a per-note arrow can
  // suggest a misleading amount. Describe the sustained drift separately.
  // Measure tempo over several intervals so one pause isn't called a slowdown.
  fixedTrend(result,reliable,tolerance,side,changed){
    const {delta,start,target,info}=result;
    if(!reliable||!info.supported.length||info.extra.length||Math.abs(delta)<=tolerance){
      this.pulse=[];
      this.paceHint=null;
      return;
    }
    if(this.pulse.length&&this.pulse[0].delta*delta<0){
      this.pulse=[];
      this.paceHint=null;
    }
    this.pulse.push({time:start,start:target.start,delta,changed});
    // In runs of short notes, keep enough time in view that ordinary
    // onset jitter can't switch the guidance on every subdivision.
    while(this.pulse.length>5&&(this.pulse.length>12||start-this.pulse[1].time>=.8))this.pulse.shift();
    if(this.pulse.length<4)return;
    // A missed strike makes the position uncertain, but subsequent
    // distinct pitches can establish it even if the player stays late.
    // Recover confidence without changing the fixed clock or retroactively
    // grading the gap. Repeated keys alone cannot settle the position.
    const recent=this.pulse.slice(-4);
    const settled=this.fixedUncertain&&this.streak>=4&&!this.alternative&&
      recent.slice(1).every(p=>p.changed)&&
      recent.every(p=>Math.abs(p.delta-delta)<=Math.min(.055,.2*side));
    if(settled&&Math.abs(delta)<.49*side)this.fixedUncertain=false;
    if(!this.paceHint&&Math.abs(delta)<.82*side&&!(settled&&this.fixedUncertain))return;
    const first=this.pulse[0],written=(target.start-first.start)/this.speed;
    const drift=delta-first.delta;
    const changing=drift*delta>0&&Math.abs(drift)>.04*written&&
      this.pulse.slice(1).filter((p,i)=>(p.delta-this.pulse[i].delta)*delta>0).length>=2;
    const hint=delta>0?(changing?'slower':'behind'):(changing?'faster':'ahead');
    if(!this.paceHint||hint===this.paceHint||start-this.hintConfirmed>=.4){
      this.paceHint=hint;
      this.hintConfirmed=start;
    }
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
      const changed=clear&&previous?.info?.anchor&&!agrees(previous.target,hit);
      this.fixedTrend(result,reliable,normal,side,changed);
      const held=this.pendingTiming;
      this.pendingTiming=null;
      // Beyond halfway a repeated pitch can mean either a hesitation or
      // a skip. Keep the pitch evidence, but withhold direction until a
      // change of pitch establishes the position again.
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
      if(reliable){
        const last=this.fixedMatch;
        const ratio=this.beats&&last?(time-last.time)*this.speed/(target.start-last.start):1;
        const stable=last&&this.beats>=2&&ratio>=.7&&ratio<=1.4&&Math.abs(ratio-last.ratio)<.08;
        this.fixedMatch={start:target.start,time,delta,ratio,spacing:stable?(ratio+last.ratio)/2:1};
      }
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
    this.verifying=null;
    this.opening=null;
    this.openingRun=null;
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
