'use strict';

const testChords=[
  ['C major',[48,64,67]],['A minor',[45,60,64]],['G major',[43,59,62]],
  ['D minor',[50,65,69]],['F major',[53,60,69]],['C major 7',[48,64,67,71]],
  ['G dominant 7',[43,59,62,65]],['A minor 7',[45,60,64,67]],
  ['B diminished',[47,62,65]],['D suspended 4',[50,67,69]],['C major / E',[52,60,67]],
  ['2 keys · octave',[48,60]],
  ['5 keys · mixed',[43,50,58,64,73]],
];

function boostPartial(x,hz,db,rate=44100){
  // Peaking EQ centered on the octave, applied to the lower recording only.
  const w=2*Math.PI*hz/rate,A=10**(db/40),alpha=Math.sin(w)/16;
  const b0=1+alpha*A,b1=-2*Math.cos(w),b2=1-alpha*A,a0=1+alpha/A,a2=1-alpha/A;
  const y=new Float32Array(x.length);
  for(let i=2;i<x.length;i++)y[i]=(b0*x[i]+b1*x[i-1]+b2*x[i-2]-b1*y[i-1]-a2*y[i-2])/a0;
  return y;
}

function normalizeSample(wave,rate){
  const sample=wave.subarray(0,Math.round(.2*rate));
  const power=sample.reduce((a,v)=>a+v*v,0)/sample.length;
  if(!(power>0))throw Error('Empty piano sample');
  const gain=.085/Math.sqrt(power);
  return Float32Array.from(wave,v=>v*gain);
}

// Same filtered lower sample twice. Only the second mix adds an upper
// hammer. Neither a label nor a key number goes into the detector.
function octaveExercise(low,high,rate,upperHz,db=12){
  const x=boostPartial(normalizeSample(low,rate),upperHz,db,rate),y=normalizeSample(high,rate);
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
// Both models hear the same samples. Times and pitches are used
// only to render the exercise and score the returned events.
const memoryPassages={
  held:{name:'Hold and repeat',sequence:[
    [48,.25,.86,1],[64,.25,.40,1],[48,1.85,.93,1],[64,2.10,.22,1],[64,2.30,.22,1],[64,2.50,.22,1]
  ]},
  bass:{name:'Ringing bass',
    sequence:[[48,.25,.98,1],[64,.5,.18,.55],[64,.69,.18,.55],[64,.88,.18,.55]]},
  repeat:{name:'Quick repeats',
    sequence:Array.from({length:6},(_,i)=>[60,.25+.13*i,.26,i%2?.75:1])},
  steps:{name:'Moving melody',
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

function resonanceExercise(low,high,rate){
  const out=new Float32Array(Math.round(3.2*rate));
  const hz=440*2**(7/12);
  for(let j=0;j<rate;j++){
    const t=Math.max(0,j/rate-.035);
    const ring=.085*Math.sin(2*Math.PI*hz*t)*(1-Math.exp(-t/.05))*Math.exp(-2.6*t);
    const fade=Math.min(1,(rate-j)/(.045*rate));
    out[Math.round(.25*rate)+j]=(low[j]+ring)*fade;
    out[Math.round(1.85*rate)+j]=(low[j]+ring+.65*high[j])*fade;
  }
  return out;
}

const harmonicTests=[
  ['Octave check',43,55,18,67],
  ['Overtone or extra key',45,73,24,73],
  ['C3 and G4',48,67,12,67],
  ['Resonance',64,76]
];
const chordTestKeys=[...new Set([
  ...testChords.flatMap(([,notes])=>notes),
  ...harmonicTests.flatMap(([,low,high])=>[low,high]),
  ...Object.values(memoryPassages).flatMap(p=>p.sequence.map(([n])=>n))
])];
const chordTestCount=testChords.length+harmonicTests.length+Object.keys(memoryPassages).length;

// Render each case once, then run both models on the same waveform.
// Only the scorer sees the expected notes and timing.
function* pianoCases(clips,rate){
  const normal=new Map([...clips].map(([k,x])=>[k,normalizeSample(x,rate)]));
  for(const [name,notes] of testChords){
    const wave=new Float32Array(normal.get(notes[0]).length);
    for(const n of notes){
      const x=normal.get(n);
      for(let i=0;i<x.length;i++)wave[i]+=x[i];
    }
    let peak=.95;
    for(const v of wave)peak=Math.max(peak,Math.abs(v));
    if(peak>.95)for(let i=0;i<wave.length;i++)wave[i]*=.95/peak;
    yield {name,wave,expected:[{notes,start:0}]};
  }
  for(const [name,low,high,db,partial] of harmonicTests){
    const wave=db===undefined?resonanceExercise(normal.get(low),normal.get(high),rate):
      octaveExercise(clips.get(low),clips.get(high),rate,440*2**((partial-69)/12),db);
    yield {name,wave,expected:[{notes:[low],start:.25},{notes:[low,high],start:1.85}]};
  }
  for(const {name,sequence} of Object.values(memoryPassages)){
    const expected=[];
    for(const [note,start] of sequence){
      if(expected.at(-1)?.start!==start)expected.push({notes:[],start});
      expected.at(-1).notes.push(note);
    }
    yield {name,wave:memoryExercise(clips,sequence,rate),expected};
  }
}

function detectedStrikes(create,model,wave,rate,{threshold,reference,profile}){
  const detector=create(model,threshold,reference,profile);
  const hits=[];
  const receive=e=>{if(e.note&&e.start<wave.length/rate)hits.push({start:e.start,notes:e.notes.slice()})};
  detector.feed(wave,rate,receive);
  detector.finish(receive);
  return hits;
}
function exactCase(expected,heard){
  return expected.length===heard.length&&expected.every(({notes,start},i)=>
    notes.length===heard[i].notes.length&&notes.every(n=>heard[i].notes.includes(n))&&
    (expected.length===1||Math.abs(heard[i].start-start)<=.070000001));
}
function scorePianoCase(create,models,trial,rate,threshold){
  const {name,wave,expected}=trial;
  const results=models.map(model=>{
    const heard=detectedStrikes(create,model,wave,rate,{threshold,reference:440,profile:null});
    return {heard,exact:exactCase(expected,heard)};
  });
  return {name,expected,results};
}
if(typeof module!=='undefined')module.exports={boostPartial,octaveExercise,memoryExercise,memoryPassages,
  chordTestKeys,chordTestCount,pianoCases,exactCase,scorePianoCase};
