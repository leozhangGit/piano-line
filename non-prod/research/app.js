'use strict';
const $ = id => document.getElementById(id);
const names = ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
const nameOf = n => names[n%12] + (Math.floor(n/12)-1);
const hz = n => +$('reference').value * 2 ** ((n-69)/12);
const sharp = n => names[n%12].length > 1;
const coral = '#f06044';
const ink = '#27282d';
const gray = '#797a83';
let mode = 'preview', events = [], current = null, pitch = null, time = 0;
const keys = new Map();
let activeKey;
let context, stream, input, readInput, demoVoice, frame, start, request = 0;
const presets=[
  ['C major',[48,64,67]],['A minor',[45,60,64]],['G major',[43,59,62]],
  ['D minor',[50,65,69]],['F major',[53,60,69]],['C major 7',[48,64,67,71]],
  ['G dominant 7',[43,59,62,65]],['A minor 7',[45,60,64,67]],
  ['B diminished',[47,62,65]],['D suspended 4',[50,67,69]],['C major / E',[52,60,67]],
  ['2 keys · octave',[48,60]],
  ['5 keys · mixed',[43,50,58,64,73]],
  ['8 keys · two hands',[41,48,52,57,62,67,71,76]],
  ['10 keys · two hands',[43,47,50,53,57,62,65,69,72,76]],
  ['10 keys · cluster',[48,50,52,53,55,60,61,63,66,68]]
];
presets.forEach(([title],i)=>$('preset').add(new Option(title,i)));
signatures.forEach((key,i)=>$('key').add(new Option(symbols(key)+' / '+symbols(minors[i])+'m',key)));
$('key').value='C';
let sounding=[], harmony=null, trial, trialFrames;
let openEvent=null,strikes,v2Node;
let trackedTake=null;
const usingV2=()=>['v2','v21','v22','v3','v4','v41','v42','v5','v51','v6','v61','v62','v63','v64','v65','v66','v7','v71','v72','v73'].includes($('engine').value);
const v2Name=()=>({v73:'V7.3',v72:'V7.2',v71:'V7.1',v7:'V7.0',v66:'V6.6',v65:'V6.5',v64:'V6.4',v63:'V6.3',v62:'V6.2',v61:'V6.1',v6:'V6.0',v51:'V5.1',v5:'V5',v41:'V4.1',v42:'V4.2',v4:'V4',v3:'V3.1',v21:'V2.1',v22:'V2.2'}[$('engine').value]||'V2');
// The demo score is written at 96 BPM. Its playback clock scales independently.
const demoBpm=96;
let lastFrameSeconds=0;
const phrase=[
    [0,1,[48,64,67],-26],[1,.5,[69],-26],[1.5,.5,[67],-26],
    [2,.38,[64],-26],[3,2,[45,60,64],-17],
    [5,1,[66],-26],[6,1,[69],-26],[7,1,[43,59,62],-18]
  ];
