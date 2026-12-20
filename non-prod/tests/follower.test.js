const test=require('node:test');
const assert=require('node:assert/strict');
const {ScoreFollower,followTargets}=require('../../follower');
const {performancePlan}=require('../../rhythm');
const plan={seconds:.125,attacks:[60,62,64,65,67].map((note,i)=>({start:i*.5,notes:[note]}))};
const kinds=m=>m.results.map(r=>r.kind);

test('Fixed follows the clock and stays neutral without enough evidence',()=>{
  const m=new ScoreFollower(plan,false);
  m.expire(12);
  assert.equal(m.index,0);
  m.hear([60],12);
  m.hear([61],12.5);
  m.hear([64],13.18);
  m.expire(13.9);
  m.hear([67],14);
  assert.deepEqual(kinds(m),['correct','uncertain','correct','uncertain','correct']);
  assert.equal(m.next,undefined);
  assert.equal(m.speed,1);
});

test('Adaptive tempo learns a slower pulse and ignores a pitch mistake',()=>{
  const m=new ScoreFollower(plan);
  m.hear([60],0);
  m.hear([62],.75);
  const speed=m.speed;
  assert.ok(speed<1);
  m.hear([63],1.5);
  assert.equal(m.speed,speed);
  m.hear([65],2.25);
  m.hear([67],3);
  assert.ok(m.speed<speed);
  assert.equal(m.results.at(-1).kind,'correct');
});

test('Recognize a skipped pitch and ignore an extra attack just after onset',()=>{
  const m=new ScoreFollower(plan);
  m.hear([60],0);
  m.hear([61],.1);
  m.hear([64],.87);
  assert.deepEqual(kinds(m),['correct','uncertain','correct']);
  assert.deepEqual(m.next.notes,[65]);
});

test('Manual practice speed changes preserve score position',()=>{
  const m=new ScoreFollower(plan,false);
  m.hear([60],1);
  m.setSpeed(.5,1.25);
  assert.equal(m.due(m.next),1.75);
  m.hear([62],1.75);
  assert.equal(m.due(m.next),2.75);
});

test('MusicXML voices share one target and retain score tempo changes',()=>{
  const xmlPlan={attacks:[{tick:0,start:0,notes:[48]},{tick:0,start:0,notes:[64]},
    {tick:0,start:0,notes:[67]},{tick:4,start:.5,notes:[62]},{tick:8,start:1.5,notes:[63]}]};
  const original=structuredClone(xmlPlan);
  for(const [heard,result] of [[[67],'uncertain'],[[48,64,67],'correct'],[[48,63,67],'uncertain']]){
    const m=new ScoreFollower(xmlPlan,false);
    m.hear(heard,0);
    m.hear([62],.5);
    m.hear([63],1.5);
    assert.deepEqual(kinds(m),[result,'correct','correct']);
  }
  assert.deepEqual(xmlPlan,original);
});

test('Ties and rests do not require additional attacks',()=>{
  const event={notes:[60]};
  const bars=[[{event,size:16}],[{event,size:4,tied:true},{size:4},{event,size:4}]];
  assert.deepEqual(followTargets(performancePlan(bars,96)).map(t=>t.tick),[0,24]);
});

test('Starting at a later row excludes earlier notes from timing and results',()=>{
  for(const adaptive of [true,false]){
    const m=new ScoreFollower(plan,adaptive,8);
    assert.equal(m.targets.length,3);
    assert.equal(m.next.tick,8);
    m.hear([64],10);
    assert.deepEqual(kinds(m),['correct']);
    assert.equal(m.due(m.next),10.5);
  }
});

test('A MusicXML passage can start with a rest before a chord',()=>{
  const m=new ScoreFollower({attacks:[
    {tick:0,start:0,notes:[60]},{tick:17.5,start:2,notes:[64]},{tick:17.5,start:2,notes:[67]}
  ]},true,16);
  assert.deepEqual(m.next.notes,[64,67]);
  assert.equal(m.targets.length,1);
});

test('A partial cluster beyond detector capacity stays neutral',()=>{
  const notes=[48,50,52,53,55,60,61,63,66,68];
  const m=new ScoreFollower({attacks:[0,1,2].map(i=>({start:i,tick:i*4,notes}))});
  m.hear([60],0,true);
  m.hear(notes.slice(1),1,true);
  m.hear(notes,2,true);
  assert.deepEqual(kinds(m),['uncertain','uncertain','correct']);
});
