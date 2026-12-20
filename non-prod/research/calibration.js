'use strict';
const profileKey='piano-line.u1.v1';
let manual={shapes:{},enabled:false},session=null,persistent=true;
const hasRecording=typeof recordedU1!=='undefined';
const fromRecording=hasRecording?recordedU1:null;
let useRecording=hasRecording;
try{
  const saved=JSON.parse(localStorage.getItem(profileKey));
  if(saved?.shapes&&Object.entries(saved.shapes).every(([n,shape])=>
    Number.isInteger(+n)&&+n>=21&&+n<=108&&Array.isArray(shape)&&shape.length<=18&&
    shape.every(([i,a])=>Number.isInteger(i)&&i>=21&&i<136&&a>0&&a<=1)))manual=saved;
  const settings=JSON.parse(localStorage.getItem(profileKey+'.source'));
  if(hasRecording&&settings){
    useRecording=settings.source==='file';
    fromRecording.enabled=!!settings.enabled;
  }
}catch{/* A blocked storage area can still use a session profile. */}

let u1=useRecording?fromRecording:manual;
$('profileSource').value=useRecording?'file':'manual';
$('profileSource').options[0].disabled=!hasRecording;
$('profileSource').onchange=()=>{
  useRecording=$('profileSource').value==='file';
  u1=useRecording?fromRecording:manual;
  saveProfile();
};
function activeProfile(){
  return u1.enabled&&Object.keys(u1.shapes).length&&u1.reference===+$('reference').value
    ? new PianoProfile(u1.shapes,u1.tuning,u1.strikes):null;
}
function syncProfile(){
  const count=Object.keys(u1.shapes).length;
  const tuned=!count||u1.reference===+$('reference').value;
  $('profileSource').disabled=recording();
  $('u1Range').parentElement.querySelector('label[for="u1Range"]').hidden=useRecording;
  for(const id of ['u1Range','u1Guide','u1Learn','u1Reset'])$(id).hidden=useRecording;
  $('u1Intro').textContent=useRecording?
    'Your 88-key recording is ready. Play the selected chord on your piano to compare the same performance with and without your profile.':
    'Keep your device in its usual position. Play at medium volume without the pedal. Only key fingerprints are saved in this browser.';
  $('pianoSetup').textContent=useRecording?'Compare on my U1':'Calibrate or test my U1';
  $('useProfile').checked=!!(count&&u1.enabled&&tuned);
  $('useProfile').disabled=recording()||!count||!tuned;
  $('profileStatus').textContent=count?
    count+' keys learned · A4 = '+u1.reference+' Hz'+(persistent?'':' · this tab only')+
    (!tuned?' · Restore this tuning to use the profile.':' · Multi-key fingerprints enabled when profile is on.'):
    'Learn the sound of your piano with this microphone.';
  $('u1Compare').disabled=!count||!tuned;
  $('u1Learn').disabled=!tuned;
  $('u1Reset').disabled=!count;
}
function saveProfile(){
  try{
    if(!useRecording)localStorage.setItem(profileKey,JSON.stringify(manual));
    localStorage.setItem(profileKey+'.source',JSON.stringify({source:$('profileSource').value,enabled:fromRecording?.enabled}));
    persistent=true;
  }catch{persistent=false}
  syncProfile();
}
$('useProfile').onchange=()=>{u1.enabled=$('useProfile').checked;saveProfile()};
presets.forEach(([name],i)=>$('u1Chord').add(new Option(name,i)));
function rangeKeys(){
  if($('u1Range').value==='quick')return presets[0][1];
  const full=$('u1Range').value==='full';
  return Array.from({length:full?88:34},(_,i)=>i+(full?21:43));
}
function showCoverage(){
  const chord=presets[$('u1Chord').value][1];
  const count=chord.filter(key=>u1.shapes[key]).length;
  $('u1Coverage').textContent=count+' of '+chord.length+' keys calibrated · '+$('engine').selectedOptions[0].textContent;
}
$('u1Chord').onchange=()=>{
  $('u1Scores').hidden=true;
  showCoverage();
  describeRange();
};
function describeRange(){
  showCoverage();
  if(useRecording){
    $('u1Message').textContent=$('u1Compare').disabled?'Select A4 = 440 Hz in Settings to use this recording.':'Play without the sustain pedal. Hold the keys for two seconds.';
    return;
  }
  const list=rangeKeys(),remaining=list.filter(k=>!u1.shapes[k]);
  $('u1Caption').textContent=remaining.length&&remaining.length<list.length?'Next key':'First key';
  drawCalibrationNote(remaining[0]??list[0]);
  $('u1Learn').textContent=!remaining.length?'Relearn this range':remaining.length===list.length?'Start calibration':'Continue calibration';
  $('u1Message').textContent=$('u1Learn').disabled?'Change reference pitch to '+u1.reference+' Hz in Settings, or clear the old profile.':
    (list.length-remaining.length)+' of '+list.length+' learned in this range. '+(persistent?'':'Storage unavailable. Keep this tab open.');
}
$('u1Range').onchange=describeRange;
$('pianoSetup').onclick=()=>{
  pausePlayback();
  syncProfile();
  describeRange();
  $('u1Scores').hidden=true;
  $('u1').showModal();
  $('u1').scrollTop=0;
};
$('u1Reset').onclick=()=>{
  if(!confirm('Clear all learned Yamaha U1 keys from this browser?'))return;
  u1=manual={shapes:{},enabled:false};
  saveProfile();
  $('u1Scores').hidden=true;
  describeRange();
};
function endSession(message){
  const s=session;
  session=null;
  if(s){
    cancelAnimationFrame(s.frame);
    s.source?.disconnect();
    s.media?.getTracks().forEach(track=>track.stop());
  }
  $('u1Intro').hidden=false;
  $('u1Config').hidden=false;
  $('u1Learn').before($('u1Guide'));
  $('u1Prompt').hidden=true;
  $('u1Stop').hidden=true;
  $('u1Skip').hidden=true;
  $('u1Reset').hidden=false;
  syncProfile();
  describeRange();
  if(message)$('u1Message').textContent=message;
}
$('u1Close').onclick=()=>$('u1').close();
$('u1').onclose=()=>endSession();
$('u1Stop').onclick=()=>endSession();
window.addEventListener('pagehide',()=>endSession());

