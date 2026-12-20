'use strict';

const fiveMode=()=>['v4','v41','v42','v5','v51','v6','v61','v62','v63','v64','v65','v66','v7','v71','v72','v73'].includes($('engine').value);
function fiveModel(id){
  if(id==='v73')return {...fiveModel('v72'),motion:pianoV73,strongOctaves:$('octaveFilter').value==='strong'};
  if(id==='v72')return {...fiveModel('v71'),verification:pianoV72};
  if(id==='v71')return {...fiveModel('v7'),memory:pianoV71};
  if(id==='v7')return {...fiveModel('v66'),family:pianoV7};
  if(id==='v66')return {...fiveModel('v64b'),combined:pianoV65,hybrid:pianoV66};
  if(id==='v65')id=$('verifyVariant').value;
  if(/^v65[abc]$/.test(id))return {...fiveModel('v63'),variant:id.at(-1),verifier65:pianoV65};
  if(id==='v64')id=$('octaveVariant').value;
  if(/^v64[abc]$/.test(id)){
    const weights={v64a:pianoV64A,v64b:pianoV64B,v64c:pianoV64C};
    return {...fiveModel('v63'),variant:id.at(-1),octave:weights[id]};
  }
  if(id==='v63')return {...fiveModel('v62'),hammer:pianoV63};
  if(id==='v62')return {...fiveModel('v61'),residual:pianoV62};
  if(id==='v61')return {...fiveModel('v6'),predictive:pianoV61};
  if(id==='v6')return {...fiveModel('v51'),continuous:{...pianoV2,decoder:pianoV21,bass:pianoV22}};
  if(id==='v51')return {...fiveModel('v5'),temporal:pianoV51};
  if(id==='v5')return {...fiveModel('v4'),generative:pianoV5};
  if(id==='v41')return pianoV41;
  if(id==='v42')return {onset:pianoV2.onset,pairs:pianoV3,...pianoV42};
  return {onset:pianoV2.onset,pairs:pianoV3,verifier:pianoV4,decision:pianoDecision};
}
const pairMode=()=>fiveMode()||$('engine').value==='v3';
function selectedV2Model(){
  if(fiveMode())return fiveModel($('engine').value);
  if(pairMode())return {onset:pianoV2.onset,pairs:pianoV3,verifier:pianoV31};
  if($('engine').value==='v22')return {...pianoV2,decoder:pianoV21,bass:pianoV22};
  return $('engine').value==='v21'?{...pianoV2,decoder:pianoV21}:pianoV2;
}
let preparedV2,preparedForecast,preparedResidual,preparedHammer,preparedOctave,preparedVerifier,preparedHybrid,preparedFamily,preparedMemory,preparedVerification,preparedMotion;
async function prepareV2(ctx){
  if($('engine').value==='v73'&&preparedMotion!==ctx){
    if(typeof pianoV73==='undefined')throw Error('V7.3 weights missing');
    await ctx.audioWorklet.addModule('piano-v73.js');
    preparedMotion=ctx;
  }
  if(['v73','v72'].includes($('engine').value)&&preparedVerification!==ctx){
    if(typeof pianoV72==='undefined')throw Error('V7.2 weights missing');
    await ctx.audioWorklet.addModule('piano-v72.js');
    preparedVerification=ctx;
  }
  if(['v73','v72','v71'].includes($('engine').value)&&preparedMemory!==ctx){
    if(typeof pianoV71==='undefined')throw Error('V7.1 weights missing');
    await ctx.audioWorklet.addModule('piano-v71.js');
    preparedMemory=ctx;
  }
  if(['v73','v72','v71','v7'].includes($('engine').value)&&preparedFamily!==ctx){
    if(typeof pianoV7==='undefined')throw Error('V7.0 weights missing');
    await ctx.audioWorklet.addModule('piano-v7.js');
    preparedFamily=ctx;
  }
  if(['v66','v7','v71','v72','v73'].includes($('engine').value)&&preparedHybrid!==ctx){
    if(typeof pianoV66==='undefined')throw Error('V6.6 weights missing');
    await ctx.audioWorklet.addModule('piano-v66.js');
    preparedHybrid=ctx;
  }
  if(['v65','v66','v7','v71','v72','v73'].includes($('engine').value)&&preparedVerifier!==ctx){
    if(typeof pianoV65==='undefined')throw Error('V6.5 weights missing');
    await ctx.audioWorklet.addModule('piano-v65.js');
    preparedVerifier=ctx;
  }
  if(['v64','v65','v66','v7','v71','v72','v73'].includes($('engine').value)&&preparedOctave!==ctx){
    if(typeof pianoV64A==='undefined'||typeof pianoV64B==='undefined'||typeof pianoV64C==='undefined')
      throw Error('V6.4 weights missing');
    await ctx.audioWorklet.addModule('piano-v64.js');
    preparedOctave=ctx;
  }
  if(['v63','v64','v65','v66','v7','v71','v72','v73'].includes($('engine').value)&&preparedHammer!==ctx){
    if(typeof pianoV63==='undefined')throw Error('V6.3 weights missing');
    await ctx.audioWorklet.addModule('piano-v63.js');
    preparedHammer=ctx;
  }
  if(['v62','v63','v64','v65','v66','v7','v71','v72','v73'].includes($('engine').value)&&preparedResidual!==ctx){
    if(typeof pianoV62==='undefined')throw Error('V6.2 weights missing');
    await ctx.audioWorklet.addModule('piano-v62.js');
    preparedResidual=ctx;
  }
  if(['v61','v62','v63','v64','v65','v66','v7','v71','v72','v73'].includes($('engine').value)&&preparedForecast!==ctx){
    if(typeof pianoV61==='undefined')throw Error('V6.1 weights missing');
    await ctx.audioWorklet.addModule('piano-v61.js');
    preparedForecast=ctx;
  }
  if(preparedV2===ctx)return;
  if(typeof pianoV2==='undefined')throw Error('V2 weights missing');
  await ctx.audioWorklet.addModule('piano-v2.js');
  preparedV2=ctx;
}
function connectV2(ctx,node){
  selectedDetector=null;
  const liveNode=new AudioWorkletNode(ctx,'piano-v2',{processorOptions:{
    model:selectedV2Model(),reference:+$('reference').value,threshold:+$('sensitivity').value
  }});
  v2Node=liveNode;
  liveNode.port.onmessage=({data:e})=>{
    if(liveNode!==v2Node||!['live','follow'].includes(mode))return;
    if(e.finished){
      trackedTake.limit=e.duration;
      stop();
      return;
    }
    if(e.preview||e.releases){
      sounding=e.sounding;
      current=pitch=sounding.at(-1)??null;
      harmony=identifyChord(sounding);
      if(e.preview)return; // Provisional pitches only light the keyboard.
      if(mode==='live'){
        if(trackedTake.receive(e))pinAttack(events,scoreTempo());
      }else if(e.note)practice.matcher.hear(e.notes,e.start,true);
      return;
    }
    if(openEvent)openEvent.end=Math.max(openEvent.start,e.note?e.start:e.end);
    openEvent=harmony=null;
    if(!e.note){
      sounding=[];
      current=pitch=null;
    }else if(mode==='live'){
      record(e.notes||[e.note],e.note,e.db,e.start);
      openEvent.end=e.at;
    }else{
      sounding=e.notes||[e.note];
      current=pitch=e.note;
      practice.matcher.hear(sounding,e.start,pairMode());
    }
  };
  liveNode.onprocessorerror=()=>{
    if(liveNode!==v2Node)return;
    stop();
    $('alert').textContent='Audio processing stopped. Restart the microphone or select another engine.';
    $('alert').hidden=false;
  };
  // The processor leaves its output silent. No microphone monitoring.
  node.connect(liveNode).connect(ctx.destination);
}

