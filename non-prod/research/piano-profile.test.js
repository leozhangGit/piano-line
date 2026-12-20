const test=require('node:test');
const assert=require('node:assert/strict');
const {makeFingerprint,PianoProfile}=require('./piano-profile');
const peaks=entries=>new Map(entries.map(([key,level])=>[key,{key,level}]));
const learn=(key,entries)=>makeFingerprint(key,Array(5).fill(peaks(entries)),440);

test('Reject silence, unrelated pitches, a lower octave and too few readings',()=>{
  assert.equal(learn(60,[]),null);
  assert.equal(learn(60,[[62,-24]]),null);
  assert.equal(learn(60,[[48,-18],[60,-20]]),null);
  assert.equal(makeFingerprint(60,[peaks([[60,-20]])],440),null);
});
test('Learn the strength of overtones and separate a second key',()=>{
  const profile=new PianoProfile({
    48:learn(48,[[48,-18],[60,-21],[67,-27]]),
    64:learn(64,[[64,-22],[76,-25]])
  });
  assert.deepEqual(profile.estimate(peaks([[48,-22],[60,-25],[67,-31]]),[48,60,67]),[48]);
  assert.deepEqual(profile.estimate(peaks([[48,-22],[60,-25],[67,-31],[64,-20],[76,-23]]),[60,76]),[48,64]);
  assert.deepEqual(profile.estimate(peaks([[78,-24]]),[78]),[78]);
});
test('A partial profile keeps an unrelated key still present in the residual',()=>{
  const profile=new PianoProfile({48:learn(48,[[48,-15],[60,-18]])});
  assert.deepEqual(profile.estimate(peaks([[48,-15],[60,-18],[65,-21]]),[48,60,65]),[48,65]);
});

test('Recorded U1 covers 88 keys and recognizes the isolated endpoint fingerprints',()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const data=vm.runInNewContext(fs.readFileSync(require.resolve('./models/u1-profile.js'),'utf8')+'\nrecordedU1');
  const profile=new PianoProfile(data.shapes,data.tuning,data.strikes);
  assert.deepEqual(profile.keys,Array.from({length:88},(_,i)=>21+i));
  for(const n of profile.keys){
    for(const bands of [data.shapes[n],data.strikes[n]])
      assert.ok(Math.abs(Math.hypot(...bands.map(([,a])=>a))-1)<.00001);
  }
  for(const n of [21,69,108]){
    const bands=n===21?data.shapes[n]:data.strikes[n];
    assert.deepEqual(profile.estimate(peaks(bands.map(([k,a])=>[k,28*Math.log10(a)])),[]),[n]);
  }
  const bins=new Float32Array(8500).fill(-100);
  bins[4334]=-20;
  assert.ok(require('./harmony').pianoPeaks(bins,1,440,data.tuning).has(108));
  const {PianoNetwork}=require('./recognition');
  const scores=new PianoNetwork(require('./models/piano-u1.json')).predict(bins,1,440);
  assert.equal(scores.length,88);
  assert.ok(scores.every(Number.isFinite));
});
