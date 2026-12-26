'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {pitchEvidence,ScoreFollower}=require('../../follower');
function strike(notes,start=0){
  const strength=new Uint8Array(88);
  for(const n of notes)strength[n-21]=3;
  return {notes,start,evidence:{strength,verified:notes,guide:notes[0],disputed:[]}};
}
test('Only corroborated, unrelated substitutions qualify for negative feedback',()=>{
  const target={notes:[60,64,67]};
  assert.equal(pitchEvidence(target,strike([60,65,67])).clear,true);
  for(const hit of [{notes:[60,65,67]},strike([60,67]),strike([60,64,67,72]),
    {...strike([60,65,67]),added:[65]}, {...strike([60,65,67]),removed:[64]}])
    assert.equal(pitchEvidence(target,hit).clear,false);
  const hit=strike([60,65,67]);
  hit.evidence.strength[64-21]=2;
  const check=pitchEvidence(target,hit);
  assert.deepEqual(check.possible,[64]);
  assert.deepEqual(check.present,[60,67]);
  assert.equal(check.clear,false);
});
test('Practice evidence does not alter the two acoustic models or their release stream',()=>{
  const fs=require('node:fs'),base=require('../../models/general-1'),motion=require('../../models/general-2');
  const create=require('../../recognizer'),{octaveExercise}=require('../../piano-test');
  function sample(k){
    const b=fs.readFileSync(require.resolve('../../samples/'+k+'.wav')),pos=b.indexOf('data')+8;
    return Float32Array.from(new Int16Array(b.buffer,b.byteOffset+pos,b.readUInt32LE(pos-4)/2),x=>x/32768);
  }
  const x=octaveExercise(sample(43),sample(55),44100,440*2**(-2/12),18);
  for(const model of [base,{...base,motion}]){
    const render=practice=>{
      const d=create(model),events=[],send=e=>events.push(e);
      d.practice=practice;d.feed(x,44100,send);d.finish(send);
      return events;
    };
    const observed=render(true);
    assert.deepEqual(observed.map(({evidence,...event})=>event),render(false));
    assert.ok(observed.filter(e=>e.note).every(e=>e.evidence.strength.length===88));
    assert.equal(pitchEvidence({notes:[43]},observed.find(e=>e.note)).clear,false);
  }
});
const line=(notes=[60,62,64,65,67,69,71,72])=>({seconds:.125,attacks:notes.map((n,i)=>({start:i*.5,notes:[n].flat()}))});
test('Silence never consumes the score. Only timed modes follow a confirmed skip',()=>{
  for(const mode of ['adaptive','fixed','wait']){
    const m=new ScoreFollower(line(),mode);
    m.expire(80);
    assert.equal(m.index,0);
    m.observe(strike([60],81));
    m.expire(82.5);
    assert.equal(m.index,1);
    assert.equal(m.cueIndex(82.5),1);
    m.observe(strike([65],82.5));
    assert.equal(m.index,1,'one distant pitch cannot establish a skip');
    m.observe(strike([67],83));
    if(mode!=='wait'){
      assert.equal(m.next.notes[0],69);
      assert.deepEqual(m.results.slice(1,3).map(r=>r.kind),['uncertain','uncertain']);
      assert.equal(m.results.at(-1).kind,'correct');
    }
    m.expire(120);
    assert.equal(m.index,mode==='wait'?1:5);
    assert.equal(m.cueIndex(120),m.index);
  }
});
test('Adaptive recovers skipped notes, repeated phrases, false attacks and self-correction',()=>{
  const m=new ScoreFollower(line());
  m.hear([60],1);m.hear([62],1.5);m.hear([66],1.59);
  m.hear([69],3.5);
  assert.equal(m.index,2);
  m.hear([71],4);
  assert.equal(m.index,7);
  m.hear([62],4.5);
  assert.equal(m.index,7);
  m.hear([64],5);
  assert.equal(m.index,3);
  m.hear([66],5.5);m.hear([65],5.65);
  assert.equal(m.index,4);
  assert.deepEqual(m.results.map(r=>r.heard[0]),[60,62,64,65]);
});
test('A skip without a corresponding delay requires two supporting events',()=>{
  const m=new ScoreFollower(line());
  m.hear([60],0);m.hear([67],.5);
  assert.equal(m.index,1);
  m.hear([69],1);
  assert.equal(m.index,6);
  assert.ok(m.results.slice(1,4).every(r=>r.kind==='uncertain'));
});
test('A chord can arrive in two packets while a quick melody still advances',()=>{
  const m=new ScoreFollower(line([[60,64,67],69,71]));
  m.observe(strike([60,64],0));m.observe(strike([67],.09));
  assert.equal(m.index,1);
  assert.deepEqual(m.results[0].heard,[60,64,67]);
});
const {pitchMark}=require('../../follower');
test('A clear chord substitution colors just the changed pitch and waits for confirmation',()=>{
  for(const mode of ['adaptive','fixed']){
    const m=new ScoreFollower(line([55,57,[60,64,67],69]),mode);
    m.observe(strike([55],0));m.observe(strike([57],.5));
    m.observe(strike([60,65,67],1));
    const marks=()=>[60,64,67].map(n=>pitchMark(m.results[2],n));
    assert.deepEqual(marks(),['correct','uncertain','correct']);
    m.observe(strike([69],1.5));
    assert.deepEqual(marks(),['correct','wrong','correct']);
  }
});
test('Silence, partial chords, weak evidence and unconfirmed changes never produce warnings',()=>{
  const m=new ScoreFollower(line([55,57,[60,64,67],69,71,72]),'fixed');
  m.observe(strike([55],0));m.observe(strike([57],.5));
  m.observe(strike([60,67],1));m.expire(1.3);
  assert.equal(pitchMark(m.results[2],64),'uncertain');
  assert.equal(pitchMark(m.results[2],67),'correct');
  m.expire(1.9);m.observe(strike([71],2));m.observe(strike([73],2.5));m.close();
  assert.deepEqual(m.results.map(r=>r.kind),['correct','correct','uncertain','uncertain','correct','uncertain']);
});
test('Timing flags require a steady clock, clear surrounding attacks and a large deviation',()=>{
  const m=new ScoreFollower(line(),'fixed');
  [60,62,64,65].forEach((n,i)=>m.observe(strike([n],i*.5+(i===2?.19:0))));
  assert.equal(pitchMark(m.results[2],64),'timing');
});
test('Wait has no deadline, tolerates wrong attempts, collects chord tones and skips explicitly',()=>{
  const m=new ScoreFollower(line([[60,64,67],69,71]),'wait');
  m.observe(strike([60,64],0));m.expire(90);
  m.observe(strike([66],90));
  assert.equal(m.index,0);
  m.observe(strike([67],95));
  assert.equal(m.index,1);
  m.skip();m.observe(strike([71],101));
  assert.deepEqual(m.results.map(r=>r.kind),['correct','skipped','correct']);
  assert.equal(m.next,undefined);
});
test('Wait ignores in-flight strikes from before Skip without consuming a repeated target',()=>{
  const m=new ScoreFollower(line([60,60,[60,64],60]),'wait');
  m.skip(1.1);
  for(const t of [1,1.08,1.1])m.observe(strike([60],t));
  assert.equal(m.index,1);
  assert.equal(m.waitAttempts,0);
  m.observe(strike([60],1.2));
  m.observe(strike([64],1.4));
  m.skip(1.6);
  m.observe(strike([60],1.53));
  assert.equal(m.index,3);
  assert.equal(pitchMark(m.results[2],64),'correct');
  m.observe(strike([60],1.7));
  assert.equal(m.index,4);
});
test('Hand practice uses the written staff across middle C and the chosen split for recordings',()=>{
  const plan={attacks:[{start:0,tick:0,staff:2,notes:[77]},{start:0,tick:0,staff:1,notes:[43]},
    {start:1,tick:4,staff:2,notes:[45]},{start:2,tick:8,staff:1,notes:[64]}]};
  const targets=(hand,tick=0)=>new ScoreFollower(plan,'adaptive',tick,hand).targets.map(t=>t.notes);
  assert.deepEqual(targets(1),[[43],[64]]);
  assert.deepEqual(targets(2,4),[[45]]);
  assert.deepEqual(targets(2,8),[]);
  assert.deepEqual(new ScoreFollower(line([[50,59,60,64,67]]),'wait',0,1,65).next.notes,[67]);
});
test('Score support for a weak neighbor helps alignment without awarding a pitch match',()=>{
  const m=new ScoreFollower(line());
  m.observe(strike([60],0));
  const octave=strike([74],.5);
  octave.evidence.strength[62-21]=2;
  m.observe(octave);
  assert.equal(m.index,2);
  assert.equal(pitchMark(m.results[1],62),'uncertain');
});
test('A quick chord correction cancels a pending warning',()=>{
  const m=new ScoreFollower(line([55,57,[60,64,67],69]));
  for(const [i,notes] of [[0,[55]],[.5,[57]],[1,[60,65,67]],[1.13,[60,64,67]],[1.62,[69]]])
    m.observe(strike(notes,i));
  assert.equal(m.index,4);
  assert.equal(pitchMark(m.results[2],64),'correct');
});
test('Sample piano evidence flags a clear substitution but leaves an octave and a quiet change neutral',()=>{
  const create=require('../../recognizer'),base=require('../../models/general-1'),motion=require('../../models/general-2');
  const fs=require('fs'),{memoryExercise}=require('../../piano-test');
  const clips=new Map([48,60,62,64,65,67,76].map(k=>{
    const b=fs.readFileSync(require.resolve('../../samples/'+k+'.wav')),pos=b.indexOf('data')+8;
    return [k,Float32Array.from(new Int16Array(b.buffer,b.byteOffset+pos,b.readUInt32LE(pos-4)/2),x=>x/32768)];
  }));
  for(const model of [base,{...base,motion}])for(const [k,result] of [[64,'correct'],[67,'wrong'],[76,'uncertain'],[48,'uncertain']]){
    const seq=[60,62,k,65,67].map((n,i)=>[n,.25+i*.5,.32,1]);
    const x=memoryExercise(clips,seq,44100);
    const d=create(model),m=new ScoreFollower(line()),send=e=>{if(e.note)m.observe(e)};
    d.practice=true;d.feed(x,44100,send);d.finish(send);
    assert.equal(m.results[2].kind,result);
  }
});
test('Skipping the remaining chord tones in Wait preserves the pitches already matched',()=>{
  const m=new ScoreFollower(line([[60,64,67],69]),'wait');
  m.observe(strike([64]));m.skip();
  assert.deepEqual([60,64,67].map(n=>pitchMark(m.results[0],n)),['skipped','correct','skipped']);
});
test('Fixed does not move a late partial chord to the next beat as it waits for the remaining tones',()=>{
  const m=new ScoreFollower(line([60,[64,67],69]),'fixed');
  m.observe(strike([60]));m.observe(strike([64],.73));
  m.expire(.8);m.observe(strike([67],.82));m.observe(strike([69],1));
  assert.deepEqual(m.results.map(r=>r.heard),[[60],[64,67],[69]]);
});
test('Blue can preview one matching attack during verification without grading or advancing the score',()=>{
  for(const mode of ['fixed','adaptive','wait']){
    const m=new ScoreFollower(line(),mode);
    m.observe(strike([60],1));
    assert.equal(m.cueIndex(1.7),1);
    const candidate=strike([62],1.5);
    m.preview(candidate);
    assert.equal(m.cueIndex(1.7),mode==='wait'?1:2);
    assert.equal(m.index,1);
    assert.equal(m.results.length,1);
    m.observe({...candidate,at:1.84});
    assert.equal(m.results.at(-1).delta,0);
    assert.equal(m.cueIndex(1.84),2);
  }
});
test('Adaptive retains its learned pace while a missed note awaits confirmation',()=>{
  const m=new ScoreFollower(line());
  [60,62,64,65].forEach((n,i)=>m.observe(strike([n],i*.65)));
  assert.ok(m.speed<.83&&m.speed>.75);
  assert.equal(m.results.some(r=>r.timing),false);
  m.expire(3.2);
  assert.equal(m.index,4);
  assert.equal(m.cueIndex(3.2),4);
  m.observe(strike([69],3.25));
  assert.equal(m.index,6);
  assert.equal(m.results[4].kind,'uncertain');
  assert.equal(m.results.at(-1).kind,'correct');
});
test('An early pitch preview cannot start the clock, persist after cancellation or preview a chord',()=>{
  for(const mode of ['fixed','adaptive','wait']){
    const m=new ScoreFollower(passage([60,[62,65],67],.14),mode);
    const preview=n=>m.preview({...strike([n],1),early:true});
    preview(61);assert.equal(m.cueIndex(1.1),0);
    preview(60);assert.equal(m.cueIndex(1.1),mode==='wait'?0:1);
    assert.equal(m.anchor,null);
    assert.equal(m.results.length,0);
    m.preview(null);assert.equal(m.cueIndex(1.1),0);
    m.observe(strike([60],1));
    preview(62);assert.equal(m.cueIndex(1.2),1);
  }
});
test('The same opening strike keeps blue stable through both preview stages',()=>{
  for(const mode of ['fixed','adaptive']){
    const m=new ScoreFollower(passage([43,62,62,65],.25),mode);
    const first=strike([43],1);
    m.preview(first);assert.equal(m.cueIndex(1.1),0);
    m.preview({...first,early:true});assert.equal(m.cueIndex(1.1),1);
    m.preview(first);assert.equal(m.cueIndex(1.2),1);
    assert.equal(m.anchor,null);
    assert.equal(m.cueIndex(1.41),0);
    m.preview({...first,early:true});
    m.preview(strike([44],1));assert.equal(m.cueIndex(1.2),0);
    m.observe(first);m.observe(strike([62],1.25));
    m.preview({...strike([62],1.35),early:true});
    assert.equal(m.cueIndex(1.45),2);
    m.preview({...strike([62],1.5),early:true});
    assert.equal(m.cueIndex(1.6),3);
  }
});
test('Adaptive keeps a late note before its repeated pitch in a fast run',()=>{
  // A long beat leads into a run with the same pitch four positions later.
  const starts=[0,.5,1,1.14,1.28,1.42,1.56,1.70,1.84];
  const plan={attacks:starts.map((start,tick)=>({start,tick,notes:[60+tick%4]}))};
  for(const delay of [.15,.35,.5])for(const delivery of [.16,.32]){
    const m=new ScoreFollower(plan,'adaptive');
    let clock=0;
    for(const [i,t] of m.targets.entries()){
      const start=t.start+(i>=2?delay:0);
      while(clock<start+delivery){
        m.expire(clock-.40);
        assert.equal(m.index,i,'clock discarded a late attack');
        assert.ok(m.cueIndex(clock)<=i+1,'blue cue ran ahead');
        clock+=.035;
      }
      m.observe(strike(t.notes,start));
      assert.equal(m.index,i+1);
      assert.deepEqual(m.results[i].heard,t.notes);
    }
    assert.deepEqual(m.results.flatMap((r,i)=>r.timing?[[i,r.timing,Math.round(1000*r.offset)]]:[]),
      [[2,'late',delay*1000]]);
    assert.ok(Math.abs(m.speed-1)<1e-9);
  }
});
test('One late press retains its full timing error without slowing the following beats',()=>{
  const m=new ScoreFollower(line());
  for(const [i,t] of [0,.5,1.18,1.5,2,2.5].entries()){
    m.observe(strike(m.targets[i].notes,t));
    assert.equal(m.speed,1);
  }
  assert.equal(Math.round(m.results[2].offset*1000),180);
  assert.deepEqual(m.results.flatMap(r=>r.timing||[]),['late']);
});
test('Stray, partial, disputed and stale previews never pull the guide forward',()=>{
  for(const mode of ['adaptive','fixed']){
    const m=new ScoreFollower(line([60,[62,65,69],67,69]),mode);
    m.observe(strike([57],0));
    m.expire(4);
    assert.equal(m.cueIndex(4),0);
    m.observe(strike([60],4));
    const disputed=strike([62,65,69],4.5),weak=strike([62,65,69],4.5);
    disputed.evidence.disputed=[65];
    weak.evidence.attack=false;
    for(const attack of [strike([62,65],4.5),strike([67],4.5),
      strike([62,65,69,74],4.5),disputed,weak]){
      m.preview(attack);
      assert.equal(m.cueIndex(4.7),1);
    }
    m.preview(strike([62,65,69],4.5));
    assert.equal(m.cueIndex(4.7),2);
    assert.equal(m.cueIndex(5),1);
    m.expire(15);
    assert.equal(m.index,1);
    assert.equal(m.cueIndex(15),1);
    m.observe(strike([62,65,69],15));
    assert.equal(m.cueIndex(15),2);
    assert.equal(m.due(m.next),mode==='fixed'?5:15.5);
  }
});
test('A distant pitch needs a clear second strike, then recovers immediately in either direction',()=>{
  const plan=line();
  plan.attacks.forEach((t,i)=>{t.start=i*.14;t.tick=i});
  const m=new ScoreFollower(plan);
  const play=(i,time)=>m.observe(strike(m.targets[i].notes,time));
  play(0,0);
  play(4,.56);
  assert.equal(m.index,1);
  play(5,.70);
  assert.equal(m.index,6);
  assert.deepEqual(m.results.slice(1,4).map(r=>r.kind),Array(3).fill('uncertain'));
  play(1,.84);
  play(2,.98);
  assert.equal(m.index,3);
  assert.deepEqual(m.results.map(r=>r.heard),m.targets.slice(0,3).map(t=>t.notes));
});
test('Two on-time strikes resolve a repeated pitch without marking the first strike twice',()=>{
  const plan=line([60,62,64,65,67,65,69,71]);
  plan.attacks.forEach((t,i)=>{t.start=i*.25;t.tick=i});
  for(const skip of [false,true]){
    const m=new ScoreFollower(plan);
    for(const [i,n] of [60,62,64].entries())m.observe(strike([n],i*.25));
    m.observe(strike([65],1.25)); // late at position 3 or on time at position 5
    assert.equal(m.index,4);
    m.observe(strike([skip?69:67],1.50));
    assert.equal(m.index,skip?7:5);
    assert.deepEqual(m.results.map(r=>r.heard),skip?[[60],[62],[64],[],[],[65],[69]]:[[60],[62],[64],[65],[67]]);
    assert.equal(m.results[3].timing,skip?undefined:'late');
    assert.equal(m.speed,1);
  }
});
test('Uncertain attacks, partial chords and ambiguous pairs cannot trigger a long forward jump',()=>{
  for(const reason of ['weak','partial','ambiguous','pace']){
    const notes=[60,62,64,65,67,69,71,72];
    if(reason==='partial')notes[4]=[67,71];
    if(reason==='ambiguous')notes.splice(6,2,67,69);
    const m=new ScoreFollower(line(notes));
    m.observe(strike([60],0));
    const first=strike([67],.5);
    if(reason==='weak')first.evidence.attack=false;
    m.observe(first);
    m.observe(strike([69],reason==='pace' ? .60 : 1));
    assert.equal(m.index,1,reason);
  }
});
test('Adaptive and Fixed identify isolated 100 ms early or late beats without warning on the return beat',()=>{
  for(const mode of ['adaptive','fixed','wait'])for(const offset of [-.10,.10]){
    const m=new ScoreFollower(line(),mode);
    [60,62,64,65,67,69].forEach((n,i)=>m.observe(strike([n],i*.5+(i===3?offset:0))));
    assert.deepEqual(m.results.filter(r=>r.timing).map(r=>r.timing),mode==='wait'?[]:[offset<0?'early':'late']);
    assert.ok(Math.abs(m.speed-1)<.001);
    if(mode!=='wait')assert.equal(pitchMark(m.results[3],65),'timing');
  }
});
test('Credible chord attacks can show timing while the uncertain pitches stay neutral',()=>{
  for(const mode of ['adaptive','fixed']){
    const m=new ScoreFollower(line([48,50,[60,64,67],69]),mode);
    m.observe(strike([48],0));m.observe(strike([50],.5));
    const hit=strike([60,67],.90);
    hit.evidence.attack=true;
    hit.evidence.verified=[];
    hit.evidence.guide=undefined;
    m.observe(hit);m.observe(strike([69],1.50));
    const r=m.results[2];
    assert.equal(r.timing,'early');
    assert.deepEqual([60,64,67].map(n=>pitchMark(r,n)),['timing','uncertain','timing']);
  }
});
test('Withhold timing for weak onsets, manual tempo changes, small jitter and after gaps',()=>{
  for(const mode of ['adaptive','fixed']){
    const m=new ScoreFollower(line(),mode);
    m.observe(strike([60],0));m.observe(strike([62],.52));
    const weak=strike([64],1.14);weak.evidence.attack=false;
    m.observe(weak);
    m.setSpeed(1,1.3);
    m.observe(strike([65],1.65));m.observe(strike([67],2.04));
    m.expire(2.9);m.observe(strike([71],3.1));
    assert.equal(m.results.some(r=>r.timing),false);
  }
});
test('A new pace is learned without a string of warnings in Adaptive',()=>{
  const m=new ScoreFollower(line());
  [0,.5,1,1.61,2.22,2.83,3.44,4.05].forEach((t,i)=>m.observe(strike(m.targets[i].notes,t)));
  assert.equal(m.results.some(r=>r.timing),false);
  assert.ok(m.speed<.88&&m.speed>.78);
});
test('Timing on a rolled chord uses its first attack and is shown once',()=>{
  const m=new ScoreFollower(line([55,57,[60,64,67],69]),'fixed');
  m.observe(strike([55],0));m.observe(strike([57],.5));
  m.observe(strike([60],.99));m.observe(strike([64,67],1.08));
  m.observe(strike([69],1.5));
  assert.equal(m.results[2].timing,undefined);
  assert.equal(m.index,4);
});
test('An uneven pulse cannot drag the guide into double time',()=>{
  const notes=Array.from({length:25},(_,i)=>48+i),m=new ScoreFollower(line(notes));
  notes.forEach((n,i)=>m.observe(strike([n],1+i*.5+(i%2?.10:-.10))));
  assert.equal(m.index,notes.length);
  assert.ok(Math.abs(m.speed-1)<.05);
  assert.ok(m.results.every(r=>r.heard.length));
  assert.ok(m.results.some(r=>r.timing==='early'));
});
test('Different written intervals and a written tempo change do not cause early or late feedback',()=>{
  const plan={attacks:[0,.5,.75,1,1.5,2.5,3,4].map((start,i)=>({start,tick:i,notes:[60+i]}))};
  const m=new ScoreFollower(plan);
  for(const [i,a] of plan.attacks.entries())m.observe(strike(a.notes,a.start+1+(i===3?.095:0)));
  assert.deepEqual(m.results.flatMap((r,i)=>r.timing?[i,r.timing]:[]),[3,'late']);
});

