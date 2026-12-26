'use strict';
const $ = id => document.getElementById(id);
const names = ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
const nameOf = n => names[n%12] + (Math.floor(n/12)-1);
const sharp = n => names[n%12].length > 1;
const coral = '#f06044';
const ink = '#27282d';
const gray = '#797a83';
let mode = 'idle', events = [], current = null, pitch = null, time = 0;
const keys = new Map();
const heldKeys = new Map();
let activeKey;
let context, stream, input, demoVoice, frame, start, request = 0;
signatures.forEach((key,i)=>$('key').add(new Option(symbols(key)+' / '+symbols(minors[i])+'m',key)));
$('key').value='C';
let sounding=[],openEvent=null,liveProcessor=null,trackedTake=null;
const modelLabel=()=>$('engine').selectedOptions[0].textContent;
function selectedModel(id=$('engine').value){
  if(id==='general-1')return generalPianoBase;
  if(id==='general-2')return {...generalPianoBase,motion:generalPianoOctaves};
  throw Error('Unknown piano model');
}
const microphoneSettings={audio:{autoGainControl:false,noiseSuppression:false,echoCancellation:false}};
const processors=new WeakMap();
function prepareProcessor(ctx){
  if(!processors.has(ctx))processors.set(ctx,ctx.audioWorklet.addModule($('recognizerScript').src)
    .catch(error=>{processors.delete(ctx);throw error}));
  return processors.get(ctx);
}
// The demo score is written at 96 BPM. Its playback clock scales independently.
const demoBpm=96;
let lastFrameSeconds=0;
const phrase=[
    [0,1,[48,64,67],-26],[1,.5,[69],-26],[1.5,.5,[67],-26],
    [2,.38,[64],-26],[3,2,[45,60,64],-17],
    [5,1,[66],-26],[6,1,[69],-26],[7,1,[43,59,62],-18]
  ];
