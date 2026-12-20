const test=require('node:test'),assert=require('node:assert/strict');
const {inferPulse,groupedAttacks}=require('../../interpretation');
const timeline=starts=>{
  const groups=starts.map(start=>({start}));
  inferPulse(groups,.5,4);
  return groups.map(g=>g.at);
};
test('Phrase context distinguishes human quarter notes, eighths, dots, sixteenths and triplets',()=>{
  assert.deepEqual(timeline([0,.47,1.01,1.47,2]),[0,12,24,36,48]);
  assert.deepEqual(timeline([0,.245,.505,1]),[0,6,12,24]);
  assert.deepEqual(timeline([0,.75,1]),[0,18,24]);
  assert.deepEqual(timeline([0,.125,.25,.375,.50]),[0,3,6,9,12]);
  assert.deepEqual(timeline([0,.165,.335,.50]),[0,4,8,12]);
});
test('Local tempo follows a gradual slowdown without inventing rests',()=>{
  assert.deepEqual(timeline([0,.5,1.03,1.6,2.2,2.85,3.55]),[0,12,24,36,48,60,72]);
});
test('Near-simultaneous keys group, but repeated pitches and arpeggios remain distinct',()=>{
  const events=[0,.022,.041,.072,.16,.25].map((start,i)=>({start,end:.6,notes:[[60,64,67,67,69,72][i]],db:-20}));
  assert.deepEqual(groupedAttacks(events,.5).map(g=>g.notes),[[60,64,67],[67],[69],[72]]);
});
