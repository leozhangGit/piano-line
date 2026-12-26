'use strict';
// Integration tests against the same MusicXML DOM transformations used by
// the browser. jsdom is for local testing only, never bundled with the app.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {window}=new (require('jsdom').JSDOM)();
const {DOMParser,XMLSerializer,document}=window;
const c=vm.createContext({document,DOMParser,XMLSerializer,$:()=>({})});
for(const file of ['harmony','score','musicxml','notation','import','edit-score','edit-rhythm']){
  vm.runInContext(fs.readFileSync(require.resolve('../../'+file+'.js'),'utf8'),c,{filename:file+'.js'});
}
const time=n=>'<duration>'+n+'</duration>';
const bar=body=>'<measure number="1">'+body+'</measure>';
const note=(step='C',units=4,type='quarter',extra='',staff=1,voice=staff)=>
  '<note>'+(step?'<pitch><step>'+step+'</step><octave>4</octave></pitch>':'<rest/>')+time(units)+
  '<voice>'+voice+'</voice><type>'+type+'</type><staff>'+staff+'</staff>'+extra+'</note>';
const chord=(...args)=>note(...args).replace('<note>','<note><chord/>');
const rewind=units=>'<backup>'+time(units)+'</backup>';
const direction=(body,offset=0,staff=1)=>'<direction><direction-type>'+body+'</direction-type><offset>'+offset+
  '</offset><staff>'+staff+'</staff></direction>';
const mark=(name,offset,staff)=>direction('<dynamics><'+name+'/></dynamics>',offset,staff);
const wedge=(type,offset,staff)=>direction('<wedge number="2" type="'+type+'"/>',offset,staff);
const wrap=(body,d=4,tail='')=>'<score-partwise><part id="P1">'+
  bar('<attributes><divisions>'+d+'</divisions><staves>2</staves></attributes>'+body)+tail+'</part></score-partwise>';
const read=(xml,index=0,group=0)=>({...c.editableScore(xml,'Test'),index,group});
const current=d=>d.score.bars[d.index].groups[d.group];
const serialize=d=>new XMLSerializer().serializeToString(d.source.root.ownerDocument);
const edit=(d,kind='split',k=0)=>{
  const g=current(d);
  const result=(kind==='split'?c.splitRhythm:c.mergeRhythm)(d,g,g.notes[k]);
  const xml=serialize(d);
  const next=c.editableScore(xml,'Test',d.source.root);
  const index=c.checkedRhythmSelection(d,next,result);
  c.syncAutoHarmony(next,d.index,index);
  const reopened=read(serialize(next),d.index,index);
  assert.ok(Math.abs(reopened.score.duration-d.score.duration)<1e-9);
  assert.equal(reopened.score.bars.length,d.score.bars.length);
  return reopened;
};
const pitches=d=>Array.from(current(d).notes,n=>n.key);
const lane=(d,staff=1,voice=String(staff))=>Array.from(d.score.bars[d.index].groups.filter(g=>g.staff===staff&&g.voice===voice),g=>[g.at,g.size,...Array.from(g.notes,n=>n.key)]);
const clef=(staff,sign)=>'<attributes><clef number="'+staff+'"><sign>'+sign+'</sign><line>'+
  (sign==='G'?2:4)+'</line></clef></attributes>';
