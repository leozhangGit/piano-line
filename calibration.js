'use strict';
// Store only measurements. The two recognition models share the selected piano.
const profileStore='piano-line.instruments.1';
let instruments=[],profileId='',canSave=true,calSession=null,editing=null;
try{
  const stored=JSON.parse(localStorage.getItem(profileStore));
  if(stored){
    instruments=stored.instruments.filter(validProfile);
    profileId=instruments.some(p=>p.id===stored.active)?stored.active:'';
    if([432,440,442].includes(stored.reference))$('reference').value=stored.reference;
    if(stored.model==='general-2')$('engine').value=stored.model;
    if([...$('sensitivity').options].some(o=>o.value===stored.sensitivity))$('sensitivity').value=stored.sensitivity;
    if(typeof stored.autoTempo==='boolean')$('auto').checked=stored.autoTempo;
  }else{
    const old=migrateProfile(JSON.parse(localStorage.getItem('piano-line.u1.v1')));
    if(old)instruments.push(old); // Leave previous preferences untouched.
  }
}catch{canSave=false}
function activeProfile(){
  return instruments.find(p=>p.id===profileId&&p.reference===+$('reference').value);
}
function recognitionSettings(useProfile=true){
  const p=useProfile?activeProfile():null;
  return {profile:p?.partials||null,reference:profileReference(p)??+$('reference').value,threshold:+$('sensitivity').value};
}
function syncProfile(){
  const list=$('profileSource'),model=$('engine').value;
  $('modelHelp').textContent=(model==='general-1'?
    'Balanced recognition for melodies, chords and repeated notes.':
    'Stronger octave filtering can reduce extra notes but may miss quiet upper keys.')+
    ' Both models support up to five keys at once.';
  list.replaceChildren(new Option('No calibration',''),...instruments.map(p=>new Option(p.name,p.id)));
  list.value=profileId;
  list.disabled=recording()||!instruments.length;
  const p=instruments.find(p=>p.id===profileId);
  $('pianoSetup').textContent=p?'Manage or add a piano':'Calibrate my piano';
  const message=!p?'Optional for any brand. Start with three keys and save a profile for this piano and microphone.':
    !activeProfile()?'Profile paused. Set Reference pitch to '+p.reference+' Hz to use this piano.':
    Object.keys(p.partials).length+' keys calibrated · Recognition tuning A4 ≈ '+profileReference(p)+' Hz';
  $('profileStatus').textContent=message+(canSave?'':' · Storage unavailable. Changes last for this tab only.');
}
function savePreferences(){
  try{
    localStorage.setItem(profileStore,JSON.stringify({instruments,active:profileId,
      model:$('engine').value,reference:+$('reference').value,
      sensitivity:$('sensitivity').value,autoTempo:$('auto').checked}));
    canSave=true;
  }catch{canSave=false}
  syncProfile();
}
$('engine').onchange=savePreferences;
$('sensitivity').onchange=savePreferences;
$('profileSource').onchange=()=>{
  profileId=$('profileSource').value;
  const p=instruments.find(p=>p.id===profileId);
  if(p&&p.reference!==+$('reference').value){
    $('reference').value=p.reference;
    updatePreferences();
  }
  savePreferences();
};
function rangeKeys(){
  if($('calRange').value==='quick')return [60,64,67];
  const full=$('calRange').value==='full';
  return Array.from({length:full?88:34},(_,i)=>i+(full?21:43));
}
function remainingKeys(){
  return rangeKeys().filter(k=>!editing?.partials[k]);
}
function describeRange(message=''){
  const list=rangeKeys(),pending=remainingKeys(),count=list.length-pending.length;
  const retune=editing&&editing.reference!==+$('reference').value;
  $('calConfig').hidden=$('calGuide').hidden=$('calLearn').hidden=false;
  $('calProgress').hidden=$('calSkip').hidden=$('calStop').hidden=$('calDone').hidden=true;
  $('profileTools').hidden=$('newProfile').hidden=!editing;
  $('calLearn').disabled=$('calTest').disabled=!!retune;
  $('calCaption').textContent=count&&pending.length?'Next key':'First key';
  $('calLearn').querySelector('span').textContent=!pending.length?'Recalibrate this range':count?'Continue calibration':'Start calibration';
  $('calMessage').textContent=message||(retune?'Set the reference pitch to '+editing.reference+' Hz or add a new piano.':
    count?count+' of '+list.length+' keys saved for this range.':
    list.length===3?'Play middle C, E and G one at a time when prompted.':'Play one key at a time from left to right.');
  drawCalibrationNote(pending[0]??list[0]);
}
function editPiano(p){
  editing=p;
  $('pianoName').value=p?.name||'';
  let suffix=1,name='My piano';
  while(instruments.some(i=>i.name.toLowerCase()===name.toLowerCase()))name='My piano '+(++suffix);
  $('pianoName').placeholder=name;
  $('calRange').value=p?.range||'quick';
  describeRange();
  $('calibrate').scrollTop=0;
}
$('newProfile').onclick=()=>{editPiano(null);$('pianoName').focus()};
$('calRange').onchange=()=>describeRange();
$('pianoSetup').onclick=()=>{
  if(recording())return;
  pausePlayback();
  editPiano(instruments.find(p=>p.id===profileId));
  $('calibrate').showModal();
  $('calibrate').scrollTop=0;
};
$('calReset').onclick=()=>{
  if(!editing||!confirm('Delete the saved measurements for “'+editing.name+'” on this device?'))return;
  instruments=instruments.filter(p=>p!==editing);
  profileId='';
  savePreferences();
  editPiano(null);
};
function releaseCalibration(){
  const s=calSession;
  calSession=null;
  if(!s)return;
  if(s.tap){
    s.tap.port.onmessage=null;
    s.tap.port.postMessage('stop');
    s.tap.port.close();
    s.tap.disconnect();
  }
  s.source?.disconnect();
  s.media?.getTracks().forEach(track=>track.stop());
}
function stopCalibration(message){
  releaseCalibration();
  describeRange(message);
}
function closeCalibration(){
  releaseCalibration();
  $('calibrate').close();
}
$('calTest').onclick=()=>{
  closeCalibration();
  $('prefs').close();
  openProfileTest();
};
$('calClose').onclick=$('calDone').onclick=closeCalibration;
$('calibrate').onclose=releaseCalibration;
$('calibrate').oncancel=releaseCalibration;
window.addEventListener('pagehide',releaseCalibration);
$('calStop').onclick=()=>stopCalibration();
$('calSkip').onclick=()=>{if(calSession?.tap)advanceKey(calSession)};
function promptKey(s,retry=false){
  const key=s.list[s.index];
  s.ready=false;
  s.quiet=0;
  s.background=0;
  s.clip.fill(0);
  s.captured=0;
  s.wait=0;
  $('calCaption').textContent='Key '+(s.index+1)+' of '+s.list.length;
  $('calProgress').max=s.list.length;
  $('calProgress').value=s.index;
  drawCalibrationNote(key);
  $('calMessage').textContent=retry?'Could not confirm '+nameOf(key)+'. Release all keys and wait to retry.':
    s.index?'Release the key. Wait for the next prompt.':'Keep quiet for a moment while we check the room.';
}
function advanceKey(s){
  s.clip.fill(0);
  if(++s.index<s.list.length){promptKey(s);return}
  releaseCalibration();
  const left=remainingKeys().length;
  describeRange();
  if(left||!s.saved){
    $('calMessage').textContent=s.saved+' keys learned this time. '+(left?left+' skipped. Continue to retry.':'Previous measurements kept.');
    return;
  }
  $('calConfig').hidden=$('calGuide').hidden=$('calLearn').hidden=true;
  $('calDone').hidden=false;
  $('calMessage').textContent=editing.name+' is ready. '+Object.keys(editing.partials).length+
    ' keys calibrated for both models. '+(canSave?'Your profile is active.':'This profile lasts for this tab only.');
  $('calDone').focus();
}
function acceptMeasurement(s,measurement){
  const key=s.list[s.index];
  if(!editing){
    editing={id:crypto.randomUUID(),name:s.name,reference:s.reference,partials:{},tunings:{}};
    instruments.push(editing);
  }
  editing.name=s.name;
  editing.range=$('calRange').value;
  editing.partials[key]=measurement.partials;
  editing.tunings[key]=measurement.tuning;
  profileId=editing.id;
  $('pianoName').value=s.name;
  s.saved++;
  savePreferences();
  advanceKey(s);
}
function learnBlock(s,block){
  // Evaluate 10 ms slices of the worklet buffer. No samples are retained
  // between keys. Wait for a release before accepting another strike.
  for(let i=0;i<block.length;){
    const part=block.subarray(i,i+Math.round(s.rate*.01));
    i+=part.length;
    let power=0;
    for(const x of part)power+=x*x;
    const rms=Math.sqrt(power/part.length);
    if(!s.ready){
      s.wait+=part.length;
      // In a steady, slightly noisy room allow a higher floor after a
      // second. Derive the attack gate from the whole quiet interval.
      const quietLimit=Math.max(s.wait>s.rate ? .016 : .006,Math.min(.025,s.lastPeak*.06));
      if(rms<quietLimit){
        s.background+=power;
        s.quiet+=part.length;
        if(s.quiet>=s.rate*.22){
          s.ready=true;
          s.gate=Math.max(.0025,Math.sqrt(s.background/s.quiet)*3);
          $('calMessage').textContent='Play '+nameOf(s.list[s.index])+' now. Hold it until the prompt changes.';
          return;
        }
      }else{s.quiet=0;s.background=0}
      if(s.wait>3*s.rate)$('calMessage').textContent='It is still loud. Release the pedal and let the sound fade, or skip this key.';
      continue;
    }
    if(!s.captured){
      if(rms<s.gate)continue;
      s.lastPeak=0;
      $('calMessage').textContent='Listening… Keep holding the key.';
    }
    s.lastPeak=Math.max(s.lastPeak,rms);
    const count=Math.min(part.length,s.clip.length-s.captured);
    s.clip.set(part.subarray(0,count),s.captured);
    s.captured+=count;
    if(s.captured===s.clip.length){
      const measurement=measureKey(s.clip,s.rate,s.list[s.index],s.reference);
      if(measurement)acceptMeasurement(s,measurement);
      else promptKey(s,true);
      return;
    }
  }
}
$('calLearn').onclick=async()=>{
  if(calSession||recording())return;
  const remaining=remainingKeys();
  const name=$('pianoName').value.trim()||$('pianoName').placeholder;
  if(instruments.some(p=>p!==editing&&p.name.toLowerCase()===name.toLowerCase())){
    $('calMessage').textContent='This name is taken. Give the new piano a different name.';
    $('pianoName').focus();
    return;
  }
  const s=calSession={list:remaining.length?remaining:rangeKeys(),index:0,saved:0,lastPeak:0,name,reference:+$('reference').value};
  $('calConfig').hidden=$('calLearn').hidden=$('profileTools').hidden=true;
  $('calStop').hidden=false;
  $('calMessage').textContent='Connecting to the microphone…';
  $('calibrate').scrollTop=0;
  try{
    const ctx=audio();
    await prepareProcessor(ctx);
    if(s!==calSession)return;
    const media=await navigator.mediaDevices.getUserMedia(microphoneSettings);
    if(s!==calSession){media.getTracks().forEach(t=>t.stop());return}
    s.media=media;
    s.rate=ctx.sampleRate;
    s.clip=new Float32Array(Math.round(s.rate*.44));
    s.source=ctx.createMediaStreamSource(media);
    s.tap=new AudioWorkletNode(ctx,'piano-line',{processorOptions:{}});
    s.tap.port.onmessage=({data})=>{if(s===calSession)learnBlock(s,data)};
    s.tap.onprocessorerror=media.getAudioTracks()[0].onended=()=>{
      if(s===calSession)stopCalibration('Microphone disconnected. You can resume from the last saved key.');
    };
    $('calProgress').hidden=$('calSkip').hidden=false;
    promptKey(s);
    s.source.connect(s.tap).connect(ctx.destination);
  }catch(error){
    if(s===calSession)stopCalibration(error.name==='NotAllowedError'?'Allow microphone access and retry.':'Check your microphone and open Piano Line on HTTPS or localhost.');
  }
};
syncProfile();
// The calibration guide has its own engraving. It never edits the user's score.
function drawCalibrationNote(midi){
  const V=Vex.Flow,host=$('calStaff');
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
  $('calHint').textContent=hint;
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

  const keyboard=$('calKeyboard');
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
