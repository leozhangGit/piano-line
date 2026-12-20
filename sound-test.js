'use strict';

// A fixed sample rate makes the same passage comparable across devices.
// The built-in suite never opens a microphone or reads a piano profile.
const testRate=44100;
const testSamples=new Map();
let testRunning=false,testReport=null;
async function loadTestSamples(){
  const missing=chordTestKeys.filter(k=>!testSamples.has(k));
  if(missing.length){
    const ctx=new OfflineAudioContext(1,1,testRate);
    await Promise.all(missing.map(async k=>{
      const response=await fetch('samples/'+k+'.wav');
      if(!response.ok)throw Error('Missing sample '+k);
      const buffer=await ctx.decodeAudioData(await response.arrayBuffer());
      testSamples.set(k,buffer.getChannelData(0));
    }));
  }
  return testSamples;
}
function syncChordTest(){
  $('test').disabled=testRunning||recording();
  $('result').disabled=testRunning||recording()||!testReport;
}
function testProgress(message){
  const output=$('result');
  output.textContent=message;
  output.hidden=false;
  output.removeAttribute('title');
  output.removeAttribute('data-match');
  output.removeAttribute('aria-label');
}
function showTestCount(){
  if(!testReport)return;
  const {rows,counts}=testReport;
  const i=$('engine').selectedIndex,total=rows.length,count=counts[i];
  const summary=count+' / '+total+' exact matches';
  testProgress(summary+'  ›');
  const output=$('result');
  output.dataset.match=count===total?'yes':'partial';
  output.title=modelLabel()+' · View results for both models';
  output.setAttribute('aria-label',modelLabel()+', '+summary+'. View results');
}
$('engine').addEventListener('change',showTestCount);
$('sensitivity').addEventListener('change',()=>{
  testReport=null;
  if(!testRunning)$('result').hidden=true;
});
$('test').onclick=async()=>{
  if(testRunning||recording())return;
  const threshold=+$('sensitivity').value;
  testReport=null;
  testRunning=true;
  syncChordTest();
  testProgress('Loading samples…');
  const canceled=()=>recording()||threshold!==+$('sensitivity').value;
  try{
    const clips=await loadTestSamples();
    const models=Array.from($('engine').options,o=>selectedModel(o.value));
    const rows=[];
    for(const trial of pianoCases(clips,testRate)){
      if(canceled())return;
      testProgress('Testing '+(rows.length+1)+' / '+chordTestCount+'…');
      // Let the browser paint progress and process input between cases.
      await new Promise(resolve=>setTimeout(resolve,0));
      if(canceled())return;
      rows.push(scorePianoCase(createPianoDetector,models,trial,testRate,threshold));
    }
    const counts=models.map((_,i)=>rows.filter(row=>row.results[i].exact).length);
    testReport={rows,counts,sensitivity:$('sensitivity').selectedOptions[0].textContent};
    showTestCount();
  }catch(error){
    console.error('Piano test failed',error);
    testProgress('Test failed · try again');
  }finally{
    if(canceled())$('result').hidden=true;
    testRunning=false;
    syncChordTest();
  }
};
function resultElement(type,text,css){
  const el=document.createElement(type);
  el.textContent=text;
  if(css)el.className=css;
  return el;
}
function describeNotes(notes){return notes.map(nameOf).join(' + ')}
function describeStrikes(strikes,passage){
  return strikes.map(hit=>(passage?hit.start.toFixed(2)+' s  ':'')+describeNotes(hit.notes)).join('\n')||'None';
}
function describeDifference(expected,heard){
  if(!heard.length)return 'Missed';
  if(heard.length!==expected.length)return heard.length+' of '+expected.length+' strikes';
  const corrections=[];
  for(let j=0;j<heard.length;j++){
    const played=expected[j].notes,detected=heard[j].notes;
    const extra=detected.filter(k=>!played.includes(k));
    const missing=played.filter(k=>!detected.includes(k));
    if(extra.length)corrections.push('Extra '+describeNotes(extra));
    if(missing.length)corrections.push('Missed '+describeNotes(missing));
  }
  return corrections.join(' · ')||'Timing';
}
$('result').onclick=()=>{
  if(!testReport)return;
  const {rows,counts,sensitivity}=testReport;
  $('chordSource').textContent='Steinway B samples · No calibration · '+sensitivity+' sensitivity';
  for(const [i,id] of ['modelOne','modelTwo'].entries()){
    const header=$(id);
    header.replaceChildren(resultElement('span','Model '+(i+1)),resultElement('strong',counts[i]+' / '+rows.length+' exact'));
    header.classList.toggle('selectedModel',i===$('engine').selectedIndex);
    header.title=$('engine').options[i].textContent;
  }
  const body=$('chordRows');
  body.replaceChildren();
  for(const {name,expected,results} of rows){
    const row=body.insertRow(),passage=expected.length>1;
    const title=resultElement('th',name);
    title.scope='row';
    row.append(title);
    row.insertCell().textContent=describeStrikes(expected,passage);
    for(const {exact,heard} of results){
      const cell=row.insertCell();
      cell.className=exact?'testMatch':'testMiss';
      if(exact)cell.textContent='✓ Exact';
      else cell.append(resultElement('b',describeDifference(expected,heard)),resultElement('span',describeStrikes(heard,passage)));
    }
  }
  $('soundTest').showModal();
  $('chordRows').closest('.testScroll').scrollTop=0;
};
$('chordClose').onclick=()=>$('soundTest').close();

