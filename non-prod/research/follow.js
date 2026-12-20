'use strict';
let practice=null;
const outcomeLabels={correct:'Correct',timing:'Early / late',wrong:'Wrong pitch',missed:'Missed',expected:'Expected'};
function clearPractice(){
  practice=null;
  $('staff').querySelectorAll('.practice-mark').forEach(mark=>mark.remove());
  $('practice').hidden=true;
}
$('clearPractice').onclick=clearPractice;

$('showLegend').onclick=()=>$('feedbackLegend').showModal();

function practiceStartTick(){
  rowPosition();
  const bar=firstRow*perRow;
  return imported?imported.bars[bar]?.start??Infinity:bar*parseInt($('meter').value)*4;
}

function startPractice(startTick){
  clearPractice();
  const matcher=new ScoreFollower(plan,$('followMode').value==='adaptive',startTick);
  practice={matcher,bpm:scoreTempo(),active:true};
  $('practice').hidden=false;
  $('clearPractice').hidden=true;
  $('result').hidden=true;
  current=pitch=harmony=null;
  sounding=[];
  start=performance.now();
  time=lastFrameSeconds=0;
  setMode('follow');
  redrawPractice();
  update(start);
}
function endPractice(){
  practice.active=false;
  $('clearPractice').hidden=false;
  current=pitch=harmony=null;
  sounding=[];
  displayPitch();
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
  Object.assign(practice,{heads,painted:0,expected:[],row:-1});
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
function markTarget({target,kind,heard=[],delta=0}){
  const heads=practice.heads.get(tickKey(target.tick))||[];
  const pitches=ns=>ns.map(nameOf).join(' ');
  const timing=Math.round(Math.abs(delta)*1000)+' ms '+(delta<0?'early':'late');
  const title=[outcomeLabels[kind],pitches(target.notes),heard.length?'Heard '+pitches(heard):'',kind==='timing'?timing:''].filter(Boolean).join(' · ');
  const marks=[];
  for(const h of heads){
    // Highlight only the key played during single-note practice.
    if(kind!=='wrong'&&heard.length===1&&target.notes.includes(heard[0])&&h.midi!==heard[0])continue;
    if(kind==='wrong'&&target.notes.length>1&&heard.includes(h.midi))continue;
    marks.push(addMark(h,kind,title));
  }
  if(kind==='wrong'&&heads.length){
    for(const n of heard.filter(n=>!target.notes.includes(n))){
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
function paintPractice(){
  const p=practice,m=p.matcher;
  p.expected.forEach(mark=>mark.remove());
  while(p.painted<m.results.length)markTarget(m.results[p.painted++]);
  p.expected=[];
  if(p.active&&m.next){
    p.expected=markTarget({target:m.next,kind:'expected'});
    const index=p.heads.get(tickKey(m.next.tick))?.[0]?.index;
    if(index!==undefined&&index!==p.row){
      const last=Math.max(0,Math.ceil(scoreBars.length/perRow)-visibleRows);
      const first=p.heads.get(tickKey(m.targets[0].tick))?.[0]?.index??0;
      goToRow(Math.min(last,Math.max(first,index-1)),p.row>=0);
      p.row=index;
    }
    p.displayedSpeed=m.speed;
    const written=imported?.tempos.findLast(t=>t.tick<=m.next.tick);
    const factor=written?written.bpm/imported.tempos[0].bpm:1;
    const tempo=Math.round(p.bpm*m.speed*factor)+' BPM';
    $('practiceInfo').textContent=(m.anchor?m.index+' / '+m.targets.length:'Play the blue note')+' · '+tempo;
  }else{
    const correct=m.results.filter(r=>r.kind==='correct').length;
    $('practiceInfo').textContent=correct+' / '+m.index+' correct';
  }
}
function updatePractice(){
  const p=practice,m=p.matcher;
  // Allow the analyser to confirm an onset before marking its note missed.
  m.expire(time-(['v61','v62','v63','v64','v65','v66','v7','v71','v72','v73'].includes($('engine').value) ? .40 : $('engine').value==='v6' ? .23 : .16));
  if(!m.next){stop();return}
  if(m.index!==p.painted||m.speed!==p.displayedSpeed)paintPractice();
}
