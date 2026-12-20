'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {ScoreFollower}=require('../../follower');

// Six rows of four bars, plus the blank row available after a full take.
function score(){
  const moves=[];
  const children=Array.from({length:7},(_,i)=>({
    anchors:[{tick:i*64,x:50}],heads:[{tick:i*64}],querySelectorAll:()=>[],
    append(cursor){cursor.parentNode=this;cursor.isConnected=true}
  }));
  const staff={children,childElementCount:children.length,clientHeight:540,scrollTop:0,querySelectorAll:()=>[],
    scrollTo({top,behavior}){this.scrollTop=top;moves.push([top/180,behavior])}};
  const elements={staff,meter:{value:'4/4'},takes:{options:[{}]},seek:{}};
  const scope=vm.createContext({
    $:id=>elements[id]??={},document:{documentElement:{style:{setProperty(){}}},createElement:()=>({style:{}})},
    matchMedia:()=>({matches:false}),ScoreFollower,mode:'paused',events:[{}],displayPitch(){},
    performance:{now:()=>0},setMode(){},update(){},time:0,start:0,lastFrameSeconds:0,
    performancePlan:()=>({seconds:1,duration:384,attacks:children.slice(0,6).map((_,i)=>({
      start:i*64,end:i*64+1,notes:[60]
    }))}),sounding:[],current:null,pitch:null,harmony:null,identifyChord:()=>null
  });
  const run=source=>vm.runInContext(source,scope);
  for(const file of ['score','playback','follow'])run(fs.readFileSync(require.resolve('../../'+file),'utf8'));
  run('scoreBars=Array(24)');
  return {run,staff,moves,elements};
}

test('Playback centers each new row once and ignores a trailing blank recording row',()=>{
  const {run,moves}=score();
  run('running=true');
  for(let row=0;row<6;row++)run('position='+row*64+';showPosition();position++;showPosition()');
  assert.deepEqual(moves.map(m=>m[0]),[0,0,1,2,3,3]);
  assert.equal(moves[2][1],'smooth');
});

test('Seek and resume center the current MusicXML row even after scrolling away',()=>{
  const {run,staff,elements}=score();
  run('imported={bars:Array.from({length:21},(_,i)=>({start:i*16}))};scoreBars=imported.bars;plan.tickAt=t=>t');
  elements.seek.value=128;
  elements.seek.oninput();
  assert.equal(staff.scrollTop,180);
  run('goToRow(3,false);showPosition(true)');
  assert.equal(staff.scrollTop,180);
  elements.seek.value=320;
  elements.seek.oninput();
  assert.equal(staff.scrollTop,540);
  elements.seek.value=0;
  elements.seek.oninput();
  assert.equal(staff.scrollTop,0);
});

test('Follow keeps the chosen first row at the top until the third row starts',()=>{
  for(const mode of ['adaptive','fixed']){
    const {run,moves,elements}=score();
    elements.followMode={value:mode};
    run('markTarget=()=>[];goToRow(2,false);startPractice(practiceStart())');
    const matcher=run('practice.matcher');
    assert.equal(matcher.next.tick,128);
    for(let i=2;i<5;i++){
      matcher.hear([60],i*64);
      run('paintPractice()');
    }
    assert.deepEqual(moves.map(m=>m[0]),[2,2,2,3,3]);
    assert.equal(moves[1][1],'instant');
  }
});

test('Follow remembers the selected MusicXML measure across permission and layout changes',()=>{
  const {run,staff}=score();
  run('markTarget=()=>[];imported={bars:Array.from({length:24},(_,i)=>({start:i*16})),tempos:[{bpm:96}]}');
  run('goToRow(1,false);const passage=practiceStart();goToRow(0,false);startPractice(passage)');
  assert.equal(run('practice.matcher.next.tick'),64);
  assert.equal(staff.scrollTop,180);
  staff.children.forEach((row,i)=>row.heads=[{tick:i*32}]);
  run('perRow=2;redrawPractice()');
  assert.equal(staff.scrollTop,360);
});
