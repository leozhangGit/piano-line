'use strict';

// The learned classifier shares weights across the 88 keys. Its input is
// the spectrum relative to each candidate key, never the score or preset.
class PianoNetwork{
  constructor(model){
    this.offsets=model.offsets;
    this.layers=model.layers.map(({weights,bias})=>({
      weights:new Float32Array(weights),bias:new Float32Array(bias),out:new Float32Array(bias.length)
    }));
    let size=this.offsets.length+1;
    this.input=new Float32Array(size);
    for(const layer of this.layers){
      if(layer.weights.length!==layer.bias.length*size)throw Error('Invalid piano weights');
      size=layer.bias.length;
    }
    if(size!==1)throw Error('Invalid model output');
    this.bands=new Float32Array(114);
    this.probabilities=new Float32Array(88);
  }
  predict(spectrum,binHz,reference){
    const bands=this.bands;
    let maximum=-Infinity;
    for(let i=0;i<bands.length;i++){
      const center=reference*2**((20+i-69)/12)/binHz;
      const lo=Math.min(Math.round(center),Math.ceil(center*2**(-.5/12)));
      const hi=Math.min(spectrum.length-1,Math.max(Math.round(center),Math.floor(center*2**(.5/12))));
      let peak=-Infinity;
      for(let j=lo;j<=hi;j++)if(spectrum[j]>peak)peak=spectrum[j];
      bands[i]=peak;
      maximum=Math.max(maximum,peak);
    }
    if(!Number.isFinite(maximum))return this.probabilities.fill(0);
    for(let i=0;i<bands.length;i++)bands[i]=Math.max(0,1+(bands[i]-maximum)/48);
    for(let k=0;k<88;k++){
      let x=this.input;
      for(let i=0;i<this.offsets.length;i++)x[i]=bands[k+1+this.offsets[i]]??0;
      x[x.length-1]=(k-44)/44;
      for(const {weights,bias,out} of this.layers){
        let p=0;
        for(let i=0;i<out.length;i++){
          let sum=bias[i];
          for(let j=0;j<x.length;j++)sum+=weights[p++]*x[j];
          out[i]=out.length===1?sum:Math.max(0,sum);
        }
        x=out;
      }
      this.probabilities[k]=1/(1+Math.exp(-x[0]));
    }
    return this.probabilities;
  }
}

let pianoNetwork,u1Network;
async function loadPianoNetwork(personal=false){
  if(personal){
    if(!u1Network){
      const response=await fetch('models/piano-u1.json');
      if(!response.ok)throw Error('Cannot load the U1 model');
      u1Network=new PianoNetwork(await response.json());
    }
    return u1Network;
  }
  if(!pianoNetwork){
    const res=await fetch('models/piano.json');
    if(!res.ok)throw Error('Cannot load the piano model');
    pianoNetwork=new PianoNetwork(await res.json());
  }
  return pianoNetwork;
}

class NoteDetector{
  constructor(network=null,profile=null){
    this.profile=profile;
    this.network=network;
    this.average=new Float32Array(88);
    this.support=new Uint8Array(88);
    this.notes=[];
    this.buffer=[];
    this.lastVoiced=-1;
  }
  neuralKeys(frame){
    const scores=this.network.predict(frame.bins,frame.binHz,frame.reference);
    const keys=[];
    for(let k=0;k<88;k++){
      // A lower release threshold keeps sustained keys through brief dips.
      const value=this.average[k]=.62*this.average[k]+.38*scores[k];
      const held=this.notes.includes(k+21);
      const present=value>(held ? .24 : .5);
      this.support[k]=present?Math.min(2,this.support[k]+1):0;
      if(present&&(held||this.support[k]===2))keys.push(k+21);
    }
    // A pure tone can excite adjacent band edges during the attack.
    // Suppress these only when there is one isolated dominant peak.
    const bands=this.network.bands;
    const peak=bands.indexOf(1);
    if(peak>=1&&peak<=88&&keys.includes(peak+20)&&
       bands.every((level,i)=>Math.abs(i-peak)<=1||level<.6))return [peak+20];
    keys.sort((a,b)=>this.average[b-21]-this.average[a-21]);
    return keys.slice(0,frame.multiple?10:1).sort((a,b)=>a-b);
  }
  standardKeys(frame){
    const {bins,binHz,reference,recent,samples,rate,threshold,multiple}=frame;
    const poly=multiple&&detectHarmony(bins,binHz,reference,recent);
    if(poly){
      this.buffer=[];
      this.pitch=poly.pitches.at(-1);
      return poly.notes;
    }
    const f=detectPitch(samples,rate,threshold);
    if(!f)return [];
    this.buffer.push(69+12*Math.log2(f/reference));
    if(this.buffer.length>3)this.buffer.shift();
    this.pitch=[...this.buffer].sort((a,b)=>a-b)[Math.floor(this.buffer.length/2)];
    return [this.notes.length===1&&Math.abs(this.pitch-this.notes[0])<.57?this.notes[0]:Math.round(this.pitch)];
  }
  step(frame,t){
    const voiced=frame.rms>=frame.threshold;
    if(!voiced){
      this.attack=undefined;
      this.support.fill(0);
    }else if(this.attack===undefined)this.attack=t;
    let keys=!voiced?[]:this.network?this.neuralKeys(frame):this.standardKeys(frame);
    if(this.profile&&frame.multiple){
      if(!voiced)this.profile.levels.fill(0);
      else{
        const peaks=pianoPeaks(frame.bins,frame.binHz,frame.reference,this.profile.tuning);
        const adapted=this.profile.estimate(peaks,keys);
        if(adapted!==keys){
          keys=adapted;
          this.pitch=peaks.get(keys.at(-1))?.pitch??keys.at(-1);
        }
      }
    }
    this.frameKeys=keys;
    if(!keys.length){
      this.candidate=null;
      if(!voiced)this.average.fill(0);
      if(t-this.lastVoiced>.095){
        this.notes=[];
        this.buffer=[];
      }
      return false;
    }
    this.lastVoiced=t;
    const id=keys.join();
    if(this.candidate!==id){this.candidate=id;this.since=t}
    let delay=.075;
    if(this.network){
      // Confirm individual keys independently. Requiring an identical set
      // across frames starves dense chords when any one note fluctuates.
      if(t-this.attack<.18)return false;
      delay=0;
    }
    else if(keys.length===1){
      if(this.notes.length>1)delay=.13;
      else if(!this.notes.length&&frame.multiple)delay=.105;
    }
    if(id!==this.notes.join()&&t-this.since<delay)return false;
    this.notes=keys;
    if(this.network)this.pitch=keys.at(-1);
    return true;
  }
}
if(typeof module!=='undefined')module.exports={PianoNetwork,NoteDetector};

