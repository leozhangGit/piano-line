'use strict';

const barDialog=$('barEditor'),barCanvas=$('barCanvas');
let draft=null,barAudio=null;
const activeGroup=()=>draft.score.bars[draft.index].groups[draft.group];
const activeTone=()=>activeGroup().notes[draft.k];
const selectedBar=()=>draft.score.bars[draft.index];
const sameColumn=(a,b)=>notationTime(a.at)===notationTime(b.at);

function stopBarAudio(){
  if(!barAudio)return;
  clearTimeout(barAudio.timer);
  barAudio.output.disconnect();
  for(const voice of barAudio.voices)voice?.stop();
  barAudio=null;
  $('editListen').querySelector('span').textContent='Play bar';
  $('editListen').querySelector('use').setAttribute('href','#play');
}
$('editListen').onclick=()=>{
  if(barAudio){stopBarAudio();return}
  const ctx=audio(),output=ctx.createGain();
  const music=importedPlan(draft.score,draft.bpm);
  const bar=selectedBar(),from=music.secondsAt(bar.start),until=music.secondsAt(bar.start+bar.length);
  const time=ctx.currentTime+.025,voices=[];
  output.connect(pianoOutput(ctx));
  for(const a of music.attacks){
    if(a.end<=from||a.start>=until)continue;
    for(const midi of a.notes){
      voices.push(playPianoNote(ctx,output,midi,time+Math.max(0,a.start-from),
        time+Math.min(a.end,until)-from,a));
    }
  }
  barAudio={output,voices,timer:setTimeout(stopBarAudio,1000*(until-from)+240)};
  $('editListen').querySelector('span').textContent='Stop';
  $('editListen').querySelector('use').setAttribute('href','#stop');
};

