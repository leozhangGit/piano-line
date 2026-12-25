'use strict';
let practice=null;
const outcomeLabels={correct:'Pitch matched',timing:'Timing to check',wrong:'Pitch to check',uncertain:'Unclear signal',skipped:'Skipped',expected:'Next'};
function clearPractice(){
  practice=null;
  $('practiceTiming').textContent='';
  $('staff').querySelectorAll('.practice-mark').forEach(mark=>mark.remove());
  $('practice').hidden=true;
}
$('clearPractice').onclick=clearPractice;

$('showLegend').onclick=()=>$('feedbackLegend').showModal();

function practiceStart(){
  rowPosition();
  const bar=firstRow*perRow;
  const tick=imported?imported.bars[bar]?.start??Infinity:bar*parseInt($('meter').value)*4;
  return {bar,tick,hand:Number($('practiceHand').value)||0};
}

function practiceMatcher({tick,hand}){
  return new ScoreFollower(plan,$('followMode').value,tick,hand,+$('split').value||60);
}
$('skipPractice').onclick=()=>{
  if(!practice?.active||!practice.matcher.wait)return;
  practice.matcher.skip();
  updatePractice();
};
function startPractice(passage){
  clearPractice();
  const {bar,matcher=practiceMatcher(passage)}=passage;
  $('skipPractice').hidden=!matcher.wait;
  practice={matcher,startBar:bar,bpm:scoreTempo(),active:true,clock:0};
  $('practice').hidden=false;
  $('clearPractice').hidden=true;
  current=pitch=null;
  sounding=[];
  start=performance.now();
  time=lastFrameSeconds=0;
  setMode('follow');
  redrawPractice();
  update(start);
}
function endPractice(){
  practice.matcher.close();
  practice.active=false;
  $('practiceTiming').textContent='';
  $('clearPractice').hidden=false;
  $('skipPractice').hidden=true;
  redrawPractice();
}
function tickKey(tick){return Math.round(tick*1e6)}
function redrawPractice(){
  if(!practice)return;
  const heads=new Map();
  Array.from($('staff').children).forEach((row,index)=>{
    row.querySelectorAll('.practice-mark').forEach(el=>el.remove());
    for(const head of row.heads){
      const key=tickKey(head.tick);
      if(!heads.has(key))heads.set(key,[]);
      heads.get(key).push({...head,row,index});
    }
  });
  Object.assign(practice,{heads,painted:0,rendered:[],expected:[],revision:practice.matcher.revision,row:-1});
  paintPractice();
}
function addMark(head,kind,title,y=head.y){
  const el=document.createElement('span');
  el.className='practice-mark '+kind;
  el.title=title;
  el.setAttribute('role','img');
  el.setAttribute('aria-label',title);
  const size=Math.max(8,head.scale*19);
  Object.assign(el.style,{left:head.x+'px',top:y+'px',width:size+'px',height:size*.84+'px'});
  head.row.append(el);
  return el;
}
function timingText(result){
  const ms=Math.round(Math.abs(result.offset)*100)*10;
  return (result.timing==='early'?'← Early':'Late →')+' · '+ms+' ms';
}
function showTiming(result){
  $('practiceTiming').textContent=timingText(result);
  practice.hideTiming=practice.clock+1.35;
}
function markTarget(result){
  const {target,kind,heard=[]}=result;
  const hand=practice.matcher.hand;
  const heads=(practice.heads.get(tickKey(target.tick))||[]).filter(h=>!hand||hand===h.staff);
  const timing=result.timing?timingText(result):'';
  const marks=[];
  for(const h of heads){
    if(!target.notes.includes(h.midi))continue;
    const partial=kind==='expected'&&practice.matcher.wait&&practice.matcher.partial;
    const tone=partial?.notes?.includes(h.midi)?pitchMark(partial,h.midi):pitchMark(result,h.midi);
    const title=[outcomeLabels[tone],nameOf(h.midi),tone==='timing'?timing:'',
      tone==='wrong'?'Heard '+result.info.extra.map(nameOf).join(' '):''].filter(Boolean).join(' · ');
    const mark=addMark(h,tone,title);
    if(tone==='timing')mark.onclick=()=>showTiming(result);
    marks.push(mark);
  }
  // One direction per strike, even for a two-hand chord. Leave gray
  // noteheads alone if the rhythm is clearer than the pitch.
  if(timing&&marks.length){
    const top=marks.reduce((a,b)=>parseFloat(a.style.top)<parseFloat(b.style.top)?a:b);
    const arrow=document.createElement('span');
    arrow.className='practice-mark rhythm-arrow';
    arrow.style.left=top.style.left;
    // Use the opposite margin when chord names occupy the upper one.
    if($('labels').checked)arrow.style.top='calc(100% - 9px)';
    else arrow.style.top='9px';
    arrow.textContent=result.timing==='early'?'←':'→';
    arrow.title=timing;
    arrow.setAttribute('aria-label',timing);
    arrow.setAttribute('role','button');
    arrow.tabIndex=0;
    arrow.onclick=()=>showTiming(result);
    arrow.onkeydown=e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();arrow.click()}
    };
    top.parentElement.append(arrow);
    marks.push(arrow);
  }
  if(kind==='wrong'&&heads.length){
    for(const n of heard.filter(n=>!target.notes.includes(n))){
      const title='Possible extra pitch · '+nameOf(n);
      const nearest=heads.reduce((a,b)=>Math.abs(a.midi-n)<=Math.abs(b.midi-n)?a:b);
      const step=m=>{
        const [name,oct]=spelling(m,$('key').value);
        return oct*7+'CDEFGAB'.indexOf(name[0]);
      };
      const y=nearest.y+(step(nearest.midi)-step(n))*5*nearest.scale;
      if(y>6&&y<nearest.row.clientHeight-6){
        const ghost=addMark(nearest,'wrong ghost',title,y);
        ghost.style.left=(nearest.x+14*nearest.scale)+'px';
      }
    }
  }
  return marks;
}
// Smooth a catch-up without queuing intermediate targets or delaying input.
// Fade at a line break so a chord never travels across unrelated measures.
function moveCue(previous,marks,distance){
  if(!previous.length||distance<2||!marks[0]?.animate||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
  marks.forEach((mark,i)=>{
    const old=previous[i]||previous[0];
    const dx=parseFloat(old.style.left)-parseFloat(mark.style.left);
    const dy=parseFloat(old.style.top)-parseFloat(mark.style.top);
    const nearby=distance<=5&&old.parentNode===mark.parentNode&&Math.abs(dx)<260;
    const center='translate(-50%,-50%)';
    mark.animate(nearby?[
      {transform:center+' translate('+dx+'px,'+dy+'px)',opacity:.15},
      {transform:center,opacity:.5}
    ]:[{opacity:.1},{opacity:.5}],{duration:90,easing:'ease-out'});
  });
}
function paintPractice(){
  const p=practice,m=p.matcher;
  let confirmed;
  if(p.revision!==m.revision){
    // Confirming one beat late should not recreate a whole page of
    // overlays. Repaint from the first revised or replayed target.
    const from=p.rendered.findIndex(({result,kind,timing},i)=>
      result!==m.results[i]||kind!==result.kind||timing!==result.timing);
    if(from!==-1){
      if(m.results[from]?.timing&&!p.rendered[from].timing)confirmed=m.results[from];
      for(const {marks} of p.rendered.splice(from))for(const mark of marks)mark.remove();
      p.painted=from;
      if(p.lastTiming&&!m.results.includes(p.lastTiming)){
        p.lastTiming=null;
        $('practiceTiming').textContent='';
      }
    }
    p.revision=m.revision;
  }
  while(p.painted<m.results.length){
    const result=m.results[p.painted++];
    p.rendered.push({result,kind:result.kind,timing:result.timing,marks:markTarget(result)});
  }
  const previous=p.expected,oldCue=p.cue;
  const cue=m.cueIndex(p.clock);
  const changed=cue!==oldCue||p.partial!==m.partial||!previous.length;
  p.partial=m.partial;
  p.cue=cue;
  if(p.active&&m.next){
    const target=m.targets[p.cue];
    if(changed){
      p.expected=markTarget({target,kind:'expected'});
      if(m.adaptive)moveCue(previous,p.expected,cue-oldCue);
    }
    const index=p.heads.get(tickKey(target.tick))?.[0]?.index;
    if(index!==undefined&&index!==p.row){
      // The chosen passage has its own first row, even after a layout change.
      centerScoreRow(index,p.row>=0,Math.floor(p.startBar/perRow));
      p.row=index;
    }
    p.displayedSpeed=m.speed;
    const written=imported?.tempos.findLast(t=>t.tick<=target.tick);
    const factor=written?written.bpm/imported.tempos[0].bpm:1;
    const tempo=Math.round(p.bpm*m.speed*factor)+' BPM';
    const modeLabel=m.adaptive?'Adaptive':'Fixed';
    $('practiceInfo').textContent=m.wait?'Play the blue notes at your pace':
      (m.anchor?modeLabel:'Play the blue notes')+' · '+tempo;
    const timing=m.results.at(-1)?.timing?m.results.at(-1):confirmed??m.results.at(-2);
    if(timing?.timing&&p.lastTiming!==timing){
      p.lastTiming=timing;
      showTiming(timing);
    }
  }else{
    p.expected=[];
    $('practiceInfo').textContent='Practice stopped';
  }
  if(previous!==p.expected)previous.forEach(mark=>mark.remove());
}
function updatePractice(){
  const p=practice,m=p.matcher;
  // The guide moves on the audio clock. Only finalizing unmatched
  // targets is delayed to let the verifier finish an in-flight attack.
  if(!p.finishing)m.expire(p.clock-.40);
  if(p.clock>=p.hideTiming){
    $('practiceTiming').textContent='';
    p.hideTiming=undefined;
  }
  if(!m.next){stop();return}
  if(p.cue!==m.cueIndex(p.clock)||p.partial!==m.partial||p.revision!==m.revision||m.index!==p.painted||m.speed!==p.displayedSpeed)paintPractice();
}
