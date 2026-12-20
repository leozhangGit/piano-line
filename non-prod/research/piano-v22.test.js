'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {V2Detector,V22Detector,singleKeyDetector}=require('./piano-v2');
const model={...require('./models/v2'),decoder:require('./models/v21')};
const bass=require('./models/v22-bass.json');
test('V2.2 uses the same F1 spectra in browser and offline tools',()=>{
  assert.equal(fs.readFileSync(__dirname+'/models/v22.js','utf8'),'const pianoV22='+fs.readFileSync(__dirname+'/models/v22-bass.json','utf8').trim()+';\n');
  assert.equal(bass.length,40);
  assert.equal(singleKeyDetector(model).constructor,V2Detector);
  assert.equal(singleKeyDetector({...model,bass}).constructor,V22Detector);
});
test('A ringing octave needs multiple renewed harmonics',()=>{
  const d=singleKeyDetector({...model,bass});
  d.repeatFloor.fill(.002);
  d.mag.fill(.002);
  assert.equal(d.upperAttack(69),false);
  d.mag[41]=.01;
  assert.equal(d.upperAttack(69),false);
  d.mag[82]=.01;
  assert.equal(d.upperAttack(69),true);
});