function editAlert(message=''){
  $('editError').textContent=message;
  $('editError').hidden=!message;
  if(message)$('editError').scrollIntoView({block:'nearest'});
}
function refreshEditor(){
  const bar=selectedBar();
  draft.changed=comparisonXML(draft.score.xml)!==draft.original;
  const compact=innerWidth>720&&innerHeight<=790;
  const height=Math.round(Math.max(244,Math.min(365,innerHeight*(compact ? .35 : .395))));
  const editorLayout=barLayout(bar);
  draft.accidentals=editorLayout.contexts;
  const width=Math.ceil(Math.max(barCanvas.parentElement.clientWidth,600,Math.max(1.18,height/244)*(192+editorLayout.width)));
  barCanvas.style.width=width+'px';
  barCanvas.style.height=height+'px';
  engrave(barCanvas,[bar],{width,height,key:bar.key,first:draft.index,editor:true,editorLayout});
  const column=document.createElement('div');
  column.className='selected-time';
  barCanvas.append(column);
  for(const hit of barCanvas.targets){
    const {group,k,x,y,scale}=hit,g=bar.groups[group];
    const button=document.createElement('button');
    button.className='edit-hit';
    button.dataset.group=group;
    button.dataset.index=k;
    const size=Math.max(18,Math.min(31,scale*21));
    Object.assign(button.style,{width:size+'px',height:size+'px',left:(x-size/2)+'px',top:(y-size/2)+'px'});
    button.title=pitchText(g.notes[k])+' · '+(g.staff===1?'Right hand':'Left hand');
    button.setAttribute('aria-label',button.title+', beat '+beatLabel(g));
    button.tabIndex=-1;
    barCanvas.append(button);
  }
  showSelection();
}
function beatLabel(g){
  const denominator=Number(selectedBar().meter.split('/')[1]);
  return String(+(1+g.at*denominator/16).toFixed(2));
}
function choosePitch(group,k=0,play=false){
  if(group!==draft.group&&!addWords())return;
  draft.group=group;
  draft.k=k;
  editAlert();
  showSelection();
  if(play&&activeTone()&&!barAudio)tone(activeTone().midi,.36);
}
function showRhythm(g,p){
  const {previous,split,merge,splitWhy,mergeWhy}=rhythmOptions(draft,g);
  const back=tieBackTarget(draft,g,p);
  $('editLength').textContent=durationLabel(g,selectedBar().meter);
  $('editSplit').disabled=!!splitWhy;
  $('editMerge').disabled=!!mergeWhy;
  const kind=g.notes.length>1?'-note chords':g.notes.length?' notes':' rests';
  const splitText=splitWhy||'Split into two '+rhythmName(split)+kind+'.';
  let mergeText=mergeWhy;
  if(!previous&&draft.index&&g.at===0)
    mergeText=back?(back.tone.start?pitchText(p)+' is tied from bar '+draft.index+'.':'Merge stops at the barline. Tie '+pitchText(p)+' instead.'):
      'Merge stops at the barline. Only matching pitches can tie.';
  if(!mergeWhy){
    const keep=previous.notes.length>1?'the previous chord':previous.notes.length?pitchText(previous.notes[0]):'the rest';
    mergeText='Merge keeps '+keep+' for '+(merge.measure?'the whole bar':beatCount(g.size*2,selectedBar().meter))+'.';
  }
  $('editSplit').title=$('splitHint').textContent=splitText;
  $('editMerge').title=$('mergeHint').textContent=mergeText;
  $('editTieBack').hidden=!back;
  $('editTieBack').setAttribute('aria-pressed',!!back?.tone.start);
  $('editTieBack').textContent=back?.tone.start?'Remove previous tie':'Tie to previous';
}
function showSelection(){
  const bar=selectedBar(),g=activeGroup(),p=activeTone();
  const hit=barCanvas.targets.find(t=>t.group===draft.group&&t.k===draft.k);
  const scroller=barCanvas.parentElement;
  if(hit){
    barCanvas.querySelector('.selected-time').style.left=hit.x+'px';
    if(hit.x<scroller.scrollLeft+30||hit.x>scroller.scrollLeft+scroller.clientWidth-30)
      scroller.scrollLeft=Math.max(0,hit.x-scroller.clientWidth/2);
  }
  for(const button of barCanvas.querySelectorAll('.edit-hit')){
    const active=+button.dataset.group===draft.group&&+button.dataset.index===draft.k;
    button.setAttribute('aria-pressed',active);
  }
  const row=$('editPitches');
  row.replaceChildren();
  bar.groups.forEach((group,i)=>{
    if(!sameColumn(group,g))return;
    for(let k=0;k<Math.max(1,group.notes.length);k++){
      const b=document.createElement('button'),hand=document.createElement('small');
      hand.textContent=group.staff===1?'RH':'LH';
      b.append(hand,pitchText(group.notes[k]));
      b.setAttribute('aria-pressed',i===draft.group&&k===draft.k);
      b.onclick=()=>choosePitch(i,k,true);
      row.append(b);
    }
  });
  const context=draft.accidentals.get(p);
  const details=['Beat '+beatLabel(g),g.staff===1?'Right hand':'Left hand'];
  if(p&&g.octave)details.push(g.octave<0?'8va':'8vb');
  let hint=p?'Tap a highlighted accidental again to remove it.':'Use Add pitch to replace this rest.';
  if(context?.written===null&&(context.inherited||context.source!=='key')){
    const symbol=['𝄫','♭','♮','♯','𝄪'][context.inherited+2];
    details.push(symbol+' from '+({key:'key signature',bar:'earlier in bar',tie:'tie'})[context.source]);
    if(context.inherited)hint='Tap ♮ to cancel the '+symbol+' or tap '+symbol+' to show a reminder.';
  }
  $('editPosition').textContent=details.join(' · ');
  showRhythm(g,p);
  $('editPrevious').disabled=sameColumn(bar.groups[0],g);
  $('editNext').disabled=sameColumn(bar.groups.at(-1),g);
  $('editUndo').disabled=!draft.undo.length;
  $('editRedo').disabled=!draft.redo.length;
  $('editDelete').disabled=!p;
  $('editFinger').disabled=!p;
  $('editFinger').value=p?.finger||'';
  $('editDynamic').value=directionAt(bar,g,'marks')[0]?.mark||'';
  for(const b of barDialog.querySelectorAll('[data-alter],[data-step],[data-sign]')){
    b.disabled=!p;
    const {sign,alter}=b.dataset;
    if(alter!==undefined){
      const active=context?.written===+alter;
      b.setAttribute('aria-pressed',active);
      const name=b.getAttribute('aria-label');
      b.title=name;
      if(active){
        const target=pitchText(accidentalEdit(p,context,+alter).next);
        b.title='Remove '+name.toLowerCase()+' → '+target;
        hint=context.written===context.inherited?
          'Tap '+b.textContent+' again to hide the reminder. The pitch stays '+target+'.':
          'Tap '+b.textContent+' again to remove it and return to '+target+'.';
      }
    }
    if(sign)b.setAttribute('aria-pressed',sign==='tie'?!!p?.start:sign==='slur'?g.slurs.some(s=>s.type==='start'):g.signs.includes(sign));
  }
  $('accidentalHint').textContent=hint;
  $('editAdd').title=p?'Add another pitch here, then adjust it with the arrows':'Turn the rest into a note';
  $('editWords').replaceChildren();
  for(const word of directionAt(bar,g,'words')){
    const b=document.createElement('button');
    b.textContent=word.text+'  ×';
    b.title='Remove '+word.text;
    b.onclick=()=>changeBar(()=>editDirection(draft,g,'words','',word));
    $('editWords').append(b);
  }
  $('editApply').disabled=!draft.changed&&!$('editText').value.trim();
  $('editStatus').textContent=draft.replace?'Updates your edited copy':'Creates a copy in Library';
}