function preview(){
  time=10;
  events=[0,8].flatMap(offset=>phrase.map(([beat,duration,notes,db])=>({
    start:(offset+beat)*60/demoBpm,end:(offset+beat+duration)*60/demoBpm,notes,db,
    tick:(offset+beat)*4,tempo:demoBpm
  })));
  sounding=events.at(-1).notes;
  current=pitch=sounding.at(-1);
  harmony=identifyChord(sounding);
  render();
}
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
  const key=$('key').value;
  const cents=pitch===null?null:Math.round((pitch-current)*100);
  $('note').textContent=noteLabel(sounding,key,harmony);
  $('note').title=sounding.map(n=>scoreName(n,key)).join(' · ');
  $('detail').textContent=imported||sounding.length>1?sounding.map(n=>scoreName(n,key)).join(' · '):
    cents===null?'':mode==='live'&&usingV2()?v2Name()+(fiveMode()?' · up to five keys':$('engine').value==='v3'?' · two-key mode':' single key'):mode==='live'&&selectedDetector?.network?'AI key estimate':Math.abs(cents)<=10?'In tune':Math.abs(cents)+'¢ '+(cents>0?'sharp':'flat');
  const token=sounding.join()+key;
  if(activeKey===token)return;
  for(const [m,button] of keys){
    const on=sounding.includes(m);
    button.classList.toggle('active',on);
    button.firstChild.textContent=m%12===0||m===21?nameOf(m):'';
  }
  activeKey=token;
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
function tone(n,monitor,volume=.14,limit=2){
  const ctx=audio();
  if(usingV2()&&!monitor)return v2Voice(ctx,ctx.destination,pianoV2,n,ctx.currentTime,ctx.currentTime+limit,volume,+$('reference').value);
  const osc=ctx.createOscillator(), gain=ctx.createGain();
  osc.frequency.value=hz(n);
  osc.type='triangle';
  gain.gain.setValueAtTime(0,ctx.currentTime);
  gain.gain.linearRampToValueAtTime(volume,ctx.currentTime+.025);
  osc.connect(gain).connect(ctx.destination);
  if(monitor)gain.connect(monitor);
  osc.start();
  osc.stop(ctx.currentTime+limit);
  return {
    stop(){gain.gain.setTargetAtTime(0,ctx.currentTime,.025);osc.stop(ctx.currentTime+.18)}
  };
}
function playKey(n,key){
  const voice=tone(n);
  key.classList.add('held');
  setTimeout(()=>{voice.stop();key.classList.remove('held')},460);
}
function setMode(next){
  mode=next;
  const following=mode==='follow'||mode==='connecting';
  $('follow').querySelector('span').textContent=mode==='connecting'?'Cancel':following?'Stop following':'Start microphone follow';
  $('follow').querySelector('use').setAttribute('href',following?'#stop':'#mic');
  $('followMode').disabled=following;
  $('meter').disabled=following||!!imported;
  syncPreferences();
  syncTransportControls();
  $('status').textContent=({follow:'Following',connecting:'Connecting…',preview:'Preview',demo:'Demo',pending:'Connecting…',live:'Listening',paused:'Paused',loading:'Loading piano…',test:'Chord test'})[mode];
  $('status').dataset.mode=mode;
  if(['live','follow','test'].includes(mode))$('status').textContent+=usingV2()?' · '+v2Name():$('engine').value==='ai'?' · AI':' · DSP';
  const testing=mode==='test'||mode==='loading';
  $('v2Key').disabled=recording();
  $('test').disabled=usingV2()&&recording();
  $('test').querySelector('span').textContent=usingV2()?'Test '+v2Name():testing?'Stop test':'Test chord';
  $('test').querySelector('use').setAttribute('href',testing?'#stop':'#play');
  $('preset').disabled=testing;
  for(const [id,original,icon] of [['listen','Start microphone','mic'],['demo','Play demo','play']]){
    const running=id==='listen'?['pending','live'].includes(mode):mode==='demo';
    $(id).querySelector('use').setAttribute('href','#'+(running?'stop':icon));
    $(id).querySelector('span').textContent=running?(id==='demo'?'Stop demo':mode==='pending'?'Cancel':'Stop microphone'):original;
  }
}
function stop(){
  if(mode==='follow')endPractice();
  stopPlayback();
  if(v2Node){
    v2Node.port.onmessage=null;
    v2Node.port.postMessage('stop');
    v2Node.port.close();
    v2Node.disconnect();
    v2Node=null;
  }
  if(mode==='live'&&strikes)while(strikes.pending.length)commitStrike(strikes.flush());
  if(trackedTake){
    trackedTake.finish(trackedTake.limit??time);
    trackedTake=null;
    sounding=[];
    current=pitch=harmony=null;
    displayPitch();
    lastScore='';
  }
  if(mode==='live'&&events.length){
    // Freeze the final live estimate before switching out of microphone mode.
    setTempoValue(scoreTempo());
    if(events[0].ends)events[0].takeBpm=tempoBpm;
    rememberTake();
  }
  request++;
  cancelAnimationFrame(frame);
  demoVoice?.stop();
  demoVoice=null;
  if(mode!=='test')input?.disconnect(); // The piano test disconnects after its short fade.
  input=null;
  readInput=null;
  stream?.getTracks().forEach(track=>track.stop());
  stream=null;
  $('alert').hidden=true;
  if(mode==='test'||mode==='loading')$('result').hidden=true;
  openEvent=null;
  setMode('paused');
  drawStaff();
  refreshTransport();
}
function fail(error){
  stop();
  $('alert').textContent=error.name==='NotAllowedError'
    ? 'Microphone access is blocked. Allow it in your browser’s site settings and try again.'
    : 'Microphone unavailable. Check your input device and open Piano Line on localhost or HTTPS. You can still play the demo.';
  $('alert').hidden=false;
}
let detectors, selectedDetector, comparison;

