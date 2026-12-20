'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const folder=path.resolve(__dirname,'../..');
const load=name=>require(path.join(folder,name));
const create=load('recognizer'),base=load('models/general-1'),motion=load('models/general-2');
const {measureKey,profileReference,migrateProfile,validProfile}=load('piano-profile');
const {octaveExercise}=load('piano-test');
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
    const before=create(model),after=create(model,.008,440,{60:[[262,.9],[525,.55]]});
    assert.notDeepEqual(before.keys[39].bins,after.keys[39].bins);
    assert.deepEqual(after.keys[39].bins.map(p=>p.bin),[24,49]);
    assert.deepEqual(before.keys[40],after.keys[40]);
    assert.deepEqual(create(model).keys[39],before.keys[39]);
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
  const inspect=(model,threshold,reference,profile)=>{
    assert.equal(threshold,.008);
    assert.equal(reference,440);
    assert.equal(profile,null);
    calls++;
    return create(model,threshold,reference,profile);
  };
  const rows=trials.map(t=>scorePianoCase(inspect,[base,{...base,motion}],t,44100,.008));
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