function nextKey(s){
  s.onset=null;
  s.quietSince=null;
  s.ready=false;
  s.frames=[];
  $('u1Count').textContent=s.compare?'Play together · '+$('engine').selectedOptions[0].textContent:
    'Key '+(s.index+1)+' of '+s.keys.length;
  $('u1Notes').hidden=!s.compare;
  if(s.compare)$('u1Notes').textContent=s.keys.map(nameOf).join(' · ');
  else{
    $('u1Progress').before($('u1Guide'));
    $('u1Caption').textContent='Find the blue key';
    drawCalibrationNote(s.keys[s.index]);
  }
  $('u1Message').textContent='Release the keys and wait for the room to quiet down.';
  $('u1Progress').value=0;
}
function compareReadings(s){
  $('u1Scores').replaceChildren();
  for(const detector of s.pair){
    const score=scoreTrial(s.keys,detector.frames);
    const line=document.createElement('p');
    const name=document.createElement('strong');
    name.textContent=detector.profile?'With profile':'Without profile';
    line.append(name,(score.totalHits/score.total).toFixed(1)+' / '+s.keys.length+' correct · '+
      (score.totalExtra/score.total).toFixed(1)+' extra · '+score.exactFrames+'/'+score.total+' exact');
    $('u1Scores').append(line);
  }
  $('u1Scores').hidden=false;
  endSession('Averages for the same performance with '+$('engine').selectedOptions[0].textContent+'. Repeat to check consistency.');
  $('u1Scores').scrollIntoView({block:'nearest'});
}
function captureFrame(s,t){
  const f=s.read(true,true,true);
  if(!s.ready){
    if(f.rms<f.threshold){
      s.quietSince??=t;
      if(t-s.quietSince>.35){
        s.ready=true;
        $('u1Message').textContent=s.compare?'Play these keys together and hold for two seconds.':'Play this key alone and hold it until the prompt changes.';
      }
    }else s.quietSince=null;
    return;
  }
  if(s.onset===null){
    if(f.rms<f.threshold)return;
    s.onset=t;
  }
  const age=t-s.onset;
  $('u1Progress').value=age/(s.compare?1.65:.65);
  if(s.compare){
    for(const detector of s.pair){
      detector.step(f,age);
      if(age>=.25&&age<1.65)detector.frames.push(detector.notes);
    }
    if(age>=1.65){
      if(!s.pair[0].frames.length)endSession('No readings. Keep Piano Line in the foreground and retry.');
      else compareReadings(s);
    }
    return;
  }
  if(age>.24&&f.rms>=f.threshold)s.frames.push(pianoPeaks(f.bins,f.binHz,f.reference));
  if(age<.65)return;
  const key=s.keys[s.index];
  const signature=makeFingerprint(key,s.frames,f.reference);
  if(!signature){
    nextKey(s);
    $('u1Message').textContent='Could not confirm '+nameOf(key)+'. Release all keys, then retry when prompted.';
    return;
  }
  u1.shapes[key]=signature;
  u1.reference=f.reference;
  u1.enabled=true;
  saveProfile();
  advanceCalibration(s);
}
$('u1Skip').onclick=()=>advanceCalibration(session);
function advanceCalibration(s){
  if(!s||s.compare)return;
  if(++s.index<s.keys.length){nextKey(s);return}
  const remaining=rangeKeys().filter(key=>!u1.shapes[key]).length;
  endSession((remaining?remaining+' skipped. Continue to retry these keys.':'Range complete. U1 is enabled for multi-key microphone input.')+
    (persistent?'':' Keep this tab open.'));
}
async function startSession(compare){
  const list=rangeKeys(),remaining=list.filter(k=>!u1.shapes[k]);
  const s=session={compare,index:0,keys:compare?presets[$('u1Chord').value][1]:remaining.length?remaining:list};
  $('u1Intro').hidden=true;
  $('u1Config').hidden=true;
  $('u1Prompt').hidden=true;
  $('u1Scores').hidden=true;
  $('u1Reset').hidden=true;
  $('u1Stop').hidden=false;
  $('u1Message').textContent='Connecting to the microphone…';
  $('u1').scrollTop=0;
  try{
    const ctx=audio();
    if(compare){
      const model=$('engine').value==='ai'?await loadPianoNetwork():null;
      if(session!==s)return;
      const adapted=model&&useRecording?await loadPianoNetwork(true):model;
      if(session!==s)return;
      s.pair=[new NoteDetector(model),new NoteDetector(adapted,new PianoProfile(u1.shapes,u1.tuning,u1.strikes))];
      for(const detector of s.pair)detector.frames=[];
    }
    const media=await navigator.mediaDevices.getUserMedia({audio:{autoGainControl:false,noiseSuppression:false,echoCancellation:false}});
    if(session!==s){media.getTracks().forEach(track=>track.stop());return}
    s.media=media;
    media.getAudioTracks()[0].onended=()=>{if(session===s)endSession('Microphone disconnected.')};
    s.source=ctx.createMediaStreamSource(media);
    s.read=createFrameReader(ctx,s.source);
    $('u1Prompt').hidden=false;
    $('u1Skip').hidden=compare;
    nextKey(s);
    let previous=-1;
    function tick(){
      if(session!==s)return;
      if(ctx.currentTime-previous>=.027){
        previous=ctx.currentTime;
        captureFrame(s,previous);
      }
      if(session===s)s.frame=requestAnimationFrame(tick);
    }
    tick();
  }catch(error){
    if(session===s)endSession(error.name==='NotAllowedError'?'Allow microphone access to calibrate.':'Could not start. Check the microphone and selected engine.');
  }
}
$('u1Learn').onclick=()=>startSession(false);
$('u1Compare').onclick=()=>startSession(true);
syncProfile();

