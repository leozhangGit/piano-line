'use strict';

// All score positions use sixteenth notes as units. MusicXML durations use
// divisions per quarter, while <type> describes the written note before
// dots and the tuplet ratio are applied.
const sameDuration=(a,b)=>Math.abs(a-b)<1e-7;
const sameVoice=(a,b)=>a.staff===b.staff&&a.voice===b.voice;
function durationShape(g,size=g.size){
  const ratio=g.actual&&g.normal?g.normal/g.actual:1;
  for(const [type,unit] of Object.entries(unitTicks)){
    for(let dots=0;dots<=2;dots++){
      if(sameDuration(unit*(2-2**-dots)*ratio,size))return {type,dots};
    }
  }
  return null;
}
function rhythmName(shape){
  if(!shape)return 'custom';
  return ['','dotted ','double-dotted '][shape.dots]+shape.type;
}
function beatCount(size,meter){
  const beats=size*Number(meter.split('/')[1])/16;
  let count=String(+beats.toFixed(3));
  if(!sameDuration(beats,Math.round(beats))){
    for(let d=2;d<=128;d++){
      const n=Math.round(beats*d);
      if(sameDuration(beats,n/d)){count=n+'/'+d;break}
    }
  }
  return count+(count==='1'||count.startsWith('1/')?' beat':' beats');
}
function durationLabel(g,meter){
  const name=rhythmName(durationShape(g));
  const kind=g.notes.length>1?'-note chord':g.notes.length?' note':' rest';
  return name[0].toUpperCase()+name.slice(1)+kind+' · '+beatCount(g.size,meter);
}
function rhythmPlan(bar,g){
  const lane=bar.groups.filter(item=>sameVoice(g,item));
  const i=lane.indexOf(g),previous=lane[i-1];
  const split=durationShape(g,g.size/2);
  const merge=durationShape(g,g.size*2);
  const wholeRest=previous&&!previous.notes.length&&sameDuration(previous.at,0)&&
    sameDuration(g.size*2,bar.length)&&!previous.actual;
  let splitWhy='',mergeWhy='';
  if(!split)splitWhy=g.type==='128th'?'128th notes are the shortest value.':'These halves need a more complex rhythm.';
  if(!previous)mergeWhy='No previous note or rest in this voice and bar.';
  else if(!sameDuration(previous.at+previous.size,g.at))mergeWhy='Merge needs adjacent notes or rests.';
  else if(!sameDuration(previous.size,g.size))mergeWhy='Merge needs two equal durations.';
  else if(previous.actual!==g.actual||previous.normal!==g.normal||previous.tuple==='stop'||g.tuple==='start'||
    (previous.tuple==='start'&&g.tuple==='stop'))mergeWhy='Merge would cross or erase a tuplet boundary.';
  else if(g.graces.length)mergeWhy='Merge would remove grace notes.';
  else if(previous.clef!==g.clef||previous.octave!==g.octave||previous.divisions!==g.divisions)
    mergeWhy='Merge cannot cross a change of clef, octave or divisions.';
  else if(!merge&&!wholeRest)mergeWhy='The combined duration needs more than one written value.';
  return {lane,previous,split,merge:merge||{type:'whole',dots:0,measure:true},splitWhy,mergeWhy};
}

// Return the notes in XML order, independent of their displayed pitch order.
// Only the leading note advances the cursor. A split must never cut a chord
// with independent releases or notes assigned to different staves.
function rhythmNodes(draft,g){
  const {nodes}=draft.source,base=nodes.get(g);
  if(child(base,'chord')||!child(base,'pitch')&&!child(base,'rest'))return null;
  const list=[base];
  let next=base.nextElementSibling;
  while(next?.localName==='note'&&child(next,'chord')&&!child(next,'grace')){
    list.push(next);
    next=next.nextElementSibling;
  }
  if(list.length!==Math.max(1,g.notes.length)||g.notes.some(n=>!list.includes(nodes.get(n))))return null;
  if(list.some(n=>!sameDuration(+value(n,'duration'),+value(base,'duration'))||
      n.querySelector('cue,tremolo,glissando,slide')||n.querySelectorAll('tuplet').length>1))return null;
  return list;
}
function rhythmOptions(draft,g){
  const bar=draft.score.bars[draft.index],plan=rhythmPlan(bar,g);
  const {previous}=plan;
  plan.notes=rhythmNodes(draft,g);
  if(!plan.notes)plan.splitWhy=plan.mergeWhy='This notation has independent durations or special markings.';
  if(!plan.mergeWhy){
    plan.prior=rhythmNodes(draft,previous);
    const messages=[];
    let el=plan.prior?.at(-1).nextElementSibling;
    while(el&&['direction','harmony','sound'].includes(el.localName)&&!el.querySelector('octave-shift')){
      messages.push(el);
      el=el.nextElementSibling;
    }
    if(el!==plan.notes[0])plan.mergeWhy='Merge would cross a voice change or special marking.';
    plan.messages=messages;
  }
  return plan;
}
function tieBackTarget(draft,g,p){
  if(!p||!draft.index||!sameDuration(g.at,0))return null;
  const bar=draft.score.bars[draft.index-1];
  const previous=bar.groups.findLast(item=>sameVoice(g,item));
  if(!previous||!sameDuration(previous.at+previous.size,bar.length))return null;
  const tone=previous.notes.find(n=>n.key===p.key);
  return tone?{previous,tone}:null;
}
function toggleTieBack(draft,g,p){
  const target=tieBackTarget(draft,g,p);
  if(!target)return;
  const {previous,tone}=target;
  toggleTie({...draft,index:draft.index-1},previous,tone);
}