for(const k of [41,43,45,47,48,50,52,53,55,57,58,59,60,61,62,63,64,65,66,67,68,69,71,72,73,76]){
  $('v2Key').add(new Option(nameOf(k)+' · Steinway',k));
}
$('v2Key').value='60';
$('engine').onchange=()=>{
  const useLab=usingV2();
  const help=$('v2Help');
  help.querySelector('b').textContent=v2Name()+' · Yamaha U1';
  $('u1RecordingSheet').hidden=!['v61','v62','v63','v64','v65','v66','v7','v71','v72','v73'].includes($('engine').value);
  $('octaveFilterSetting').hidden=$('engine').value!=='v73';
  $('verifySetting').hidden=$('engine').value!=='v65';
  $('octaveSetting').hidden=$('engine').value!=='v64';
  help.querySelector('p').textContent=$('engine').value==='v73'?
    'Try up to five keys without pedal. Protect real octaves keeps more upper notes. Stronger filtering can remove genuine notes along with overtones. Compare the results in Test octaves.':$('engine').value==='v72'?
    'Experimental. V7.2 checks whether each key helps reconstruct the sound. Try up to five keys without pedal. Use Test verification to compare V7.2 with V7.1 and V7.0.':$('engine').value==='v71'?
    'Experimental. V7.1 tracks ringing strings to hear repeated keys and overlapping passages. Try up to five keys without pedal. Use Test memory to compare the engines.':$('engine').value==='v7'?
    'Experimental. V7.0 checks up to eleven possible upper keys together. Try up to five keys without pedal. Test harmonic compares a strong overtone with a second key strike.':$('engine').value==='v66'?
    'Experimental. V6.6 checks for missing upper keys and filters strong overtones. Try up to five keys without pedal. Compare with V6.4-B and V6.5-C in Test V6.6.':$('engine').value==='v65'?
    'Experimental. V6.5 checks octave pairs heard by V6.3. It can remove a suspected extra upper note. Try up to five keys without pedal.':$('engine').value==='v64'?
    'Experimental. Play up to five keys without pedal. The model compares a single key with both keys an octave apart. Try Octave check in Test V6.4.':$('engine').value==='v63'?
    'Experimental. Play up to five keys together without pedal. V6.3 checks how each pitch begins to distinguish hammer strikes from ringing strings. Try Ring vs strike in Test V6.3.':$('engine').value==='v62'?
    'Experimental. Play up to five keys together without pedal. The keyboard previews the first estimate. V6.2 subtracts the predicted sound and listens for missing notes for up to 150 ms more.':$('engine').value==='v61'?
    'Experimental. Play up to five keys together without pedal. The keyboard shows a first estimate. V6.1 listens for about 150 ms more to check chord tones before writing them on the staff.':$('engine').value==='v6'?
    'Track all 88 keys with up to five notes per strike. Try holding a bass note while playing a melody. Endings estimate when each note fades. Use without pedal for best results.':$('engine').value==='v51'?
    'Play up to five keys together without pedal. V5.1 checks how harmonics fade to distinguish separate keys from overtones. The notes share a release.':$('engine').value==='v5'?
    'Play up to five keys together without pedal. V5 checks which notes explain both the attack and the ringing sound. The notes share a release.':fiveMode()?
    'Play up to five keys together without pedal. '+v2Name()+' estimates the number of keys. All notes in one strike share a release.':pairMode()?
    'Play one or two keys together, without pedal. Each attack shares one release. Test V3.1 mixes samples and can load your U1 ZIP.':
    $('engine').value==='v22'?
    'Play one key at a time. V2.2 checks bass harmonics and listens for new strikes above a ringing note.':
    $('engine').value==='v21'?
    'Play one key at a time. V2.1 compares your attack with predicted sounds for all 88 keys.':
    'Play one key at a time. V2 uses the original single-key detector.';
  help.querySelector('p:last-child').textContent='Use Test '+v2Name()+' to compare a clip with its reconstruction.';
  if(running)pausePlayback();
  for(const id of ['legacyProfile','legacyHelp','polySetting','polyHelp','preset'])$(id).hidden=useLab;
  for(const id of ['v2Key','v2Help'])$(id).hidden=!useLab;
  if(pairMode())$('v2Key').hidden=true;
  $('result').hidden=true;
  $('test').title=fiveMode()?'Test up to five simultaneous keys':pairMode()?'Test one or two keys':useLab?'Compare a single key with the U1 reconstruction':'Compare Standard and Enhanced recognition on recorded piano notes';
  $('test').querySelector('span').textContent=useLab?'Test '+v2Name():'Test chord';
  syncPreferences();
};