function snapshot(){
  return {xml:draft.score.xml,group:draft.group,k:draft.k};
}
function restoreBar(state){
  const data=editableScore(state.xml,draft.title);
  Object.assign(draft,data,{group:state.group,k:state.k});
  refreshEditor();
}
function changeBar(mutate){
  stopBarAudio();
  const before=snapshot();
  try{
    const result=mutate();
    const root=draft.source.root;
    let xml=new XMLSerializer().serializeToString(root.ownerDocument);
    if(xml===before.xml)return;
    const data=editableScore(xml,draft.title,root);
    const rhythm=!!result?.node;
    const key=rhythm?result.key:result;
    const selection=rhythm?checkedRhythmSelection(draft,data,result):draft.group;
    const updated=data.score.bars[draft.index].groups[selection];
    // On merge, the surviving event was already present. Only a remaining
    // event in the other hand at the removed onset needs a new chord name.
    const changedOnset=rhythm&&updated.at<activeGroup().at?
      data.score.bars[draft.index].groups.findIndex(g=>sameColumn(g,activeGroup())):selection;
    if(changedOnset>=0&&(rhythm||updated.notes.map(n=>n.midi).join()!==activeGroup().notes.map(n=>n.midi).join())
      &&syncAutoHarmony(data,draft.index,changedOnset)){
      data.score.xml=xml=new XMLSerializer().serializeToString(root.ownerDocument);
    }
    Object.assign(draft,data,{group:selection});
    const g=activeGroup();
    const found=g.notes.findIndex(n=>n.key===key);
    draft.k=found>=0?found:Math.max(0,Math.min(draft.k,g.notes.length-1));
    draft.undo.push(before);
    // Bound draft history even for large orchestral source files.
    if(draft.undo.length>Math.max(2,Math.min(50,Math.floor(24000000/xml.length))))draft.undo.shift();
    draft.redo=[];
    editAlert();
    refreshEditor();
    return true;
  }catch(error){
    if(draft.undo.at(-1)===before)draft.undo.pop();
    restoreBar(before);
    editAlert(error.message);
    return false;
  }
}
function historyStep(back){
  const from=back?draft.undo:draft.redo,to=back?draft.redo:draft.undo;
  if(!from.length)return;
  stopBarAudio();
  to.push(snapshot());
  restoreBar(from.pop());
  editAlert();
}
function movePitch(distance){
  const g=activeGroup(),p=activeTone(),bar=selectedBar();
  if(!p)return;
  changeBar(()=>{
    const {step,alter}=pitchParts(p.key);
    const next=pitchAtStep(step+distance,bar.key,Math.abs(distance)===7?alter:undefined);
    replacePitch(draft,g,p,next);
    return next.key;
  });
}
function toggleAccidental(alter){
  const g=activeGroup(),p=activeTone();
  if(!p)return;
  changeBar(()=>{
    const {next,force}=accidentalEdit(p,draft.accidentals.get(p),alter);
    replacePitch(draft,g,p,next,force);
    return next.key;
  });
}
function addTone(){
  const g=activeGroup();
  changeBar(()=>{
    const pitch=suggestedTone(g,activeTone(),selectedBar().key);
    addPitch(draft,g,pitch);
    return pitch.key;
  });
}
function deleteTone(){
  if(activeTone())changeBar(()=>deletePitch(draft,activeGroup(),activeTone()));
}
function addWords(){
  const input=$('editText'),content=input.value.trim();
  if(!content)return true;
  if(!changeBar(()=>editDirection(draft,activeGroup(),'words',content)))return false;
  input.value='';
  return true;
}