function writeDuration(note,units,shape){
  child(note,'duration').textContent=String(units);
  const type=child(note,'type')||inOrder(note,'type',['dot','accidental','time-modification','stem','notehead','notehead-text','staff','beam','notations','lyric','play','listen']);
  type.textContent=shape.type;
  for(const dot of xmlChildren(note,'dot'))dot.remove();
  for(let i=0;i<shape.dots;i++)xmlInsert(note,'dot',type.nextSibling);
  const rest=child(note,'rest');
  if(shape.measure)rest.setAttribute('measure','yes');
  else rest?.removeAttribute('measure');
  if(rest||shape.type==='whole')child(note,'stem')?.remove();
}

// Some files use just one division per quarter. Raise the resolution of
// this measure only so that halves still have positive integer durations.
// Restore the inherited value at the next bar, including in multi-part files.
function setBarDivisions(measure,count){
  const attr=xmlChildren(measure,'attributes').find(a=>child(a,'divisions'));
  if(attr){child(attr,'divisions').textContent=String(count);return}
  const first=Array.from(measure.children).find(n=>n.localName!=='print');
  const a=first?.localName==='attributes'?first:xmlInsert(measure,'attributes',first||null);
  inOrder(a,'divisions',['key','time','staves','part-symbol','instruments','clef','staff-details','transpose','directive','measure-style'],count);
}
function refineDivisions(measure,divisions){
  if(measure.querySelectorAll('attributes > divisions').length>1)
    throw Error('Cannot subdivide a measure with changing timing divisions.');
  setBarDivisions(measure,divisions*2);
  const next=measure.nextElementSibling;
  if(next?.localName==='measure'&&!next.querySelector('attributes > divisions'))setBarDivisions(next,divisions);
  for(const node of measure.querySelectorAll('duration,offset')){
    if(Number.isFinite(+node.textContent))node.textContent=String(2*Number(node.textContent));
  }
  for(const [selector,attr] of [['note','attack'],['note','release'],['grace','make-time'],['sound','divisions']]){
    for(const node of measure.querySelectorAll(selector+'['+attr+']'))node.setAttribute(attr,2*Number(node.getAttribute(attr)));
  }
}

// Track the original beam groups by node identity. Only rebuild groups
// touched by an edit. Other voices and the composer's other groups stay put.
function beamRuns(draft,plan,merging=false){
  const runs=[];
  let run=[];
  for(const item of plan.lane){
    if(item.beam==='begin')run=[];
    if(item.beam)run.push(draft.source.nodes.get(item));
    if(item.beam==='end'){
      if(run.some(n=>n===plan.notes[0]||merging&&n===plan.prior[0]))runs.push(run);
      run=[];
    }
  }
  return runs;
}
function rebeam(notes){
  const levels=notes.map(note=>child(note,'rest')?0:Math.max(0,Math.log2(4/unitTicks[value(note,'type')])||0));
  for(const note of notes)xmlChildren(note,'beam').forEach(b=>b.remove());
  for(let i=0;i<notes.length;i++){
    for(let level=1;level<=levels[i];level++){
      const left=levels[i-1]>=level,right=levels[i+1]>=level;
      if(level===1&&!left&&!right)break;
      const kind=left?(right?'continue':'end'):right?'begin':levels[i-1]?'backward hook':'forward hook';
      const beam=inOrder(notes[i],'beam',['notations','lyric','play','listen'],kind);
      beam.setAttribute('number',level);
    }
  }
}