const lab=$('v2Lab');
let labBuffer,labEvents=[],labOutput,labRecorder,labTimeout,labId=0;
function stopLabSound(){
  if(labOutput){
    labOutput.disconnect();
    labOutput=null;
  }
}
function clearLab(){
  labId++;
  stopLabSound();
  clearTimeout(labTimeout);
  if(labRecorder){
    labRecorder.release();
    labRecorder=null;
  }
  syncPairTools();
  $('labSave').hidden=true;
  labBuffer=null;labEvents=[];labTarget=null;
  $('compareModels').hidden=true;
  $('heldResults').hidden=true;
  $('heldTracks').replaceChildren();
  $('modelResults').replaceChildren();
  $('labOriginal').disabled=$('labSynth').disabled=true;
  $('labRecord').disabled=$('labLoad').disabled=false;
  $('labRecord').textContent='Record 10 seconds';
  $('labNotes').textContent='';
  $('labResult').textContent='Listening…';
  return labId;
}
function inspectClip(buffer,expected=null,reference=expected?440:+$('reference').value){
  if(buffer.duration>120)throw Error('Use a clip up to two minutes long.');
  const events=analyzeLab(buffer,selectedV2Model(),reference);
  labReference=reference;
  labTarget=expected;
  $('compareModels').hidden=!fiveMode();
  displayLab(buffer,expected,events);
  if(fiveMode()&&$('compareModels').open)compareLab();
}
let labTarget=null,labReference=440;
function analyzeLab(buffer,model,reference){
  const detector=singleKeyDetector(model,+$('sensitivity').value,reference);
  detector.inspectDamping=true;
  const events=[];
  const take=model.continuous?new TrackedTake(events):null;
  function receive(e){
    if(take){
      const event=take.receive(e);
      if(event&&e.memory)event.memory=e.memory;
      if(event&&e.verification)event.verification=e.verification;
      if(event&&(e.verification||e.forecast||e.hammerRejected||e.octave||e.harmonics)){
        event.harmonics=e.harmonics;
        event.forecast=e.forecast;
        event.octave=e.octave;
        event.rejected=e.hammerRejected;
        event.removed=e.removed?.filter(n=>!e.hammerRejected?.includes(n));
        event.added=e.added;
      }
      return;
    }
    const prev=events.at(-1);
    if(prev&&!prev.end)prev.end=Math.min(buffer.duration,e.note?e.start:e.end);
    if(prev&&e.damping&&e.damping<prev.end)prev.damping=e.damping;
    if(e.note&&e.start<buffer.duration)events.push(e);
  }
  detector.feed(buffer.getChannelData(0),buffer.sampleRate,receive);
  if(detector.finish)detector.finish(receive);
  else detector.feed(new Float32Array(Math.round(buffer.sampleRate*(take ? .3 : .2))),buffer.sampleRate,receive);
  if(take)take.finish(buffer.duration);
  for(const e of events)e.end??=buffer.duration;
  return events;
}
function displayLab(buffer,expected,events){
  if(!pairMode())v2Tails(events,buffer.getChannelData(0),buffer.sampleRate,expected?440:+$('reference').value);
  labBuffer=buffer;labEvents=events;
  $('labOriginal').disabled=false;
  $('labSynth').disabled=!events.length;
  $('labResult').textContent=events.length?
    events.length+' strike'+(events.length===1?'':'s')+(typeof expected==='number'?
      (events.length===1&&events[0].note===expected?' · Correct':' · Expected one '+nameOf(expected)):''):
    'No strikes detected. Try higher sensitivity.';
  if(pairMode()&&Array.isArray(expected)){
    const exact=events.length===1&&events[0].notes.join()===expected.join();
    $('labResult').textContent=exact?'Exact match':'Expected '+expected.map(n=>nameOf(n)).join(' + ');
    if(fiveMode()&&!exact){
      const heard=events[0]?.notes||[];
      const missing=expected.filter(k=>!heard.includes(k));
      const extra=heard.filter(k=>!expected.includes(k));
      const summary=[heard.length-extra.length+' of '+expected.length+' keys matched'];
      if(missing.length)summary.push('Missing '+missing.map(k=>nameOf(k)).join(', '));
      if(extra.length)summary.push('Extra '+extra.map(k=>nameOf(k)).join(', '));
      if(events.length>1)summary.push('Extra strikes '+(events.length-1));
      $('labResult').textContent=summary.join(' · ');
    }
  }
  if(['v6','v61','v62','v63','v64','v65','v66','v7','v71','v72','v73'].includes($('engine').value)){
    if(['v61','v62','v63','v64','v65','v66','v7','v71','v72','v73'].includes($('engine').value)&&events.length){
      const checked=events.filter(e=>e.forecast==='checked').length;
      const removed=events.flatMap(e=>e.removed?.filter(n=>!e.verification?.dropped.includes(n))||[]);
      const added=events.flatMap(e=>e.added||[]);
      const type=$('engine').value==='v61'?' chord':' strike';
      const details=[];
      if(!['v63','v64','v65','v66','v7','v71','v72','v73'].includes($('engine').value))details.push(checked+type+(checked===1?'':'s')+' checked');
      const verified=verificationText(events);
      if(verified)details.push(verified);
      const recovered=events.flatMap(e=>e.memory?.added.filter(n=>e.notes.includes(n))||[]);
      if(recovered.length)details.push('Memory recovered '+recovered.map(n=>nameOf(n)).join(', '));
      if(added.length)details.push('Added '+added.map(n=>nameOf(n)).join(', '));
      if(removed.length)details.push('Filtered '+removed.map(n=>nameOf(n)).join(', '));
      for(const e of events)if(e.rejected?.length){
        details.push('No separate attack for '+e.rejected.map(n=>nameOf(n)).join(', ')+' at '+e.start.toFixed(2)+' s');
      }
      for(const e of events)if(e.harmonics){
        for(const change of e.harmonics.edits){
          if(e.verification?.dropped.includes(change.high))continue;
          const action=e.harmonics.restored.includes(change.high)?'Restored ':'Filtered ';
          const detail=action+nameOf(change.high);
          if(!details.some(t=>t.endsWith(nameOf(change.high))))details.push(detail);
        }
      }
      for(const e of events)if(e.octave&&!e.verification){
        const {low,state}=e.octave;
        const heard=[low,low+12].filter((_,i)=>state&(1<<i)).map(n=>nameOf(n));
        details.push('Octave check at '+e.start.toFixed(2)+' s kept '+(heard.join(' + ')||'neither key'));
      }
      if(details.length)$('labResult').textContent+=' · '+details.join(' · ');
    }
    $('labNotes').textContent=events.map(e=>e.start.toFixed(2)+' s   '+e.notes.map(n=>
      nameOf(n)+' to '+e.ends[n].toFixed(2)+' s').join('  ·  ')).join('\n');
    return;
  }
  const overlaps=events.filter((e,i)=>e.soundEnd>events[i+1]?.start).length;
  if(overlaps)$('labResult').textContent+=' · '+overlaps+' ringing past the next strike';
  $('labNotes').textContent=events.map(e=>(e.notes||[e.note]).map(n=>nameOf(n)).join(' + ')+'  '+e.start.toFixed(2)+' s'+(e.damping?' · estimated damping '+e.damping.toFixed(2)+' s':e.soundEnd?' · rings to ~'+e.soundEnd.toFixed(2)+' s':'')).join('   ·   ');
}
function verificationText(events){
  const removed=events.flatMap(e=>e.verification?.dropped||[]);
  return removed.length?v2Name()+' filtered '+removed.map(n=>nameOf(n)).join(', '):'';
}
const motionComparisons=[['v73','V7.3'],['v72','V7.2'],['v71','V7.1']];
const verificationComparisons=[['v72','V7.2'],['v71','V7.1'],['v7','V7.0']];
const memoryComparisons=[['v71','V7.1'],['v7','V7.0'],['v66','V6.6']];
const familyComparisons=[['v7','V7.0'],['v66','V6.6'],['v65c','V6.5-C']];
const labEngine=()=>$('engine').value==='v65'?$('verifyVariant').value:$('engine').value==='v64'?$('octaveVariant').value:$('engine').value;
const octaveName=()=>labEngine()==='v66'?'V6.6':v2Name()+'-'+labEngine().at(-1).toUpperCase();
function compareLab(){
  const panel=$('modelResults');
  if(!labBuffer||!fiveMode()||!$('compareModels').open||panel.childElementCount)return;
  const clip=labBuffer,id=labId;
  const header=document.createElement('small');
  header.textContent='Analyzing the same clip…';
  panel.append(header);
  setTimeout(()=>{
    if(clip!==labBuffer||id!==labId)return;
    header.textContent=labTarget?'Exact requires one strike with all selected keys.':'Detected strikes in time order';
    const current=labEngine()==='v73'?motionComparisons:labEngine()==='v72'?verificationComparisons:labEngine()==='v71'?memoryComparisons:labEngine()==='v7'?familyComparisons:labEngine()==='v66'?[['v66','V6.6'],['v64b','V6.4-B'],['v65c','V6.5-C']]:$('engine').value==='v65'?[['v65a','V6.5-A'],['v65b','V6.5-B'],['v65c','V6.5-C']]:[];
    const comparisons=['v73','v72','v71','v7','v66'].includes(labEngine())?current:[...current,['v64a','V6.4-A'],['v64b','V6.4-B'],['v64c','V6.4-C'],['v63','V6.3'],['v62','V6.2'],['v61','V6.1'],['v6','V6.0'],['v51','V5.1'],['v5','V5'],['v4','V4'],['v41','V4.1'],['v42','V4.2']];
    for(const [key,title] of comparisons){
      const hits=key===labEngine()?labEvents:analyzeLab(clip,fiveModel(key),labReference);
      const row=document.createElement('div'),label=document.createElement('b'),notes=document.createElement('span');
      const exact=labTarget&&hits.length===1&&hits[0].notes.join()===labTarget.join();
      label.textContent=title;
      if(key===labEngine())row.setAttribute('aria-current','true');
      const timeline=hits.map(hit=>hit.notes.map(k=>nameOf(k)+(labTarget?'':
        ' '+hit.start.toFixed(2)+'–'+(hit.ends?.[k]??hit.end).toFixed(2)+' s')).join(' + ')).join('  /  ');
      notes.textContent=(exact?'Exact · ':'')+(timeline||'No strikes');
      row.append(label,notes);panel.append(row);
    }
  },0);
}
$('compareModels').ontoggle=compareLab;
async function openV2Lab(){
  if(recording())return;
  if(running)pausePlayback();
  $('pairTools').hidden=!pairMode();
  $('ringTest').hidden=!['v63','v64','v65','v66','v7','v71','v72','v73'].includes($('engine').value);
  const octaveMode=['v64','v65','v66','v7','v71','v72','v73'].includes($('engine').value);
  const motion=labEngine()==='v73';
  const verify=motion||labEngine()==='v72';
  const memory=verify||labEngine()==='v71';
  $('memoryTest').textContent=motion?'Test octaves':verify?'Test verification':'Test memory';
  $('passageLabel').textContent=motion?'Octave example':verify?'Verification example':'Memory example';
  const menu=$('memoryExample');
  if(!motion&&menu.querySelector('[value="motion"]')){
    menu.remove(0);
    menu.value='verify';
  }
  if(verify&&!menu.querySelector('[value="verify"]')){
    menu.add(new Option('Overtone or extra key?', 'verify'),0);
    menu.value='verify';
  }else if(!verify&&menu.querySelector('[value="verify"]')){
    menu.remove(0);
    menu.value='bass';
  }
  if(motion&&!menu.querySelector('[value="motion"]')){
    menu.add(new Option('G2 alone, then G2 + G3', 'motion'),0);
    menu.value='motion';
  }
  $('memoryTools').hidden=!memory;
  const family=labEngine()==='v7';
  $('familyTools').hidden=!family;
  $('octaveTest').hidden=!octaveMode||family||memory;
  const hybrid=labEngine()==='v66';
  $('recoverTest').hidden=!hybrid;
  $('octaveTest').textContent=hybrid?'Filter overtone':'Octave check';
  $('compareModels').querySelector('summary').textContent=motion?'Compare V7.3, V7.2 and V7.1':verify?'Compare V7.2, V7.1 and V7.0':memory?'Compare V7.1, V7.0 and V6.6':family?'Compare V7.0, V6.6 and V6.5-C':hybrid?'Compare V6.6, V6.4-B and V6.5-C':'Compare models · '+
    ($('engine').value==='v65'?'V6.5':'V6.4')+' A, B, C and earlier';
  $('heldTest').hidden=!['v73','v72','v71','v7','v66','v65','v64','v63','v62','v61','v6','v51'].includes($('engine').value);
  $('labHint').textContent=motion?'Press Test octaves. Listen for a single lower key first, then both keys together. Compare each engine with the Played row.':verify?'Press Test verification to compare the same audio across all three engines. The Played row shows the keys mixed into each example.':memory?'Choose a passage and press Test memory. Play original lets you hear the same samples that all three engines analyzed.':family?'Choose a harmonic and select Test harmonic. Use Play original to hear one key first, then both keys together.':hybrid?'Try Filter overtone and Recover octave. Each example starts with one key and ends with both keys together.':octaveMode?'Open Compare models to see how A, B and C scored the same clip.':$('engine').value==='v63'?'Try two notes an octave apart. Compare how V6.3 and V6.2 hear the same sound.':$('engine').value==='v62'?'Hold a chord for half a second. Check which notes V6.2 added or filtered, then compare with V6.1.':$('engine').value==='v61'?'Play a chord and hold it for half a second. Compare the same clip with V6.0 below.':$('engine').value==='v6'?'Hold a bass key and repeat a higher key. Each pitch has its own estimated end time.':fiveMode()?'Play one to five keys together. The key menus control only the sample mix.':pairMode()?'Play one or two keys together.':'Play one key at a time.';
  if(pairMode()){
    pairOptions();
    $('pairRandom').textContent=fiveMode()?'Random 3–5 keys':'Random pair';
    $('labTitle').textContent=motion?'V7.3 · '+$('octaveFilter').selectedOptions[0].textContent:verify?'V7.2 · Generative verification':memory?'V7.1 · Temporal memory':family?'V7.0 · Harmonic families':hybrid?'V6.6 · Hybrid octaves':octaveMode?octaveName()+' · Octave pairs':$('engine').value==='v63'?'V6.3 · Hammer strikes':$('engine').value==='v62'?'V6.2 · Residual search':$('engine').value==='v61'?'V6.1 · Predictive acoustics':$('engine').value==='v6'?'V6.0 · Continuous tracking':fiveMode()?v2Name()+' · Simultaneous keys':'V3.1 · Two-key comparison';
    $('labSynth').textContent='Play '+v2Name()+' sound';
    lab.showModal();
    return testPair();
  }
  $('labTitle').textContent=v2Name()+' · Single-key comparison';
  $('labSynth').textContent='Play '+v2Name()+' sound';
  const id=clearLab(),k=+$('v2Key').value;
  $('labSource').textContent='Steinway model B · '+nameOf(k)+' · one strike';
  $('labResult').textContent='Analyzing…';
  lab.showModal();
  try{
    const buffer=await pianoSample(audio(),k);
    if(id===labId)inspectClip(buffer,k);
  }catch{if(id===labId)$('labResult').textContent='Sample or V2 model unavailable.'}
}
$('labOriginal').onclick=()=>{
  stopLabSound();
  const ctx=audio(),source=ctx.createBufferSource();
  source.buffer=labBuffer;
  labOutput=ctx.createGain();
  labOutput.gain.value=.16/Math.max(.04,clipPeak(labBuffer));
  source.connect(labOutput).connect(ctx.destination);
  source.start();
};
function clipPeak(buffer){
  let peak=0;
  for(const v of buffer.getChannelData(0))peak=Math.max(peak,Math.abs(v));
  return peak;
}
$('labSynth').onclick=()=>{
  stopLabSound();
  const ctx=audio(),t=ctx.currentTime+.04;
  labOutput=ctx.createGain();
  labOutput.connect(ctx.destination);
  const max=Math.max(...labEvents.map(e=>e.db));
  for(const e of labEvents){
    if(e.end<=e.start)continue;
    const notes=e.notes||[e.note];
    for(const key of notes)v2Voice(ctx,labOutput,pianoV2,key,t+e.start,t+(e.ends?.[key]??e.damping??e.soundEnd??e.end),.13*10**((e.db-max)/30)/Math.sqrt(notes.length),labReference,e.db,!!e.damping);
  }
};
$('labClose').onclick=()=>lab.close();
lab.onclose=()=>{clearLab();if(privateKeys){privateKeys=null;pairOptions()}};
$('labLoad').onclick=()=>$('labFile').click();
async function decodeLab(blob,id){
  if(id!==labId)return;
  $('labResult').textContent='Analyzing…';
  try{
    if(blob.size>50000000)throw Error('Choose a file smaller than 50 MB.');
    const b=await audio().decodeAudioData(await blob.arrayBuffer());
    if(id===labId)inspectClip(b);
  }catch(err){
    if(id===labId)$('labResult').textContent=err.message.startsWith('Choose')||err.message.startsWith('Use a clip')?err.message:'Cannot decode this audio. Try a WAV file.';
  }
}
$('labFile').onchange=()=>{
  const file=$('labFile').files[0];
  if(!file)return;
  $('labFile').value='';
  $('labSource').textContent=file.name;
  decodeLab(file,clearLab());
};
$('labRecord').onclick=async()=>{
  if(labRecorder){labRecorder.stop();return}
  const id=clearLab();
  $('labSource').textContent='Microphone · 10 second limit';
  $('labRecord').disabled=$('labLoad').disabled=true;
  $('labResult').textContent='Connecting…';
  let media;
  try{
    const ctx=audio();
    await prepareV2(ctx);
    if(id!==labId)return;
    media=await navigator.mediaDevices.getUserMedia({audio:{autoGainControl:false,noiseSuppression:false,echoCancellation:false}});
    if(id!==labId){media.getTracks().forEach(t=>t.stop());return}
    const source=ctx.createMediaStreamSource(media);
    const tap=new AudioWorkletNode(ctx,'piano-v2',{processorOptions:{}});
    const data=new Float32Array(ctx.sampleRate*10);
    let length=0;
    function release(){
      clearTimeout(labTimeout);
      tap.port.onmessage=null;
      tap.port.postMessage('stop');
      tap.port.close();
      source.disconnect();
      tap.disconnect();
      media.getTracks().forEach(t=>t.stop());
    }
    function finish(){
      if(id!==labId||!labRecorder)return;
      release();
      labRecorder=null;syncPairTools();
      $('labLoad').disabled=false;
      $('labRecord').textContent='Record 10 seconds';
      if(!length){$('labResult').textContent='No audio captured. Try again.';return}
      const b=ctx.createBuffer(1,length,ctx.sampleRate);
      b.copyToChannel(data.subarray(0,length),0);
      inspectClip(b);
      $('labSave').hidden=false;
    }
    labRecorder={stop:finish,release};syncPairTools();
    tap.port.onmessage=({data:block})=>{
      const n=Math.min(block.length,data.length-length);
      data.set(block.subarray(0,n),length);
      length+=n;
      if(length===data.length)finish();
      else $('labResult').textContent='Recording · '+(length/ctx.sampleRate).toFixed(1)+' / 10 s';
    };
    tap.onprocessorerror=finish;
    media.getAudioTracks()[0].onended=finish;
    source.connect(tap).connect(ctx.destination);
    $('labResult').textContent=fiveMode()?'Recording · play up to five keys':pairMode()?'Recording · play one or two keys':'Recording · play one key at a time';
    $('labRecord').textContent='Stop recording';
    $('labRecord').disabled=false;
    labTimeout=setTimeout(finish,10200);
  }catch{
    media?.getTracks().forEach(t=>t.stop());
    if(id!==labId)return;
    clearLab();
    $('labResult').textContent='Cannot record here. Check microphone access or open an audio file.';
  }
};
$('labSave').onclick=()=>{
  const data=labBuffer.getChannelData(0),rate=labBuffer.sampleRate;
  const wav=new DataView(new ArrayBuffer(44+data.length*2));
  const tag=(i,str)=>[...str].forEach((c,k)=>wav.setUint8(i+k,c.charCodeAt(0)));
  const u32=(i,v)=>wav.setUint32(i,v,true);
  const u16=(i,v)=>wav.setUint16(i,v,true);
  tag(0,'RIFF');u32(4,wav.byteLength-8);tag(8,'WAVEfmt ');u32(16,16);
  u16(20,1);u16(22,1);u32(24,rate);u32(28,2*rate);u16(32,2);u16(34,16);
  tag(36,'data');u32(40,data.length*2);
  data.forEach((x,i)=>wav.setInt16(44+i*2,Math.max(-32768,Math.min(32767,Math.round(x*32768))),true));
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([wav],{type:'audio/wav'}));
  link.download='Piano-Line-'+new Date().toISOString().replace(/[:.]/g,'-')+'.wav';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),10000);
};
window.addEventListener('pagehide',clearLab);