function makeKeys() {
  keys.clear();
  const kb=$('keyboard');
  kb.replaceChildren();
  const width=100/52;
  let whites=0;
  for(let n=21;n<=108;n++) {
    const black=sharp(n);
    const key=document.createElement('button');
    key.className='key'+(black?' black':'');
    key.style.left=(whites-(black ? .31 : 0))*width+'%';
    key.style.width=width*(black ? .62 : 1)+'%';
    if(!black)whites++;
    key.setAttribute('aria-label',nameOf(n));
    key.title=nameOf(n);
    key.append(document.createElement('span'));
    key.onclick=()=>playKey(n,key);
    keys.set(n,key);
    kb.append(key);
  }
  activeKey=null;
}
function displayPitch() {
  const token=sounding.join();
  if(activeKey===token)return;
  for(const [m,button] of keys){
    const on=sounding.includes(m);
    button.classList.toggle('active',on);
    button.firstChild.textContent=m%12===0||m===21?nameOf(m):'';
  }
  activeKey=token;
}
function clearKeyboard(){
  for(const release of heldKeys.values())release();
  sounding=[];
  current=pitch=null;
  displayPitch();
}
function render(){
  drawStaff();
  displayPitch();
}
function audio(){
  context ??= new AudioContext();
  if(context.state==='suspended') context.resume();
  return context;
}
function tone(n,limit=2,strike){
  const ctx=audio();
  const output=pianoOutput(ctx),now=ctx.currentTime;
  return playPianoNote(ctx,output,n,now,now+limit,strike);
}
function playKey(n,key){
  heldKeys.get(n)?.();
  const voice=tone(n);
  key.classList.add('held');
  const timer=setTimeout(release,460);
  function release(){
    clearTimeout(timer);
    voice.stop();
    key.classList.remove('held');
    heldKeys.delete(n);
  }
  heldKeys.set(n,release);
}
function setMode(next){
  mode=next;
  const following=mode==='follow'||mode==='connecting';
  $('follow').querySelector('span').textContent=mode==='connecting'?'Cancel':following?'Stop practice':'Practice';
  $('follow').querySelector('use').setAttribute('href',following?'#stop':'#mic');
  $('followMode').disabled=$('practiceHand').disabled=following;
  $('split').disabled=following||!!imported;
  $('meter').disabled=following||!!imported;
  syncPreferences();
  syncTransportControls();
  $('status').textContent=({follow:'Practicing',connecting:'Connecting…',idle:'Ready',demo:'Demo',pending:'Connecting…',live:'Recording',paused:'Paused'})[mode];
  $('status').dataset.mode=mode;
  $('status').title=['live','follow'].includes(mode)?modelLabel():'';
  syncChordTest();
  for(const [id,original,icon] of [['listen','Record','mic'],['demo','Play demo','play']]){
    const running=id==='listen'?['pending','live'].includes(mode):mode==='demo';
    $(id).querySelector('use').setAttribute('href','#'+(running?'stop':icon));
    $(id).querySelector('span').textContent=running?(id==='demo'?'Stop demo':mode==='pending'?'Cancel':'Stop recording'):original;
  }
}
function stop(){
  const wasRecording=mode==='live';
  if(mode==='follow')endPractice();
  stopPlayback();
  clearKeyboard();
  if(liveProcessor){
    liveProcessor.port.onmessage=null;
    liveProcessor.port.postMessage('stop');
    liveProcessor.port.close();
    liveProcessor.disconnect();
    liveProcessor=null;
  }
  if(trackedTake){
    trackedTake.finish(trackedTake.limit??time);
    trackedTake=null;
    lastScore='';
  }
  if(mode==='live'&&events.length){
    // Freeze the final live estimate before switching out of microphone mode.
    setTempoValue(scoreTempo());
    if(events[0].ends)events[0].takeBpm=tempoBpm;
  }
  request++;
  cancelAnimationFrame(frame);
  demoVoice?.stop();
  demoVoice=null;
  input?.disconnect();
  input=null;
  stream?.getTracks().forEach(track=>track.stop());
  stream=null;
  $('alert').hidden=true;
  openEvent=null;
  setMode(imported||events.length?'paused':'idle');
  drawStaff();
  refreshTransport();
  if(wasRecording&&events.length)interpretRecording(rememberTake());
}
function fail(error){
  stop();
  $('alert').textContent=error.name==='NotAllowedError'
    ? 'Microphone access is blocked. Allow it in your browser’s site settings and try again.'
    : 'Microphone unavailable. Check your input device and open Piano Line on localhost or HTTPS. You can still play the demo.';
  $('alert').hidden=false;
}
function connectProcessor(ctx,node,forPractice){
  const processor=new AudioWorkletNode(ctx,'piano-line',{processorOptions:{
    model:selectedModel(),...recognitionSettings(),practice:forPractice
  }});
  liveProcessor=processor;
  processor.port.onmessage=({data:e})=>{
    if(processor!==liveProcessor||!['live','follow'].includes(mode))return;
    if(e.clock!==undefined){
      if(mode==='follow')practice.clock=e.clock;
      return;
    }
    if(e.finished){
      if(trackedTake)trackedTake.limit=e.duration;
      stop();
      return;
    }
    if(e.sounding){
      sounding=e.sounding;
      current=pitch=sounding.at(-1)??null;
    }
    if(e.preview){
      if(mode==='follow'&&!practice.finishing)practice.matcher.preview(e.candidate);
      return;
    }
    if(mode==='live'){
      if(trackedTake.receive(e))pinAttack(events,scoreTempo());
    }else if(e.note)practice.matcher.observe(e);
  };
  processor.onprocessorerror=()=>{
    if(processor!==liveProcessor)return;
    stop();
    $('alert').textContent='Audio processing stopped. Restart the microphone.';
    $('alert').hidden=false;
  };
  node.connect(processor).connect(ctx.destination);
}
function begin(next){
  clearPractice();
  const displayedBpm=scoreTempo();
  leaveImported();
  if(next==='live')setTempoValue(displayedBpm);
  events=[];current=pitch=openEvent=null;
  if(next==='live')trackedTake=new TrackedTake(events);
  lastScore='';firstRow=0;
  scoreLibrary.detach();
  sounding=[];
  start=performance.now();
  time=0;
  lastFrameSeconds=0;
  setMode(next);
  update(start);
}
function recordDemo(ns,db,onset){
  if(!openEvent||ns.join()!==sounding.join()){
    if(openEvent)openEvent.end=Math.min(openEvent.end,onset);
    openEvent={notes:ns,start:onset,end:time,db,peak:db};
    events.push(openEvent);
    openEvent.tempo=demoBpm;
    openEvent.tick=Math.round(onset*demoBpm/15);
  }
  openEvent.end=time;
  openEvent.db=.9*openEvent.db+.1*db;
  if(time-openEvent.start<.2)openEvent.peak=Math.max(openEvent.peak,db);
  sounding=ns;
  current=ns.at(-1);
  pitch=current;
}
function demo(){
  const beat=60/demoBpm;
  const cycle=8*Math.floor(time/(8*beat)), phase=time/beat-cycle;
  const entry=phrase.find(([at,duration])=>at<=phase&&phase<at+duration);
  // Complete each demo note at its written end, independent of frame rate.
  if(openEvent && time>=openEvent.writtenEnd)openEvent.end=openEvent.writtenEnd;
  if(!entry){
    demoVoice?.stop();
    demoVoice=null;
    openEvent=current=pitch=null;
    sounding=[];
    return;
  }
  const [at,duration,ns,db]=entry, onset=(cycle+at)*beat;
  if(!demoVoice||demoVoice.onset!==onset){
    demoVoice?.stop();
    const strike={db,notes:ns,accent:strikeAccent(db,events.at(-1))};
    // Release at the next attack even if the user slows the demo mid-note.
    const voices=ns.map(n=>tone(n,duration*60/40+.15,strike));
    demoVoice={onset,stop:()=>voices.forEach(v=>v.stop())};
  }
  recordDemo(ns,db,onset);
  openEvent.writtenEnd=onset+duration*beat;
}
function update(now){
  const elapsed=(now-start)/1000;
  if(mode==='follow'||now===start||elapsed-lastFrameSeconds>=.027){
    if(mode==='demo'){
      time+=(elapsed-lastFrameSeconds)*tempoBpm/demoBpm;
      demo();
    }else{
      time=elapsed;
      trackedTake?.extend(time);
    }
    lastFrameSeconds=elapsed;
    if(mode==='follow')displayPitch();
    else render();
    if(mode==='follow'){
      updatePractice();
      if(mode!=='follow')return;
    }
  }
  frame=requestAnimationFrame(update);
}
$('listen').onclick=()=>startMicrophone(false);
$('follow').onclick=()=>startMicrophone(true);
async function startMicrophone(follow){
  const running=follow?mode==='follow'||mode==='connecting':mode==='live'||mode==='pending';
  if(running&&liveProcessor&&(mode==='live'||mode==='follow')){
    // Drain the same delayed onset window in both microphone modes. A
    // quick Stop after the last chord should still show that feedback.
    if(mode==='live'){
      if(trackedTake.limit!==undefined)return;
      trackedTake.limit=time;
    }else{
      if(practice.finishing)return;
      practice.finishing=true;
    }
    const node=liveProcessor;
    node.port.postMessage('finish');
    setTimeout(()=>{if(node===liveProcessor)stop()},400);
    return;
  }
  // Capture the displayed passage before microphone permission or layout changes.
  const passage=follow&&!running?practiceStart():null;
  stop();
  if(running)return;
  const initialPlan=plan;
  if(follow){
    passage.matcher=practiceMatcher(passage);
  }
  if(follow&&!passage.matcher.next){
    $('alert').textContent='No new notes for this selection from here. Scroll up or choose another hand.';
    $('alert').hidden=false;
    return;
  }
  setMode(follow?'connecting':'pending');
  const id=request;
  try{
    const ctx=audio();
    try{await prepareProcessor(ctx)}catch{
      if(id!==request)return;
      stop();
      $('alert').textContent='Piano recognition needs AudioWorklet. Try a current browser on HTTPS or localhost.';
      $('alert').hidden=false;
      return;
    }
    if(id!==request)return;
    const media=await navigator.mediaDevices.getUserMedia(microphoneSettings);
    if(id!==request){media.getTracks().forEach(t=>t.stop());return}
    stream=media;
    stream.getAudioTracks()[0].onended=()=>{if(id===request)fail(new Error())};
    input=ctx.createMediaStreamSource(media);
    connectProcessor(ctx,input,follow);
    if(follow){
      // A manual tempo edit during the permission dialog can update the
      // playback plan. Keep the selected starting bar and hand.
      if(plan!==initialPlan)passage.matcher=practiceMatcher(passage);
      startPractice(passage);
    }else begin('live');
  }catch(error){if(id===request)fail(error)}
};
$('demo').onclick=()=>{
  const running=mode==='demo';
  stop();
  if(running)return;
  leaveImported();
  $('key').value='C';
  $('meter').value='4/4';
  audio();
  begin('demo');
};
function syncPreferences(){
  const live=mode==='live';
  const following=mode==='follow';
  $('tempoLabel').textContent=following?'Practice tempo':live?'Recording tempo':mode==='demo'?'Demo tempo':'Playback tempo';
  $('tempoHelp').textContent=following
    ? $('followMode').value==='wait'?'Wait mode advances as you play. Tempo changes apply to playback.':
      $('followMode').value==='adaptive'?'Adaptive follows your pace and uses the next notes to confirm skips. Set the starting tempo here.':
      'Fixed keeps this tempo after the first strike, including written tempo changes.'
    : live
    ? 'A manual BPM turns off automatic detection for the microphone. Changes apply to new notes.'
    : imported
    ? 'Changing BPM scales playback, including tempo changes. MusicXML keeps the original score.'
    : 'Change the speed of the demo or playback without changing the written rhythm.';
  $('engine').disabled=$('sensitivity').disabled=$('reference').disabled=$('pianoSetup').disabled=recording();
  syncProfile();
}
function openPreferences(focusTempo){
  syncPreferences();
  $('bpm').value=scoreTempo();
  $('prefs').showModal();
  if(focusTempo)$('bpm').select();
}
$('settings').onclick=()=>openPreferences(false);
$('tempo').onclick=()=>openPreferences(true);
$('labels').onchange=()=>{drawStaff();restoreCursor()};
$('reference').onchange=()=>{
  savePreferences();
  if(mode==='demo'){demoVoice?.stop();demoVoice=null}
  updatePreferences();
};
function applyTempo(value){
  const bpm=Math.max(40,Math.min(240,Math.round(value)));
  if(!Number.isFinite(value)||value<=0){
    $('bpm').value=scoreTempo();
    return;
  }
  if(mode==='live'&&$('auto').checked){
    $('auto').checked=false;
    savePreferences();
  }
  if(mode==='follow'&&!practice.matcher.wait)practice.matcher.setSpeed(bpm/practice.bpm,practice.clock);
  setTempoValue(bpm);
  updatePreferences();
}
$('bpm').onchange=()=>applyTempo($('bpm').valueAsNumber);
$('bpm').onkeydown=event=>{
  if(event.key==='Enter'){
    event.preventDefault();
    $('bpm').blur();
    $('prefs').close();
  }
};
$('slower').onclick=()=>applyTempo(scoreTempo()-5);
$('faster').onclick=()=>applyTempo(scoreTempo()+5);
$('auto').onchange=()=>{
  savePreferences();
  if(mode==='live'){
    if(!$('auto').checked)setTempoValue(estimateTempo(events)||tempoBpm);
    $('bpm').value=scoreTempo();
    drawStaff();
  }
};
for(const id of ['key','meter','split'])$(id).onchange=()=>updatePreferences();
$('back').onclick=()=>goToRow(firstRow-1);
$('forward').onclick=()=>goToRow(firstRow+1);
$('staff').onscroll=rowPosition;
const narrowScreen=matchMedia('(max-width: 720px)');
let customDensity=false;
function defaultDensity(){
  if(!customDensity)$('density').value=narrowScreen.matches?'1':innerWidth<1000?'2':'4';
}
$('density').onchange=()=>{customDensity=true;drawStaff();restoreCursor()};
defaultDensity();
window.addEventListener('pagehide',stop);
// The toolbar and feedback strip can change the score height independently
// of the window. Refit the three rows and their playback overlays together.
window.addEventListener('DOMContentLoaded',()=>{
  const fitStaff=()=>{defaultDensity();render();restoreCursor()};
  window.addEventListener('resize',fitStaff);
  if(window.ResizeObserver)new ResizeObserver(fitStaff).observe($('staff'));
});
makeKeys();
render();

