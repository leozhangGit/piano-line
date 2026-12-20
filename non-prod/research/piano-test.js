'use strict';

// The preset is used only for playback and for scoring after detection.
const pianoBuffers=new Map();
async function pianoSample(ctx,note){
  if(!pianoBuffers.has(note)){
    const response=await fetch('samples/'+note+'.wav');
    if(!response.ok)throw new Error('Cannot load '+note);
    pianoBuffers.set(note,await ctx.decodeAudioData(await response.arrayBuffer()));
  }
  return pianoBuffers.get(note);
}
function playPianoSamples(ctx,buffers,bus,reference){
  const sources=buffers.map(buffer=>{
    const source=ctx.createBufferSource();
    source.buffer=buffer;
    source.playbackRate.value=reference/440;
    source.connect(bus);
    return source;
  });
  // One gain for the mix preserves relative recorded dynamics.
  const mix=new Float32Array(Math.max(...buffers.map(b=>b.length)));
  for(const b of buffers){
    const samples=b.getChannelData(0);
    for(let i=0;i<samples.length;i++)mix[i]+=samples[i];
  }
  let peak=0;
  for(const sample of mix)peak=Math.max(peak,Math.abs(sample));
  bus.gain.value=.7/Math.max(peak,.01);
  bus.connect(ctx.destination);
  const when=ctx.currentTime+.02;
  for(const s of sources)s.start(when);
  return {when,stop(){
    bus.gain.setTargetAtTime(0,ctx.currentTime,.012);
    for(const s of sources)s.stop(ctx.currentTime+.06);
    setTimeout(()=>bus.disconnect(),100);
  }};
}

// Report the most frequent complete reading. Never select a reading based
// on its proximity to the answer, or combine keys from different frames.
function scoreTrial(expected,frames){
  const counts=new Map();
  let totalHits=0,totalExtra=0;
  for(const notes of frames){
    for(const note of notes){
      if(expected.includes(note))totalHits++;
      else totalExtra++;
    }
    const id=notes.join();
    counts.set(id,(counts.get(id)||0)+1);
  }
  const winner=[...counts].sort((a,b)=>b[1]-a[1])[0];
  const detected=winner?.[0]?winner[0].split(',').map(Number):[];
  const missing=expected.filter(n=>!detected.includes(n));
  const extra=detected.filter(n=>!expected.includes(n));
  return {detected,missing,extra,totalHits,totalExtra,hits:expected.length-missing.length,
    exactFrames:counts.get(expected.join())||0,total:frames.length};
}
function boostPartial(x,hz,db,rate=44100){
  // Peaking EQ centered on the octave, applied to the lower recording only.
  const w=2*Math.PI*hz/rate,A=10**(db/40),alpha=Math.sin(w)/16;
  const b0=1+alpha*A,b1=-2*Math.cos(w),b2=1-alpha*A,a0=1+alpha/A,a2=1-alpha/A;
  const y=new Float32Array(x.length);
  for(let i=2;i<x.length;i++)y[i]=(b0*x[i]+b1*x[i-1]+b2*x[i-2]-b1*y[i-1]-a2*y[i-2])/a0;
  return y;
}

// Same filtered lower sample twice. Only the second mix adds an upper
// hammer. Neither a label nor a key number goes into the detector.
function octaveExercise(low,high,rate,upperHz,db=12){
  function normalize(wave){
    const sample=wave.subarray(0,Math.round(.2*rate));
    const gain=.085/Math.sqrt(sample.reduce((a,v)=>a+v*v,0)/sample.length);
    return Float32Array.from(wave.subarray(0,rate),v=>v*gain);
  }
  const x=boostPartial(normalize(low),upperHz,db,rate),y=normalize(high);
  const out=new Float32Array(Math.round(3.2*rate));
  let peak=.95;
  for(let j=0;j<rate;j++){
    const fade=Math.min(1,(rate-j)/(.045*rate));
    const a=x[j]*fade,b=(x[j]+y[j])*fade;
    out[Math.round(.25*rate)+j]=a;
    out[Math.round(1.85*rate)+j]=b;
    peak=Math.max(peak,Math.abs(a),Math.abs(b));
  }
  if(peak>.95)for(let i=0;i<out.length;i++)out[i]*=.95/peak;
  return out;
}
// All three engines hear the same samples. Times and pitches are used
// only to render the exercise and score the returned events.
const memoryPassages={
  bass:{description:'Hold C3 and strike E4 three times over it.',
    sequence:[[48,.25,.98,1],[64,.5,.18,.55],[64,.69,.18,.55],[64,.88,.18,.55]]},
  repeat:{description:'Six quick C4 strikes while the previous sound fades.',
    sequence:Array.from({length:6},(_,i)=>[60,.25+.13*i,.26,i%2?.75:1])},
  steps:{description:'C4, D4, E4, F4, G4 and back to E4.',
    sequence:[60,62,64,65,67,65,64].map((k,i)=>[k,.25+.14*i,.26,1])}
};
function memoryExercise(clips,sequence,rate){
  const out=new Float32Array(Math.round(3.2*rate));
  for(const [note,at,seconds,gain] of sequence){
    const x=clips.get(note),n=Math.round(seconds*rate),offset=Math.round(at*rate);
    let energy=0;
    const len=Math.min(x.length,Math.round(.2*rate));
    for(let i=0;i<len;i++)energy+=x[i]*x[i];
    const scale=gain*.085/Math.sqrt(energy/len+1e-12);
    for(let j=0;j<Math.min(n,x.length);j++)
      out[offset+j]+=scale*x[j]*Math.min(1,(n-j)/(.04*rate));
  }
  return out;
}
if(typeof module!=='undefined')module.exports={scoreTrial,boostPartial,octaveExercise,memoryExercise,memoryPassages};
