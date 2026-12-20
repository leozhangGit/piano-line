'use strict';

// Fixed analysis time base, independent of display refresh and microphone rate.
class V2Detector{
  constructor(model,threshold=.008,reference=440){
    this.model=model;
    if(model.decoder){
      this.earlier=Array.from({length:3},()=>new Float32Array(800));
      this.observed=new Float32Array(1600);
      this.scores=new Float32Array(88);
      // Map the sparse decoder once, outside the audio processing loop.
      this.bank=model.decoder.flat().map(pair=>{
        const packed=new Float32Array(pair.length*3);
        for(let i=0;i<pair.length;i++){
          const [bin,value]=pair[i],offset=bin>=800?800:0;
          const f=(bin-offset)*reference/440;
          packed[3*i]=offset+Math.min(798,Math.floor(f));
          packed[3*i+1]=f-Math.floor(f);
          packed[3*i+2]=f<799?value:0;
        }
        return packed;
      });
    }
    this.threshold=threshold;
    this.reference=reference;
    this.samples=new Float32Array(4096);
    this.count=0;
    this.real=new Float32Array(4096);
    this.imag=new Float32Array(4096);
    this.cos=Float32Array.from({length:4096},(_,i)=>Math.cos(2*Math.PI*i/4096));
    this.window=Float32Array.from(this.cos,(_,i)=>.5-.5*Math.cos(2*Math.PI*i/4095));
    this.reverse=Uint16Array.from(this.cos,(_,i)=>{
      let x=0;for(let j=0;j<12;j++){x=x*2+(i&1);i>>=1}return x;
    });
    this.mag=new Float32Array(800);
    this.history=Array.from({length:3},()=>new Float32Array(800));
    this.inputs=new Float32Array(12);
    this.before=new Float32Array(800);
    this.attack=new Float32Array(800);
    this.last=-1;
    this.lastStrike=-1;
    this.repeatFloor=new Float32Array(800);
    this.rawHistory=[new Float32Array(800),new Float32Array(800)];
    this.band=new Float32Array(150);
    this.flux=0;
    this.rising=false;
    this.voiced=-1;
    this.note=null;
    this.pending=null;
    this.phase=0;
    this.previous=0;
  }
  spectrum(){
    const {real:r,imag:q,cos,reverse,window,samples,mag}=this;
    q.fill(0);
    for(let i=0;i<4096;i++)r[reverse[i]]=samples[i]*window[i];
    for(let h=1;h<4096;h*=2){
      for(let i=0;i<4096;i+=2*h){
        for(let j=i,k=0;j<i+h;j++,k+=2048/h){
          const c=cos[k],s=cos[k+1024],a=r[j+h],b=q[j+h];
          const u=c*a-s*b,v=c*b+s*a;
          r[j+h]=r[j]-u;q[j+h]=q[j]-v;
          r[j]+=u;q[j]+=v;
        }
      }
    }
    for(let i=2;i<800;i++)mag[i]=Math.sqrt(r[i]*r[i]+q[i]*q[i])/4096;
  }
  probability(prior){
    const [mean,std,a,b,c,d]=this.model.onset;
    const x=this.inputs;
    x.fill(0);
    for(let i=2;i<800;i++){
      const j=i<50?3:i<200?6:9;
      const v=this.mag[i],diff=Math.max(0,v-prior[i]);
      x[1]+=diff*diff;x[2]+=v*v;x[j+1]+=diff*diff;x[j+2]+=v*v;
    }
    for(let j=0;j<12;j+=3){
      const residual=Math.sqrt(x[j+1]),energy=Math.sqrt(x[j+2]);
      x[j]=residual/(energy+.00015);
      x[j+1]=Math.log1p(2400*residual);
      x[j+2]=Math.log1p(2400*energy);
    }
    for(let i=0;i<12;i++)x[i]=(x[i]-mean[i])/std[i];
    let y=d[0];
    for(let i=0;i<16;i++){
      let z=b[i];
      for(let j=0;j<12;j++)z+=a[j*16+i]*x[j];
      y+=c[i]*Math.tanh(z);
    }
    return 1/(1+Math.exp(-y));
  }
  renewed(key){
    // Treble strings often have only one strong mode below the FFT limit.
    // Require a new burst plus growth over the predicted ringing level.
    if(this.bank&&key>=76){
      const [freq,,decay]=this.model.keys[key-21][0][0];
      const k=Math.round(freq*this.reference/440*4096/44100);
      const level=m=>Math.max(m[k-1],m[k],m[k+1]);
      const forecast=level(this.repeatFloor)*Math.exp(-decay*5*512/44100);
      if(level(this.mag)>Math.max(this.threshold*.25,forecast*1.85))return true;
    }
    let count=0;
    const base=this.reference*2**((key-69)/12);
    for(let h=2;h<=8;h++){
      const k=Math.round(h*base*4096/44100);
      if(k>=799)break;
      const now=Math.max(this.mag[k-1],this.mag[k],this.mag[k+1]);
      const prev=Math.max(this.repeatFloor[k-1],this.repeatFloor[k],this.repeatFloor[k+1]);
      if(now>Math.max(.00008,prev*1.33)&&++count>=3)return true;
    }
    return false;
  }
  reconstruct(prior){
    // Fit a nonnegative amplitude for each two-frame prediction. With
    // unit-length predictions the least-squares residual is ||y||²-dot².
    const y=this.observed;
    let energy=0;
    for(let i=2;i<800;i++){
      const tail=.55*this.before[i];
      const a=Math.max(0,this.earlier[0][i]-tail);
      const b=Math.max(0,this.mag[i]-.8*tail);
      y[i]=Math.sqrt(a);
      y[i+800]=Math.sqrt(b);
      energy+=a+b;
    }
    if(!energy)return prior;
    let best=0,key=prior;
    this.scores.fill(0);
    for(let j=0;j<this.bank.length;j++){
      const pair=this.bank[j];
      let gain=0;
      for(let i=0;i<pair.length;i+=3){
        const k=pair[i],w=pair[i+1];
        gain+=pair[i+2]*(y[k]*(1-w)+y[k+1]*w);
      }
      const index=Math.floor(j/3),score=gain*gain/energy;
      if(score>this.scores[index])this.scores[index]=score;
      if(score>best){best=score;key=index+21}
    }
    // Preserve the cross-piano classifier on weak or ambiguous matches.
    return best>.46&&best>this.scores[prior-21]+.06?key:prior;
  }
  classify(full=false){
    const x=this.attack;
    let norm=0;
    for(let i=2;i<800;i++){
      x[i]=Math.max(0,this.mag[i]-(full?0:.85*this.before[i]))**.65;
      norm+=x[i]*x[i];
    }
    let best=0,key=null;
    for(let i=0;i<88;i++){
      const templates=this.model.keys[i];
      for(let j=1;j<templates.length;j++){
        let dot=0;
        for(const [bin,level] of templates[j]){
          const f=bin*this.reference/440,k=Math.floor(f);
          if(k<799)dot+=level*(x[k]+(x[k+1]-x[k])*(f-k));
        }
        if(j===templates.length-1&&dot*dot<.72*norm)continue; // dry, near-pure tones only
        if(dot>best){key=i+21;best=dot}
      }
    }
    return best>(key<40 ? .66 : .52)*Math.sqrt(norm)?key:null;
  }
  trackDamping(t){
    // Optional offline analysis. Compare two 93 ms overtone windows
    // about 230 ms apart. Only annotate completed, isolated long notes.
    if(!this.note||!this.model.sustain?.[this.note]||t-this.lastStrike<3.9)return;
    if(this.tail?.start!==this.lastStrike){
      this.tail={start:this.lastStrike,history:[],drop:16};
    }
    const tail=this.tail;
    let energy=0;
    for(const [f] of this.model.sustain[this.note].modes.slice(1)){
      const k=Math.round(f*this.reference/440*4096/44100);
      energy+=Math.max(this.mag[k-1],this.mag[k],this.mag[k+1])**2;
    }
    const h=tail.history;
    h.push(10*Math.log10(energy+1e-13));
    if(h.length<28)return;
    let before=0,after=0;
    for(let i=0;i<8;i++){before+=h[i]/8;after+=h[i+20]/8}
    h.shift();
    if(before>-78&&before-after>tail.drop){
      tail.drop=before-after;
      tail.time=t-.32;
    }
  }
  weakPitch(key,peak){
    // At high sensitivity a damper thump can resemble an attack.
    // Require the full spectrum to agree and support a measured partial.
    if(this.classify(true)!==key)return false;
    const modes=this.model.keys[key-21][0];
    for(let i=0;i<Math.min(6,modes.length);i++){
      const k=Math.round(modes[i][0]*this.reference/440*4096/44100);
      if(k<2||k>=799)continue;
      if(Math.max(this.mag[k-1],this.mag[k],this.mag[k+1])>.08*peak)return true;
    }
    return false;
  }
  ringing(){
    // A faint but concentrated partial can outlast the broadband RMS gate.
    // Only prolong an already recognized key, never initiate a new strike.
    const partials=this.model.keys[this.note-21][0];
    for(const [f] of partials.slice(0,4)){
      const k=Math.round(f*this.reference/440*4096/44100);
      if(k<5||k+4>=this.mag.length)continue;
      const peak=Math.max(this.mag[k-1],this.mag[k],this.mag[k+1]);
      const floor=(this.mag[k-4]+this.mag[k-3]+this.mag[k+3]+this.mag[k+4])/4;
      if(peak>Math.max(.00012,this.threshold*.02,4*floor))return true;
    }
    return false;
  }
  step(){
    const t=this.count/44100;
    if(this.earlier){
      this.earlier[0].set(this.mag);
      this.earlier.push(this.earlier.shift());
    }
    this.spectrum();
    if(this.inspectDamping)this.trackDamping(t);
    const prior=this.history[0];
    const p=this.probability(prior);
    let energy=0;
    for(let i=2048;i<4096;i++)energy+=this.samples[i]**2;
    const rms=Math.sqrt(energy/2048);
    if(rms>this.threshold||(this.note&&this.ringing()))this.voiced=t;
    const novelty=this.inputs[0]*this.model.onset[1][0]+this.model.onset[0][0];
    // Fresh hammer energy can be masked by the ringing fundamental.
    // Track positive changes in the log spectrum from 560 to 2160 Hz.
    let flux=0;
    for(let i=0;i<this.band.length;i++){
      const value=Math.log1p(16384*this.mag[i+52]);
      flux+=Math.max(0,value-this.band[i]);
      this.band[i]=value;
    }
    if(this.bank&&this.note>=76){
      let upper=0;
      for(let i=202;i<550;i++){
        const delta=this.mag[i]-this.rawHistory[1][i];
        if(delta>0)upper+=Math.log1p(16384*delta/(1+16384*this.rawHistory[1][i]));
      }
      flux+=upper*.55;
    }
    const burst=this.rising&&this.flux>27&&flux<=this.flux;
    this.rising=flux>this.flux;
    this.flux=flux;
    const fast=this.quick&&t-this.last<.35;
    const onset=((p>(fast ? .16 : .195)&&novelty>(fast ? .38 : .44))||(p>.03&&novelty>.72));
    if(!this.repeat&&this.note&&burst&&t-.05-this.lastStrike>.10){
      this.repeat={start:t-.05,key:this.note};
      this.repeatFloor.set(this.rawHistory[0]);
    }
    this.rawHistory[0].set(this.mag);
    this.rawHistory.push(this.rawHistory.shift());
    if(!this.pending&&onset&&t-this.last>.113&&rms>this.threshold*.6){
      this.before.set(prior);
      this.pending={burst,start:Math.max(0,t-.027),initial:rms,peak:rms};
      this.quick=t-this.last<.35;
      this.last=t;
    }
    const prev=this.history[2];
    for(let i=2;i<800;i++)prior[i]=Math.max(this.mag[i],.91*prev[i]);
    this.history.push(this.history.shift());
    // A transient alone is insufficient. Check several overtones on
    // the ringing key before committing a competing pitch estimate.
    if(this.repeat&&t-this.repeat.start>=.084){
      const {start,key}=this.repeat;
      this.repeat=null;
      if(this.note===key&&start-this.lastStrike>.10&&rms>=this.threshold*1.8&&
          this.renewed(key)&&this.classify(true)===key){
        this.pending=null;
        this.lastStrike=start;
        this.last=start+.027;
        this.quick=true;
        return {note:key,start,db:20*Math.log10(rms),at:t};
      }
    }
    if(this.pending){
      const hit=this.pending;
      if(burst)hit.burst=true;
      hit.peak=Math.max(hit.peak,rms);
      // On a steep rise, allow two more hops for pitched sound to fill the FFT.
      const building=this.note&&this.rising&&flux>27&&t-this.last<.082;
      if(!building&&!this.repeat&&t-this.last>=(hit.peak>hit.initial*16 ? .080 : .058)){
        const prior=this.classify();
        const note=this.bank&&prior&&hit.peak>=.0144?this.reconstruct(prior):prior;
        // Below the medium gate, confirm pitch across three more hops.
        if(hit.peak<.0144&&note&&hit.peak>=this.threshold*1.8){
          if(!hit.check){
            hit.check={note,at:t};
            return;
          }
          if(t-hit.check.at<.034)return;
          if(hit.check.note!==note){this.pending=null;return}
        }
        this.pending=null;
        if(note===this.note&&!hit.burst&&hit.start-this.lastStrike<.135)return;
        if(note&&hit.peak>=this.threshold*1.8&&
            (hit.peak>=.0144||this.weakPitch(note,hit.peak))){
          this.lastStrike=hit.start;
          this.note=note;
          return {note,start:hit.start,db:20*Math.log10(hit.peak),at:t};
        }
      }
    }
    if(this.note&&t-this.voiced>.115&&!this.pending){
      this.note=null;
      const event={note:null,at:t,end:this.voiced};
      if(this.tail?.start===this.lastStrike&&this.tail.time-this.lastStrike>=4&&this.tail.time>this.voiced-.8&&this.tail.time<this.voiced){
        event.damping=this.tail.time;
      }
      return event;
    }
  }
  feed(input,rate,send){
    const ratio=rate/44100;
    for(let i=0;i<input.length;i++){
      const v=input[i];
      while(this.phase<1){
        this.samples[3584+(this.count%512)]=this.previous+(v-this.previous)*this.phase;
        this.phase+=ratio;
        if(++this.count%512===0){
          const event=this.step();
          if(event)send(event);
          this.samples.copyWithin(0,512);
        }
      }
      this.phase--;
      this.previous=v;
    }
  }
}