function openBarEditor(index,initial){
  if(recording()||!scoreBars[index])return;
  pausePlayback();
  const title=scoreTitle(),bpm=scoreTempo();
  try{
    const xml=imported?.xml??musicXML(scoreBars,{title,bpm,key:$('key').value,beats:parseInt($('meter').value),split:+$('split').value});
    const data=editableScore(xml,title);
    const bar=data.score.bars[index];
    if(!bar.groups.length)throw Error('This empty measure has no written notes or rests to edit.');
    let group=bar.groups.findIndex(g=>g.notes.length),k=0;
    if(initial?.group!==undefined){group=initial.group;k=initial.k}
    else if(initial){
      const i=bar.groups.findIndex(g=>Math.abs(bar.start+g.at-initial.tick)<1e-6&&g.notes.some(n=>n.midi===initial.midi));
      if(i>=0){group=i;k=bar.groups[i].notes.findIndex(n=>n.midi===initial.midi)}
    }
    // Compare like-for-like after adding and then removing a reminder sign.
    data.score.xml=new XMLSerializer().serializeToString(data.source.root.ownerDocument);
    const original=comparisonXML(data.score.xml);
    draft={...data,index,title,bpm,group:Math.max(0,group),k,original,undo:[],redo:[],replace:!!imported?.edited};
    $('barTitle').textContent='Edit bar '+(index+1);
    $('editSource').textContent=title+' · '+bar.meter+' · '+bpm+' BPM';
    $('editText').value='';
    $('editMarks').open=innerWidth>600&&innerHeight>645;
    editAlert();
    barDialog.showModal();
    barCanvas.parentElement.scrollLeft=0;
    barDialog.querySelector('.edit-body').scrollTop=0;
    refreshEditor();
    $('editListen').focus({preventScroll:true});
  }catch(error){
    if(barDialog.open)barDialog.close();
    $('alert').textContent='Could not edit the bar. '+error.message;
    $('alert').hidden=false;
  }
}
function applyBar(){
  if(!addWords()||!draft.changed)return;
  const {score,replace,bpm}=draft;
  const top=firstRow;
  const title=scoreTitle();
  stopBarAudio();
  stopPlayback();
  score.edited=true;
  score.playbackBpm=bpm;
  if(!imported&&!scoreLibrary.current&&events.length)rememberTake();
  barDialog.close();
  showImported(score);
  if(replace)scoreLibrary.update();
  else scoreLibrary.add('Edited',title);
  goToRow(top,false);
  $('status').textContent='Edited';
}
function editBarAt(event,pointed=true){
  const button=event.target.closest('.bar-hit');
  if(!button||recording()||barDialog.open)return;
  const row=button.parentElement,rect=row.getBoundingClientRect();
  const index=+button.dataset.bar;
  let picked;
  if(pointed){
    const x=event.clientX-rect.x,y=event.clientY-rect.y;
    const points=imported?row.targets.filter(t=>t.start===scoreBars[index].start):row.heads;
    const distance=t=>Math.hypot(x-t.x,y-t.y);
    picked=points.reduce((a,b)=>!a||distance(b)<distance(a)?b:a,null);
    if(picked&&distance(picked)>32)picked=null;
  }
  openBarEditor(index,picked);
}
// Use the system double-click interval for a mouse. Touch browsers don't
// consistently emit dblclick, so match two short taps on the same bar.
const staffSurface=$('staff');
if(navigator.maxTouchPoints>0)document.querySelector('.edit-hint').textContent='Double-tap a bar to edit';
let barPress=null,lastBarTap=null;
function clearBarTaps(){barPress=lastBarTap=null}
staffSurface.addEventListener('scroll',clearBarTaps);
staffSurface.addEventListener('pointercancel',clearBarTaps);
staffSurface.addEventListener('pointerdown',event=>{
  const button=event.target.closest('.bar-hit');
  if(!button||!event.isPrimary||event.button!==0||event.pointerType==='mouse'){
    clearBarTaps();
    return;
  }
  barPress={button,id:event.pointerId,x:event.clientX,y:event.clientY,time:event.timeStamp};
});
staffSurface.addEventListener('pointermove',event=>{
  if(barPress?.id===event.pointerId&&Math.hypot(event.clientX-barPress.x,event.clientY-barPress.y)>12)clearBarTaps();
});
staffSurface.addEventListener('dblclick',event=>editBarAt(event));
staffSurface.addEventListener('click',event=>{
  const tap=barPress,previous=lastBarTap;
  clearBarTaps();
  if(!tap){
    // Native keyboard and assistive technology activation of the button.
    if(event.detail===0&&!event.pointerType)editBarAt(event,false);
    return;
  }
  if(tap.button!==event.target.closest('.bar-hit')||event.timeStamp-tap.time>400)return;
  if(previous?.button===tap.button&&tap.time-previous.time<=400&&
      Math.hypot(tap.x-previous.x,tap.y-previous.y)<=28)editBarAt(event);
  else lastBarTap=tap;
});
function pointedTone(event){
  const rect=barCanvas.getBoundingClientRect(),x=event.clientX-rect.x,y=event.clientY-rect.y;
  let picked=null,best=36;
  for(const point of barCanvas.targets){
    const d=Math.hypot(x-point.x,y-point.y);
    if(d<best){best=d;picked=point}
  }
  return picked;
}
// Dragging gives one undo step, regardless of the number of lines crossed.
let pitchDrag=null;
barCanvas.onpointerdown=event=>{
  if(!event.isPrimary||event.button!==0||!event.target.closest('.edit-hit'))return;
  const point=pointedTone(event);
  if(!point)return;
  choosePitch(point.group,point.k);
  if(!activeTone())return;
  barCanvas.setPointerCapture(event.pointerId);
  pitchDrag={point,id:event.pointerId,origin:event.clientY,steps:0};
};
barCanvas.onpointermove=event=>{
  if(!pitchDrag||pitchDrag.id!==event.pointerId)return;
  const drag=pitchDrag,{point}=drag;
  const dy=drag.origin-event.clientY;
  if(!drag.ghost&&Math.abs(dy)<5)return;
  if(!drag.ghost){
    drag.ghost=document.createElement('div');
    drag.ghost.className='pitch-ghost';
    drag.ghost.classList.toggle('flip',point.x>barCanvas.clientWidth-85);
    drag.ghost.append(document.createElement('span'));
    barCanvas.append(drag.ghost);
  }
  const {step}=pitchParts(activeTone().key);
  const size=5*point.scale;
  drag.steps=Math.round(dy/size);
  const newPitch=drag.steps?pitchAtStep(step+drag.steps,selectedBar().key):activeTone();
  drag.ghost.style.left=point.x+'px';
  drag.ghost.style.top=Math.max(13,Math.min(barCanvas.clientHeight-13,point.y-drag.steps*size))+'px';
  drag.ghost.firstChild.textContent=pitchText(newPitch);
};
barCanvas.onlostpointercapture=barCanvas.onpointercancel=()=>{
  pitchDrag?.ghost?.remove();
  pitchDrag=null;
};
barCanvas.onpointerup=event=>{
  if(!pitchDrag||pitchDrag.id!==event.pointerId)return;
  const drag=pitchDrag;
  pitchDrag=null;
  drag.ghost?.remove();
  if(drag.steps)movePitch(drag.steps);
  if(activeTone()&&!barAudio)tone(activeTone().midi,.36);
};
barCanvas.onclick=event=>{
  // Captured pointer clicks land on the canvas after pointerup.
  if(event.detail)return;
  const button=event.target.closest('.edit-hit');
  if(button)choosePitch(+button.dataset.group,+button.dataset.index,true);
};
for(const b of barDialog.querySelectorAll('[data-step]'))b.onclick=()=>movePitch(+b.dataset.step);
for(const b of barDialog.querySelectorAll('[data-alter]'))b.onclick=()=>toggleAccidental(+b.dataset.alter);
for(const b of barDialog.querySelectorAll('[data-sign]'))b.onclick=()=>changeBar(()=>{
  const sign=b.dataset.sign,g=activeGroup();
  if(sign==='tie')toggleTie(draft,g,activeTone());
  else if(sign==='slur')toggleSlur(draft,g);
  else toggleSign(draft,g,sign);
});
for(const name of Object.keys(articulationDB))$('editDynamic').add(new Option(name,name));
$('editDynamic').onchange=()=>changeBar(()=>editDirection(draft,activeGroup(),'marks',$('editDynamic').value,
  directionAt(selectedBar(),activeGroup(),'marks')[0]));
