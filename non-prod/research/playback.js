'use strict';
// Retain transcriptions in this tab without storing microphone audio.
const takes=[];
function rememberTake(){
  const controls={};
  for(const id of ['key','meter','split','bpm','reference'])controls[id]=$(id).value;
  takes.push({events:structuredClone(events),controls});
  $('takes').add(new Option('Take '+takes.length,String(takes.length)));
  $('takes').value=String(takes.length);
  $('takes').hidden=false;
}
$('takes').onchange=()=>{
  const take=takes[Number($('takes').value)-1];
  if(!take)return;
  clearPractice();
  stopPlayback();
  if(take.imported){showImported(take.imported);return}
  leaveImported();
  for(const [id,value] of Object.entries(take.controls))$(id).value=value;
  setTempoValue(take.controls.bpm);
  events=structuredClone(take.events);
  current=pitch=harmony=null;
  sounding=[];
  $('result').hidden=true;
  lastScore='';
  firstRow=0;
  setMode('paused');
  render();
  refreshTransport();
};

const clockText=sec=>Math.floor(sec/60)+':'+String(Math.floor(sec%60)).padStart(2,'0');
let plan, running=false, position=0, epoch, nextAttack, playFrame, scheduler, bus;
const cursor=document.createElement('div');
cursor.className='play-cursor';
function syncTransportControls(){
  const blocked=recording()||(!imported&&!events.length);
  for(const id of ['replay','seek','print','save','saveXML'])$(id).disabled=blocked;
  if(recording()){
    $('seek').value=0;
    $('elapsed').textContent='0:00';
    $('total').textContent='–:––';
  }
  $('follow').disabled=recording()? !['follow','connecting'].includes(mode) : blocked;
  $('takes').disabled=recording();
  $('takes').options[0].disabled=true;
}
function refreshTransport(){
  syncTransportControls();
  plan=imported?importedPlan(imported,scoreTempo()):
    events[0]?.ends?trackedPlan(events,scoreTempo()):performancePlan(scoreBars,scoreTempo());
  let latestEnd=0;
  for(const a of plan.attacks)a.latestEnd=latestEnd=Math.max(latestEnd,a.end);
  $('seek').max=plan.duration||1;
  $('seek').value=position=0;
  $('total').textContent=clockText(Math.ceil(plan.duration));
  $('elapsed').textContent='0:00';
}
function restoreCursor(){
  if(!running && (position>0||cursor.isConnected))showPosition();
}
function updatePreferences(){
  // All playback speeds scale the entire time map uniformly, even for
  // imported tempo changes. A fraction retains the same musical position.
  const resume=running;
  const hasCursor=resume||cursor.isConnected||position>0;
  const progress=plan?.duration?position/plan.duration:0;
  if(resume)pausePlayback();
  if(imported)imported.playbackBpm=tempoBpm;
  const take=takes[Number($('takes').value)-1];
  if(take?.controls){
    for(const id of Object.keys(take.controls))take.controls[id]=$(id).value;
  }
  lastScore='';
  render();
  if(recording())return;
  refreshTransport();
  if(hasCursor){
    position=progress*plan.duration;
    if(resume)startPlayback();
    else showPosition();
  }
}
function schedule(){
  // A short audio-clock lookahead keeps rhythms independent of repaint timing.
  const ctx=context;
  while(nextAttack<plan.attacks.length){
    const e=plan.attacks[nextAttack];
    if(epoch+e.start>ctx.currentTime+.2)break;
    nextAttack++;
    const start=Math.max(ctx.currentTime,epoch+e.start), end=epoch+e.end;
    if(end<=start)continue;
    const level=usingV2() ? .16*10**((Math.max(-50,Math.min(-6,e.db))+6)/32)
                          : Math.max(.035,Math.min(.21,1.5*10**(e.db/20)));
    const volume=level*(e.accent?1.15:1)/Math.sqrt(e.voices||e.notes.length);
    for(const note of e.notes){
      if(usingV2()){
        v2Voice(ctx,bus,pianoV2,note,start,end,volume,+$('reference').value,e.db);
        continue;
      }
      const osc=ctx.createOscillator(),gain=ctx.createGain();
      osc.type='triangle';
      osc.frequency.value=hz(note);
      gain.gain.setValueAtTime(0,start);
      gain.gain.linearRampToValueAtTime(volume,Math.min(start+.012,end));
      gain.gain.setTargetAtTime(0,end,.014);
      osc.connect(gain).connect(bus);
      osc.start(start);
      osc.stop(end+.09);
    }
  }
}
function showPosition(){
  $('elapsed').textContent=clockText(position);
  $('seek').value=position;
  const tick=plan.tickAt?plan.tickAt(position):position/plan.seconds;
  const index=imported?Math.floor(imported.bars.findLastIndex(b=>b.start<=tick)/perRow):
    Math.floor(tick/(parseInt($('meter').value)*4*perRow));
  const row=$('staff').children[index];
  if(row){
    const anchor=row.anchors.findLast(a=>a.tick<=tick);
    if(anchor){
      if(cursor.parentNode!==row){
        row.append(cursor);
        if(index<firstRow)goToRow(index,false);
        else if(index>=firstRow+visibleRows)goToRow(index-visibleRows+1,false);
      }
      cursor.style.left=anchor.x+'px';
    }
  }
  // Multiple sustained voices may sound simultaneously during an import.
  const pitches=new Set();
  for(let i=plan.attacks.findLastIndex(a=>a.start<=position);i>=0;i--){
    const a=plan.attacks[i];
    if(a.latestEnd<=position)break;
    if(position<a.end)for(const n of a.notes)pitches.add(n);
  }
  sounding=[...pitches].sort((a,b)=>a-b);
  current=pitch=sounding.at(-1)??null;
  harmony=identifyChord(sounding);
  displayPitch();
}
function advance(){
  // The audio scheduler starts slightly ahead. Hold the cursor until it catches up.
  position=Math.max(position,context.currentTime-epoch);
  if(position>=plan.duration){stopPlayback();return}
  showPosition();
  playFrame=requestAnimationFrame(advance);
}
function startPlayback(){
  if(position>=plan.duration)position=0;
  const ctx=audio();
  running=true;
  $('staff').classList.add('playing');
  if(mode==='preview'){
    current=null;
    drawStaff();
  }
  epoch=ctx.currentTime+.03-position;
  bus=ctx.createGain();
  bus.connect(ctx.destination);
  nextAttack=0;
  $('replay').querySelector('span').textContent='Pause';
  $('replay').querySelector('use').setAttribute('href','#pause');
  $('status').textContent='Playing';
  schedule();
  scheduler=setInterval(schedule,50);
  advance();
}
function pausePlayback(){
  if(!running)return;
  running=false;
  cancelAnimationFrame(playFrame);
  clearInterval(scheduler);
  const release=bus;
  release.gain.setTargetAtTime(0,context.currentTime,.01);
  setTimeout(()=>release.disconnect(),80);
  $('replay').querySelector('span').textContent='Resume';
  $('replay').querySelector('use').setAttribute('href','#play');
  $('status').textContent='Paused';
}
function stopPlayback(){
  if(!running&&!cursor.isConnected&&!position)return;
  pausePlayback();
  cursor.remove();
  $('staff').classList.remove('playing');
  $('seek').value=position=0;
  $('elapsed').textContent='0:00';
  $('replay').querySelector('span').textContent='Playback';
  $('status').textContent=imported?'Loaded':mode==='preview'?'Preview':'Paused';
  current=pitch=harmony=null;
  sounding=[];
  displayPitch();
}
$('replay').onclick=()=>running?pausePlayback():startPlayback();
$('seek').oninput=()=>{
  const resume=running;
  pausePlayback();
  position=+$('seek').value;
  if(position>=plan.duration)position=Math.max(0,plan.duration-.005);
  cursor.remove();
  showPosition();
  if(resume)startPlayback();
};
refreshTransport();
