// Reuse the browser's B, C and reconstruction scores when training the gate.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {PianoOctaveHybrid}=require('../piano-v66');
const {PianoOctave}=require('../piano-v64');
const net=new PianoOctaveHybrid(new PianoOctave({reference:440},'c',require('../models/v64b')),
  {combined:require('../models/v65')});
for(const name of ['fit','check']){
  const file=ext=>path.join(process.argv[2],name+'.'+ext);
  const data=fs.readFileSync(file('features')),d=new Float32Array(data.buffer,data.byteOffset,data.length/4);
  assert.equal(d.length%243,0);
  const rows=new Float32Array(d.length/243*41);
  for(let j=0,i=0;j<d.length;j+=243,i+=41){
    const x=net.evidence(d.subarray(j+8,j+243),d[j+7]);
    assert.ok(x.length===33&&x.every(Number.isFinite));
    rows.set(d.subarray(j,j+8),i);
    rows.set(x,i+8);
  }
  fs.writeFileSync(file('scores'),Buffer.from(rows.buffer));
  console.log(name,rows.length/41,'scored');
}