function splitRhythm(draft,g,selected){
  const plan=rhythmOptions(draft,g);
  if(plan.splitWhy)throw Error(plan.splitWhy);
  const {notes,split}=plan,first=notes[0],runs=beamRuns(draft,plan);
  if(!Number.isInteger(+value(first,'duration')/2))refineDivisions(first.parentElement,g.divisions);
  const half=+value(first,'duration')/2;
  const copies=[];
  for(const note of notes){
    const copy=note.cloneNode(true);
    // The two halves are independent attacks. External ties still meet the
    // old neighbors. A slur or tuplet ending here ends on the second half.
    removeTie(note,'start');
    removeTie(copy,'stop');
    for(const n of note.querySelectorAll('slur[type="stop"],tuplet[type="stop"],fermata'))removeNotation(n);
    for(const n of copy.querySelectorAll('notations > *')){
      if(n.localName==='tied'||n.localName==='fermata'||
        (['slur','tuplet'].includes(n.localName)&&n.getAttribute('type')==='stop'))continue;
      removeNotation(n);
    }
    for(const n of copy.querySelectorAll('accidental,lyric,beam'))n.remove();
    for(const attr of ['default-x','relative-x','id','attack'])copy.removeAttribute(attr);
    for(const n of copy.querySelectorAll('[id]'))n.removeAttribute('id');
    note.removeAttribute('release');
    writeDuration(note,half,split);
    writeDuration(copy,half,split);
    copies.push(copy);
  }
  notes.at(-1).after(...copies);
  if(runs.length){
    const run=runs[0];
    run.splice(run.indexOf(first)+1,0,copies[0]);
    rebeam(run);
  }else if(plan.lane.some(n=>n.beam))rebeam([first,copies[0]]);
  return {node:copies[0],key:selected?.key};
}

function joinTies(draft,previous,g){
  const {nodes}=draft.source;
  for(const p of previous.notes)if(p.start)removeTie(nodes.get(p),'start');
  for(const p of g.notes){
    if(!p.start)continue;
    const kept=previous.notes.find(n=>n.key===p.key);
    if(kept)putTie(nodes.get(kept),'start');
    else{
      const next=neighborGroups(draft,g,true)[0]?.notes.find(n=>n.midi===p.midi);
      removeTie(nodes.get(next),'stop');
    }
  }
}
function joinPhrases(draft,previous,g){
  const {nodes}=draft.source,base=nodes.get(previous),removed=nodes.get(g);
  // A phrase wholly inside the pair disappears. Longer phrases keep their
  // outside endpoint, unless the surviving item is a rest.
  for(const slur of removed.querySelectorAll('slur')){
    if(!slur.parentNode)continue;
    if(!previous.notes.length){removeSlur(draft,g,slur);continue}
    const internal=slur.getAttribute('type')==='stop'&&Array.from(base.querySelectorAll('slur[type="start"]'))
      .find(s=>(s.getAttribute('number')||'1')===(slur.getAttribute('number')||'1'));
    if(internal)removeNotation(internal);
    else notationContainer(base).append(slur);
  }
  for(const stop of removed.querySelectorAll('tuplet[type="stop"]'))notationContainer(base).append(stop);
  const fermata=removed.querySelector('fermata');
  if(fermata&&!base.querySelector('fermata'))notationContainer(base).append(fermata);
}
function keepDirectionTime(draft,element,units){
  if(element.localName==='harmony'&&draft.source.root.querySelector('identification > encoding > software')?.textContent==='Piano Line'){
    element.remove();
    return;
  }
  const old=child(element,'offset');
  const offset=old||inOrder(element,'offset',['footnote','level','voice','staff','sound','listening']);
  offset.textContent=String(Number(old?.textContent||0)-units);
  if(!old&&element.localName==='direction'&&child(element,'sound'))offset.setAttribute('sound','yes');
}
function mergeRhythm(draft,g,selected){
  const plan=rhythmOptions(draft,g);
  if(plan.mergeWhy)throw Error(plan.mergeWhy);
  const {previous,prior,notes,merge,messages}=plan,runs=beamRuns(draft,plan,true);
  const units=+value(notes[0],'duration');
  joinTies(draft,previous,g);
  joinPhrases(draft,previous,g);
  for(const message of messages)keepDirectionTime(draft,message,units);
  for(const n of prior)writeDuration(n,units*2,merge);
  for(const n of notes)n.remove();
  for(const run of runs)rebeam(run.filter(n=>n!==notes[0]));
  // The previous column may now contain a completely different chord or
  // a rest. Keep that column selected even if the other hand intervenes.
  return {node:prior[0],key:selected?.key};
}

// The editor reparses the document on every transaction. Recover the new
// selection from its XML element, never from an old, time-sorted index.
function checkedRhythmSelection(draft,data,edit){
  const old=draft.score.bars[draft.index],bar=data.score.bars[draft.index];
  const index=bar.groups.findIndex(g=>data.source.nodes.get(g)===edit.node);
  if(index<0||!sameDuration(bar.length,old.length)||!sameDuration(data.score.duration,draft.score.duration))
    throw Error('This edit would change the length of the score.');
  const untouched=new Map(bar.groups.map(g=>[data.source.nodes.get(g),g]));
  for(const g of old.groups){
    const node=draft.source.nodes.get(g),next=untouched.get(node);
    if(node===edit.node||g===old.groups[draft.group])continue;
    if(!next||!sameDuration(next.at,g.at)||!sameDuration(next.size,g.size))
      throw Error('This edit would move another note or voice.');
  }
  return index;
}