// Personal recordings are a separate check, reached only through calibration.
const lab=$('profileTest');
let labId=0,labRecorder,labTimeout;
function clearLab(){
  labId++;
  labRecorder?.release();
  labRecorder=null;
  $('labRecord').disabled=$('labLoad').disabled=false;
  $('labRecord').textContent='Record 10 seconds';
  $('modelResults').replaceChildren();
  $('labResult').textContent='';
  return labId;
}
function openProfileTest(){
  clearLab();
  $('labSource').textContent=activeProfile()?.name||'My piano';
  $('labResult').textContent='Record a few notes or open a clip to compare both models with your piano profile.';
  lab.showModal();
}
function inspectClip(buffer){
  if(buffer.duration>120)throw Error('Use a clip up to two minutes long.');
  const settings=recognitionSettings(),models=Array.from($('engine').options,o=>[o.textContent,selectedModel(o.value),settings]);
  if(settings.profile)models.push([modelLabel()+' without profile',selectedModel(),recognitionSettings(false)]);
  $('labResult').textContent='Detected strikes in time order';
  const panel=$('modelResults');
  panel.replaceChildren();
  for(const [name,model,options] of models){
    const hits=detectedStrikes(createPianoDetector,model,buffer.getChannelData(0),buffer.sampleRate,options);
    const row=document.createElement('div');
    if(name===modelLabel())row.setAttribute('aria-current','true');
    row.append(resultElement('b',name),resultElement('span',describeStrikes(hits,true)));
    panel.append(row);
  }
}
$('labClose').onclick=()=>lab.close();
lab.onclose=clearLab;
window.addEventListener('pagehide',()=>{if(lab.open){clearLab();lab.close()}});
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
  const id=clearLab();
  $('labSource').textContent=file.name;
  decodeLab(file,id);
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
    await prepareProcessor(ctx);
    if(id!==labId)return;
    media=await navigator.mediaDevices.getUserMedia(microphoneSettings);
    if(id!==labId){media.getTracks().forEach(t=>t.stop());return}
    const source=ctx.createMediaStreamSource(media);
    const tap=new AudioWorkletNode(ctx,'piano-line',{processorOptions:{}});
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
      labRecorder=null;
      $('labLoad').disabled=false;
      $('labRecord').textContent='Record 10 seconds';
      if(!length){$('labResult').textContent='No audio captured. Try again.';return}
      const b=ctx.createBuffer(1,length,ctx.sampleRate);
      b.copyToChannel(data.subarray(0,length),0);
      inspectClip(b);
    }
    labRecorder={stop:finish,release};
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
    $('labResult').textContent='Recording · play up to five keys';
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