// A changing set of audible partials is not a new hammer strike. Detect
// attacks on the shorter FFT, then vote on pitches after the long FFT fills.
class StrikeTracker{
  constructor(){
    this.pending=[];
    this.last=-Infinity;
    this.quiet=-Infinity;
    this.power=this.envelope=0;
    this.held=false;
  }
  step(frame,t,notes){
    const {recent,rms,threshold,binHz}=frame;
    if(rms>=threshold){
      const n=Math.min(recent.length,Math.ceil(6000/(2*binHz)));
      if(this.previous?.length!==n)this.previous=new Float32Array(n);
      let growth=0,power=0;
      const change=new Float32Array(n);
      for(let i=1;i<n;i++){
        const a=10**(recent[i]/20);
        change[i]=Math.max(0,a-1.6*this.previous[i]);
        growth+=change[i]**2;
        power+=a*a;
        this.previous[i]=Math.max(a,this.previous[i]*.77);
      }
      const fresh=power>1e-10&&growth>.1*power&&power>this.power*.95&&growth>this.envelope*.04;
      this.power=power;
      this.envelope=Math.max(power,this.envelope*.89);
      if(!this.held||(t-this.last>=this.lockout&&fresh)){
        // Short FFT changes lag the hammer by roughly half a window.
        const start=this.held?Math.max(this.last+.1,t-.055):t;
        this.pending.push({start,peak:rms,frames:[],bands:new Map()});
        this.lockout=this.held ? .125 : .17;
        this.last=t;
      }
      // A ringing earlier key may still dominate the long analysis window.
      // Retain where energy actually rose during this strike.
      const attack=this.pending.at(-1);
      if(attack&&t-this.last<.105){
        for(let i=2;i<n-1;i++){
          const a=change[i];
          if(a<=0||a<change[i-1]||a<change[i+1])continue;
          const key=Math.round(69+12*Math.log2(i*2*binHz/frame.reference));
          attack.bands.set(key,(attack.bands.get(key)||0)+a*a);
        }
      }
      this.held=true;
      this.quiet=t;
    }else if(t-this.quiet>.12){
      this.held=false;
      this.power=this.envelope=0;
      this.previous?.fill(0);
    }
    for(const item of this.pending){
      const age=t-item.start;
      if(age<.12)item.peak=Math.max(item.peak,rms);
      if(notes.length&&age>=.12)item.frames.push({age,notes});
    }
    const first=this.pending[0];
    if(!first)return;
    const wait=first.frames.length ? .30 : .36;
    if(!this.held||t-first.start>=wait)return this.flush();
  }
  flush(){
    const item=this.pending.shift();
    if(!item?.frames.length)return;
    const votes=new Map();
    let total=0;
    for(const {age,notes} of item.frames){
      const w=age<.215 ? .2 : 1;
      total+=w;
      for(const key of notes)votes.set(key,(votes.get(key)||0)+w);
    }
    let notes=[...votes.keys()].filter(k=>votes.get(k)>=total*.55).sort((a,b)=>a-b);
    const strength=k=>item.bands.get(k)||0;
    const peak=Math.max(...notes.map(strength));
    if(notes.length>1&&peak>0&&notes.every(k=>k>=48)){
      notes=notes.filter(k=>strength(k)>=peak*.025);
    }
    if(!notes.length)return;
    return {notes,start:item.start,db:20*Math.log10(item.peak)};
  }
}
if(typeof module!=='undefined')module.exports.StrikeTracker=StrikeTracker;
