'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const folder=path.resolve(__dirname,'../..');
const load=name=>require(path.join(folder,name));
const create=load('recognizer'),base=load('models/general-1'),motion=load('models/general-2');
const {measureKey,profileReference,migrateProfile,validProfile}=load('piano-profile');
const {octaveExercise,memoryExercise}=load('piano-test');
const clips=new Map();
for(const file of fs.readdirSync(folder+'/samples').filter(f=>f.endsWith('.wav'))){
  const b=fs.readFileSync(folder+'/samples/'+file),offset=b.indexOf('data')+8;
  clips.set(parseInt(file),Float32Array.from(new Int16Array(b.buffer,b.byteOffset+offset,b.readUInt32LE(offset-4)/2),x=>x/32768));
}
test('Two production models and no research resources',()=>{
  const html=fs.readFileSync(folder+'/index.html','utf8');
  assert.deepEqual(fs.readdirSync(folder+'/models').filter(n=>!n.startsWith('.')).sort(),['general-1.js','general-2.js']);
  assert.deepEqual([...html.matchAll(/<option value="general-\d">([^<]+)</g)].map(m=>m[1]),['General Piano Model 1','General Piano Model 2']);
  assert.doesNotMatch(html,/non-prod|\bV[2-7]\b|\.json|Standard \(DSP\)|Enhanced \(AI\)|Yamaha/);
});
test('The settings UI, calibration and worklet always load current asset versions',()=>{
  const html=fs.readFileSync(folder+'/index.html','utf8');
  for(const [,url] of html.matchAll(/(?:src|href)="(?!#|data:|https:)([^"]+)"/g)){
    const file=url.split('?')[0];
    const digest=createHash('sha256').update(fs.readFileSync(path.join(folder,file))).digest('hex').slice(0,12);
    assert.equal(url,file+'?v='+digest,'Run python3 non-prod/package.py to update '+file);
  }
  assert.match(html,/<script src="recognizer\.js\?v=[a-f0-9]+" id="recognizerScript">/);
});
test('Calibration recognizes all 26 sample keys and rejects adjacent keys and octaves',()=>{
  assert.equal(clips.size,26);
  for(const [key,x] of clips){
    const sample=x.subarray(0,Math.round(.44*44100));
    assert.ok(measureKey(sample,44100,key,440),String(key));
    for(const offset of [-12,-1,1,12])assert.equal(measureKey(sample,44100,key+offset,440),null,key+' offset '+offset);
  }
  assert.equal(measureKey(new Float32Array(22050),44100,60,440),null);
});
test('Tuning needs three agreeing measurements and works at other sample rates',()=>{
  for(const rate of [44100,48000,96000]){
    const p={reference:440,tunings:{}};
    for(const key of [60,64,67]){
      const hz=442*2**((key-69)/12);
      const x=Float32Array.from({length:rate*.44},(_,i)=>.25*Math.sin(2*Math.PI*i*hz/rate));
      p.tunings[key]=measureKey(x,rate,key,440).tuning;
      assert.equal(profileReference(p),key===67?442:440);
    }
    p.tunings[72]=428;
    assert.equal(profileReference(p),442);
  }
});
test('An existing local fingerprint is imported without its original audio',()=>{
  assert.equal(migrateProfile(null),null);
  const old=migrateProfile({reference:440,shapes:{60:[[60,.8],[72,.6]]}});
  assert.ok(validProfile(old));
  assert.equal(validProfile({...old,partials:{19:[[88,1]]}}),false);
  assert.equal(validProfile({...old,partials:{60:[[220,Infinity]]}}),false);
  assert.equal(validProfile({...old,partials:{60:[[NaN,.7]]}}),false);
  assert.equal(profileReference(old),440);
});
for(const [name,model] of [['General Piano Model 1',base],['General Piano Model 2',{...base,motion}]]){
  test(name+' changes only measured tracking bins and keeps profiles isolated',()=>{
    const before=create(model),after=create(model,before.threshold,440,{60:[[262,.9],[525,.55]]});
    assert.notDeepEqual(before.keys[39].bins,after.keys[39].bins);
    assert.deepEqual(after.keys[39].bins.map(p=>p.bin),[24,49]);
    assert.deepEqual(before.keys[40],after.keys[40]);
    assert.deepEqual(create(model).keys[39],before.keys[39]);
  });
  test(name+' hears soft strikes once on Medium and reserves very quiet strikes for High',()=>{
    const wave=memoryExercise(clips,[
      [43,.2,.5,.11],[60,1.1,.5,.11],[72,2,.5,.11],[64,2.7,.3,.07]
    ],44100);
    const detect=(threshold,input=wave)=>{
      const d=create(model,threshold),hits=[];
      d.practice=true;
      const receive=e=>{if(e.note)hits.push(e.notes)};
      d.feed(input,44100,receive);
      d.finish(receive);
      return hits;
    };
    assert.deepEqual(detect(.018),[]);
    assert.deepEqual(detect(.008),[],'previous Medium');
    assert.deepEqual(detect(),[[43],[60],[72]]);
    assert.deepEqual(detect(.003),[[43],[60],[72],[64]]);
    // Steady hum with damped low-frequency thumps, no piano keys.
    const background=Float32Array.from({length:88200},(_,i)=>{
      const t=i/44100,u=t%.69;
      return .006*Math.sin(2*Math.PI*60*t)+.035*Math.exp(-39*u)*Math.sin(2*Math.PI*90*u);
    });
    assert.deepEqual(detect(undefined,background),[]);
  });
  test(name+' follows repeated ringing keys without counting a held key twice in Wait',()=>{
    const {ScoreFollower}=load('follower');
    for(const [gap,offset] of [[.25,.25],[.25,.255],[.18,.25],[.5,.25],[0,.25]]){
      const sequence=gap?Array.from({length:5},(_,i)=>[48,offset+i*gap,.35,i%2?.75:1]):[[48,offset,1,1]];
      const d=create(model),m=new ScoreFollower({attacks:Array.from({length:6},(_,tick)=>({
        tick,start:tick*.25,notes:[48]
      }))},'wait');
      d.practice=true;
      const receive=e=>{if(e.note)m.observe(e)};
      d.feed(memoryExercise(clips,sequence,44100),44100,receive);
      d.finish(receive);
      assert.equal(m.index,sequence.length,'repeat gap '+gap+' offset '+offset);
    }
  });
  test(name+' keeps the opening cue steady through provisional overtones',()=>{
    const {ScoreFollower}=load('follower');
    for(const key of [43,62]){
      const plan={attacks:[key,65,69].map((n,tick)=>({tick,start:.25*tick,notes:[n]}))};
      const d=create(model),followers=['fixed','adaptive','wait'].map(mode=>new ScoreFollower(plan,mode));
      d.practice=true;
      const receive=e=>{
        for(const m of followers){
          const before=m.cueIndex(d.count/44100);
          if(e.preview)m.preview(e.candidate);
          else if(e.note)m.observe(e);
          assert.ok(m.cueIndex(d.count/44100)>=before);
        }
      };
      d.preview=receive;
      d.feed(memoryExercise(clips,[[key,.25,.15,1]],44100),44100,receive);
      d.finish(receive);
      for(const m of followers)assert.equal(m.index,1);
    }
  });
  test(name+' previews verified fast pitches before the next strike without altering detector events',()=>{
    const {ScoreFollower}=load('follower'),{memoryPassages}=load('piano-test');
    const seq=memoryPassages.steps.sequence;
    const wave=memoryExercise(clips,seq,44100);
    const plan={attacks:seq.map(([n,start],tick)=>({tick,start,notes:[n]}))};
    const followers=['fixed','adaptive','wait'].map(mode=>new ScoreFollower(plan,mode));
    const d=create(model),events=[],early=new Set();
    d.practice=true;
    d.preview=e=>{
      const now=d.count/44100;
      for(const m of followers){
        const i=m.index;
        m.preview(e.candidate);
        assert.equal(m.index,i);
        assert.equal(m.results.length,i);
        const lead=m.cueIndex(now)-i;
        assert.ok(lead===0||!m.wait&&lead===1);
        if(lead&&e.candidate?.early&&now<m.targets[i+1].start+.02)early.add(i);
      }
    };
    const send=e=>{
      const {evidence,...event}=e;
      events.push(event);
      if(e.note)for(const m of followers)m.observe(e);
    };
    d.feed(wave,44100,send);d.finish(send);
    assert.ok(early.size>=4,'most fast notes should have a timely cue');
    for(const m of followers)assert.equal(m.index,seq.length,'complete the fast return to a ringing key');
    // Hold the first occurrence across the return and omit the new
    // strike. The ringing note must not advance Wait.
    const held=seq.slice(0,5).map((x,i)=>i===3?[x[0],x[1],.75,x[3]]:x);
    const wait=new ScoreFollower(plan,'wait'),listener=create(model);
    listener.practice=true;
    const receive=e=>{if(e.note)wait.observe(e)};
    listener.feed(memoryExercise(clips,held,44100),44100,receive);
    listener.finish(receive);
    assert.equal(wait.index,5);
    const baseline=[],plain=create(model),collect=e=>baseline.push(e);
    plain.feed(wave,44100,collect);plain.finish(collect);
    assert.deepEqual(events,baseline);
  });
  test(name+' preserves its octave policy on the same sample',()=>{
    const x=octaveExercise(clips.get(43),clips.get(55),44100,440*2**(-2/12),18);
    const d=create(model),hits=[],send=e=>{if(e.notes)hits.push(e.notes)};
    for(let i=0;i<x.length;i+=128)d.feed(x.subarray(i,i+128),44100,send);
    d.finish(send);
    assert.deepEqual(hits,model.motion?[[43],[43,55]]:[[43,55],[43,55]]);
  });
}
test('One fixed suite runs every chord and passage on both models without calibration',()=>{
  const {pianoCases,scorePianoCase,chordTestCount,chordTestKeys}=load('piano-test');
  const inputs=new Map(chordTestKeys.map(k=>[k,clips.get(k)]));
  const trials=[...pianoCases(inputs,44100)];
  assert.equal(trials.length,chordTestCount);
  assert.equal(new Set(trials.map(t=>t.name)).size,21);
  assert.equal(trials.filter(t=>t.expected.length===1).length,13);
  let calls=0;
  const medium=create(base).threshold;
  const inspect=(model,threshold,reference,profile)=>{
    assert.equal(threshold,medium);
    assert.equal(reference,440);
    assert.equal(profile,null);
    calls++;
    return create(model,threshold,reference,profile);
  };
  const rows=trials.map(t=>scorePianoCase(inspect,[base,{...base,motion}],t,44100,medium));
  assert.equal(calls,42);
  assert.deepEqual([0,1].map(i=>rows.filter(r=>!r.results[i].exact).map(r=>r.name)),
    [['F major','Octave check'],['F major']]);
});
test('Each case gets one score including repeats, missing notes, timing and extra strikes',()=>{
  const {exactCase}=load('piano-test');
  const first={start:.25,notes:[60,64]},second={start:.47,notes:[60]};
  assert.ok(exactCase([first],[{start:.005,notes:[64,60]}]));
  assert.ok(!exactCase([first],[first,first]));
  assert.ok(!exactCase([first],[{start:.25,notes:[60]}]));
  assert.ok(!exactCase([second],[first]));
  assert.ok(!exactCase([first,second],[first]));
  assert.ok(exactCase([first,second],[first,{...second,start:.54}]));
  assert.ok(!exactCase([first,second],[first,{...second,start:.541}]));
});