// The calibration guide has its own engraving. It never edits the user's score.
function drawCalibrationNote(midi){
  const V=Vex.Flow,host=$('u1Staff');
  const treble=midi>=60,clef=treble?'treble':'bass';
  const [letter,octave]=spelling(midi,'C');
  const hint=({
    21:'A0 · First white key on the left',
    22:'A♯0 · First black key on the left',
    48:'C3 · One octave below middle C',
    60:'Middle C · C4',
    72:'C5 · One octave above middle C',
    108:'C8 · Last white key on the right'
  })[midi]||nameOf(midi)+' · '+(sharp(midi)?'Black key':'White key');
  $('u1Hint').textContent=hint;
  host.setAttribute('aria-label',hint+' on the '+clef+' staff');
  host.replaceChildren();
  const renderer=new V.Renderer(host,V.Renderer.Backends.SVG);
  renderer.resize(320,300);
  const ctx=renderer.getContext();
  const staves=['treble','bass'].map((c,i)=>{
    const stave=new V.Stave(30,42+i*96,274);
    stave.addClef(c).setContext(ctx).draw();
    return stave;
  });
  for(const type of ['brace','singleLeft','singleRight'])
    new V.StaveConnector(...staves).setType(type).setContext(ctx).draw();
  const note=new V.StaveNote({clef,keys:[letter.toLowerCase()+'/'+octave],duration:'w'});
  if(sharp(midi))note.addModifier(new V.Accidental('#'),0);
  note.setStyle({fillStyle:'#135fc7',strokeStyle:'#135fc7'});
  const stave=staves[treble?0:1];
  note.setStave(stave);
  const tick=new V.TickContext().addTickable(note).preFormat();
  tick.setX(169-note.getNoteHeadBeginX());
  note.setContext(ctx).draw();
  const svg=host.querySelector('svg');
  const y=note.getYs()[0];
  // Keep all ledger lines visible, including the extremes of the keyboard.
  const top=Math.min(58,y-17),bottom=Math.max(236,y+17);
  svg.setAttribute('viewBox','0 '+top+' 320 '+(bottom-top));
  svg.style.removeProperty("width");
  svg.style.removeProperty("height");
  svg.removeAttribute('width');
  svg.removeAttribute('height');

  const keyboard=$('u1Keyboard');
  keyboard.replaceChildren();
  let white=0;
  for(let n=21;n<=108;n++){
    const key=document.createElement('span');
    const black=sharp(n);
    key.className=(black?'dark ':'')+(midi===n?'target':'');
    key.style.left=(white-(black ? .33 : 0))*100/52+'%';
    key.style.width=(black ? .66 : 1)*100/52+'%';
    if(!black)white++;
    keyboard.append(key);
  }
}