class V22Detector extends V2Detector{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    this.bass=model.bass;
    this.bassInput=new Float32Array(320);
  }
  reconstruct(prior){
    const candidate=super.reconstruct(prior);
    // Never displace a pitch outside the calibrated range. A missing
    // competitor can make a lower harmonic look artificially convincing.
    if(candidate>60)return candidate;
    const x=this.bassInput;
    let power=0;
    for(let i=2;i<x.length;i++){
      x[i]=Math.max(0,this.mag[i]-.75*this.before[i])**.6;
      power+=x[i]*x[i];
    }
    if(!power)return candidate;
    let best=0,key=null,next=0;
    for(let i=0;i<this.bass.length;i++){
      let score=0;
      for(const template of this.bass[i]){
        let dot=0;
        for(const [bin,level] of template){
          const pos=bin*this.reference/440,k=Math.floor(pos);
          if(k<319)dot+=level*(x[k]+(pos-k)*(x[k+1]-x[k]));
        }
        score=Math.max(score,dot/Math.sqrt(power));
      }
      if(score>best){next=best;best=score;key=i+21}
      else next=Math.max(score,next);
    }
    return best>.84&&best-next>.08?key:candidate;
  }
  upperAttack(key){
    // An octave shares the lower key's even partials. Require renewed
    // energy at several of them before accepting a smaller score margin.
    const f=this.reference*2**((key-69)/12);
    let count=0;
    for(let h=1;h<=6;h++){
      const k=Math.round(f*h*4096/44100);
      if(k>=799)break;
      const peak=Math.max(this.mag[k-1],this.mag[k],this.mag[k+1]);
      const floor=Math.max(this.repeatFloor[k-1],this.repeatFloor[k],this.repeatFloor[k+1]);
      if(peak>Math.max(.0004,1.6*floor)&&++count>=2)return true;
    }
    return false;
  }
  step(){
    let armed=this.repeat;
    const event=super.step();
    if(event||this.repeat||this.pending){
      this.retry=null;
      return event;
    }
    // Recheck an unresolved burst once after the previous string fades.
    const late=this.retry&&this.count>=this.retry.due;
    if(late){
      armed=this.retry;
      this.retry=null;
    }
    if(!armed||this.note!==armed.key)return;
    // A hammer transient may be masked by the previous note's harmonics.
    // Try explaining the residual with a different key before discarding it.
    const t=this.count/44100;
    if(!this.bank||armed.start-this.lastStrike<.14)return;
    this.before.set(this.repeatFloor);
    // Reuse V2.1’s two-frame decoder to score every possible attack.
    this.scores.fill(0);
    this.reconstruct(armed.key);
    const best=Math.max(...this.scores),key=this.scores.indexOf(best)+21;
    const octave=key===armed.key+12&&this.upperAttack(key);
    if(late&&!octave)return;
    if(!late&&best<.55&&armed.key<=60){
      this.retry={...armed,due:this.count+7*512};
    }
    const margin=octave ? .08 : .12;
    if(key===armed.key||best<.55||best<this.scores[armed.key-21]+margin)return;
    let power=0;
    for(let i=2;i<800;i++)power+=Math.max(0,this.mag[i]-this.repeatFloor[i])**2;
    const level=Math.sqrt(power*16/3);
    if(level<this.threshold*1.8)return;
    this.note=key;
    this.lastStrike=armed.start;
    this.last=armed.start+.027;
    this.voiced=t;
    this.quick=true;
    return {note:key,start:armed.start,db:20*Math.log10(level),at:t};
  }
}

