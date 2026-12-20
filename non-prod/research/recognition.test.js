const test=require('node:test');
const assert=require('node:assert/strict');
const {PianoNetwork,NoteDetector}=require('./recognition');
const model=require('./models/piano.json');

function tone(key,reference=440){
  const bins=new Float32Array(8192).fill(-105);
  const binHz=48000/16384;
  const i=Math.round(reference*2**((key-69)/12)/binHz);
  bins.set([-40,-28,-25,-30,-48],i-2);
  return {bins,binHz,reference,threshold:.008,rms:.05,multiple:true};
}
test('Bundled model distinguishes independent pitches at alternate tuning',()=>{
  const net=new PianoNetwork(model);
  for(const key of [57,60,69,76]){
    const {bins,binHz,reference}=tone(key,432);
    const output=net.predict(bins,binHz,reference);
    assert.equal(output.length,88);
    assert.ok(output.every(n=>Number.isFinite(n)&&n>=0&&n<=1));
    assert.equal(output.indexOf(Math.max(...output))+21,key);
  }
});
test('AI applies the input gate, attack window and release',()=>{
  const d=new NoteDetector(new PianoNetwork(model));
  const frame=tone(69);
  d.step(frame,0);
  assert.deepEqual(d.notes,[]);
  for(let i=1;i<=12;i++)d.step(frame,i/30);
  assert.deepEqual(d.notes,[69]);
  d.step({...frame,rms:0},.55);
  assert.deepEqual(d.notes,[]);
});
test('AI caps simultaneous pitches and supports single-key practice',()=>{
  const net={bands:new Float32Array(114),predict:()=>new Float32Array(88).fill(.97)};
  for(const multiple of [true,false]){
    const detector=new NoteDetector(net);
    const frame={...tone(57),multiple};
    for(let i=0;i<=12;i++)detector.step(frame,i/30);
    assert.equal(detector.notes.length,multiple?10:1);
  }
});

const {StrikeTracker}=require('./recognition');
function trackFrames(makeFrame){
  const tracker=new StrikeTracker(),hits=[];
  for(let i=0;i<60;i++){
    const [notes,db,bin=80]=makeFrame(i);
    const recent=new Float32Array(1024).fill(-Infinity);
    recent[bin]=db;
    const hit=tracker.step({recent,binHz:2.75,reference:440,rms:10**(db/20),threshold:.008},i/30,notes);
    if(hit)hits.push(hit.notes);
  }
  return hits;
}
test('A fading note stays one attack through changing overtones and a brief dropout',()=>{
  assert.deepEqual(trackFrames(i=>i===18||i===19?[[],-80]:
    [i%3===0?[69,81]:[69],-15-i*.4]),[[69]]);
});
test('Two real strikes of the same key stay separate without a silent gap',()=>{
  assert.deepEqual(trackFrames(i=>[[69],-12-(i%30)*.9]),[[69],[69]]);
});
test('A new pitch can enter at constant volume and a release creates no attack',()=>{
  assert.deepEqual(trackFrames(i=>i<20?[[69],-20]:i<42?[[81],-20,160]:[[],-80]),[[69],[81]]);
});
test('Changing estimates during a chord release do not record each subset',()=>{
  assert.deepEqual(trackFrames(i=>[i<18?[48,52,55]:i<31?[48,55]:[48],-14-i*.4]),[[48,52,55]]);
});
