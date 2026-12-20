'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const c=vm.createContext({document:{documentElement:{style:{setProperty(){}}}}});
for(const file of ['score.js','notation.js','edit-score.js']){
  vm.runInContext(fs.readFileSync(require.resolve('../../'+file),'utf8'),c);
}
const pitch=(step,alter)=>c.pitchAtStep(step,'C',alter);

test('Staff steps cross octaves and respect the key and explicit natural',()=>{
  assert.equal(pitch(27).key,'b/3');
  assert.equal(pitch(28).midi,60);
  assert.equal(c.pitchAtStep(31,'G').key,'f#/4');
  assert.equal(c.pitchAtStep(31,'G',0).midi,65);
  assert.equal(c.pitchText(c.pitchAtStep(34,'F')),'B♭4');
  assert.equal(c.pitchText(pitch(28,1)),'C♯4');
  for(let step=5;step<=56;step++){
    for(const alter of [-2,-1,0,1,2]){
      const parts=c.pitchParts(pitch(step,alter).key);
      assert.equal(parts.step,step);
      assert.equal(parts.alter,alter);
    }
  }
});

test('Adding a chord tone avoids duplicates and the piano limits',()=>{
  const notes=[pitch(28),pitch(30)],g={notes,clef:'treble'};
  assert.equal(c.suggestedTone(g,notes[0],'C').midi,67);
  const altered={notes:[pitch(28),pitch(30,-1)]};
  assert.equal(c.suggestedTone(altered,altered.notes[0],'C').key,'g/4');
  assert.equal(c.suggestedTone({notes:[],clef:'bass'},undefined,'C').midi,40);
  assert.throws(()=>c.checkPitch(g,pitch(28)),/already/);
  assert.throws(()=>c.checkPitch(g,pitch(4)),/A0/);
  assert.throws(()=>c.checkPitch(g,pitch(57)),/C8/);
  for(const step of [5,56]){
    const edge=pitch(step);
    c.checkPitch(g,edge);
    const added=c.suggestedTone({notes:[edge]},edge,'C');
    assert.ok(added.midi>=21&&added.midi<=108&&added.midi!==edge.midi);
  }
});

const written=(at,p,staff=1)=>({at,staff,notes:[p],clef:staff===1?'treble':'bass',dots:0,graces:[]});
const measure=groups=>({key:'G',groups,length:16,clefs:['treble','bass']});
test('Accidentals carry only within one hand and octave, and reset each bar',()=>{
  const groups=[
    written(0,pitch(31,1)),written(1,pitch(31)),written(2,pitch(31)),
    written(2,pitch(31),2),written(3,pitch(38)),written(4,pitch(31,1)),
    written(5,{...pitch(31,1),forced:true}),written(6,{...pitch(31),stop:true})
  ];
  const layout=c.barLayout(measure(groups));
  assert.deepEqual(groups.map(g=>layout.accidentals.get(g)[0]),[null,'n',null,'n','n','#','#',null]);
  assert.equal(c.barLayout(measure([groups[2]])).accidentals.get(groups[2])[0],'n');
});

// Follow the editor through a reparse: every update creates fresh note
// objects. No selection or previous button state should be carried over.
function accidentalBar(key,groups){
  const bar={...measure(groups),key};
  const state=(i,k=0)=>{
    const g=groups[i],p=g.notes[k],layout=c.barLayout(bar);
    const context=layout.contexts.get(p);
    return {p,context,code:layout.accidentals.get(g)[k]};
  };
  function tap(i,sign,k=0){
    const {p,context}=state(i,k);
    const {next,force}=c.accidentalEdit(p,context,sign);
    c.checkPitch(groups[i],next,p);
    groups[i].notes[k]={...p,...next,forced:force};
    for(const g of groups)g.notes=g.notes.map(n=>({...n}));
    return state(i,k);
  }
  return {state,tap};
}

test('Key-signature flats and sharps can be shown and hidden without changing pitch',()=>{
  for(const [key,step,alter,code] of [['Db',34,-1,'b'],['G',31,1,'#']]){
    const {state,tap}=accidentalBar(key,[written(0,pitch(step,alter)),written(4,pitch(28))]);
    const original=state(0).p.midi;
    assert.equal(state(0).context.written,null);
    assert.equal(tap(0,alter).code,code);
    assert.equal(tap(1,-1).code,'b');
    assert.equal(state(0).context.written,alter);
    assert.equal(tap(0,alter).code,null);
    assert.equal(state(0).p.midi,original);
    assert.equal(state(1).code,'b');
    assert.equal(tap(0,0).code,'n');
    assert.equal(state(0).p.midi,original-alter);
    assert.equal(tap(0,0).code,null);
    assert.equal(state(0).p.midi,original);
  }
});

