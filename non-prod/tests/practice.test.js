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
test('Only Wait holds the next beat indefinitely. Timed modes coast through silence after the first strike',()=>{
  for(const mode of ['adaptive','fixed','wait']){
    const m=new ScoreFollower(line(),mode);
    m.expire(80);
    assert.equal(m.index,0);
    m.observe(strike([60],81));
    m.expire(82.5);
    assert.equal(m.index,mode==='wait'?1:3);
    if(mode!=='wait'){
      assert.equal(m.next.notes[0],65);
      assert.deepEqual(m.results.slice(1).map(r=>r.kind),['uncertain','uncertain']);
      m.observe(strike([65],82.5));
      assert.equal(m.results.at(-1).kind,'correct');
    }
    m.expire(120);
    assert.equal(m.index,mode==='wait'?1:8);
  }
});
test('Adaptive recovers skipped notes, repeated phrases, false attacks and self-correction',()=>{
  const m=new ScoreFollower(line());
  m.hear([60],1);m.hear([62],1.5);m.hear([66],1.59);
  m.hear([69],3.5);
  assert.equal(m.index,6);
  m.hear([62],4);
  assert.equal(m.index,6);
  m.hear([64],4.5);
  assert.equal(m.index,3);
  m.hear([66],5);m.hear([65],5.15);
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
test('Blue cues advance on the beat while recognition of the last attack is pending',()=>{
  const m=new ScoreFollower(line(),'adaptive');
  m.observe(strike([60],1));
  m.expire(1.7-.40);
  assert.equal(m.index,1);
  assert.equal(m.cueIndex(1.7),2);
  m.observe({...strike([62],1.5),at:1.84});
  assert.equal(m.results.at(-1).delta,0);
  assert.equal(m.cueIndex(1.84),2);
});
test('Adaptive learns the actual pace and coasts at that speed when the player misses notes',()=>{
  const m=new ScoreFollower(line());
  [60,62,64,65].forEach((n,i)=>m.observe(strike([n],i*.65)));
  assert.ok(m.speed<.83&&m.speed>.75);
  assert.equal(m.results.some(r=>r.timing),false);
  m.expire(3.2);
  assert.equal(m.index,5);
  m.observe(strike([69],3.25));
  assert.equal(m.results.at(-1).kind,'correct');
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