// A V3 attack has one or two pitches with a shared release. The target
// keys never enter the decoder. Search every pair using a 2x2 NNLS solve.
const verifierCache=new WeakMap();
class V3Detector extends V2Detector{
  constructor(model,threshold,reference){
    super({onset:model.onset},threshold,reference);
    this.pairs=model.pairs;
    if(model.verifier){
      const [scale,weights]=model.verifier;
      if(!verifierCache.has(weights))verifierCache.set(weights,Float32Array.from(weights,v=>v*scale));
      this.weights=verifierCache.get(weights);
      this.logits=new Float32Array(88);
      this.previousKeys=[];
    }
    this.sum=new Float32Array(800);
    this.dots=new Float64Array(88);
    this.lastLevel=0;
  }
  // Independent logistic outputs on compressed spectral energy. Accumulate
  // logits directly to avoid computing 88 sigmoids on the audio thread.
  verify(){
    const w=this.weights,z=this.logits;
    z.fill(0);
    let norm=0;
    for(let i=2;i<800;i++){
      const f=i*this.reference/440,k=Math.floor(f);
      if(k>=800)break;
      const x=(this.sum[k]*(1-f+k)+(this.sum[k+1]||0)*(f-k))**.4;
      if(!x)continue;
      norm+=x*x;
      for(let j=0;j<88;j++)z[j]+=x*w[i*88+j];
    }
    if(!norm)return;
    const scale=10/Math.sqrt(norm);
    for(let j=0;j<88;j++)z[j]=z[j]*scale+w[800*88+j];
  }
  solve(quietTail){
    if(this.weights)this.verify();
    const x=this.sum;
    let energy=0;
    for(let i=2;i<800;i++){
      x[i]=x[i]**.65;
      energy+=x[i]*x[i];
    }
    if(!energy)return null;
    const scale=1/Math.sqrt(energy),d=this.dots;
    let single=0,one,pair=0,lo,hi;
    for(const [templates,gram] of this.pairs){
      for(let i=0;i<88;i++){
        const v=templates[i];
        let dot=0;
        for(let j=0;j<v.length;j++){
          const f=v[j][0]*this.reference/440,k=Math.floor(f);
          if(k<799)dot+=v[j][1]*(x[k]+(x[k+1]-x[k])*(f-k));
        }
        d[i]=dot*scale;
        if(d[i]**2>single){single=d[i]**2;one=i+21}
      }
      let p=0;
      for(let i=0;i<87;i++)for(let j=i+1;j<88;j++){
        const c=gram[p++],a=d[i]-c*d[j],b=d[j]-c*d[i];
        if(a<=0||b<=0||Math.min(a,b)<.22*Math.max(a,b))continue;
        const score=(a*d[i]+b*d[j])/(1-c*c);
        if(score>pair){pair=score;lo=i+21;hi=j+21}
      }
    }
    if(this.weights){
      const z=this.logits;
      let a=0,b=1;
      if(z[b]>z[a]){a=1;b=0}
      for(let i=2;i<88;i++){
        if(z[i]>z[a]){b=a;a=i}
        else if(z[i]>z[b])b=i;
      }
      const low=Math.min(a,b)+21,high=Math.max(a,b)+21;
      const agree=lo===low&&hi===high;
      const gain=pair-single;
      // A clear gain over the single-key reconstruction supports quieter
      // partners. For small gains, guard against dominant-note harmonics.
      const supported=gain>.07||(agree&&gain>.02&&z[a]<16);
      const threshold=supported ? (agree ? -3.5 : -1) : Math.max(.5,.36*(z[a]-16));
      const two=gain>0&&z[b]>threshold;
      const fit=Math.max(single,pair);
      // A quieter strike may follow a loud one. Only override tail rejection
      // when both predictors support a distinct new pair.
      if(quietTail&&fit<.81&&!(two&&agree&&gain>.08&&pair>.6&&
        z[b]>0&&!this.previousKeys.includes(low)&&!this.previousKeys.includes(high)))return null;
      if(fit<.39||z[a]<0)return null;
      this.previousKeys=two?[low,high]:[a+21];
      return this.previousKeys;
    }
    // Quiet mechanical sounds after an attack need stronger spectral support.
    if(quietTail&&Math.max(single,pair)<.81)return null;
    const margin=hi-lo===12 ? .022 : .05;
    if(pair>.46&&pair-single>margin)return [lo,hi];
    return single>.39?[one]:null;
  }
  step(){
    const t=this.count/44100;
    this.spectrum();
    const prior=this.history[0],prev=this.history[2];
    let power=0;
    for(let i=2048;i<4096;i++)power+=this.samples[i]**2;
    const rms=Math.sqrt(power/2048);
    const p=this.probability(prior);
    const novelty=this.inputs[0]*this.model.onset[1][0]+this.model.onset[0][0];
    if(rms>this.threshold)this.voiced=t;
    if(!this.pending&&t-this.last>.16&&rms>this.threshold*.6&&
       ((p>.18&&novelty>.4)||(p>.03&&novelty>.72))){
      this.before.set(prior);
      this.pending={start:Math.max(0,t-.027),peak:rms,peakBefore:rms,anchor:t};
      this.last=t;
      this.sum.fill(0);
    }
    for(let i=2;i<800;i++)prior[i]=Math.max(this.mag[i],.91*prev[i]);
    this.history.push(this.history.shift());
    if(this.pending){
      const hit=this.pending;
      hit.peak=Math.max(hit.peak,rms);
      if(rms>3*hit.peakBefore&&t-this.last<.060){
        hit.anchor=t;hit.start=Math.max(0,t-.018);this.sum.fill(0);
      }
      hit.peakBefore=hit.peak;
      if(this.frames){
        const hop=Math.round((t-hit.anchor)*44100/512);
        if(hop===6||hop===9||hop===12){
          const frame=this.frames[hop/3-2];
          for(let i=2;i<800;i++)frame[i]=Math.max(0,this.mag[i]-.72*this.before[i]);
        }
      }
      if(this.sustain&&t-hit.anchor<.046)this.sustain.fill(0);
      if(this.sustain&&t-hit.anchor>.105){
        for(let i=2;i<800;i++)this.sustain[i]+=Math.max(0,this.mag[i]-.68*this.before[i]);
      }else if(t-hit.anchor>=.046){
        for(let i=2;i<800;i++)this.sum[i]+=Math.max(0,this.mag[i]-.8*this.before[i]);
      }
      if(t-hit.anchor>=(this.sustain ? .139 : .104)){
        this.pending=null;
        const quietTail=t-this.lastStrike<1.4&&hit.peak<this.lastLevel*.28;
        const notes=hit.peak>=this.threshold*1.8&&this.solve(quietTail);
        if(notes){
          this.lastStrike=t;
          this.lastLevel=hit.peak;
          this.note=notes.at(-1);
          return {notes,note:this.note,start:hit.start,at:t,db:20*Math.log10(hit.peak)};
        }
      }
    }
    if(this.note&&!this.pending&&t-this.voiced>.115){
      this.note=null;
      return {note:null,end:this.voiced,at:t};
    }
  }
}

// Shared sparse reconstruction and per-pitch decisions for any attack size.
// The pitch head proposes all 88 keys. Two nonnegative fits separate their
// overlapping harmonics before a shared classifier decides which keys to keep.
class V4Detector extends V3Detector{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    this.decision=model.decision;
    this.fits=this.pairs.map(([templates,gram])=>{
      const matrix=new Float32Array(88*88);
      let p=0;
      for(let i=0;i<88;i++)for(let j=i+1;j<88;j++)
        matrix[i*88+j]=matrix[j*88+i]=gram[p++];
      return {templates,matrix,level:new Float32Array(88),dot:new Float32Array(88)};
    });
    this.order=Array.from({length:88},(_,i)=>i);
    this.features=new Float32Array(16);
  }
  fit(bank,scale){
    const {templates,matrix,level,dot}=bank;
    level.fill(0);
    for(let i=0;i<88;i++){
      let d=0;
      for(const [bin,w] of templates[i]){
        const f=bin*this.reference/440,k=Math.floor(f);
        if(k<799)d+=w*(this.sum[k]+(this.sum[k+1]-this.sum[k])*(f-k));
      }
      dot[i]=d*scale;
    }
    // Coordinate descent in descending pitch evidence order.
    for(let pass=0;pass<5;pass++)for(let r=0;r<24;r++){
      const i=this.order[r];
      let value=dot[i]-.035;
      for(let j=0;j<24;j++){
        const k=this.order[j];
        value-=level[k]*matrix[i*88+k];
      }
      level[i]=Math.max(0,value);
    }
    let fit=0;
    for(let r=0;r<24;r++){
      const i=this.order[r];
      fit+=level[i]*(dot[i]+.035);
    }
    bank.score=fit;
  }
  evidence(rank){
    const f=this.features,z=this.logits,o=this.order,i=o[rank],a=this.fits[0],b=this.fits[1];
    const best=a.score>=b.score?a:b;
    f[0]=z[i];f[1]=z[o[0]];f[2]=z[o[rank+1]];f[3]=rank?z[o[rank-1]]:z[i];
    f[4]=a.level[i];f[5]=b.level[i];f[6]=a.dot[i];f[7]=b.dot[i];
    f[8]=a.score;f[9]=b.score;f[10]=best.level[i];f[11]=best.dot[i];
    f[12]=i;f[13]=rank;
    f[14]=Math.max(i>=12?z[i-12]:-20,i<76?z[i+12]:-20);
    f[15]=Math.max(i?z[i-1]:-20,i<87?z[i+1]:-20);
    return f;
  }
  classify(features){
    const [bias,w,out,intercept]=this.decision;
    let score=intercept;
    for(let i=0;i<bias.length;i++){
      let h=bias[i];
      for(let j=0;j<16;j++)h+=w[i*16+j]*features[j];
      score+=Math.max(0,h)*out[i];
    }
    return score;
  }
  solve(quietTail){
    this.verify();
    let energy=0;
    for(let i=2;i<800;i++){
      const v=this.sum[i]**.65;
      this.sum[i]=v;
      energy+=v*v;
    }
    if(!energy)return null;
    this.order.sort((i,j)=>this.logits[j]-this.logits[i]||i-j);
    for(const bank of this.fits)this.fit(bank,1/Math.sqrt(energy));
    const fit=Math.max(this.fits[0].score,this.fits[1].score);
    const candidates=[];
    for(let r=0;r<12;r++){
      const score=this.classify(this.evidence(r));
      if(score>0)candidates.push({key:this.order[r]+21,score});
    }
    if(!candidates.length||fit<.37)return null;
    const notes=candidates.sort((a,b)=>b.score-a.score).slice(0,5).map(c=>c.key).sort((a,b)=>a-b);
    // Release noises can produce many plausible weak pitches at once.
    // Demand stronger evidence for candidates following a louder strike.
    if(this.count/44100-this.lastStrike<1.4&&fit<.55)return null;
    if(quietTail&&(fit<.79||candidates[0].score<5||
       (fit<.9&&notes.some(k=>this.previousKeys.includes(k)))))return null;
    this.previousKeys=notes;
    return notes;
  }
}