const forward=n=>'<forward>'+time(n)+'</forward>';
test('Apply a late-written lower clef to both voices on beat six, once',()=>{
  // The first voice crosses staves before a second voice supplies the clef.
  const body=forward(20)+note('A',2,'eighth','',2,1)+chord('C',2,'eighth','',2,1)+
    note('G',2,'eighth','',2,1)+rewind(24)+note('D',4,'quarter','',2)+forward(16);
  const tail=note('E',4,'quarter','',2);
  const xml=wrap(clef(2,'G')+body+clef(2,'F')+tail,4,bar(tail));
  const score=c.parseMusicXML(xml,'test'),[first,next]=score.bars;
  assert.equal(score.xml,xml);
  assert.deepEqual(Array.from(first.clefs),['treble','treble']);
  assert.deepEqual(Array.from(first.groups,g=>[g.at,g.clef]),
    [[0,'treble'],[20,'bass'],[20,'bass'],[22,'bass']]);
  assert.deepEqual(Array.from(c.barLayout(first).changes,m=>[m.at,m.hand,m.clef]),[[20,1,'bass']]);
  assert.deepEqual(Array.from(next.clefs),['treble','bass']);
  assert.equal(c.outgoingClefs(first,next.clefs),null);
  const noClefs=c.parseMusicXML(wrap(body+tail,4,bar(tail)),'test');
  assert.deepEqual(score.attacks,noClefs.attacks);
});
test('Warn only for changed staves, including clefs written at the end of a bar',()=>{
  const xml=wrap(note()+clef(2,'G'),4,bar(clef(2,'G')+note())+bar(clef(2,'F')+clef(1,'F')+note()));
  const [a,b,d]=c.parseMusicXML(xml,'test').bars;
  assert.equal(c.barLayout(a).changes.length,0);
  assert.deepEqual(Array.from(c.outgoingClefs(a,b.clefs)),[null,'treble']);
  assert.deepEqual(Array.from(c.outgoingClefs(b,d.clefs)),['bass','bass']);
  assert.equal(c.outgoingClefs(d,undefined),null);
});
test('Keep time-ordered clefs across silent columns and separate piano parts',()=>{
  const xml='<score-partwise><part id="P1">'+bar(note('G',3,'half','<dot/>'))+'</part><part id="P2">'+
    bar(clef(1,'G')+forward(1)+clef(1,'F')+forward(1)+note('A',1))+'</part></score-partwise>';
  const [a]=c.parseMusicXML(xml,'test').bars;
  const layout=c.barLayout(a);
  assert.deepEqual(Array.from(a.clefs),['treble','treble']);
  assert.deepEqual(Array.from(layout.changes,m=>[m.at,m.hand,m.clef]),[[4,1,'bass']]);
  assert.equal(a.groups.at(-1).clef,'bass');
  assert.ok(layout.position(4,layout.width)<layout.position(8,layout.width));
});
test('Hairpins cross bars and change successive strikes independently of playback speed',()=>{
  const xml=wrap(mark('p')+wedge('crescendo')+note().repeat(2),4,
    bar(wedge('continue')+note().repeat(2)+wedge('stop')+mark('f')+wedge('diminuendo')+
      note().repeat(2)+wedge('stop')+mark('mp')+note()));
  const score=c.parseMusicXML(xml,'test');
  for(const tempo of [60,120,180]){
    const {attacks}=c.importedPlan(score,tempo);
    assert.deepEqual(Array.from(attacks,a=>a.db),[-36,-31.75,-27.5,-23.25,-19,-24.5,-30]);
    assert.equal(attacks[4].start,240/tempo);
  }
  assert.equal(score.xml,xml);
});
test('Grand staff dynamics follow offsets and backups, keeping chord size separate from loudness',()=>{
  const xml=wrap(mark('p')+wedge('crescendo')+wedge('stop',8)+mark('f',8)+
    note()+chord('D')+note().repeat(2)+rewind(12)+note('G',4,'quarter','',2).repeat(3));
  const {attacks}=c.importedPlan(c.parseMusicXML(xml,'test'),120);
  assert.deepEqual(Array.from(attacks,a=>a.db),[-36,-36,-36,-27.5,-27.5,-19,-19]);
  assert.deepEqual(Array.from(attacks,a=>a.voices),[3,3,3,2,2,2,2]);
});
test('Independent hands can grow and fade at the same time without reattacking a tie',()=>{
  const bass=note('E',4,'quarter','',2);
  const xml=wrap(mark('p')+wedge('crescendo')+note('C',4,'quarter','<tie type="start"/>')+
    note('C',4,'quarter','<tie type="stop"/>')+wedge('stop')+mark('f')+note()+
    rewind(12)+mark('mf',0,2)+wedge('diminuendo',0,2)+bass.repeat(2)+wedge('stop',0,2)+mark('pp',0,2)+bass);
  const {attacks}=c.importedPlan(c.parseMusicXML(xml,'test'),120);
  assert.deepEqual(Array.from(attacks,a=>a.db),[-36,-25,-33,-19,-41]);
  assert.equal(attacks[0].end,1);
});
test('Unmarked hairpin destinations hold their new level and text directions use the next mark',()=>{
  const xml=wrap(wedge('diminuendo')+note().repeat(2)+wedge('stop')+note().repeat(2)+
    direction('<words>cresc.</words>')+note().repeat(2)+mark('f')+note());
  const {attacks}=c.parseMusicXML(xml,'test');
  assert.deepEqual(Array.from(attacks,a=>a.db),[-25,-29,-33,-33,-33,-26,-19]);
});
test('Split a chord, select the second half, keep the other hand in time and merge back',()=>{
  const d=read(wrap(note('G')+chord('C')+note('B')+rewind(8)+note('A',8,'half','',2)));
  const before=lane(d,2),a=edit(d,'split',1);
  assert.deepEqual(pitches(a),['c/4','g/4']);
  assert.equal(current(a).at,2);
  assert.equal(a.score.attacks.length,6);
  assert.deepEqual(lane(a,2),before);
  const b=edit(a,'merge');
  assert.deepEqual(lane(b),[[0,4,'c/4','g/4'],[4,4,'b/4']]);
  assert.deepEqual(lane(b,2),before);
  assert.equal(b.score.attacks.length,4);
});
test('Merging removes all pitches in only the second column of this voice',()=>{
  for(const first of ['C',null])for(const second of ['E',null]){
    const d=read(wrap(note(first)+note(second)+(second?chord('G'):'')+note('D')),0,1);
    const merged=edit(d,'merge');
    assert.deepEqual(lane(merged),[[0,8,...(first?['c/4']:[])],[8,4,'d/4']]);
    assert.equal(current(merged).at,0);
    const split=edit(merged);
    assert.deepEqual(pitches(split),first?['c/4']:[]);
    assert.equal(current(split).at,4);
  }
});
test('Independent voices, gaps, grace notes, mixed lengths and barlines cannot be swallowed',()=>{
  const cases=[
    [note('C')+note('D',2,'eighth'),1,/equal/],
    [note('C')+note('E',4,'quarter','',1,2),1,/previous/],
    [note('C')+'<forward>'+time(4)+'</forward>'+note('E'),1,/adjacent/],
    [note('C')+'<note><grace/><pitch><step>G</step><octave>5</octave></pitch></note>'+note('E'),1,/grace/],
    [note('C')+chord('D',2,'eighth'),0,/independent/],
  ];
  for(const [body,i,pattern] of cases){
    const d=read(wrap(body),0,i),xml=serialize(d);
    assert.throws(()=>edit(d,i?'merge':'split'),pattern);
    assert.equal(serialize(d),xml);
  }
});
test('Odd durations refine divisions, offsets and backup exactly and restore the next bar',()=>{
  const dir='<direction><direction-type><words>dolce</words></direction-type><offset>1</offset></direction>';
  const d=read(wrap(dir+note('D',1)+note('E',1)+rewind(2)+note('G',2,'half','',2),1,bar(note('B',1))));
  const a=edit(d);
  assert.deepEqual(lane(a),[[0,2,'d/4'],[2,2,'d/4'],[4,4,'e/4']]);
  assert.equal(a.score.bars[0].words[0].at,4);
  assert.deepEqual(lane(a,2),[[0,8,'g/4']]);
  assert.equal(a.score.bars[1].length,4);
  for(const n of a.source.root.querySelectorAll('duration'))assert.ok(Number.isInteger(+n.textContent)&&+n.textContent>0);
  assert.deepEqual(lane(edit(a,'merge')),[[0,4,'d/4'],[4,4,'e/4']]);
});
test('Dotted notes, double dots, a whole-measure rest and the 128th-note limit',()=>{
  for(const [units,dots] of [[6,1],[7,2]]){
    const d=read(wrap(note('C',units).replace('</type>','</type>'+'<dot/>'.repeat(dots))));
    const a=edit(d);
    assert.equal(current(a).type,'eighth');
    assert.equal(current(a).dots,dots);
    assert.equal(current(edit(a,'merge')).dots,dots);
  }
  const a=edit(read(wrap('<note><rest measure="yes"/>'+time(12)+'</note>')));
  assert.equal(current(a).type,'quarter');
  assert.equal(current(a).dots,1);
  assert.equal(a.source.root.querySelectorAll('rest[measure]').length,0);
  let d=read(wrap(note()));
  for(let i=0;i<5;i++)d=edit(d);
  assert.equal(current(d).type,'128th');
  assert.throws(()=>edit(d),/shortest/);
});
test('A tie can cross staves and bars in either direction without creating a hidden attack',()=>{
  const tied=(staff,type)=>note('C',4,'quarter','<tie type="'+type+'"/>',staff,1);
  for(const from of [1,2]){
    const xml=wrap(tied(from,'start'),4,bar(tied(3-from,'stop')));
    const d=read(xml,1),g=current(d),p=g.notes[0];
    assert.equal(d.score.xml,xml);
    assert.deepEqual(Array.from(d.score.attacks,a=>[a.staff,a.tick,a.until]),[[from,0,8]]);
    assert.equal(c.importedPlan(d.score,120).attacks[0].end,1);
    assert.equal(p.tieIn,d.score.bars[0].groups[0].notes[0].tieOut);
    c.toggleTieBack(d,g,p);
    const untied=read(serialize(d),1);
    assert.equal(untied.score.attacks.length,2);
    c.toggleTieBack(untied,current(untied),current(untied).notes[0]);
    const again=read(serialize(untied),1);
    assert.equal(again.score.attacks.length,1);
    c.deletePitch(again,current(again),current(again).notes[0]);
    assert.equal(again.source.root.querySelectorAll('tie,tied').length,0);
  }
  const reversed=read(wrap(forward(4)+tied(1,'stop')+rewind(8)+tied(2,'start')));
  assert.equal(reversed.score.attacks.length,1);
  assert.equal(reversed.score.attacks[0].until,8);
});
test('Tie resolution keeps separate voices independent and leaves unmatched attacks visible',()=>{
  const tied=(staff,voice,type)=>note('C',4,'quarter','<tie type="'+type+'"/>',staff,voice);
  for(const xml of [
    wrap(tied(1,1,'start')+tied(2,2,'stop')),
    wrap(tied(1,1,'start')+forward(4)+tied(2,1,'stop')),
    '<score-partwise><part>'+bar(tied(1,1,'start'))+'</part><part>'+bar(forward(4)+tied(2,1,'stop'))+'</part></score-partwise>'
  ]){
    const d=read(xml);
    assert.equal(d.score.attacks.length,2);
    assert.ok(d.score.bars[0].groups.every(g=>!g.notes[0].stop));
  }
  const parallel=read(wrap(tied(2,1,'start')+rewind(4)+tied(1,1,'start')+tied(1,1,'stop')));
  assert.deepEqual(Array.from(parallel.score.attacks,a=>[a.staff,a.until]),[[2,4],[1,8]]);
});
test('Tie to previous keeps the selected unison on the right staff after saving and reopening',()=>{
  const key=staff=>note('C',4,'quarter','',staff,1);
  for(const from of [1,2])for(const to of [1,2]){
    const xml=wrap(key(from),4,bar(key(1)+rewind(4)+key(2)));
    const d=read(xml,1,to-1);
    c.toggleTieBack(d,current(d),current(d).notes[0]);
    const again=read(serialize(d),1,to-1);
    const g=current(again);
    assert.equal(g.staff,to);
    assert.equal(g.notes[0].stop,true);
    assert.equal(again.score.bars[1].groups[2-to].notes[0].stop,false);
    assert.deepEqual(Array.from(again.score.attacks,a=>[a.staff,a.tick,a.until]),[[from,0,8],[3-to,4,8]]);
    c.toggleTieBack(again,g,g.notes[0]);
    const removed=read(serialize(again));
    assert.equal(removed.source.root.querySelectorAll('tie,tied').length,0);
    assert.equal(removed.score.attacks.length,3);
  }
});
test('Correcting a pitch with an unmatched tie stop preserves two separate attacks',()=>{
  const flags=type=>'<tie type="'+type+'"/><notations><tied type="'+type+'"/></notations>';
  const xml=wrap(note('C',4,'quarter',flags('start'))+note('D',4,'quarter',flags('stop')));
  const d=read(xml,0,1),g=current(d);
  assert.equal(d.score.xml,xml);
  assert.equal(g.notes[0].stop,false);
  assert.equal(d.source.root.querySelectorAll('[type="stop"]').length,2);
  c.replacePitch(d,g,g.notes[0],c.pitchAtStep(28,'C',0));
  const again=read(serialize(d),0,1);
  assert.equal(again.source.root.querySelectorAll('tie[type="stop"],tied[type="stop"]').length,0);
  assert.equal(again.source.root.querySelectorAll('tie[type="start"],tied[type="start"]').length,2);
  assert.deepEqual(Array.from(again.score.attacks,a=>[a.notes[0],a.tick]),[[60,0],[60,4]]);
  assert.equal(current(again).notes[0].stop,false);
});
test('Creating an intentional tie reuses an unmatched stop without duplicate MusicXML tags',()=>{
  const d=read(wrap(note('C')+note('C',4,'quarter','<tie type="stop"/><notations><tied type="stop"/></notations>')));
  c.toggleTie(d,current(d),current(d).notes[0]);
  const again=read(serialize(d));
  assert.equal(again.score.attacks.length,1);
  for(const tag of ['tie','tied'])assert.equal(again.source.root.querySelectorAll(tag+'[type="stop"]').length,1);
});
test('Splits move the outside ties, merge restores them and playback has the right attacks',()=>{
  const tie=t=>'<notations><tied type="'+t+'"/></notations>';
  const mid='<notations><tied type="stop"/><tied type="start"/></notations>';
  const d=read(wrap(note('C',4,'quarter',tie('start'))+note('C',4,'quarter',mid)+note('C',4,'quarter',tie('stop'))),0,1);
  assert.equal(d.score.attacks.length,1);
  const a=edit(d);
  assert.deepEqual(Array.from(a.score.attacks,x=>[x.tick,x.until]),[[0,6],[6,12]]);
  const b=edit(a,'merge');
  assert.deepEqual(Array.from(b.score.attacks,x=>[x.tick,x.until]),[[0,12]]);
  const q=read(wrap(note('E')+note('C',4,'quarter',tie('start'))+note('C',4,'quarter',tie('stop'))),0,1);
  const m=edit(q,'merge');
  assert.equal(m.source.root.querySelectorAll('tied,tie').length,0);
  assert.equal(m.score.attacks[1].tick,8);
});
test('First item in bar offers a reversible tie for an adjacent matching pitch only',()=>{
  const d=read(wrap(note('E'),4,bar(note('E')+chord('G'))),1);
  const g=current(d);
  assert.throws(()=>edit(d,'merge'),/previous/);
  assert.equal(c.tieBackTarget(d,g,g.notes[1]),null);
  c.toggleTieBack(d,g,g.notes[0]);
  const tied=read(serialize(d),1);
  assert.equal(tied.score.attacks.length,2);
  assert.equal(tied.score.attacks[0].until,8);
  assert.equal(tied.source.root.querySelectorAll('tie,tied').length,4);
  c.toggleTieBack(tied,current(tied),current(tied).notes[0]);
  assert.equal(read(serialize(tied)).score.attacks.length,3);
  const gap=read(wrap(note('E')+'<forward>'+time(4)+'</forward>',4,bar(note('E'))),1);
  assert.equal(c.tieBackTarget(gap,current(gap),current(gap).notes[0]),null);
});
test('Beamed triplet preserves group endpoints, second beam and slur after subdivision',()=>{
  const triplet=(step,beam,edge='')=>note(step,2,'eighth','<beam number="1">'+beam+'</beam>'+(edge?
    '<notations><tuplet type="'+edge+'"/><slur type="'+edge+'"/></notations>':''))
    .replace('<staff>','<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification><staff>');
  const run=triplet('C','begin','start')+triplet('D','continue')+triplet('E','end','stop');
  const a=edit(read(wrap(run+run,6),0,2));
  assert.equal(current(a).tuple,'stop');
  assert.equal(current(a).type,'16th');
  assert.equal(a.source.root.querySelectorAll('beam[number="2"]').length,2);
  assert.equal(a.source.root.querySelectorAll('slur').length,4);
  const b=edit(a,'merge');
  assert.equal(current(b).tuple,'stop');
  assert.equal(current(b).beam,'end');
  assert.equal(b.source.root.querySelectorAll('beam[number="2"]').length,0);
  assert.ok(Math.abs(b.score.bars[0].length-8)<1e-9);
  b.group++;
  assert.throws(()=>edit(b,'merge'),/tuplet/);
});
test('A merge keeps tempo and expression changes at their original musical time',()=>{
  const d=read(wrap(note('F')+'<direction><direction-type><words>poco</words></direction-type><sound tempo="72"/></direction>'+note('A')+note('C')),0,1);
  const a=edit(d,'merge');
  assert.equal(a.score.bars[0].words[0].at,4);
  assert.equal(a.score.tempos.at(-1).tick,4);
  assert.equal(c.importedPlan(a.score,96).duration,c.importedPlan(d.score,96).duration);
});
test('Splitting a marked note keeps the original fingering and a single printed sharp',()=>{
  const marks='<notations><technical><fingering>2</fingering></technical><articulations><accent/></articulations></notations>';
  const marked=note('F',4,'quarter',marks).replace('<octave>','<alter>1</alter><octave>')
    .replace('<staff>','<accidental>sharp</accidental><staff>');
  const d=edit(read(wrap(marked+note('F'))));
  assert.deepEqual(lane(d),[[0,2,'f#/4'],[2,2,'f#/4'],[4,4,'f/4']]);
  assert.equal(d.source.root.querySelectorAll('fingering').length,1);
  assert.equal(d.source.root.querySelectorAll('accent').length,1);
  const bar=d.score.bars[0],layout=c.barLayout(bar);
  assert.deepEqual(Array.from(bar.groups,g=>layout.accidentals.get(g)[0]),['#',null,'n']);
});
test('A second voice on the same staff keeps its own attacks while the first voice is split',()=>{
  const d=read(wrap(note('D',8,'half')+rewind(8)+note('A',4,'quarter','',1,2)+note('B',4,'quarter','',1,2)));
  const other=lane(d,1,'2');
  const split=edit(d);
  assert.equal(current(split).voice,'1');
  assert.equal(current(split).at,4);
  assert.deepEqual(lane(split,1,'2'),other);
  const joined=edit(split,'merge');
  assert.deepEqual(lane(joined,1,'2'),other);
  assert.deepEqual(lane(joined),[[0,8,'d/4']]);
});
for(const file of ['rhythm','interpretation']){
  vm.runInContext(fs.readFileSync(require.resolve('../../'+file+'.js'),'utf8'),c,{filename:file+'.js'});
}
function interpret(events,bpm=120,beats=4){
  const source=structuredClone(events);
  const bars=c.interpretedBars(events,bpm,beats,60);
  assert.deepEqual(events,source);
  for(const bar of bars){
    const lengths=Array.from(bar.hands,h=>h.reduce((v,n)=>v+n.size*3,0));
    assert.equal(lengths[0],lengths[1]);
    assert.ok(lengths[0]<=beats*12);
  }
  const xml=c.musicXML(bars,{split:60,title:'Interpretation',bpm,beats,key:'C'});
  assert.doesNotMatch(xml,/undefined|NaN|<duration>0<|<duration>\d+\./);
  const d=read(xml);
  assert.deepEqual(Array.from(d.score.attacks,a=>a.notes[0]).sort(),events.flatMap(e=>e.notes).sort());
  return d;
}
const hit=(start,end,...notes)=>({start,end,notes,db:-25});
test('An interpreted triplet can be played back, edited and merged while a bass note holds',()=>{
  const d=interpret([{...hit(0,1,48,60),ends:{48:1,60:.14}},hit(.165,.32,62),hit(.335,.48,64),hit(.5,1,65)]);
  assert.deepEqual(lane(d,2),[[0,8,'c/3']]);
  const scaled=Array.from(c.importedPlan(d.score,60).attacks,a=>Math.round(a.start*300));
  assert.deepEqual(scaled,[0,0,100,200,300]);
  assert.equal((d.score.xml.match(/<actual-notes>3/g)||[]).length,3);
  const split=edit(d),restored=edit(split,'merge');
  assert.deepEqual(lane(restored),lane(d));
});
test('Pedal-like overlap preserves repeated melody attacks and independent held bass notes',()=>{
  const d=interpret([hit(0,2,48,64),hit(.5,1.9,64),hit(1,1.8,65),hit(1.5,2,67)]);
  assert.equal(lane(d,2).length,1);
  assert.equal(lane(d,2)[0][1],16);
  assert.equal(d.score.attacks.length,5);
});
test('Written durations, rests, staccato and dotted notes survive a MusicXML round trip',()=>{
  const d=interpret([hit(0,.75,60),hit(.75,.84,62),hit(1,1.5,64),hit(2,2.5,65)]);
  assert.match(d.score.xml,/<dot\/>/);
  assert.match(d.score.xml,/<staccato\/>/);
  assert.ok(lane(d).some(n=>n.length===2));
});
test('Mixed hands, variable timing, repeated notes and releases keep each strike and bar length',()=>{
  let seed=320;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for(let i=0;i<35;i++){
    let time=0;
    const events=Array.from({length:14},()=>{
      const start=time;
      time+=.08+random()*.5;
      return hit(start,time+random()*.7,55+Math.floor(random()*11));
    });
    interpret(events,80+i*2,2+i%3);
  }
});
test('A triplet followed by a full beat of silence retains the rest and correctly aligned downbeat',()=>{
  const d=interpret([hit(0,.14,60),hit(.165,.31,62),hit(.335,.48,64),hit(1,1.5,65)]);
  assert.equal((d.score.xml.match(/<actual-notes>3/g)||[]).length,3);
  assert.equal(d.score.attacks.at(-1).tick,8);
  assert.ok(lane(d).some(group=>group[1]===4&&group.length===2));
});