test('Removing an automatic natural inherits the earlier sharp and leaves the next pitch intact',()=>{
  const {state,tap}=accidentalBar('C',[written(0,pitch(32)),written(4,pitch(32)),written(8,pitch(32))]);
  assert.equal(tap(0,1).code,'#');
  assert.equal(state(1).context.written,0);
  assert.equal(tap(1,0).code,null);
  assert.equal(state(1).p.key,'g#/4');
  assert.equal(state(2).p.key,'g/4');
  assert.equal(state(2).code,'n');
  assert.equal(tap(0,1).code,null);
  assert.equal(state(1).code,'#');
  assert.equal(tap(1,1).code,null);
  assert.equal(state(2).code,null);
});

test('Switching symbols and chord tones replaces one sign, including double flats and sharps',()=>{
  const chord=written(0,pitch(28));
  chord.notes.push(pitch(32));
  const {state,tap}=accidentalBar('C',[chord]);
  assert.equal(tap(0,-2).code,'bb');
  assert.equal(tap(0,2,1).code,'##');
  assert.equal(state(0).p.midi,58);
  assert.equal(state(0,1).p.midi,69);
  assert.equal(tap(0,1).code,'#');
  assert.equal(tap(0,-1).code,'b');
  assert.equal(tap(0,-1).code,null);
  assert.equal(state(0,1).code,'##');
  assert.equal(tap(0,2,1).code,null);
  assert.equal(state(0,1).p.midi,67);
});

test('A tied-in accidental can show a reminder without affecting later attacks',()=>{
  const {state,tap}=accidentalBar('C',[written(0,{...pitch(28,1),stop:true}),written(4,pitch(28))]);
  assert.equal(state(0).context.source,'tie');
  assert.equal(tap(0,1).code,'#');
  assert.equal(tap(0,1).code,null);
  assert.equal(state(0).p.midi,61);
  assert.equal(state(1).code,null);
});

test('Moving XML indentation when a sign is reinserted does not count as a score edit',()=>{
  const xml='<note>\n  <accidental>natural</accidental>\n  <staff>1</staff>\n</note>';
  const restored=xml.replace('</accidental>\n  ','</accidental>');
  assert.equal(c.comparisonXML(xml),c.comparisonXML(restored));
  assert.notEqual(c.comparisonXML(xml),c.comparisonXML(xml.replace('natural','sharp')));
});

test('All five signs toggle independently against every inherited accidental',()=>{
  for(let earlier=-2;earlier<=2;earlier++)for(let sign=-2;sign<=2;sign++){
    const {state,tap}=accidentalBar('C',[written(0,pitch(28,earlier)),written(4,pitch(28,earlier))]);
    for(let repeat=0;repeat<3;repeat++){
      assert.equal(state(1).code,null);
      assert.equal(tap(1,sign).context.written,sign);
      assert.equal(state(1).p.midi,60+sign);
      assert.equal(tap(1,sign).code,null);
      assert.equal(state(1).p.midi,60+earlier);
    }
  }
});

test('Dense bars get more room and both voices share time columns',()=>{
  const groups=Array.from({length:16},(_,i)=>written(i,pitch(28,i%2)));
  const simple=c.barLayout(measure(groups.slice(0,3)));
  const dense=c.barLayout(measure([...groups,written(15,pitch(16),2)]));
  assert.ok(dense.width>simple.width);
  assert.equal(dense.position(15,dense.width),dense.position(15-1e-9,dense.width));
  for(let i=1;i<16;i++){
    assert.ok(dense.position(i,dense.width)-dense.position(i-1,dense.width)>=24);
  }
  assert.ok(dense.position(15,dense.width)<dense.width-15);
  const take=c.takeLayout(groups.map(g=>({size:1,event:{notes:[48,g.notes[0].midi]}})),'C',60,4);
  assert.ok(take.width>simple.width);
});

test('Tie and slur neighbors stay in one voice across the bar line',()=>{
  const a={staff:1,voice:'1'},b={...a},other={staff:1,voice:'2'},left={staff:2,voice:'1'};
  const draft={index:0,score:{bars:[{groups:[a,left]},{groups:[other,b]}]}};
  assert.equal(c.neighborGroups(draft,a,true)[0],b);
  draft.index=1;
  assert.equal(c.neighborGroups(draft,b,false)[0],a);
});

test('A long slur clears intermediate pitches and accidentals in either direction',()=>{
  for(const dir of [-1,1]){
    const notes=[0,18,31,26,8,0].map((offset,i)=>({
      x:20+42*i,top:80-offset,bottom:80+offset,accidental:i===2
    }));
    c.slurShape(notes,dir);
    const atPeak=dir<0?80-notes[2].top:notes[2].bottom-80;
    assert.ok(atPeak>=44-1e-6);
    assert.ok(atPeak<=60);
  }
});