function setupInput(node){
  const ctx=audio();
  detectors={};
  const selected=$('engine').value;
  if(selected==='dsp'||mode==='loading')detectors.dsp=new NoteDetector();
  if(selected==='ai'||mode==='loading'&&pianoNetwork)detectors.ai=new NoteDetector(pianoNetwork);
  selectedDetector=detectors[selected];
  if(mode!=='loading'){
    selectedDetector.profile=activeProfile();
    if(selected==='ai'&&selectedDetector.profile&&useRecording)selectedDetector.network=u1Network;
  }
  readInput=createFrameReader(ctx,node);
}
function createFrameReader(ctx,node){
  const analyser=ctx.createAnalyser();
  analyser.fftSize=ctx.sampleRate>48000?4096:2048;
  const samples=new Float32Array(analyser.fftSize);
  const spectrum=ctx.createAnalyser();
  spectrum.smoothingTimeConstant=0;
  spectrum.fftSize=ctx.sampleRate>48000?32768:16384;
  const bins=new Float32Array(spectrum.frequencyBinCount);
  const recentSpectrum=ctx.createAnalyser();
  recentSpectrum.smoothingTimeConstant=0;
  recentSpectrum.fftSize=spectrum.fftSize/2;
  const recent=new Float32Array(recentSpectrum.frequencyBinCount);
  node.connect(recentSpectrum);
  node.connect(analyser);
  node.connect(spectrum);
  return (multiple,ai,dsp)=>{
    const rate=ctx.sampleRate,threshold=+$('sensitivity').value;
    analyser.getFloatTimeDomainData(samples);
    let energy=0;
    for(const v of samples)energy+=v*v;
    const rms=Math.sqrt(energy/samples.length);
    if(rms>=threshold&&(multiple||ai)){
      spectrum.getFloatFrequencyData(bins);
    }
    if(rms>=threshold&&(mode==='live'||multiple&&dsp)){
      recentSpectrum.getFloatFrequencyData(recent);
    }
    return {rms,threshold,multiple,samples,rate,bins,binHz:rate/spectrum.fftSize,
      recent,reference:+$('reference').value};
  };
}
function begin(next){
  clearPractice();
  leaveImported();
  events=[];current=pitch=harmony=openEvent=null;
  if(next==='live'&&['v6','v61','v62','v63','v64','v65','v66','v7','v71','v72','v73'].includes($('engine').value))trackedTake=new TrackedTake(events);
  lastScore='';firstRow=0;
  $('takes').value='';
  sounding=[];
  start=performance.now();
  time=0;
  lastFrameSeconds=0;
  if(next!=='test')$('result').hidden=true;
  if(next==='live')strikes=usingV2()?null:new StrikeTracker();
  setMode(next);
  if(next==='test')drawStaff();
  update(start);
}
function record(ns,raw,db,onset){
  if(!openEvent||ns.join()!==sounding.join()){
    if(openEvent)openEvent.end=Math.min(openEvent.end,onset);
    openEvent={notes:ns,start:onset,end:time,db,peak:db};
    events.push(openEvent);
    // Fix the onset once. A revised tempo only affects later attacks.
    if(mode==='demo'){
      openEvent.tempo=demoBpm;
      openEvent.tick=Math.round(onset*demoBpm/15);
    }else pinAttack(events,scoreTempo());
  }
  openEvent.end=time;
  openEvent.db=.9*openEvent.db+.1*db;
  if(time-openEvent.start<.2)openEvent.peak=Math.max(openEvent.peak,db);
  sounding=ns;
  harmony=identifyChord(ns);
  current=ns.at(-1);
  pitch=raw;
}
function commitStrike(hit){
  if(!hit)return;
  if(openEvent)openEvent.end=Math.min(openEvent.end,hit.start);
  openEvent=null; // A new strike can repeat exactly the same pitch.
  const measured=selectedDetector.pitch;
  const top=hit.notes.at(-1);
  record(hit.notes,Math.abs(measured-top)<.6?measured:top,hit.db,hit.start);
  openEvent.end=Math.min(time,strikes.quiet);
}
function listen(){
  const testing=mode==='test',multiple=$('poly').checked||testing;
  const inputFrame=readInput(multiple,detectors.ai,detectors.dsp);
  let accepted=false;
  const elapsed=testing?context.currentTime-demoVoice.when:0;
  for(const [key,detector] of Object.entries(detectors)){
    const before=performance.now();
    const stable=detector.step(inputFrame,time);
    if(testing){
      const stats=comparison[key];
      const cost=performance.now()-before;
      stats.ms+=cost;
      stats.calls++;
      if(detector.notes.length&&stats.first===null)stats.first=elapsed*1000+cost;
      if(elapsed>=.25&&elapsed<1.65)stats.frames.push(detector.notes);
    }
    if(detector===selectedDetector)accepted=stable;
  }
  const {notes:ns,pitch:raw,since}=selectedDetector;
  if(mode==='live'){
    commitStrike(strikes.step(inputFrame,time,selectedDetector.frameKeys));
    if(!strikes.held){
      current=pitch=harmony=openEvent=null;
      sounding=[];
    }else if(openEvent)openEvent.end=strikes.quiet;
    return;
  }
  if(!ns.length){
    current=pitch=harmony=openEvent=null;
    sounding=[];
  }else if(accepted){
    if(mode==='follow'&&ns.join()!==sounding.join())practice.matcher.hear(ns,since,multiple);
    sounding=ns;
    current=ns.at(-1);
    pitch=raw;
    harmony=identifyChord(ns);
  }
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
    openEvent=current=pitch=harmony=null;
    sounding=[];
    return;
  }
  const [at,duration,ns,db]=entry, onset=(cycle+at)*beat;
  if(!demoVoice||demoVoice.onset!==onset){
    demoVoice?.stop();
    const volume=1.65*10**(db/20)/Math.sqrt(ns.length);
    // Release at the next attack even if the user slows the demo mid-note.
    const voices=ns.map(n=>tone(n,null,volume,duration*60/40+.15));
    demoVoice={onset,stop:()=>voices.forEach(v=>v.stop())};
  }
  record(ns,ns.at(-1),db,onset);
  openEvent.writtenEnd=onset+duration*beat;
}
function update(now){
  const elapsed=(now-start)/1000;
  if(now===start||elapsed-lastFrameSeconds>=.027){
    if(mode==='demo'){
      time+=(elapsed-lastFrameSeconds)*tempoBpm/demoBpm;
      demo();
    }else{
      time=elapsed;
      if(v2Node){
        trackedTake?.extend(time);
        if(openEvent)openEvent.end=Math.max(openEvent.start,time);
      }else listen();
    }
    lastFrameSeconds=elapsed;
    if(mode==='follow'||mode==='test')displayPitch();
    else render();
    if(mode==='follow'){
      updatePractice();
      if(mode!=='follow')return;
    }
    if(mode==='test'){
      const elapsedAudio=context.currentTime-demoVoice.when;
      if(elapsedAudio>=1.85){
        const summary=scoreTrial(trial,trialFrames);
        // This is one simultaneous attack. Show the same detected set on
        // the keyboard, staff and scorecard, regardless of the fading tail.
        sounding=[];
        current=pitch=harmony=null;
        if(summary.detected.length)record(summary.detected,summary.detected.at(-1),-24,0);
        stop();
        displayPitch();
        showTrialResult(summary);
        return;
      }
    }
  }
  frame=requestAnimationFrame(update);
}
function showTrialResult(summary){
  const result=$('result');
  result.hidden=false;
  if(!trialFrames.length){
    result.textContent='No readings · retry';
    return;
  }
  const {detected,missing,extra,hits,exactFrames,total,totalHits,totalExtra}=summary;
  const label=notes=>notes.map(nameOf).join(' · ')||'None';
  const match=!missing.length&&!extra.length;
  result.dataset.match=match?'yes':'no';
  result.disabled=false;
  result.textContent=(match?'Match · ':'')+hits+'/'+trial.length+' keys'+(extra.length?' · '+extra.length+' extra':'')+' ›';
  result.title='Compare DSP and AI recognition';
  $('trialScore').textContent=presets[$('preset').value][0]+' · Steinway Model B';
  showComparison();
  $('selectedDetails').textContent=($('engine').value==='ai'?'Enhanced':'Standard')+' · most frequent reading';
  $('trialPlayed').textContent=label(trial);
  $('trialHeard').textContent=label(detected);
  $('trialMissing').textContent=label(missing);
  $('trialExtra').textContent=label(extra);
  $('trialFrames').textContent='Most frequent reading shown above. Across '+total+' readings, the detector averaged '+
    (totalHits/total).toFixed(1)+' of '+trial.length+' keys and '+(totalExtra/total).toFixed(1)+' extra. '+
    exactFrames+' readings matched exactly.';
}
$('result').onclick=()=>$('trialDetails').showModal();
$('test').onclick=async()=>{
  if(usingV2()){openV2Lab();return}
  const running=mode==='test'||mode==='loading';
  stop();
  if(running)return;
  const id=request,ctx=audio();
  trial=presets[$('preset').value][1];
  comparison={};
  for(const key of ['dsp','ai'])comparison[key]={ms:0,calls:0,first:null,frames:[]};
  trialFrames=comparison[$('engine').value].frames;
  setMode('loading');
  $('result').hidden=false;
  $('result').disabled=true;
  $('result').dataset.match='';
  $('result').removeAttribute('title');
  $('result').textContent='Loading Steinway…';
  try{
    const [buffers,model]=await Promise.all([
      Promise.all(trial.map(n=>pianoSample(ctx,n))),loadPianoNetwork().catch(()=>null)
    ]);
    if(request===id&&!model&&$('engine').value==='ai'){modelUnavailable();return}
    if(request!==id)return;
    $('result').textContent='Analyzing Steinway…';
    input=ctx.createGain();
    setupInput(input);
    demoVoice=playPianoSamples(ctx,buffers,input,+$('reference').value);
    begin('test');
  }catch(error){
    if(request!==id)return;
    stop();
    $('alert').textContent='Could not play the piano samples. Check that the samples folder is available and retry.';
    $('alert').hidden=false;
  }
};
$('preset').onchange=()=>{$('result').hidden=true};
$('listen').onclick=()=>startMicrophone(false);
$('follow').onclick=()=>startMicrophone(true);
async function startMicrophone(follow){
  const running=follow?mode==='follow'||mode==='connecting':mode==='live'||mode==='pending';
  if(running&&mode==='live'&&trackedTake&&v2Node){
    if(trackedTake.limit!==undefined)return;
    trackedTake.limit=time;
    const node=v2Node;
    node.port.postMessage('finish');
    setTimeout(()=>{if(node===v2Node)stop()},400);
    return;
  }
  // Capture the displayed passage before microphone permission or layout changes.
  const startTick=follow&&!running?practiceStartTick():0;
  stop();
  if(running)return;
  if(follow&&!plan.attacks.some(a=>(a.tick??Math.round(a.start/plan.seconds))>=startTick-1e-6)){
    $('alert').textContent='No new notes from this row onward. Scroll up to a row with notes to follow.';
    $('alert').hidden=false;
    return;
  }
  setMode(follow?'connecting':'pending');
  const id=request;
  try{
    const ctx=audio();
    if($('engine').value==='ai'){
      const model=await loadPianoNetwork(useRecording&&!!activeProfile()).catch(()=>null);
      if(id!==request)return;
      if(!model){modelUnavailable();return}
    }
    if(usingV2()){
      try{await prepareV2(ctx)}catch{
        if(id!==request)return;
        stop();
        $('alert').textContent=v2Name()+' needs AudioWorklet and its model files. Try a current browser on HTTPS or localhost.';
        $('alert').hidden=false;
        return;
      }
      if(id!==request)return;
    }
    const media=await navigator.mediaDevices.getUserMedia({audio:{autoGainControl:false,noiseSuppression:false,echoCancellation:false}});
    if(id!==request){media.getTracks().forEach(t=>t.stop());return}
    stream=media;
    stream.getAudioTracks()[0].onended=()=>{if(id===request)fail(new Error())};
    input=ctx.createMediaStreamSource(media);
    if(usingV2())connectV2(ctx,input);
    else setupInput(input);
    if(follow)startPractice(startTick);
    else begin('live');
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
  $('tempoLabel').textContent=following?'Follow tempo':live?'Recording tempo':mode==='demo'?'Demo tempo':'Playback tempo';
  $('tempoHelp').textContent=following
    ? 'Set the practice pace. Adaptive mode adjusts from here as you play. Microphone auto-detection applies only to recording.'
    : live
    ? 'A manual BPM turns off automatic detection for the microphone. Changes apply to new notes.'
    : imported
    ? 'Changing BPM scales playback, including tempo changes. MusicXML keeps the original score.'
    : 'Change the speed of the demo or playback without changing the written rhythm.';
  $('engine').disabled=$('octaveFilter').disabled=$('octaveVariant').disabled=$('verifyVariant').disabled=recording();
  $('sensitivity').disabled=usingV2()&&recording();
  $('pianoSetup').disabled=recording();
  syncProfile();
  $('auto').disabled=false;
  $('reference').disabled=(usingV2()&&recording())||mode==='test'||mode==='loading'||(useRecording&&recording()&&$('engine').value==='ai');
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
  syncProfile();
  if(selectedDetector){
    selectedDetector.buffer=[];
    if(mode==='live'||mode==='follow')selectedDetector.profile=activeProfile();
  }
  if(mode==='demo'){demoVoice?.stop();demoVoice=null}
  updatePreferences();
};
function applyTempo(value){
  const bpm=Math.max(40,Math.min(240,Math.round(value)));
  if(!Number.isFinite(value)||value<=0){
    $('bpm').value=scoreTempo();
    return;
  }
  if(mode==='live')$('auto').checked=false;
  if(mode==='follow')practice.matcher.setSpeed(bpm/practice.bpm,time);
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
const narrowScreen=matchMedia('(max-width: 760px)');
let customDensity=false;
function defaultDensity(){
  if(!customDensity)$('density').value=narrowScreen.matches?'1':innerWidth<1000?'2':'4';
}
$('density').onchange=()=>{customDensity=true;drawStaff();restoreCursor()};
defaultDensity();
window.addEventListener('pagehide',stop);
window.addEventListener('resize',()=>{defaultDensity();render();restoreCursor()});
makeKeys();
preview();

function modelUnavailable(){
  stop();
  $('alert').textContent='The AI model could not load. Check the models folder or choose Standard (DSP) in Settings.';
  $('alert').hidden=false;
}

function showComparison(){
  const body=$('measurements');
  body.replaceChildren();
  const columns=Object.values(comparison).map(s=>s.frames.length?{...s,...scoreTrial(trial,s.frames)}:null);
  const rows=[
    ['Correct keys',s=>(s.totalHits/s.total).toFixed(1)+' / '+trial.length],
    ['Extra keys',s=>(s.totalExtra/s.total).toFixed(1)],
    ['Exact matches',s=>s.exactFrames+' / '+s.total],
    ['Compute time',s=>(s.ms/s.calls).toFixed(2)+' ms'],
    ['First response',s=>s.first===null?'None':Math.round(s.first)+' ms']
  ];
  for(const [name,format] of rows){
    const row=body.insertRow();
    row.insertCell().textContent=name;
    for(const s of columns)row.insertCell().textContent=s?format(s):'—';
  }
  $('timingHelp').textContent=columns[1]
    ? 'Compute time excludes shared audio capture and FFT. First response measures the delay to any stable keys, even an incorrect set.'
    : 'AI comparison unavailable. Check that models/piano.json is accessible.';
}