// Attack and sustain share a pitch set, with independent nonnegative levels.
// Removing a key refits all remaining levels, including octave competitors.
class V5Detector extends V4Detector{
  constructor(model,threshold,reference){
    super({...model,pairs:model.pairs.concat(model.generative.late)},threshold,reference);
    this.cost=model.generative.cost;
    this.sustain=new Float32Array(800);
    this.work=new Float64Array(88);
    this.input=new Float32Array(24);
    this.prior=new Float32Array(88);
    this.losses=new Float64Array(88);
    this.power=new Float64Array(88);
    this.ranks=new Uint8Array(88);
  }
  // The Gram matrix gives ||y - T*a||² = 1 - 2*d·a + a'G*a without
  // materializing the 800-bin reconstruction for every counterfactual.
  residual(bank,keys,omit=-1){
    const {matrix,dot}=bank,w=this.work;
    for(const i of keys)w[i]=0;
    for(let pass=0;pass<7;pass++){
      for(const i of keys){
        if(i===omit)continue;
        let level=dot[i];
        for(const j of keys)level-=matrix[88*i+j]*w[j];
        w[i]=Math.max(0,level);
      }
    }
    let error=1;
    for(const i of keys){
      let v=w[i]-2*dot[i];
      for(const j of keys)v+=matrix[88*i+j]*w[j];
      error+=v*w[i];
    }
    return Math.max(0,error);
  }
  loss(keys,omit=-1){
    return .45*this.residual(this.early,keys,omit)+.55*this.residual(this.late,keys,omit);
  }
  estimate(f){
    const [bias,w,out,intercept]=this.cost;
    let score=intercept;
    for(let i=0;i<bias.length;i++){
      let h=bias[i];
      for(let j=0;j<f.length;j++)h+=w[i*f.length+j]*f[j];
      score+=Math.max(0,h)*out[i];
    }
    return score;
  }
  solve(quietTail){
    this.verify();
    this.order.sort((i,j)=>this.logits[j]-this.logits[i]||i-j);
    const {sum,sustain,fits,order}=this;
    for(let t=0;t<2;t++){
      const x=t?sustain:sum;
      let energy=0;
      for(let i=2;i<800;i++){
        x[i]=x[i]**(t ? .55 : .65);
        energy+=x[i]*x[i];
      }
      if(!energy)return null;
      this.sum=x;
      this.fit(fits[2*t],1/Math.sqrt(energy));
      this.fit(fits[2*t+1],1/Math.sqrt(energy));
      this.sum=sum;
    }
    const instrument=fits[0].score+fits[2].score>=fits[1].score+fits[3].score?0:1;
    this.early=fits[instrument];this.late=fits[instrument+2];
    const a=this.early,b=this.late,fit=.45*a.score+.55*b.score;
    const keys=order.slice(0,24);
    for(let r=0;r<keys.length;r++){
      const i=keys[r];
      this.ranks[i]=r;
      this.prior[i]=this.classify(this.evidence(r));
      this.power[i]=a.level[i]+b.level[i]+.035*Math.min(4,Math.max(-5,this.logits[i]));
    }
    // Keep alternatives with strong independent spectral support even if
    // the original pitch network ranked them below the first five.
    keys.sort((i,j)=>this.power[j]-this.power[i]);
    keys.length=10;
    if(this.frames)this.prepareTracks(keys,instrument);
    const base=this.loss(keys);
    for(const i of keys){
      const f=this.input,r=this.ranks[i];
      f.set(this.evidence(r));
      f[16]=this.prior[i];
      f[17]=b.level[i];f[18]=b.dot[i];f[19]=b.score;
      f[20]=Math.sqrt(Math.max(0,this.loss(keys,i)-base));
      f[21]=base;
      f[22]=fits[2].level[i];f[23]=fits[3].level[i];
      this.losses[i]=this.estimate(f);
    }
    // Backward elimination: a key must reduce reconstruction error enough
    // to pay its learned complexity penalty. Recompute after every removal.
    let error=base;
    while(keys.length){
      let worst=Infinity,drop=-1,next=0;
      for(let k=0;k<keys.length;k++){
        const i=keys[k],cost=this.loss(keys,i);
        const gain=Math.max(0,cost-error);
        const penalty=this.frames?this.harmonicPenalty(i,keys):0;
        const value=this.losses[i]+Math.min(1.5,Math.log((gain+.001)/.014))*.45-penalty;
        if(value<worst){worst=value;drop=k;next=cost}
      }
      if(keys.length<=5&&worst>0)break;
      keys.splice(drop,1);
      error=next;
    }
    if(!keys.length||fit<.37||this.count/44100-this.lastStrike<1.4&&fit<.55)return null;
    const notes=keys.map(i=>i+21).sort((i,j)=>i-j);
    if(quietTail&&(fit<.79||Math.max(...keys.map(i=>this.losses[i]))<5||
       (fit<.9&&notes.some(k=>this.previousKeys.includes(k)))))return null;
    this.previousKeys=notes;
    return notes;
  }
}

// Reconstruct the trajectories of individual partials. A shared harmonic
// should count less when a lower key already predicts its decay.
class V51Detector extends V5Detector{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    this.frames=Array.from({length:3},()=>new Float32Array(800));
    this.tracks=model.temporal.tracks;
    this.temporalCost=model.temporal.cost;
    this.design=new Float32Array(10*2400);
    this.mix=new Float32Array(2400);
    this.levels=new Float32Array(10);
    this.temporalFeatures=new Float32Array(40);
    this.dependence=new Float32Array(88);
  }
  prepareTracks(keys,instrument){
    const {design:X,mix,frames,levels}=this;
    mix.fill(0);
    levels.fill(0);
    this.modes=this.tracks[instrument];
    this.trackKeys=keys.slice();
    let total=0;
    for(let t=0;t<3;t++)for(let k=2;k<800;k++){
      const v=frames[t][k];
      total+=v*v;
    }
    this.norm=1/Math.sqrt(total+1e-18);
    // Compare measured energy and the predicted time course at every
    // candidate peak. Include the Hann main lobe in shared partials.
    for(let j=0;j<keys.length;j++){
      const row=2400*j;
      X.fill(0,row,row+2400);
      for(const mode of this.modes[keys[j]]){
        const c=mode[0]*this.reference/440;
        for(let k=Math.max(2,Math.floor(c)-1);k<Math.min(800,c+2);k++){
          const taper=.5+.5*Math.cos(Math.PI*(k-c)/2);
          for(let t=0;t<3;t++)X[row+800*t+k]+=mode[t+1]*taper;
        }
      }
    }
    // Sparse coordinate updates, with one gain per note across all three
    // frames. Preserve the magnitude ratios learned from the isolated keys.
    for(let pass=0;pass<5;pass++)for(let j=0;j<keys.length;j++){
      const row=2400*j,peaks=this.modes[keys[j]];
      let dot=0,power=0;
      for(const mode of peaks){
        const k=Math.round(mode[0]*this.reference/440);
        if(k>=800)continue;
        for(let t=0;t<3;t++){
          const q=800*t+k,v=X[row+q];
          dot+=v*(frames[t][k]*this.norm-mix[q]);
          power+=v*v;
        }
      }
      const delta=Math.max(-levels[j],dot/(power+.001));
      levels[j]+=delta;
      for(const mode of peaks){
        const c=mode[0]*this.reference/440;
        for(let k=Math.max(2,Math.floor(c)-1);k<Math.min(800,c+2);k++){
          const gain=delta*(.5+.5*Math.cos(Math.PI*(k-c)/2));
          for(let t=0;t<3;t++)mix[800*t+k]+=mode[t+1]*gain;
        }
      }
    }
  }
  support(i,v5){
    const {frames,design,mix,levels,trackKeys:keys,temporalFeatures:f}=this;
    const j=keys.indexOf(i),row=2400*j;
    let raw=0,res=0,unique=0,shape=0,change=0,lowerChange=0,overlap=0,weight=0;
    let first=0,last=0,pre=0,coverage=0,under=0,above=0;
    for(let p=0;p<keys.length;p++){
      const distance=i-keys[p];
      if(distance===12||distance===19||distance===24||distance===28||distance===31)under=Math.max(under,levels[p]);
      if(distance===-12)above=levels[p];
    }
    for(const m of this.modes[i]){
      const k=Math.round(m[0]*this.reference/440);
      if(k>=800)continue;
      const w=Math.sqrt(m[1]+m[2]+m[3]);
      weight+=w;
      let predicted=0,seen=0,remains=0;
      for(let t=0;t<3;t++){
        const q=800*t+k,observed=frames[t][k]*this.norm;
        const others=Math.max(0,mix[q]-levels[j]*design[row+q]);
        const own=Math.max(0,observed-others);
        predicted+=others;seen+=observed;remains+=own;
        shape+=Math.abs(own-levels[j]*m[t+1]);
        if(t===0)first+=own;
        if(t===2)last+=own;
      }
      const ratio=Math.log((frames[2][k]*this.norm+.002)/(frames[0][k]*this.norm+.002));
      const expected=Math.log((m[3]+.002)/(m[1]+.002));
      change+=w*Math.abs(ratio-expected);
      const shared=Math.min(1,predicted/(seen+.002));
      overlap+=w*shared;
      const early=Math.max(0,mix[k]-levels[j]*design[row+k]);
      const late=Math.max(0,mix[1600+k]-levels[j]*design[row+1600+k]);
      lowerChange+=w*shared*Math.abs(ratio-Math.log((late+.002)/(early+.002)));
      if(shared<.25)unique+=remains;
      if(remains>.02*(m[1]+m[2]+m[3]))coverage+=w;
      raw+=seen;res+=remains;pre+=this.before[k]*this.norm;
    }
    f.set(this.input);
    f[24]=v5;f[25]=levels[j];f[26]=under;f[27]=above;
    f[28]=raw;f[29]=res;f[30]=unique;f[31]=shape/(res+.02);
    f[32]=change/(weight+.001);f[33]=lowerChange/(overlap+.01);
    f[34]=overlap/(weight+.001);f[35]=coverage/(weight+.001);
    f[36]=first;f[37]=last;f[38]=pre;f[39]=Math.log((last+.01)/(first+.01));
    return f;
  }
  estimate(f){
    const input=this.support(f[12],super.estimate(f));
    // Little unshared energy and decay consistent with the competing
    // partial both increase the cost of adding a second key.
    this.dependence[f[12]]=Math.max(0,1-input[30]/.14)*
      Math.max(0,1-input[33]/1.1)*Math.min(1,input[34]*4);
    return this.scoreTrajectory(input);
  }
  harmonicPenalty(i,keys){
    let strength=0;
    for(let j=0;j<this.trackKeys.length;j++){
      const lower=this.trackKeys[j],distance=i-lower;
      if((distance===12||distance===19||distance===24||distance===28||distance===31)
        &&keys.includes(lower))strength=Math.max(strength,this.levels[j]);
    }
    return this.dependence[i]*Math.min(1,strength*2)*3.8;
  }
  scoreTrajectory(f){
    const [bias,w,out,intercept]=this.temporalCost;
    let score=intercept;
    for(let i=0;i<bias.length;i++){
      let h=bias[i];
      for(let j=0;j<f.length;j++)h+=w[i*f.length+j]*f[j];
      score+=Math.max(0,h)*out[i];
    }
    return score;
  }
}