$('editFinger').onchange=()=>changeBar(()=>editFinger(draft,activeTone(),$('editFinger').value));
$('editText').oninput=()=>{$('editApply').disabled=!draft.changed&&!$('editText').value.trim()};
$('editText').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();addWords()}};
$('editWord').onclick=addWords;
$('editUndo').onclick=()=>historyStep(true);
$('editRedo').onclick=()=>historyStep(false);
$('editDelete').onclick=deleteTone;
$('editAdd').onclick=addTone;
$('editSplit').onclick=()=>{if(addWords())changeBar(()=>splitRhythm(draft,activeGroup(),activeTone()))};
$('editMerge').onclick=()=>{if(addWords())changeBar(()=>mergeRhythm(draft,activeGroup(),activeTone()))};
$('editTieBack').onclick=()=>changeBar(()=>toggleTieBack(draft,activeGroup(),activeTone()));
function nextColumn(delta){
  const groups=selectedBar().groups,current=activeGroup();
  let i=draft.group;
  while(groups[i]&&sameColumn(current,groups[i]))i+=delta;
  if(!groups[i])return;
  const matching=groups.findIndex(g=>sameColumn(g,groups[i])&&g.staff===current.staff&&g.voice===current.voice);
  choosePitch(matching<0?i:matching);
}
$('editPrevious').onclick=()=>nextColumn(-1);
$('editNext').onclick=()=>nextColumn(1);
$('editApply').onclick=applyBar;
$('editCancel').onclick=$('editClose').onclick=()=>barDialog.close();
barDialog.onclose=()=>{stopBarAudio();draft=null};
barDialog.onkeydown=e=>{
  if(e.target.matches('input,select')||e.altKey)return;
  if(e.ctrlKey||e.metaKey){
    if(e.key.toLowerCase()!=='z')return;
    historyStep(!e.shiftKey);
  }else if(e.key==='ArrowUp'||e.key==='ArrowDown')movePitch((e.key==='ArrowUp'?1:-1)*(e.shiftKey?7:1));
  else if(e.key==='ArrowLeft')$('editPrevious').click();
  else if(e.key==='ArrowRight')$('editNext').click();
  else if(e.key==='Delete'||e.key==='Backspace')deleteTone();
  else return;
  e.preventDefault();
};
window.addEventListener('resize',()=>{if(barDialog.open)refreshEditor()});
window.addEventListener('pagehide',stopBarAudio);
