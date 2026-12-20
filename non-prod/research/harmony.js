'use strict';
// Pitch-class sets are compared independently of octave and inversion.
const chordTypes = [
  ['','major',[0,4,7]], ['m','minor',[0,3,7]], ['dim','diminished',[0,3,6]],
  ['aug','augmented',[0,4,8]], ['sus2','suspended 2nd',[0,2,7]], ['sus4','suspended 4th',[0,5,7]],
  ['7','dominant seventh',[0,4,7,10]], ['maj7','major seventh',[0,4,7,11]],
  ['m7','minor seventh',[0,3,7,10]], ['ø7','half-diminished',[0,3,6,10]],
  ['dim7','diminished seventh',[0,3,6,9]]
];
function identifyChord(midi) {
  const pcs = [...new Set(midi.map(n=>n%12))];
  for (const root of pcs) {
    for (const [suffix,quality,intervals] of chordTypes) {
      if (pcs.length===intervals.length && intervals.every(i=>pcs.includes((root+i)%12))) {
        return {root,suffix,quality,bass:pcs[0]};
      }
    }
  }
  return null;
}

// Web Audio supplies Blackman-windowed magnitudes in decibels. Keep one
// interpolated peak per piano key, plus partials above C8 for harmonic scoring.
function pianoPeaks(bins,binHz,reference,tuning=null){
  const byKey=new Map();
  const end=Math.min(bins.length-1,Math.ceil(8500/binHz));
  for(let i=Math.max(1,Math.floor(25/binHz));i<end;i++){
    const a=bins[i-1],b=bins[i],c=bins[i+1];
    if(!Number.isFinite(b)||b < -85||b<=a||b<=c)continue;
    const shift=Number.isFinite(a+c) ? .5*(a-c)/(a+c-2*b):0;
    const f=(i+shift)*binHz;
    const pitch=69+12*Math.log2(f/reference);
    let key=Math.round(pitch);
    // A measured upper register can be more than half a semitone sharp.
    if(tuning&&pitch>=87.5&&pitch<109.5){
      for(const candidate of [key-1,key+1]){
        if(tuning[candidate]&&Math.abs(pitch-tuning[candidate])<Math.abs(pitch-(tuning[key]??key)))key=candidate;
      }
    }
    if(key<21||Math.abs(pitch-(tuning?.[key]??key))>.45)continue;
    const level=shift?b-.25*(a-c)*shift:b;
    if(!byKey.has(key)||byKey.get(key).level<level)byKey.set(key,{f,pitch,key,level});
  }
  return byKey;
}

function detectHarmony(bins,binHz,reference=440,recent=null){
  const peaks=pianoPeaks(bins,binHz,reference);
  const keys=[...peaks.values()].filter(p=>p.key<=108).sort((a,b)=>a.key-b.key);
  if(keys.length<2)return null;
  const loudest=Math.max(...keys.map(p=>p.level));
  const candidates=[];
  for(const p of keys){
    if(p.level<loudest-23)continue;
    // A second, shorter window rejects notes that have just ended. Without
    // this check consecutive single notes can look like a simultaneous pair.
    if(recent){
      const i=Math.round(p.f/(2*binHz));
      if(Math.max(recent[i-1],recent[i],recent[i+1])<p.level-8)continue;
    }
    // Real strings have slightly stretched partials. Give a quieter note
    // extra weight if it has a second and third partial of its own.
    let support=0;
    for(const k of [2,3,5]){
      const q=peaks.get(p.key+Math.round(12*Math.log2(k)));
      if(q&&Math.abs(q.f/(k*p.f)-1)<.012&&q.level>=p.level-24)support++;
    }
    let masking=0,overlaps=0;
    for(const base of candidates){
      const ratio=p.f/base.f,k=Math.round(ratio);
      if(k<2||k>16||Math.abs(ratio/k-1)>.014)continue;
      // A separately struck octave or twelfth can be as strong as its
      // lower neighbour. Only subtract the likely overtone contribution.
      overlaps++;
      const drop=base.level-p.level;
      const threshold=(k===2?4:k===3?6:9)+Math.min(3,support*1.5);
      if(drop>threshold){masking=Infinity;break}
      masking=Math.max(masking,Math.max(0,drop));
    }
    // Several lower keys can reinforce the same upper partial.
    if(overlaps>1&&masking>4)continue;
    if(!Number.isFinite(masking)||(!support&&p.level<loudest-17))continue;
    candidates.push({...p,score:p.level+support*2-masking});
  }
  if(candidates.length<2)return null;
  const selected=candidates.sort((a,b)=>b.score-a.score).slice(0,10).sort((a,b)=>a.key-b.key);
  const notes=selected.map(p=>p.key);
  return {notes,pitches:selected.map(p=>p.pitch),chord:identifyChord(notes)};
}
if(typeof module!=='undefined')module.exports={identifyChord,detectHarmony,pianoPeaks};