// V6 keeps separate clocks for hammer strikes and ringing pitches. The V2.2
// transient path and the multi-key solver consume the same FFT. Several
// overlapping attack windows may be in flight while earlier notes ring.
class V6Detector extends V51Detector{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    this.guide=new V22Detector(model.continuous,threshold,reference);
    this.guide.samples=this.samples;
    this.guide.spectrum=()=>this.guide.mag.set(this.mag);
    this.hop=512/44100;
    this.queue=[];
    this.lastAccepted=[];
    this.ring=Array.from({length:32},()=>({
      mag:new Float32Array(800),level:new Float32Array(88),rms:0
    }));
    this.tick=0;
    this.peaks=new Float32Array(32);
    this.active=new Map();
    this.keys=Array.from({length:88},(_,i)=>{
      // Learn which partials to listen to from the measured U1 spectra.
      const modes=this.tracks[0][i].slice(0,6);
      const norm=Math.hypot(...modes.map(m=>m[3]));
      return {note:i+21,last:-1,bins:modes.map(([bin,,,weight])=>({
        bin:Math.max(2,Math.min(798,Math.round(bin*this.reference/440))),
        weight:weight/norm
      }))};
    });
  }
  frame(tick){return this.ring[tick&31]}
  measure(){
    const now=this.frame(this.tick),past=this.frame(this.tick-4);
    const m=this.mag;
    now.mag.set(m);
    let power=0;
    for(let i=2048;i<4096;i++)power+=this.samples[i]**2;
    now.rms=Math.sqrt(power/2048);
    let fresh=0;
    for(let i=0;i<88;i++){
      const k=this.keys[i];
      let level=0;
      for(const p of k.bins){
        const b=p.bin;
        level+=p.weight*Math.max(m[b],m[b-1],m[b+1]);
      }
      now.level[i]=level;
      if(!this.active.has(k.note)&&level>past.level[i]*3)
        fresh=Math.max(fresh,level-past.level[i]);
    }
    return fresh;
  }
  propose(guide,fresh){
    const t=this.tick,now=this.frame(t),x=this.guide.inputs;
    const onset=this.model.onset,novelty=x[0]*onset[1][0]+onset[0][0];
    const prior=this.history[0],prev=this.history[2];
    const p=this.probability(prior);
    const raised=now.rms>this.threshold*.6&&((p>.18&&novelty>.4)||(p>.03&&novelty>.72));
    const local=this.active.size&&fresh>Math.max(.004,.15*now.rms)&&novelty>.24;
    const rising=(raised&&!this.raised)||(local&&!this.local&&!raised);
    this.raised=raised;
    this.local=local;
    let q=this.queue.at(-1);
    if(q&&t-q.begin<6){
      if(now.rms>q.peak*3&&t-q.begin<=5){
        q.anchor=t;
        q.start=Math.max(0,t*this.hop-.018);
      }
      q.peak=Math.max(q.peak,now.rms);
    }else if(rising&&now.rms>this.threshold*.6){
      q={begin:t,anchor:t,start:Math.max(0,t*this.hop-.027),peak:now.rms,
        before:prior.slice(),local:!raised};
      this.queue.push(q);
    }
    for(let i=2;i<800;i++)prior[i]=Math.max(this.mag[i],.91*prev[i]);
    this.history.push(this.history.shift());
    // A fast repeat may change the hammer noise and individual harmonics
    // without a noticeable rise in broadband power. Revisit the pitch at
    // the transient peak once four more spectra are available.
    this.peaks[t&31]=this.guide.flux;
    const burst=this.peaks[(t-4)&31];
    if(burst>19&&burst>this.peaks[(t-5)&31]&&burst>=this.peaks[(t-3)&31]&&
       burst>2*this.peaks[(t-7)&31]&&now.rms>this.threshold*1.8){
      const start=(t-4)*this.hop-.05;
      const note=this.guide.note;
      if(note&&start>this.keys[note-21].last+.085&&
          start-Math.max(this.keys[note-21].last,this.guide.lastStrike)<.16&&
          !this.queue.some(h=>Math.abs(h.start-start)<.064)&&this.renewal(note,t)){
        this.queue.push({begin:t-6,anchor:t-6,start,peak:now.rms,repeat:note,
          before:this.frame(t-9).mag.slice()});
      }
    }
    if(!guide?.note)return;
    const match=this.queue.find(h=>!h.guide&&Math.abs(h.start-guide.start)<.065);
    if(match){
      match.guide=guide;
      match.local=false;
      // Preserve the full chord's onset window on isolated attacks. A fast
      // guide estimate can be early when the first partial is high.
      if(match.start-this.lastStrike<.42&&Math.abs(match.start-guide.start)>.03){
        match.start=guide.start;
        match.anchor=Math.round((guide.start+.027)/this.hop);
        match.before=this.frame(match.anchor-3).mag.slice();
      }
    }else if(guide.start>this.lastStrike+.065){
      const anchor=Math.round((guide.start+.027)/this.hop);
      this.queue.push({begin:anchor,anchor,start:guide.start,peak:10**(guide.db/20),
        before:this.frame(anchor-3).mag.slice(),guide});
      this.queue.sort((a,b)=>a.start-b.start);
    }
  }
  renewal(note,t){
    const base=this.reference*2**((note-69)/12)*4096/44100;
    let count=0,energy=0;
    for(let h=2;h<=8;h++){
      const b=Math.round(base*h);
      if(b>=799)break;
      let floor=Infinity,peak=0;
      for(let j=-6;j<=0;j++){
        const m=this.frame(t+j).mag;
        const v=Math.max(m[b-1],m[b],m[b+1]);
        if(j<=-3)floor=Math.min(floor,v);
        else peak=Math.max(peak,v);
      }
      if(peak>Math.max(.00010,1.32*floor)){
        count++;
        energy+=peak-floor;
      }
    }
    return count>=3&&energy>this.frame(t).rms*.022&&this.guide.classify(true)===note;
  }
  decide(q){
    const {anchor,before,guide}=q;
    const gap=q.start-this.lastStrike;
    if(gap<=0)return;
    if(q.repeat&&!guide){
      const elapsed=q.start-this.keys[q.repeat-21].last;
      return elapsed>.085&&elapsed<.265&&gap>.08?[q.repeat]:null;
    }
    if(!guide&&gap<.095)return;
    if(q.local&&this.queue[0]?.start-q.start<.115)return;
    this.sum.fill(0);
    this.sustain.fill(0);
    for(let h=0;h<=12;h++){
      const frame=this.frame(anchor+h);
      q.peak=Math.max(q.peak,frame.rms);
      if(h<4)continue;
      const m=frame.mag;
      const snapshot=h%3===0?this.frames[h/3-2]:null;
      for(let i=2;i<800;i++){
        if(snapshot)snapshot[i]=Math.max(0,m[i]-.72*before[i]);
        if(h>=10)this.sustain[i]+=Math.max(0,m[i]-.68*before[i]);
        else this.sum[i]+=Math.max(0,m[i]-.8*before[i]);
      }
    }
    if(q.peak<this.threshold*1.8)return;
    const quiet=gap<1.4&&q.peak<this.lastLevel*.28;
    this.previousKeys=this.lastAccepted;
    let notes=this.solve(quiet);
    // Beating between ringing strings can look like a second attack on
    // a single-key decoder. Require a new rise over the pre-attack envelope
    // when several pitches were already sounding together.
    if(this.lastAccepted.length>1&&gap<.42){
      const prior=this.frame(anchor-4),early=this.frame(anchor-7);
      const grew=n=>this.frame(anchor+6).level[n-21]>
        Math.max(.003,2.1*Math.max(prior.level[n-21],early.level[n-21]));
      if(q.peak<1.45*Math.min(prior.rms,early.rms)&&!notes?.some(grew))return;
    }
    if(guide){
      const repeated=this.keys[guide.note-21].last>q.start-.35;
      const dominant=this.logits[guide.note-21]>this.logits[this.order[1]]+12;
      const fast=gap<.36&&q.peak>.36*this.lastLevel;
      if(!notes&&(!fast||guide.note>96||this.lastAccepted.length>1&&!repeated))return;
      if(!notes||((repeated||gap<.21||fast&&dominant)&&notes.includes(guide.note)&&
          (notes.length<=2||dominant)))
        notes=[guide.note];
    }
    if(!notes)return;
    const tail=this.frame(anchor+8);
    return notes.filter(n=>{
      const key=this.keys[n-21];
      if(q.start-key.last<.085)return false;
      if(!q.local&&!this.active.has(n)&&(guide||gap>.19))return true;
      if(guide?.note===n)return true;
      if(gap<.15&&this.active.has(n))return false;
      const pre=this.frame(anchor-3).level[n-21];
      return tail.level[n-21]>Math.max(pre*(q.local?2.1:1.6),.002);
    });
  }
  // Monitor independent partials while other keys enter or leave. A partial
  // shared with a stronger neighbor is poor evidence that a note is held.
  strength(state){
    let level=0,weight=0,tone=0,masked=0;
    const m=this.mag;
    for(const p of state.bins){
      const b=p.bin;
      let shared=false;
      for(const other of this.active.values()){
        if(other===state)continue;
        for(const a of other.bins)if(Math.abs(a.bin-b)<=1&&a.weight>.06){shared=true;break}
        if(shared)break;
      }
      if(shared){
        if(m[b]>m[b-1]&&m[b]>m[b+1])masked+=m[b]*p.weight;
        continue;
      }
      if(b>=5&&b<796&&m[b]>Math.max(m[b-1],m[b+1])*.88&&
         m[b]>1.25*(m[b-4]+m[b-3]+m[b+3]+m[b+4]))
        tone=Math.max(tone,m[b]);
      level+=p.weight*m[b];
      weight+=p.weight*p.weight;
    }
    state.tone=tone;
    return weight>.012?level/Math.sqrt(weight):Math.max(level,masked);
  }
  step(){
    this.tick=this.count/512;
    const t=this.count/44100;
    this.spectrum();
    this.guide.count=this.count;
    const guide=this.guide.step();
    this.propose(guide,this.measure());
    const q=this.queue[0];
    let hit;
    const releases=[];
    if(q&&this.tick-q.anchor>=12){
      this.queue.shift();
      const notes=this.decide(q);
      if(notes?.length){
        this.lastAccepted=notes;
        this.lastLevel=q.peak;
        this.lastStrike=q.start;
        hit={notes,note:notes.at(-1),start:q.start,at:t,db:20*Math.log10(q.peak)};
        if(q.memory)hit.memory=q.memory;
        for(const note of notes){
          const key=this.keys[note-21];
          if(this.active.has(note))releases.push({note,start:key.last,end:q.start});
          key.last=q.start;
          key.peak=0;
          key.quiet=0;
          this.active.set(note,key);
        }
      }
    }
    for(const [note,key] of this.active){
      const level=this.strength(key);
      // A slow natural decay can last seconds. Only a rapid drop relative
      // to the recent envelope, or disappearance into noise, implies an end.
      key.peak=Math.max(.95*key.peak,level);
      const quiet=this.active.size>1&&level<key.peak*.13||level<this.threshold*.15&&
        key.tone<Math.max(.00012,this.threshold*.023)&&
        !(this.active.size===1&&note===this.guide.note&&this.guide.ringing());
      key.quiet=quiet?key.quiet+1:0;
      if(key.quiet>=5){
        const end=Math.max(key.last+.06,t-4*this.hop-.046);
        releases.push({note,start:key.last,end});
        this.active.delete(note);
      }
    }
    if(hit||releases.length)return {...hit,at:t,releases,sounding:[...this.active.keys()].sort((a,b)=>a-b)};
  }
}