// The sample selection stays outside the recognition model.
let privateKeys=null;
const voiceIds=['A','B','C','D','E'];
let menuMode;
const mixVoices=()=>fiveMode()?voiceIds:voiceIds.slice(0,2);
function sampleChoices(side){
  const menu=$('take'+side),key=+$('pair'+side).value;
  const options=privateKeys?.get(key)||[];
  menu.replaceChildren(...options.map((o,i)=>new Option(o.title,i)));
  $('take'+side+'Label').hidden=options.length<2||!mixVoices().includes(side);
}
function pairOptions(){
  const keys=privateKeys?[...privateKeys.keys()].sort((a,b)=>a-b):Array.from($('v2Key').options,o=>+o.value);
  for(const el of document.querySelectorAll('.extraVoice'))el.hidden=!fiveMode();
  voiceIds.forEach((side,i)=>{
    const menu=$('pair'+side),prior=+menu.value;
    const fallback=[60,67,64,71,0][i];
    const optional=fiveMode()&&i>0;
    menu.replaceChildren(...keys.map(k=>new Option(nameOf(k),k)));
    if(optional)menu.add(new Option('Off',0),0);
    menu.value=menuMode===fiveMode()&&(keys.includes(prior)||optional&&!prior)?prior:fallback;
    sampleChoices(side);
  });
  menuMode=fiveMode();
  $('pairImport').textContent=privateKeys?'Use Steinway':'Load U1 ZIP';
}
pairOptions();
function syncPairTools(){
  for(const el of $('pairTools').querySelectorAll('button,select'))el.disabled=!!labRecorder;
}
function showHeldComparison(clip,expected=[48,64],target=null){
  const byPitch=new Set(expected),rows=[];
  const engines=labEngine()==='v73'?motionComparisons:labEngine()==='v72'?verificationComparisons:labEngine()==='v71'?memoryComparisons:labEngine()==='v7'?familyComparisons:labEngine()==='v66'?[['v66','V6.6'],['v64b','V6.4-B'],['v65c','V6.5-C']]:['v64','v65'].includes($('engine').value)?[[labEngine(),octaveName()],['v63','V6.3']]:$('engine').value==='v63'?[['v63','V6.3'],['v62','V6.2']]:$('engine').value==='v62'?[['v62','V6.2'],['v61','V6.1']]:$('engine').value==='v61'?[['v61','V6.1'],['v6','V6.0']]:[['v6','V6.0'],['v51','V5.1']];
  for(const [key,name] of engines){
    const hits=key===labEngine()?labEvents:analyzeLab(clip,fiveModel(key),440);
    for(const hit of hits)for(const n of hit.notes)byPitch.add(n);
    rows.push({name,hits});
  }
  if(target)rows.unshift({name:'Played',hits:target});
  for(const {name,hits} of rows){
    const chart=document.createElement('div'),title=document.createElement('strong');
    chart.className='holdModel';
    title.textContent=name;
    title.style.gridRow='1 / span '+byPitch.size;
    if(target)chart.classList.add('memoryLane');
    chart.append(title);
    for(const n of [...byPitch].sort((a,b)=>b-a)){
      const label=document.createElement('span'),track=document.createElement('div');
      label.textContent=nameOf(n);
      track.className='holdLane';
      const labels=[];
      for(const h of hits){
        if(!h.notes.includes(n))continue;
        const end=h.ends?.[n]??h.end,bar=document.createElement('i');
        bar.style.left=100*h.start/clip.duration+'%';
        bar.style.width=100*(end-h.start)/clip.duration+'%';
        bar.title=h.start.toFixed(2)+'–'+end.toFixed(2)+' s';
        labels.push(bar.title);
        track.append(bar);
      }
      track.setAttribute('role','img');
      track.setAttribute('aria-label',name+' '+nameOf(n)+' '+(labels.join(', ')||'not detected'));
      chart.append(label,track);
    }
    $('heldTracks').append(chart);
  }
  $('heldResults').hidden=false;
}
// A reproducible exercise with two different release times and a held bass
// under three separate strikes. Only the generated audio reaches the detector.
$('heldTest').onclick=async()=>{
  const id=clearLab(),ctx=audio(),rate=ctx.sampleRate;
  $('labSource').textContent='Steinway B · C3 and E4 release separately, then C3 holds under three E4 strikes';
  try{
    const clips=await Promise.all([48,64].map(k=>pianoSample(ctx,k)));
    if(id!==labId)return;
    const buffer=ctx.createBuffer(1,Math.round(3.2*rate),rate),out=buffer.getChannelData(0);
    for(const [i,t,len] of [[0,.25,.86],[1,.25,.40],[0,1.85,.93],[1,2.10,.22],[1,2.30,.22],[1,2.50,.22]]){
      const x=clips[i].getChannelData(0),n=Math.round(len*rate),start=Math.round(t*rate);
      const sample=x.subarray(0,Math.round(.2*rate));
      const gain=.085/Math.sqrt(sample.reduce((a,v)=>a+v*v,0)/sample.length);
      for(let j=0;j<Math.min(x.length,n);j++)out[start+j]+=x[j]*gain*Math.min(1,(n-j)/(.04*rate));
    }
    inspectClip(buffer,null,440);
    showHeldComparison(buffer);
    $('labSave').hidden=false;
  }catch{
    if(id===labId)$('labResult').textContent='Could not load the piano samples.';
  }
};
$('memoryTest').onclick=async()=>{
  const id=clearLab(),ctx=audio(),rate=ctx.sampleRate;
  const code=$('memoryExample').value;
  if(code==='motion')return testOctave(43,55,18,67);
  if(code==='verify')return testOctave(45,73,24);
  if(code==='partial')return testOctave(48,67);
  const {sequence,description}=memoryPassages[code];
  const keys=[...new Set(sequence.map(row=>row[0]))];
  $('labSource').textContent='Steinway B · '+description;
  try{
    const samples=await Promise.all(keys.map(k=>pianoSample(ctx,k)));
    if(id!==labId)return;
    const clips=new Map(samples.map((clip,i)=>[keys[i],clip.getChannelData(0)]));
    const buffer=ctx.createBuffer(1,Math.round(3.2*rate),rate);
    buffer.copyToChannel(memoryExercise(clips,sequence,rate),0);
    inspectClip(buffer,null,440);
    const target=sequence.map(([key,start,length])=>({notes:[key],start,end:start+length}));
    const matches=labEvents.length===target.length&&labEvents.every((e,i)=>
      e.notes.join()===target[i].notes.join()&&Math.abs(e.start-target[i].start)<=.07);
    const detail=verificationText(labEvents);
    $('labResult').textContent=(matches?'Exact · ':'')+labEvents.length+' strikes detected · '+target.length+' played'+(detail?' · '+detail:'');
    showHeldComparison(buffer,keys,target);
    $('labSave').hidden=false;
  }catch{
    if(id===labId)$('labResult').textContent='Could not analyze the memory exercise.';
  }
};
$('octaveTest').onclick=()=>testOctave(labEngine()==='v66'?43:60);
$('recoverTest').onclick=()=>testOctave(57);
$('familyTest').onclick=()=>testOctave(...$('familyExample').value.split(',').map(Number));
async function testOctave(key,upper=key+12,db=12,boosted=upper){
  const id=clearLab(),ctx=audio(),rate=ctx.sampleRate;
  $('labSource').textContent=boosted!==upper?
    'Steinway B · G2 alone with its fourth harmonic boosted 18 dB, then the same G2 with a separate G3 strike.':
    'Steinway B · First, '+nameOf(key)+' alone with an overtone boosted '+db+' dB. Then the same sound plus a real '+nameOf(upper)+' sample.';
  try{
    const [low,high]=await Promise.all([key,upper].map(k=>pianoSample(ctx,k)));
    if(id!==labId)return;
    const wave=octaveExercise(low.getChannelData(0),high.getChannelData(0),rate,440*2**((boosted-69)/12),db);
    const buffer=ctx.createBuffer(1,wave.length,rate);
    buffer.copyToChannel(wave,0);
    inspectClip(buffer,null,440);
    const expected=[{notes:[key],start:.25,end:1.25},{notes:[key,upper],start:1.85,end:2.85}];
    if(['v73','v72'].includes(labEngine())){
      const exact=labEvents.length===2&&labEvents.every((e,i)=>
        e.notes.join()===expected[i].notes.join()&&Math.abs(e.start-expected[i].start)<=.07);
      const detail=verificationText(labEvents);
      $('labResult').textContent=(exact?'Exact · ':'')+labEvents.length+' strikes detected · 2 played'+(detail?' · '+detail:'');
    }
    showHeldComparison(buffer,[key,upper],['v73','v72'].includes(labEngine())?expected:null);
    $('labSave').hidden=false;
  }catch{
    if(id===labId)$('labResult').textContent='Could not analyze the piano samples.';
  }
}
// Same lower note and simulated resonance twice. Only the second attack
// includes the sampled upper piano key. Neither engine receives the targets.
$('ringTest').onclick=async()=>{
  const id=clearLab(),ctx=audio(),rate=ctx.sampleRate;
  $('labSource').textContent='Steinway B · First, E4 with a simulated E5 resonance. Then the same sound with E5 also struck.';
  try{
    const clips=await Promise.all([64,76].map(k=>pianoSample(ctx,k)));
    if(id!==labId)return;
    const buffer=ctx.createBuffer(1,Math.round(3.2*rate),rate),out=buffer.getChannelData(0);
    const [low,high]=clips.map(clip=>{
      const x=clip.getChannelData(0),sample=x.subarray(0,Math.round(.2*rate));
      const gain=.085/Math.sqrt(sample.reduce((a,v)=>a+v*v,0)/sample.length);
      return Float32Array.from(x.subarray(0,rate),v=>v*gain);
    });
    const hz=440*2**(7/12);
    for(let j=0;j<rate;j++){
      const t=Math.max(0,j/rate-.035);
      const ring=.085*Math.sin(2*Math.PI*hz*t)*(1-Math.exp(-t/.05))*Math.exp(-2.6*t);
      const fade=Math.min(1,(rate-j)/(.045*rate));
      out[Math.round(.25*rate)+j]=(low[j]+ring)*fade;
      out[Math.round(1.85*rate)+j]=(low[j]+ring+.65*high[j])*fade;
    }
    inspectClip(buffer,null,440);
    showHeldComparison(buffer,[64,76]);
    $('labSave').hidden=false;
  }catch{
    if(id===labId)$('labResult').textContent='Could not load the piano samples.';
  }
};
async function testPair(){
  const id=clearLab(),ctx=audio();
  const sides=mixVoices().filter(side=>+$('pair'+side).value);
  const notes=sides.map(side=>+$('pair'+side).value);
  for(const id of ['pairGain','pairDelay'])$(id).disabled=!sides.includes('B');
  const gain=+$('pairGain').value,delay=+$('pairDelay').value;
  $('labSource').textContent=(privateKeys?'Yamaha U1':'Steinway B')+' · '+notes.map(k=>nameOf(k)).join(' + ');
  if(new Set(notes).size!==notes.length){$('labResult').textContent='Choose different keys.';return}
  $('labResult').textContent='Mixing…';
  try{
    const load=(k,i)=>privateKeys?
      ctx.decodeAudioData(privateKeys.get(k)[+$('take'+sides[i]).value].data.slice().buffer):
      pianoSample(ctx,k);
    const buffers=await Promise.all(notes.map(load));
    if(id!==labId)return;
    const rate=ctx.sampleRate,lag=Math.round(rate*delay/1000);
    const mix=ctx.createBuffer(1,Math.max(...buffers.map((b,i)=>b.length+(sides[i]==='B'?lag:0))),rate);
    const y=mix.getChannelData(0);
    buffers.forEach((buffer,j)=>{
      const x=buffer.getChannelData(0),n=Math.min(x.length,Math.round(rate*.2));
      let power=0;
      for(let i=0;i<n;i++)power+=x[i]*x[i];
      if(!power)throw Error();
      const scale=.085*(sides[j]==='B'?gain:1)/Math.sqrt(power/n);
      for(let i=0;i<x.length;i++){
        const ramp=privateKeys?Math.max(0,Math.min(1,(i/rate-.03)*100)):1;
        y[i+(sides[j]==='B'?lag:0)]+=x[i]*scale*ramp;
      }
    });
    const peak=clipPeak(mix);
    if(peak>.95)for(let i=0;i<y.length;i++)y[i]*=.95/peak;
    inspectClip(mix,notes.sort((x,y)=>x-y));
    $('labSave').hidden=false;
  }catch{if(id===labId)$('labResult').textContent='Could not load this mix.'}
}
for(const side of voiceIds)$('pair'+side).onchange=()=>{sampleChoices(side);testPair()};
for(const id of [...voiceIds.map(s=>'take'+s),'pairGain','pairDelay'])$(id).onchange=testPair;
$('pairRandom').onclick=()=>{
  const keys=Array.from($('pairA').options,o=>o.value);
  const count=fiveMode()?3+Math.floor(Math.random()*3):2;
  mixVoices().forEach((side,i)=>{
    $('pair'+side).value=i<count?keys.splice(Math.floor(Math.random()*keys.length),1)[0]:0;
    sampleChoices(side);
  });
  testPair();
};
$('pairImport').onclick=()=>{
  if(!privateKeys)return $('pairFile').click();
  privateKeys=null;pairOptions();testPair();
};
$('pairFile').onchange=async()=>{
  const file=$('pairFile').files[0];
  $('pairFile').value='';
  if(!file)return;
  const id=clearLab();
  try{
    if(file.size>16000000)throw Error();
    const bytes=new Uint8Array(await file.arrayBuffer());
    if(id!==labId)return;
    let size=0;
    const primary=/^\d\d-[A-G]s?\d\.wav$/;
    const extra=/^alt\/(\d\d)-([A-F]\d?)-(\d+\.\d+)\.wav$/;
    const files=fflate.unzipSync(bytes,{filter:f=>{
      if(!primary.test(f.name)&&!extra.test(f.name))return false;
      size+=f.originalSize;
      return f.originalSize<=200000&&size<=20000000;
    }});
    const keys=new Map();
    for(const [name,data] of Object.entries(files)){
      if(!primary.test(name))continue;
      const key=parseInt(name)+20;
      if(key<21||key>108||keys.has(key))throw Error();
      keys.set(key,[{title:'Calibration',data}]);
    }
    if(keys.size!==88)throw Error();
    for(const [name,data] of Object.entries(files)){
      const match=name.match(extra);
      if(match)keys.get(+match[1]+20)?.push({title:match[2]+' · '+match[3]+' s',data});
    }
    privateKeys=keys;pairOptions();testPair();
  }catch{if(id===labId)$('labResult').textContent='Choose the Yamaha U1 ZIP with all 88 numbered WAV files.'}
};
