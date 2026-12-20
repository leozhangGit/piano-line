const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {scoreTrial}=require('./piano-test');

test('An exact reading cannot override a more frequent incorrect set',()=>{
  const s=scoreTrial([48,60,64],[[48,60,64],[48,60,72],[],[48,60,72]]);
  assert.deepEqual(s,{detected:[48,60,72],missing:[64],extra:[72],hits:2,
    totalHits:7,totalExtra:2,exactFrames:1,total:4});
});
test('Missing readings do not produce a fabricated chord',()=>{
  const s=scoreTrial([48,60],[[],[48],[],[60]]);
  assert.deepEqual(s.detected,[]);
  assert.equal(s.exactFrames,0);
  assert.equal(s.totalHits,2);
});
test('All presets have matching two-second PCM samples available locally',()=>{
  const source=fs.readFileSync(require.resolve('./app'),'utf8').split('presets.forEach')[0];
  const notes=new Set([...source.matchAll(/\[([\d,]+)\]/g)].flatMap(m=>m[1].split(',')));
  assert.ok(notes.size>=26);
  for(const n of notes){
    const wav=fs.readFileSync(require.resolve('./samples/'+n+'.wav'));
    assert.equal(wav.toString('ascii',0,4),'RIFF');
    assert.equal(wav.readUInt32LE(24),44100);
    assert.equal(wav.readUInt32LE(40),44100*2*2);
  }
});