// V6.1 verifies multi-pitch attacks after their first two observation
// windows. The V6 tracker keeps running, including during the forecast.
class V61Detector extends V6Detector{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Forecast=typeof module!=='undefined'?require('./piano-v61').PianoForecast:globalThis.PianoForecast;
    this.forecast=new Forecast(model.predictive,this.reference);
    this.waiting=null;
  }
  verifyLater(plan,later){
    const {features,energy,loss}=this.forecast.evaluate(plan,later);
    const scores=features.map(f=>this.forecast.support(f));
    const notes=plan.fit.notes;
    // A clear strike or a sizeable improvement in the forecast protects a
    // key. Compare single omissions only, never combine untested removals.
    let drop=-1,worst=-.35;
    for(let i=0;i<notes.length;i++){
      const initial=plan.initial[i];
      const evidence=scores[i]+.5*initial;
      if(initial<2&&features[i][10]<.012&&evidence<worst){
        worst=evidence;
        drop=i;
      }
    }
    const keep=notes.filter((_,i)=>i!==drop);
    const usable=energy>.028&&energy<2.4&&loss<energy*1.1&&keep.length>0;
    return {notes:usable?keep:notes,features,scores,energy,loss,usable};
  }
  feed(data,rate,send){
    this.publish=send;
    try{super.feed(data,rate,send)}finally{this.publish=null}
  }
  confirm(reason){
    const {event,plan,tick,delayed}=this.waiting;
    this.waiting=null;
    const original=event.notes;
    if(!reason){
      if(plan){
        const check=this.verifyLater(plan,[this.frame(tick+9).mag,this.frame(tick+13).mag]);
        if(!check.usable)reason='uncertain';
        event.notes=check.notes;
      }
      if(this.recovery){
        // Include previously held pitches even if they fell silent while
        // waiting. Their decaying tails cannot count as fresh strikes.
        const blocked=new Set([...this.active.keys(),...event.sounding]);
        const protectedNotes=new Set(event.releases.map(r=>r.note));
        const result=this.recovery.recover(event.notes,blocked,protectedNotes);
        if(this.recovery.checked)reason=null;
        else if(!plan)reason='uncertain';
        event.added=result.filter(n=>!original.includes(n));
        for(const n of event.added){
          const key=this.keys[n-21];
          key.last=event.start;
          key.peak=key.quiet=0;
          this.active.set(n,key);
          event.sounding.push(n);
        }
        event.sounding.sort((a,b)=>a-b);
        event.notes=result;
      }
      event.note=event.notes.at(-1);
      for(const n of original){
        if(event.notes.includes(n))continue;
        if(this.active.get(n)?.last===event.start)this.active.delete(n);
        event.sounding=event.sounding.filter(k=>k!==n);
      }
      this.lastAccepted=event.notes;
    }
    event.forecast=reason||'checked';
    // Do not rewrite the active map after a newer strike has taken over.
    if(this.hammer&&this.lastStrike===event.start)this.checkAttack(event);
    event.removed=original.filter(n=>!event.notes.includes(n));
    event.at=this.count/44100;
    this.publish(event);
    // Preserve physical release times even when a weak provisional pitch
    // disappeared during the extra observation window.
    for(const change of delayed){
      change.releases=change.releases.filter(r=>r.start!==event.start||event.notes.includes(r.note));
      if(!change.releases.length)continue;
      change.sounding=change.sounding.filter(n=>!event.removed.includes(n)).concat(event.added||[]).sort((a,b)=>a-b);
      change.at=event.at;
      this.publish(change);
    }
  }
  step(){
    const event=super.step();
    // A new transient or an early release invalidates the held-note
    // hypothesis. Commit in chronological order without forcing a decision.
    const busy=this.queue.some(q=>q.guide||!q.local);
    if(this.waiting){
      // Keep a release arriving on the confirmation hop in the same
      // transaction. A provisional key may still be rejected or restored.
      if(this.memory&&event&&!event.note){
        this.waiting.delayed.push(event);
        if(this.flushing||busy||!this.waiting.event.notes.some(n=>this.active.has(n)))
          this.confirm(this.flushing?'stopped':'interrupted');
        else if(this.tick-this.waiting.tick>=13)this.confirm();
        return;
      }
      if(this.recovery&&event&&!event.note&&!this.flushing&&!busy&&
          this.waiting.event.notes.some(n=>this.active.has(n))){
        this.waiting.delayed.push(event);
        if(this.tick-this.waiting.tick>=13)this.confirm();
        return;
      }
      if(this.flushing||event||busy)this.confirm(this.flushing?'stopped':'interrupted');
      else if(this.tick-this.waiting.tick>=13)this.confirm();
    }
    if(!event?.note||this.flushing||busy)return event;
    if(event.notes.length<2&&(!this.recovery||this.fast))return event;
    if(this.recovery){
      this.recovery.begin(event.sounding.filter(n=>!event.notes.includes(n)));
      if(event.notes.length===1&&this.recovery.explains(event.note))return event;
    }
    let plan=null;
    if(event.notes.length>1){
      plan=this.forecast.prepare(event.notes,
        [this.frame(this.tick-4).mag,this.mag],this.frame(this.tick-16).mag);
      if(!plan)return event;
      // Snapshot the first-stage scores before V6 analyzes the next sound.
      // A fresh strike on an already-open key also closes the previous note.
      plan.initial=event.notes.map(n=>event.releases.some(r=>r.note===n)?Infinity:this.logits[n-21]);
    }
    this.waiting={event,plan,tick:this.tick,delayed:[]};
    this.preview?.({preview:true,sounding:event.sounding.slice()});
  }
  finish(send){
    if(this.flushing)return;
    this.flushing=true;
    this.feed(new Float32Array(13230),44100,send);
  }
}