const passage=(notes,gap=.25)=>({attacks:notes.map((n,tick)=>({notes:[n].flat(),tick,start:tick*gap}))});
const offsets=m=>m.results.flatMap((r,i)=>r.timing?[[i,Math.round(r.offset*1000)]]:[]);
test('Fixed uses the same tolerance for early and late strikes at slow tempos',()=>{
  for(const [bpm,limit] of [[120,65],[96,81],[60,105],[40,105]]){
    const gap=60/bpm;
    for(const sign of [-1,1])for(const ms of [limit-1,limit+1,Math.round(gap*400)]){
      const m=new ScoreFollower(passage([60,62,64,65,67],gap),'fixed');
      for(const [i,t] of m.targets.entries()){
        const start=3+t.start+(i===2?sign*ms/1000:0);
        m.expire(start+.32-.40);
        m.observe({...strike(t.notes,start),at:start+.32});
        assert.equal(m.index,i+1);
        assert.equal(m.speed,1);
        assert.equal(m.due(t),3+t.start);
      }
      assert.deepEqual(offsets(m),ms>limit?[[2,sign*ms]]:[]);
    }
  }
});
test('Fixed tracks a steady sequence past the midpoint without reversing the feedback',()=>{
  for(const repeated of [true,false])for(const bpm of [110,130]){
    const notes=Array.from({length:24},(_,i)=>repeated?60:51+i);
    const m=new ScoreFollower(passage(notes,.5),'fixed');
    let clock=0;
    for(const [i,t] of m.targets.entries()){
      const start=1+i*60/bpm;
      while(clock<start+.32){m.expire(clock-.4);clock+=.035}
      m.observe(strike(t.notes,start));
      assert.equal(m.index,i+1);
      assert.equal(m.results[i].start,start);
      assert.equal(m.due(t),1+i*.5);
      assert.equal(m.speed,1);
      assert.ok(m.results.every(r=>!r.timing||r.timing===(bpm<120?'late':'early')));
    }
    if(repeated&&bpm===110)assert.deepEqual(offsets(m),[[2,91],[3,136],[4,182],[5,227]]);
    assert.ok(offsets(m).length>=4);
  }
});
test('Fixed gives sustained pace guidance beyond the arrow range without moving its beat',()=>{
  for(const pace of [.9,1.1])for(const mode of ['fixed','adaptive','wait']){
    const m=new ScoreFollower(passage(Array.from({length:48},(_,i)=>40+i),.15),mode);
    for(let i=0;i<40;i++){
      m.observe(strike([40+i],i*.15/pace));
      if(i<4||mode!=='fixed')assert.equal(m.paceHint,null);
      else if(i>=12)assert.equal(m.paceHint,pace<1?'slower':'faster');
    }
    if(mode==='fixed')assert.equal(m.due(m.next),6);
    m.setSpeed(1.2,7);
    assert.equal(m.paceHint,null);
  }
});
test('Fixed distinguishes a steady displaced beat from tempo drift and clears on return',()=>{
  const m=new ScoreFollower(passage(Array.from({length:20},(_,i)=>50+i),.5),'fixed');
  for(let i=0;i<10;i++)m.observe(strike([50+i],i*.5+(i>=3?.42:0)));
  assert.equal(m.paceHint,'behind');
  m.observe(strike([60],5.22));m.observe(strike([61],5.5));
  assert.equal(m.paceHint,null);
});
test('Ordinary onset jitter in a fast run does not flicker between pace messages',()=>{
  for(const pace of [.9,1,1.1]){
    const m=new ScoreFollower(passage(Array.from({length:100},(_,i)=>54+i%8),.105),'fixed');
    const hints=new Set();
    for(const [i,t] of m.targets.entries()){
      m.observe(strike(t.notes,t.start/pace+.012*Math.sin(i*.81)));
      if(i>=20)hints.add(m.paceHint);
    }
    assert.deepEqual([...hints],[pace===1?null:pace<1?'slower':'faster']);
  }
});
test('Fixed resumes timing after a gap even if the child stays ahead or behind',()=>{
  for(const shift of [-.30,-.12,.12,.30])for(const weak of [true,false]){
    const m=new ScoreFollower(passage(Array.from({length:16},(_,i)=>50+i),.5),'fixed');
    for(let i=0;i<14;i++){
      if(i===3&&!weak)continue;
      const h=strike([50+i],i*.5+(i>3?shift:0));
      if(i===3)h.evidence.attack=false;
      m.observe(h);
    }
    assert.equal(m.due(m.next),7);
    assert.equal(m.results[4].timing,undefined);
    if(Math.abs(shift)===.12){
      assert.equal(m.results.at(-1).timing,shift>0?'late':'early');
      assert.equal(Math.round(m.results.at(-1).offset*1000),shift*1000);
    }else assert.equal(m.paceHint,shift>0?'behind':'ahead');
  }
});
test('Fixed confirms a distinctive displaced strike with its neighbor and drops unconfirmed warnings',()=>{
  for(const ms of [-330,330])for(const confirm of [false,true]){
    const m=new ScoreFollower(line(),'fixed');
    for(let i=0;i<4;i++)m.observe(strike(m.targets[i].notes,i*.5+(i===3?ms/1000:0)));
    assert.equal(m.index,4);
    assert.deepEqual(offsets(m),[]);
    if(confirm)m.observe(strike([67],2));
    m.close();
    assert.deepEqual(offsets(m),confirm?[[3,ms]]:[]);
  }
});
test('Fixed bridges a missing attack during a slowdown and keeps the position in silence',()=>{
  const m=new ScoreFollower(passage(Array.from({length:30},(_,i)=>45+i),.5),'fixed');
  for(let i=0;i<21;i++){
    if(i===13)continue;
    const start=2+i*.55;
    m.expire(start-.1);
    m.observe(strike(m.targets[i].notes,start));
    assert.equal(m.index,i+1);
  }
  assert.equal(m.results[13].kind,'uncertain');
  assert.equal(m.results[14].timing,undefined);
  assert.ok(m.results.every(r=>!r.timing||r.timing==='late'));
  assert.equal(m.due(m.next),12.5);
  m.expire(60);
  assert.equal(m.index,21);
  assert.equal(m.cueIndex(60),21);
  assert.equal(m.due(m.next),12.5);
});
test('Fixed recovers after ambiguous repeats and forgets previous drift on a tempo edit',()=>{
  const m=new ScoreFollower(passage([60,60,60,60,60,62,64,65,67,69],.5),'fixed');
  for(const [i,start] of [0,.6,1.2,1.8,2.15,2.5,2.9].entries())m.observe(strike(m.targets[i].notes,start));
  assert.deepEqual(offsets(m),[[1,100],[2,200],[6,-100]]);
  m.setSpeed(.5,3);
  assert.equal(m.due(m.next),4);
  m.observe(strike([65],4.4));
  m.observe(strike([67],5));
  m.observe(strike([69],6.4));
  assert.deepEqual(offsets(m),[[1,100],[2,200],[6,-100],[9,400]]);
});
test('Adaptive recovers the same beat regardless of verification time after a hesitation',()=>{
  const plan=passage([60,62,64,65,67,65,69,71,72,74],.125);
  for(const delay of [.16,.32])for(const pause of [.7,1,1.5,2]){
    const m=new ScoreFollower(plan);
    let clock=0;
    for(const [i,t] of m.targets.entries()){
      const start=t.start+(i>=3?pause:0);
      while(clock<start+delay){
        m.expire(clock-.40);
        assert.ok(m.cueIndex(clock)<=i+1);
        clock+=.035;
      }
      m.observe({...strike(t.notes,start),at:start+delay});
      assert.equal(m.index,i+1);
    }
    assert.deepEqual(offsets(m),[[3,pause*1000]]);
    assert.deepEqual(m.results.map(r=>r.heard),m.targets.map(t=>t.notes));
    assert.equal(m.speed,1);
  }
});
test('Silence before the last note cannot end practice or add an unplayed tail',()=>{
  for(const finish of [true,false]){
    const m=new ScoreFollower(line([60,62,64]));
    m.observe(strike([60],0));m.observe(strike([62],.5));
    m.expire(2.3);
    assert.equal(m.index,2);
    if(finish)m.observe(strike([64],2.5));
    else {m.expire(4);m.close()}
    assert.equal(m.index,finish?3:2);
    assert.deepEqual(m.results.at(-1).heard,finish?[64]:[62]);
  }
});
test('A staggered chord cannot finish a passage that ends in a repeated upper note',()=>{
  const fs=require('node:fs'),create=require('../../recognizer'),base=require('../../models/general-1');
  const {memoryExercise}=require('../../piano-test');
  const clips=new Map([52,60,62,64].map(n=>{
    const bytes=fs.readFileSync(require.resolve('../../samples/'+n+'.wav')),off=bytes.indexOf('data')+8;
    return [n,Float32Array.from(new Int16Array(bytes.buffer,bytes.byteOffset+off,bytes.readUInt32LE(off-4)/2),x=>x/32768)];
  }));
  const wave=memoryExercise(clips,[[60,.20,.18,1],[62,.70,.18,1],[52,1.20,.24,1],
    [64,1.36,.17,1],[64,1.70,.18,1]],44100);
  for(const model of [base,{...base,motion:require('../../models/general-2')}]){
    const d=create(model),hits=[],send=e=>{if(e.note)hits.push(e)};
    d.practice=true;d.feed(wave,44100,send);d.finish(send);
    assert.deepEqual(hits.map(h=>h.notes),[[60],[62],[52],[64],[64]]);
    for(const mode of ['adaptive','fixed']){
      const m=new ScoreFollower(line([60,62,[52,64],64]),mode);
      for(const h of hits.slice(0,4))m.observe(h);
      assert.equal(m.index,3);
      assert.deepEqual(m.results[2].heard,[52,64]);
      assert.equal(m.results[2].start,hits[2].start);
      m.observe(hits[4]);
      assert.equal(m.results[3].start,hits[4].start);
      assert.deepEqual(offsets(m),[]);
    }
  }
});
test('An actual repeated beat stays separate from a late partial chord or a quick retry',()=>{
  for(const mode of ['adaptive','fixed']){
    const m=new ScoreFollower(line([60,62,[52,64],64]),mode);
    m.observe(strike([60],0));m.observe(strike([62],.5));
    m.observe(strike([52],1.27));m.observe(strike([64],1.5));
    assert.deepEqual(m.results.map(r=>r.heard),[[60],[62],[52],[64]]);
    const retry=new ScoreFollower(line([60,62,64,64]),mode);
    for(const [n,t] of [[60,0],[62,.5],[64,1],[64,1.16]])retry.observe(strike([n],t));
    assert.equal(retry.index,3);
    retry.observe(strike([64],1.5));
    assert.equal(retry.results[3].start,1.5);
  }
});
test('The second hand completes one chord even when the next chord shares its upper notes',()=>{
  for(const mode of ['fixed','adaptive','wait'])for(const lag of [.08,.13,.16,.18]){
    const m=new ScoreFollower(passage([45,50,[48,60,65],[50,60,65],64],.24),mode);
    m.observe(strike([45],0));m.observe(strike([50],.24));
    m.observe(strike([48],.48));m.observe(strike([60,65],.48+lag));
    m.expire(1.5);
    assert.equal(m.index,3);
    assert.deepEqual(m.results[2].heard,[48,60,65]);
    assert.equal(m.results[2].start,.48);
    assert.deepEqual(offsets(m),[]);
  }
});
test('Overlapping hands with shared upper notes consume one beat, including delayed reports',()=>{
  for(const mode of ['fixed','adaptive','wait'])for(const gap of [.26,.43]){
    for(const lag of [.12,.13,.16,.18,.205]){
      const m=new ScoreFollower(passage([60,62,[46,70,82],[42,70,82],65],gap),mode);
      m.observe(strike([60],0));m.observe(strike([62],gap));
      m.observe(strike([46],2*gap));
      m.observe(strike([46,70,82],2*gap+lag));
      m.expire(2*gap+.24);
      assert.equal(m.index,3);
      assert.equal(m.results.at(-1).start,2*gap);
      m.observe(strike([42,70,82],3*gap));
      assert.equal(m.index,4);
      assert.deepEqual(offsets(m),[]);
    }
  }
});
test('A disputed harmonic does not split a chord or finish a repeated ending',()=>{
  for(const mode of ['fixed','adaptive']){
    const m=new ScoreFollower(passage([69,71,[45,60,64],[43,60,64]],.26),mode);
    m.observe(strike([69],0));m.observe(strike([71],.26));
    const first=strike([45,57],.52);
    first.evidence.disputed=[57];
    m.observe(first);m.observe(strike([60],.65));m.expire(2);
    assert.equal(m.index,3);
    const end=new ScoreFollower(line([60,60]),mode);
    end.observe(strike([60],0));
    for(const disputed of [[],[60]]){
      const tail=strike([60],.30);
      tail.evidence.attack=false;
      tail.evidence.disputed=disputed;
      end.observe(tail);
      assert.equal(end.index,1);
    }
    end.observe(strike([60],.50));
    assert.equal(end.index,2);
  }
});
test('A separate fast beat does not get folded into a partial opening chord',()=>{
  for(const mode of ['fixed','adaptive']){
    const m=new ScoreFollower(passage([[48,60],60,62],.125),mode);
    m.observe(strike([48],0));m.observe(strike([60],.09));
    assert.deepEqual(m.results.map(r=>r.heard),[[48],[60]]);
  }
});
test('Fast timing uses distinct neighboring pitches, with no warning for jitter or unclear positions',()=>{
  for(const mode of ['fixed','adaptive'])for(const ms of [-70,-50,25,50,70]){
    for(const kind of ['clear','repeat','weak','unconfirmed']){
      const m=new ScoreFollower(passage([60,62,64,65,kind==='repeat'?65:67,69,71],15/126),mode);
      for(const [i,t] of m.targets.entries()){
        const hit=strike(t.notes,t.start+(i===3?ms/1000:0));
        if(kind==='weak'&&i===4)hit.evidence.attack=false;
        m.observe(hit);
        if(i===3){
          assert.deepEqual(offsets(m),[]);
          if(kind==='unconfirmed')break;
        }
      }
      m.close();
      assert.deepEqual(offsets(m),kind==='clear'&&Math.abs(ms)>=50?[[3,ms]]:[],mode+' '+kind+' '+ms);
    }
  }
});
test('One uneven opening press cannot swing the BPM or penalize the return beat',()=>{
  for(const offset of [-.25,.25]){
    const m=new ScoreFollower(line());
    for(const [i,t] of m.targets.entries()){
      m.observe(strike(t.notes,t.start+(i===1?offset:0)));
      assert.ok(m.speed>=.97&&m.speed<=1.03);
    }
    assert.equal(m.speed,1);
    assert.deepEqual(offsets(m),[]);
  }
});
test('Opening jitter in a quick run or ringing chords does not shift a warning onto the next beat',()=>{
  for(const offset of [-.05,.05]){
    const m=new ScoreFollower(passage([60,62,64,65,67,69],15/126));
    for(const [i,t] of m.targets.entries())m.observe(strike(t.notes,t.start+(i===1?offset:0)));
    assert.deepEqual(offsets(m),[]);
  }
  // Detector onset times relative to the first attack in the ringing-chord
  // exercise. Two deliberate timing changes follow a 56 ms opening variation.
  const m=new ScoreFollower(passage([43,50,53,45,47,43],.385));
  for(const t of [0,.441,.894,1.180,1.482,1.950])m.observe(strike(m.next.notes,t));
  assert.deepEqual(m.results.flatMap((r,i)=>r.timing?[[i,r.timing]]:[]),[[2,'late'],[4,'early']]);
});
test('Two consistent opening intervals establish a new pace even after a long first note',()=>{
  const plan={attacks:[0,1.55,2.05,2.55,3.05,3.55,4.05].map((start,tick)=>({start,tick,notes:[55+tick]}))};
  for(const speed of [.5,.8,1.2,1.5]){
    const m=new ScoreFollower(plan);
    for(const [i,t] of m.targets.entries()){
      const time=t.start/speed;
      m.expire(time-.1);
      m.observe(strike(t.notes,time));
      if(i===1)assert.ok(m.speed>=.97&&m.speed<=1.03);
      if(i===2)assert.ok(Math.abs(m.speed-speed)<.08);
    }
    assert.ok(Math.abs(m.speed-speed)<.025);
    assert.deepEqual(offsets(m),[]);
    assert.deepEqual(m.results.map(r=>r.heard),m.targets.map(t=>t.notes));
  }
});
test('Wait rejects unconfirmed attacks, weak guesses and disputed tones until a clear retry',()=>{
  const m=new ScoreFollower(line([60,[62,65,69],71]),'wait');
  const weak=strike([60]);
  weak.evidence.attack=false;
  m.observe(weak);
  const guess=strike([60],.3);
  guess.evidence.strength.fill(1);
  guess.evidence.guide=undefined;
  guess.evidence.verified=[];
  m.observe(guess);
  const disputed=strike([60],.7);
  disputed.evidence.disputed=[60];
  m.observe(disputed);
  assert.equal(m.index,0);
  assert.ok(!m.partial);
  m.observe(strike([60],1));
  const chord=strike([62,65,69],2);
  chord.evidence.disputed=[65];
  chord.removed=[69];
  m.observe(chord);
  assert.equal(m.index,1);
  assert.deepEqual(m.partial.notes,[62]);
  m.expire(90);
  m.observe(strike([65],91));
  assert.deepEqual(m.partial.notes,[62,65]);
  m.observe(strike([69],92));
  assert.deepEqual(m.results[1].heard,[62,65,69]);
  assert.equal(m.index,2);
  assert.deepEqual(offsets(m),[]);
});
test('Wait accepts independently confirmed repeats, never a tail, disputed note or competing pitch',()=>{
  const m=new ScoreFollower(line([60,60,62]),'wait');
  m.observe(strike([60],0));
  const repeat=strike([60],.25);
  repeat.evidence={...repeat.evidence,attack:true,restrike:60,verified:[],guide:null,strength:new Uint8Array(88)};
  for(const e of [{...repeat,start:.04},{...repeat,removed:[60]},
    {...repeat,evidence:{...repeat.evidence,attack:false}},
    {...repeat,evidence:{...repeat.evidence,disputed:[60]}},
    {...repeat,notes:[65],evidence:{...repeat.evidence,guide:60}}])m.observe(e);
  assert.equal(m.index,1);
  assert.ok(m.waitAttempts>=2);
  m.observe(repeat);
  assert.equal(m.index,2);
  assert.equal(m.waitAttempts,0);
});
test('A local rise in Wait needs a recent, distinct return without competing evidence',()=>{
  const back=strike([65],.32);
  back.evidence={...back.evidence,attack:false,localRise:65,guide:undefined,verified:[]};
  for(const previous of [67,65,77,[67,70]]){
    const m=new ScoreFollower(line([65,previous,65]),'wait');
    m.observe(strike([65],0));
    m.observe(strike([previous].flat(),.16));
    for(const hit of [{...back,start:.19},{...back,removed:[65]},{...back,added:[65]},
        {...back,notes:[65,68]},{...back,evidence:{...back.evidence,disputed:[65]}}]){
      m.observe(hit);
      assert.equal(m.index,2);
    }
    m.observe(back);
    assert.equal(m.index,previous===67?3:2);
  }
  const m=new ScoreFollower(line([65,67,65]),'wait');
  m.observe(strike([65],0));
  m.observe(strike([67],.16));
  m.observe({...back,start:.8});
  assert.equal(m.index,2);
});
test('Fixed and Adaptive ignore a stray opening key and a weak first attack',()=>{
  for(const mode of ['fixed','adaptive']){
    const m=new ScoreFollower(line(),mode);
    m.observe(strike([72],0));
    const weak=strike([60],.5);
    weak.evidence.attack=false;
    m.observe(weak);
    m.expire(3);
    assert.equal(m.index,0);
    assert.equal(m.anchor,null);
    for(let i=0;i<5;i++)m.observe(strike(m.next.notes,4+i*.5));
    assert.equal(m.index,5);
    assert.deepEqual(offsets(m),[]);
    assert.equal(m.speed,1);
  }
});
test('Fixed recovers only the missing opening beat and counts time from the first real hit',()=>{
  for(const opening of [48,[48,55]]){
    const m=new ScoreFollower(passage([opening,50,55,57,59,60]),'fixed');
    m.observe(strike([50],3));
    assert.equal(m.index,0);
    m.observe(strike([55],3.25));
    assert.equal(m.index,Array.isArray(opening)?0:3);
    m.observe(strike([57],3.5));
    assert.equal(m.index,4);
    assert.equal(m.results[0].kind,'uncertain');
    assert.deepEqual(m.results[0].heard,[]);
    assert.equal(m.due(m.next),3.75);
    assert.deepEqual(offsets(m),[]);
  }
});
test('Fixed resolves a missed opening on the first distinct chord of an alternating passage',()=>{
  const pitches=Array.from({length:24},(_,i)=>i%2?46:44).concat([[44,38],46,44,46]);
  for(const missed of [true,false]){
    const m=new ScoreFollower(passage(pitches,.12),'fixed');
    if(!missed)m.observe(strike([46],.88)); // A stray key before a correct restart.
    for(let i=missed?1:0;i<=24;i++)m.observe(strike([pitches[i]].flat(),1+i*.12));
    assert.equal(m.index,25);
    assert.equal(m.results[0].kind,missed?'uncertain':'correct');
    assert.deepEqual(m.results[24].heard,[44,38]);
    assert.ok(Math.abs(m.due(m.next)-4)<1e-8);
    assert.deepEqual(offsets(m),[]);
  }
});
test('Fixed resolves identical or overlapping opening chords without skipping a real repeat',()=>{
  for(const pair of [[[56,68],[74,68]],[[60,64],[60,64]]]){
    for(const missed of [true,false]){
      const m=new ScoreFollower(passage([...pair,76,74]),'fixed');
      for(let i=missed?1:0;i<3;i++)m.observe(strike(m.targets[i].notes,i*.25));
      assert.equal(m.index,3);
      assert.equal(m.results[0].kind,missed?'uncertain':'correct');
      assert.equal(m.due(m.next),.75);
    }
  }
});
test('An extra pitch on a repeated opening cannot move the Fixed clock or manufacture late feedback',()=>{
  const a=[62,66,70],b=[...a,60],gap=30/126;
  for(const evidence of ['disputed','weak','removed','inferred','early']){
    const seq=[a,a,b,a,a,...Array.from({length:32},(_,i)=>65+i%5)];
    const m=new ScoreFollower(passage(seq,gap),'fixed');
    for(const [i,t] of m.targets.entries()){
      const h=strike(i===1?b:t.notes,1+t.start);
      if(i===1){
        if(evidence==='disputed')h.evidence.disputed=[60];
        if(evidence==='weak'){h.evidence.strength[39]=1;h.evidence.verified=a}
        if(evidence==='removed')h.removed=[60];
        if(evidence==='inferred')h.added=[60];
      }
      m.observe(h);
      assert.equal(m.index,i+1,evidence+' at strike '+(i+1));
      assert.equal(m.results[0].kind,'correct');
      assert.ok(Math.abs(m.due(t)-h.start)<1e-8);
      assert.equal(m.paceHint,null);
    }
    assert.deepEqual(offsets(m),[]);
  }
});
test('A complete opening chord with an extra tone counts now even if it sounds like chord two',()=>{
  const a=[64,68,72],b=[...a,60];
  const plan=passage([a,b,a,a,[63,67],70],.25);
  for(const t of plan.attacks.slice(1))t.start+=.25;
  for(const mode of ['fixed','adaptive','wait']){
    const m=new ScoreFollower(plan,mode);
    for(const [i,t] of m.targets.entries()){
      m.observe(strike(i?t.notes:b,1+t.start));
      assert.equal(m.index,i+1,mode+' at strike '+(i+1));
      assert.equal(m.cueIndex(1+t.start),i+1);
      assert.equal(m.results[0].start,1);
    }
    assert.deepEqual(offsets(m),[]);
  }
  // If the first strike really was missed, preserve the other reading.
  const m=new ScoreFollower(plan,'fixed');
  for(const t of m.targets.slice(1))m.observe(strike(t.notes,1+t.start));
  assert.equal(m.index,plan.attacks.length);
  assert.equal(m.results[0].kind,'uncertain');
  assert.deepEqual(m.results[0].heard,[]);
  assert.deepEqual(offsets(m),[]);
});
test('Fixed still recovers real missed starts when later chords contain the opening pitches',()=>{
  const a=[62,66,70],b=[...a,60];
  for(const notes of [[a,a,b,a,a,72,74,76],[55,58,[62,55],58,55,58],[a,79,[82,86,...a],79,a,83]]){
    const m=new ScoreFollower(passage(notes,.24),'fixed');
    for(const t of m.targets.slice(1))m.observe(strike(t.notes,1+t.start));
    assert.equal(m.index,notes.length);
    assert.deepEqual(m.results[0].heard,[]);
    assert.ok(Math.abs(m.due(m.targets[0])-1)<1e-8);
    assert.deepEqual(offsets(m),[]);
  }
});
test('A stray opening key and an unconfirmed bass cannot overturn a correct restart',()=>{
  for(const weak of ['disputed','inferred','unverified']){
    const m=new ScoreFollower(passage([44,46,44,46,[44,38],46,48],.12),'fixed');
    m.observe(strike([46],.88));
    for(const [i,t] of m.targets.entries()){
      const h=strike(i===2?[44,38]:t.notes,1+t.start);
      if(i===2){
        if(weak==='disputed')h.evidence.disputed=[38];
        if(weak==='inferred')h.added=[38];
        if(weak==='unverified')h.evidence.verified=[44];
      }
      m.observe(h);
      assert.equal(m.index,i+1,weak);
    }
    assert.equal(m.anchor.time,1);
    assert.deepEqual(offsets(m),[]);
  }
});
test('Fixed rejects opening guesses from a lone, stale or disputed hit and honors a retry',()=>{
  for(const variation of ['stale','weak','retry','distant','tempo']){
    const m=new ScoreFollower(passage([48,50,52,53,55,57,59,60]),'fixed');
    m.observe(strike([variation==='distant'?55:50],1));
    if(variation==='tempo')m.setSpeed(1.1,1.1);
    const hit=strike([variation==='distant'?57:52],variation==='stale'?4:1.25);
    if(variation==='weak')hit.evidence.disputed=[52];
    if(variation!=='retry')m.observe(hit);
    assert.equal(m.index,0);
    assert.equal(m.anchor,null);
    m.observe(strike([48],5));
    assert.equal(m.index,1);
    assert.equal(m.anchor.time,5);
  }
});
test('An on-time substitution and the right next pitch stay local even when they form a later pair',()=>{
  for(const distance of [2,3,7,18,30])for(const wrong of [61,72]){
    const notes=Array.from({length:38},(_,i)=>21+i);
    notes.splice(2,2,60,64);
    notes.splice(2+distance,2,wrong,64);
    const m=new ScoreFollower(passage(notes));
    for(let i=0;i<4;i++)m.observe(strike([i===2?wrong:notes[i]],i*.25));
    assert.equal(m.index,4);
    assert.deepEqual(m.results.map(r=>r.heard[0]),[21,22,wrong,64]);
    assert.deepEqual(offsets(m),[]);
  }
});
test('Progressively longer skips require two, three or four exact strikes before moving',()=>{
  for(const [distance,required] of [[3,2],[4,3],[11,3],[12,4],[20,4]]){
    const m=new ScoreFollower(passage(Array.from({length:30},(_,i)=>40+i)));
    m.observe(strike([40],0));
    for(let i=0;i<required;i++){
      m.observe(strike([41+distance+i],(i+1)*.25));
      assert.equal(m.index,i+1===required?1+distance+required:1);
    }
    assert.ok(m.results.slice(1,1+distance).every(r=>r.kind==='uncertain'));
    assert.deepEqual(m.results.slice(-required).map(r=>r.heard),m.targets.slice(1+distance,m.index).map(t=>t.notes));
    assert.deepEqual(offsets(m),[]);
  }
});
test('A tentative skip cannot block a local correction or move the guide on timeout',()=>{
  for(const action of ['resume','timeout','speed','stop']){
    const m=new ScoreFollower(passage(Array.from({length:26},(_,i)=>40+i)));
    m.observe(strike([40],0));
    m.observe(strike([55],.25));
    m.observe(strike([56],.5));
    assert.equal(m.index,1);
    if(action==='resume'){
      m.observe(strike([41],.75));
      assert.equal(m.index,2);
      assert.deepEqual(m.results[1].heard,[41]);
    }else if(action==='timeout'){
      m.expire(1.5);
      assert.equal(m.index,1);
      assert.equal(m.cueIndex(1.5),1);
    }else if(action==='speed')m.setSpeed(1.2,.55);
    else m.close();
    assert.equal(m.recovery,null);
    assert.deepEqual(offsets(m),[]);
  }
});
test('Repeated chords keep the local reading until the first distinct chord confirms a skip',()=>{
  for(const skip of [false,true]){
    const plan=passage([40,42,44,...Array(4).fill([51,55]),[53,57],59],.2);
    const m=new ScoreFollower(plan);
    for(let i=0;i<3;i++)m.observe(strike(m.next.notes,i*.2));
    m.observe(strike([51,55],1));
    m.observe(strike([51,55],1.2));
    assert.equal(m.index,5);
    assert.deepEqual(offsets(m),[],'ambiguous repeats must not flash a late warning');
    m.observe(strike(skip?[53,57]:[51,55],1.4));
    assert.equal(m.index,skip?8:6);
    assert.deepEqual(offsets(m),skip?[]:[[3,400]]);
    if(skip)assert.deepEqual(m.results.slice(3).map(r=>r.heard),[[],[],[51,55],[51,55],[53,57]]);
  }
});
test('A long repeated figure stays local until a distinct pitch resolves a pause or a dropout',()=>{
  for(const mode of ['fixed','adaptive'])for(const skipped of [false,true]){
    const notes=[40,42,44,46,...Array.from({length:18},(_,i)=>52+2*(i%2)),58,60];
    notes[11]=[54,62];
    const m=new ScoreFollower(passage(notes,.125),mode);
    for(let i=0;i<4;i++)m.observe(strike(m.next.notes,i*.125));
    for(let i=0;i<8;i++){
      m.observe(strike([52+2*(i%2)],(14+i)*.125));
      assert.ok(m.index<=5+i,'repetitions alone cannot establish a skip');
    }
    m.observe(strike([skipped?58:52],22*.125));
    m.expire(20);
    assert.equal(m.index,skipped?23:13);
    assert.equal(m.results.filter(r=>r.heard.length).length,13);
    assert.equal(m.partial,null);
    if(mode==='fixed')assert.equal(m.due(m.next),m.index*.125);
  }
});
test('A shared pitch only confirms a distant move when the whole run fits its beats',()=>{
  for(const mode of ['fixed','adaptive'])for(const local of [true,false]){
    const m=new ScoreFollower(passage([48,50,52,54,56,58,60,62,50,64]),mode);
    m.observe(strike([48],0));
    const t=local?.25:1.5;
    m.observe(strike([60],t));
    m.observe(strike([62],t+.25));
    assert.equal(m.index,1);
    m.observe(strike([50],t+.5));
    assert.equal(m.index,local?2:9);
    if(mode==='fixed')assert.equal(m.due(m.next),m.index*.25);
  }
});
test('Paired deviations use the predictions before either beat moved the clock',()=>{
  for(const mode of ['fixed','adaptive'])for(const a of [-100,100])for(const b of [-100,100]){
    const m=new ScoreFollower(line(),mode);
    for(const [i,t] of m.targets.entries()){
      const start=t.start+(i===3?a:i===4?b:0)/1000;
      m.observe({...strike(t.notes,start),at:start+(i%2?.15:.30)});
    }
    assert.deepEqual(offsets(m),[[3,a],[4,b]]);
    assert.ok(Math.abs(m.speed-1)<.001);
    assert.ok(m.results.every(r=>!r.timing||r.offset===r.delta));
  }
});
test('Adaptive distinguishes a permanent shift in beat position from a new pace in either direction',()=>{
  for(const sign of [-1,1])for(const changeTempo of [true,false]){
    const m=new ScoreFollower(line());
    for(const [i,t] of m.targets.entries()){
      const offset=i<3?0:sign*(changeTempo?(i-2)*.1:.12);
      m.observe(strike(t.notes,t.start+offset));
    }
    assert.deepEqual(offsets(m),changeTempo?[]:[[3,120*sign]]);
    assert.ok(Math.abs(m.speed-(changeTempo?.5/(.5+sign*.1):1))<.05);
  }
});
test('Adaptive checks clear fast attacks symmetrically and drops unconfirmed feedback',()=>{
  for(const offset of [-80,80])for(const action of ['confirm','weak','stop','tempo']){
    const m=new ScoreFollower(passage([60,62,64,65,67,69],.125));
    for(let i=0;i<4;i++)m.observe(strike(m.next.notes,i*.125+(i===3?offset/1000:0)));
    assert.deepEqual(offsets(m),[]);
    if(action==='stop')m.close();
    else{
      if(action==='tempo')m.setSpeed(.9,.47);
      const next=strike([67],.5);
      if(action==='weak')next.evidence.attack=false;
      m.observe(next);
    }
    assert.deepEqual(offsets(m),action==='confirm'?[[3,offset]]:[]);
  }
});
