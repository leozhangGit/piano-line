'use strict';
// Keep original strike and release times even when the interpretation fails.
function rememberTake(){
  const title=scoreLibrary.nextTakeName();
  const original=scoreLibrary.add('Original',title);
  return {title,original,events,controls:original.controls};
}
// The interpreted entry uses the same editing and export path as MusicXML.
function interpretRecording(take){
  if(take.events.length<3)return;
  try{
    const title=take.title+' · Interpreted';
    const {key,meter,split,bpm}=take.controls;
    const beats=parseInt(meter);
    const bars=interpretedBars(take.events,+bpm,beats,+split);
    const xml=musicXML(bars,{title,key,beats,bpm:+bpm,split:+split});
    const score=parseMusicXML(xml,title);
    // Every recognized strike must survive ties, staff splits and rounding.
    const pitches=take.events.flatMap(e=>e.notes).sort().join();
    if(score.attacks.flatMap(e=>e.notes).sort().join()!==pitches)throw Error('Incomplete interpretation');
    score.interpreted=true;
    showImported(score);
    scoreLibrary.add('Interpreted',take.title);
  }catch(error){
    console.warn('Rhythm interpretation unavailable',error);
    if(imported)scoreLibrary.showOriginal(take.original,take.events);
    $('alert').textContent='Showing the original timing. This recording could not be interpreted.';
    $('alert').hidden=false;
  }
}

const clockText=sec=>Math.floor(sec/60)+':'+String(Math.floor(sec%60)).padStart(2,'0');
let plan, running=false, position=0, epoch, nextAttack, playFrame, scheduler, bus;
const cursor=document.createElement('div');
cursor.className='play-cursor';
function syncTransportControls(){
  const blocked=recording()||(!imported&&!events.length);
  for(const id of ['replay','seek','print','save','saveXML','exportButton'])$(id).disabled=blocked;
  if(recording()){
    $('seek').value=0;
    $('elapsed').textContent='0:00';
    $('total').textContent='–:––';
  }
  $('follow').disabled=recording()? !['follow','connecting'].includes(mode) : blocked;
  $('libraryButton').disabled=recording();
  $('openXML').disabled=recording();
}
function refreshPlan(){
  plan=imported?importedPlan(imported,scoreTempo()):
    events[0]?.ends?trackedPlan(events,scoreTempo()):performancePlan(scoreBars,scoreTempo());
  let latestEnd=0;
  for(const a of plan.attacks)a.latestEnd=latestEnd=Math.max(latestEnd,a.end);
}
function refreshTransport(){
  syncTransportControls();
  refreshPlan();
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
  lastScore='';
  render();
  if(mode==='follow'||mode==='connecting'){
    // The active matcher has its own targets and clock. Save only the
    // user's chosen BPM for this score, never Adaptive's learned speed.
    refreshPlan();
    scoreLibrary.update();
    return;
  }
  if(recording())return;
  refreshTransport();
  scoreLibrary.update();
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
    for(const note of e.notes)playPianoNote(ctx,bus,note,start,end,e);
  }
}
function showPosition(recenter=false){
  $('elapsed').textContent=clockText(position);
  $('seek').value=position;
  const tick=plan.tickAt?plan.tickAt(position):position/plan.seconds;
  const index=imported?Math.floor(imported.bars.findLastIndex(b=>b.start<=tick)/perRow):
    Math.floor(tick/(parseInt($('meter').value)*4*perRow));
  const row=$('staff').children[index];
  if(row){
    const anchor=row.anchors.findLast(a=>a.tick<=tick);
    if(anchor){
      const changed=cursor.parentNode!==row;
      if(recenter||changed)centerScoreRow(index,!recenter&&running&&cursor.isConnected);
      if(changed)row.append(cursor);
      cursor.style.left=anchor.x+'px';
    }
  }
  // Seeking or resizing while paused moves only the score cursor.
  if(!running)return;
  // Multiple sustained voices may sound simultaneously during an import.
  const pitches=new Set();
  for(let i=plan.attacks.findLastIndex(a=>a.start<=position);i>=0;i--){
    const a=plan.attacks[i];
    if(a.latestEnd<=position)break;
    if(position<a.end)for(const n of a.notes)pitches.add(n);
  }
  sounding=[...pitches].sort((a,b)=>a-b);
  current=pitch=sounding.at(-1)??null;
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
  epoch=ctx.currentTime+.03-position;
  bus=ctx.createGain();
  bus.connect(pianoOutput(ctx));
  nextAttack=0;
  $('replay').querySelector('span').textContent='Pause';
  $('replay').querySelector('use').setAttribute('href','#pause');
  $('status').textContent='Playing';
  schedule();
  scheduler=setInterval(schedule,50);
  showPosition(true);
  playFrame=requestAnimationFrame(advance);
}
function pausePlayback(){
  if(!running)return;
  running=false;
  cancelAnimationFrame(playFrame);
  clearInterval(scheduler);
  clearKeyboard();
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
  $('status').textContent=imported?(imported.edited?'Edited':imported.interpreted?'Interpreted':'Loaded'):'Paused';
}
$('replay').onclick=()=>running?pausePlayback():startPlayback();
$('seek').oninput=()=>{
  const resume=running;
  pausePlayback();
  position=+$('seek').value;
  if(position>=plan.duration)position=Math.max(0,plan.duration-.005);
  if(resume)startPlayback();
  else showPosition(true);
};
refreshTransport();