class V62Detector extends V61Detector{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Residual=typeof module!=='undefined'?require('./piano-v62').PianoResidual:globalThis.PianoResidual;
    this.recovery=new Residual(model.residual,this.reference);
    this.recovery.startStream();
  }
  decide(q){
    // A quiet mechanical tick can borrow the piano attack which follows
    // it, causing a duplicate and masking the actual strike.
    const gap=this.queue[0]?.start-q.start;
    if(!q.guide&&!q.repeat&&gap>.075&&gap<.17){
      let early=0,late=0;
      for(let i=0;i<=5;i++)early=Math.max(early,this.frame(q.anchor+i).rms);
      for(let i=9;i<=12;i++)late=Math.max(late,this.frame(q.anchor+i).rms);
      if(early<.1*late&&early<.025)return;
    }
    this.fast=q.start-this.lastStrike<.38;
    return super.decide(q);
  }
  step(){
    this.recovery.push(this.samples);
    return super.step();
  }
}

class V63Detector extends V62Detector{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Hammer=typeof module!=='undefined'?require('./piano-v63').PianoHammer:globalThis.PianoHammer;
    this.hammer=new Hammer(model.hammer,this.recovery);
  }
  decide(q){
    const notes=super.decide(q);
    if(!notes?.length||this.waiting||q.repeat||q.start-this.lastStrike<.42||
        q.peak>=.22*this.lastLevel||q.peak>.08)return notes;
    // A quiet damper noise may expose a ringing partial. Look for an
    // independent rise before accepting another attack in the decay.
    const level=h=>this.frame(q.anchor+h).rms;
    const next=this.queue[0]?.start-q.start;
    if(!q.guide&&next>.08&&next<.17&&Math.max(level(0),level(2),level(4),level(6))<.22*level(12))return;
    const growth=Math.max(level(7),level(8),level(9),level(10));
    const dying=growth<Math.max(level(-2),level(0))&&level(12)<.65*q.peak;
    if(!dying&&level(12)>.4*q.peak)return notes;
    this.hammer.capture(this,false);
    if(!this.hammer.features(notes))return notes;
    const {attack,fine}=this.hammer.fitQuality;
    if((dying&&this.hammer.ringing>.38&&fine<.73)||Math.max(attack,fine)<.34)return;
    return notes;
  }
  checkAttack(event){
    if(event.notes.length<2)return;
    const features=this.hammer.features(event.notes);
    if(!features)return;
    const scores=features.map(f=>this.hammer.logit(f));
    const keep=this.hammer.select(event.notes,scores,event.releases);
    event.hammerRejected=event.notes.filter(n=>!keep.includes(n));
    if(!event.hammerRejected.length)return;
    event.notes=keep;
    event.note=keep.at(-1);
    event.sounding=event.sounding.filter(k=>!event.hammerRejected.includes(k));
    event.added=event.added?.filter(k=>keep.includes(k));
    for(const n of event.hammerRejected){
      if(this.active.get(n)?.last===event.start)this.active.delete(n);
    }
    this.lastAccepted=keep;
  }
  step(){
    const event=super.step();
    if(this.waiting?.tick===this.tick){
      // Save the initial attack once, before the recovery pass can propose
      // additional pitches. The pre-attack frames would otherwise expire.
      const e=this.waiting.event;
      this.hammer.capture(this,e.sounding.length===e.notes.length);
    }else if(event?.notes?.length>1&&!this.flushing){
      // Even when the next onset preempts the long forecast, the short
      // attack windows are available. Do not add any further waiting time.
      this.hammer.capture(this,false);
      this.checkAttack(event);
      event.removed??=event.hammerRejected||[];
    }
    return event;
  }
}

// V6.4 reuses the V6.3 decision window. Keep the complex FFT only for
// this detector. The ring covers the eight early hops plus the longest
// thirteen-hop confirmation delay, including a preempted forecast.
class V64Detector extends V63Detector{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Octave=typeof module!=='undefined'?require('./piano-v64').PianoOctave:globalThis.PianoOctave;
    this.octave=new Octave(this.hammer,model.variant,model.octave);
    if(model.variant!=='a'){
      for(const frame of this.ring){
        frame.re=new Float32Array(800);
        frame.im=new Float32Array(800);
      }
    }
  }
  measure(){
    const frame=this.frame(this.tick);
    if(frame.re){
      frame.re.set(this.real.subarray(0,800));
      frame.im.set(this.imag.subarray(0,800));
    }
    return super.measure();
  }
  step(){
    const event=super.step();
    if(this.waiting?.tick===this.tick){
      this.attackTick=this.tick;
      this.provisional=this.waiting.event.notes.slice();
    }else if(!this.model.verifier65&&event?.notes?.length===1&&!event.hammerRejected&&!this.flushing&&!this.queue.length){
      this.hammer.capture(this,false);
      this.checkAttack(event);
    }
    return event;
  }
  confirm(reason){
    // An original key can fade before the final fit. A decision restoring
    // that attack must not reopen the key after its queued release.
    const {event,delayed}=this.waiting;
    this.ended=new Set(delayed.flatMap(change=>change.releases
      .filter(r=>r.start===event.start).map(r=>r.note)));
    try{super.confirm(reason)}finally{this.ended=null}
  }
  checkAttack(event){
    const tick=event.forecast?this.attackTick:this.tick;
    const initial=event.forecast?this.provisional:event.notes;
    const proposed=event.notes;
    super.checkAttack(event);
    if(!this.hammer.ready||!initial)return;
    const frames=[8,6,4,2,0].map(d=>this.frame(tick-d));
    const known=[...new Set([...initial,...proposed])];
    const held=event.sounding.filter(n=>!event.notes.includes(n));
    const protectedKeys=event.releases.map(r=>r.note);
    const decision=this.octave.choose(event.notes,known,frames,protectedKeys,held);
    if(!decision)return;
    const {keys,low,state}=decision;
    const dropped=event.notes.filter(n=>!keys.includes(n));
    const restored=keys.filter(n=>!event.notes.includes(n));
    // A queued hammer may already be audible in the tail of these frames.
    // Never borrow it for an earlier attack in a fast passage.
    if(restored.length&&(this.queue.length||event.forecast==='interrupted'))return;
    for(const n of dropped)if(this.active.get(n)?.last===event.start)this.active.delete(n);
    for(const n of restored){
      if(this.ended?.has(n))continue;
      const key=this.keys[n-21];
      key.last=event.start;
      key.quiet=key.peak=0;
      this.active.set(n,key);
    }
    event.notes=keys;
    event.note=keys.at(-1);
    event.sounding=held.concat(keys).sort((a,b)=>a-b);
    event.hammerRejected=(event.hammerRejected||[]).filter(n=>!keys.includes(n));
    event.added=keys.filter(n=>!initial.includes(n));
    event.removed=initial.filter(n=>!keys.includes(n));
    if(decision.edits)event.harmonics={edits:decision.edits,dropped,restored};
    else event.octave={low,state,dropped,restored};
    this.lastAccepted=keys;
  }
}

// Use V6.4's spectral snapshots, with V6.3 proposals and a removal-only
// decision. All three V6.5 verifiers use the full five-frame feature set.
class V65Detector extends V64Detector{
  constructor(model,threshold,reference){
    super({...model,variant:'c'},threshold,reference);
    const Verifier=typeof module!=='undefined'?require('./piano-v65').PianoOctaveVerifier:globalThis.PianoOctaveVerifier;
    this.octave=new Verifier(this.octave,model.verifier65,model.variant);
  }
}

// Use V6.4-B weights with full temporal features. Unlike V6.5, the
// hybrid also needs V6.4's low-only attack path to recover missing keys.
class V66Detector extends V64Detector{
  constructor(model,threshold,reference){
    super({...model,variant:'c'},threshold,reference);
    const Hybrid=typeof module!=='undefined'?require('./piano-v66').PianoOctaveHybrid:globalThis.PianoOctaveHybrid;
    this.octave=new Hybrid(this.octave,model);
  }
}

class V7Detector extends V66Detector{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Family=typeof module!=='undefined'?require('./piano-v7').PianoHarmonics:globalThis.PianoHarmonics;
    this.octave=new Family(this.hammer,model.family,this.octave);
  }
}

class V71Detector extends V7Detector{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Memory=typeof module!=='undefined'?require('./piano-v71').StringMemory:globalThis.StringMemory;
    this.memory=new Memory(this,model.memory);
  }
  measure(){
    const fresh=super.measure();
    this.memory.update(this);
    return fresh;
  }
  propose(guide,fresh){
    super.propose(guide,fresh);
    this.memory.pulse(this);
  }
  decide(q){
    const original=q.pulse&&!q.guide?null:super.decide(q);
    return this.memory.decide(this,q,original);
  }
}

// V7.1 keeps its complete history, even for suppressed partials. Filter
// only the published take, pairing each release with its precise attack.
class V72Detector extends V71Detector{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Verifier=typeof module!=='undefined'?require('./piano-v72').GenerativeVerifier:globalThis.GenerativeVerifier;
    this.verifier72=new Verifier(this.hammer,model.verification);
    this.verdicts=new WeakMap();
    this.muted=new Map();
  }
  checkAttack(e){
    super.checkAttack(e);
    if(e.notes.length<2)return;
    const decision=this.verifyAttack(e,this.verifier72.evaluate(this,e));
    if(decision)this.verdicts.set(e,decision);
  }
  verifyAttack(e,rows){
    return this.verifier72.decide(rows);
  }
  filtered(e){
    const verification=this.verdicts.get(e);
    if(!verification&&!this.muted.size)return e;
    const releases=e.releases.filter(r=>{
      if(this.muted.get(r.note)!==r.start)return true;
      this.muted.delete(r.note);
      return false;
    });
    if(!e.note&&!releases.length)return;
    const result={...e,releases};
    if(e.note)for(const n of e.notes)this.muted.delete(n);
    if(verification){
      const {dropped}=verification;
      for(const n of dropped)this.muted.set(n,e.start);
      result.notes=e.notes.filter(n=>!dropped.includes(n));
      result.note=result.notes.at(-1);
      result.added=e.added?.filter(n=>!dropped.includes(n));
      result.removed=[...new Set([...(e.removed||[]),...dropped])];
      result.verification=verification;
    }
    result.sounding=e.sounding.filter(k=>!this.muted.has(k));
    return result;
  }
  feed(data,rate,send){
    super.feed(data,rate,e=>{
      const result=this.filtered(e);
      if(result)send(result);
    });
  }
}

// Only reconsider upper pitches which survived V7.2. A decision at either
// stage is published through the same per-onset release filter.
class V73Detector extends V72Detector{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Evidence=typeof module!=='undefined'?require('./piano-v73').OctaveEvidence:globalThis.OctaveEvidence;
    this.motion=new Evidence(model.motion,this.reference,model.strongOctaves);
  }
  verifyAttack(e,rows){
    const original=super.verifyAttack(e,rows);
    if(original||!rows.length)return original;
    return this.motion.decide(this.motion.assess(this,e,rows));
  }
}

function singleKeyDetector(model,threshold,reference){
  if(model.motion)return new V73Detector(model,threshold,reference);
  if(model.verification)return new V72Detector(model,threshold,reference);
  if(model.memory)return new V71Detector(model,threshold,reference);
  if(model.family)return new V7Detector(model,threshold,reference);
  if(model.hybrid)return new V66Detector(model,threshold,reference);
  if(model.verifier65)return new V65Detector(model,threshold,reference);
  if(model.octave)return new V64Detector(model,threshold,reference);
  if(model.hammer)return new V63Detector(model,threshold,reference);
  if(model.residual)return new V62Detector(model,threshold,reference);
  if(model.predictive)return new V61Detector(model,threshold,reference);
  if(model.continuous)return new V6Detector(model,threshold,reference);
  if(model.temporal)return new V51Detector(model,threshold,reference);
  if(model.generative)return new V5Detector(model,threshold,reference);
  if(model.decision)return new V4Detector(model,threshold,reference);
  if(model.pairs)return new V3Detector(model,threshold,reference);
  const Detector=model.bass?V22Detector:V2Detector;
  return new Detector(model,threshold,reference);
}

if(typeof AudioWorkletProcessor!=='undefined'){
  registerProcessor('piano-v2',class extends AudioWorkletProcessor{
    constructor(options){
      super();
      const {model,threshold,reference}=options.processorOptions;
      this.live=true;
      this.port.onmessage=({data})=>{
        if(data==='finish'&&this.detector instanceof V6Detector){
          // Drain pending spectral windows even if Stop follows the last key.
          const duration=this.detector.count/44100;
          if(this.detector.finish)this.detector.finish(this.send);
          else this.detector.feed(new Float32Array(13230),44100,this.send);
          this.port.postMessage({finished:true,duration});
        }
        this.live=false;
      };
      if(!model){
        // Only the explicit comparison dialog requests microphone samples.
        this.clip=new Float32Array(4096);
        this.length=0;
        return;
      }
      this.detector=singleKeyDetector(model,threshold,reference);
      this.send=event=>this.port.postMessage(event);
      if(model.predictive)this.detector.preview=this.send;
    }
    process(inputs){
      if(!this.live)return false;
      const input=inputs[0][0];
      if(!input)return true;
      if(this.clip){
        for(const v of input){
          this.clip[this.length++]=v;
          if(this.length===this.clip.length){
            this.port.postMessage(this.clip);
            this.length=0;
          }
        }
      }else this.detector.feed(input,sampleRate,this.send);
      return true;
    }
  });
}
if(typeof module!=='undefined')module.exports={V73Detector,V72Detector,V71Detector,V7Detector,V66Detector,V65Detector,V64Detector,V63Detector,V62Detector,V61Detector,V6Detector,V51Detector,V5Detector,V4Detector,V3Detector,V2Detector,V22Detector,singleKeyDetector,v2Gains,v2Tails};

function v2Gains(model,key,db){
  const rows=model.dynamics?.[key];
  if(!rows||!Number.isFinite(db))return null;
  const i=rows.findIndex(([level])=>level>=db);
  if(i<=0)return rows[i===0?0:rows.length-1][1];
  const [lo,a]=rows[i-1],[hi,b]=rows[i],w=(db-lo)/(hi-lo);
  return a.map((gain,j)=>gain*(b[j]/gain)**w);
}

// The decoder renders the key's measured partials with independent decay
// constants. Key release adds damping, even if a partial would still ring.
function v2Voice(ctx,output,model,key,start,end,volume,reference=440,db,sustained=false){
  const profile=sustained&&model.sustain?.[key];
  const gains=profile?null:v2Gains(model,key,db);
  const curves=profile?.modes||model.decay?.[key];
  const modes=curves||model.keys[key-21]?.[0];
  if(!modes)return;
  const damper=ctx.createGain();
  damper.connect(output);
  const attack=Math.min(.006,(end-start)/2);
  damper.gain.setValueAtTime(0,start);
  damper.gain.linearRampToValueAtTime(volume,start+attack);
  const voices=[];
  for(const [i,[frequency,level,decay]] of modes.entries()){
    const f=frequency*reference/440;
    if(f>=ctx.sampleRate*.48)continue;
    const osc=ctx.createOscillator(),gain=ctx.createGain();
    osc.frequency.value=f;
    if(curves){
      // Log-linear interpolation preserves beats and multi-stage decay.
      const mix=gains?.[i]??1;
      gain.gain.setValueAtTime(level[0][1]*mix,start);
      for(const [t,a] of level){
        // Fade the measured attack mix into the long-hold envelope.
        const weight=Math.min(1,Math.max(0,(1-t)/.7));
        gain.gain.exponentialRampToValueAtTime(a*mix**weight,start+t);
        if(start+t>=end+.15)break;
      }
      const tail=start+level.at(-1)[0];
      if(tail<end+.15)gain.gain.setTargetAtTime(0,tail,.16);
    }else{
      gain.gain.setValueAtTime(level,start);
      gain.gain.setTargetAtTime(0,start,1/decay);
    }
    osc.connect(gain).connect(damper);
    osc.start(start);
    voices.push(osc);
  }
  function release(t){
    const tau=profile?.tau??(key>=90?.13:.028);
    damper.gain.setTargetAtTime(0,t,tau);
    for(const osc of voices)osc.stop(t+tau*7);
  }
  release(end);
  return {stop(){release(ctx.currentTime)}};
}

// Offline listening comparison only. Follow the fundamental after an attack,
// including through later notes. A repeat excites the same strings again.
function v2Tails(events,samples,rate,reference=440){
  const size=Math.round(.08*rate);
  const window=Float32Array.from({length:size},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/size));
  const kernels=new Map();
  for(const [i,e] of events.entries()){
    if(e.damping||e.note<48||e.note>84)continue;
    const next=events[i+1];
    const connected=next&&next.start-e.start<1.1;
    if(!connected&&!(i&&e.start-events[i-1].start<1.1))continue;
    const f=reference*2**((e.note-69)/12);
    if(!kernels.has(f)){
      const kernel=new Float32Array(2*size);
      for(let j=0;j<size;j++){
        const phase=2*Math.PI*f*j/rate;
        kernel[2*j]=window[j]*Math.cos(phase);
        kernel[2*j+1]=window[j]*Math.sin(phase);
      }
      kernels.set(f,kernel);
    }
    const kernel=kernels.get(f);
    function amplitude(t){
      let re=0,im=0;
      const offset=Math.round(t*rate-size/2);
      for(let j=0;j<size;j++){
        const v=samples[offset+j]||0;
        re+=v*kernel[2*j];im+=v*kernel[2*j+1];
      }
      return 4*Math.hypot(re,im)/size;
    }
    let limit=Math.min(e.start+5,samples.length/rate);
    for(let j=i+1;j<events.length&&events[j].start<limit;j++){
      const ratio=2**((e.note-events[j].note)/12);
      if(Math.abs(f-Math.max(1,Math.round(ratio))*f/ratio)<22){
        limit=events[j].start;
        break;
      }
    }
    const peak=Math.max(...[.06,.10,.14].map(dt=>amplitude(e.start+dt)));
    if(peak<.008||limit-e.start<.2)continue;
    const floor=Math.max(.001,peak*.06);
    let quiet=0,end=limit;
    for(let t=e.start+.16;t<limit;t+=.04){
      quiet=amplitude(t)<floor?quiet+1:0;
      if(quiet>=5){end=t-.16;break}
    }
    // Ignore small shifts and require a clear tail beyond the next attack.
    if((quiet>=5&&end<e.end-.1)||(connected&&end>next.start+.20&&end>e.end)){
      e.soundEnd=end;
    }
  }
}
