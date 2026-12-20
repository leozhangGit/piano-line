'use strict';
// Shared by the browser, AudioWorklet and offline generator. Each column
// describes one key's attack and its predicted sound 13 analysis hops later.
class PianoResidual{
  constructor(model,reference=440){
    this.model=model;
    this.reference=reference;
    this.banks=model.banks.map(table=>this.bank(table));
    this.y=new Float32Array(3200);
    this.mix=new Float32Array(3200);
    this.order=Array.from({length:88},(_,i)=>i);
    this.residualGain=new Float32Array(88);
  }
  bank(table){
    const columns=table.map(modes=>{
      const c=new Float32Array(3200);
      for(const [bin,a,b] of modes){
        const center=bin*this.reference/440;
        for(let k=Math.floor(center);k<=Math.ceil(center);k++){
          if(k<4||k>=1600)continue;
          const scale=1-Math.abs(k-center);
          c[k]+=scale*a;
          c[k+1600]+=scale*b;
        }
      }
      const bins=[],peaks=[];
      let norm=0;
      for(let k=4;k<1600;k++)if(c[k]||c[k+1600]){
        norm+=c[k]*c[k];bins.push(k);
        if(c[k]>=c[k-1]&&c[k]>c[k+1])peaks.push(k);
      }
      const div=Math.sqrt(norm)||1;
      for(const k of bins){c[k]/=div;c[k+1600]/=div}
      peaks.sort((a,b)=>c[b]-c[a]);
      return {c,bins,peaks:peaks.slice(0,10)};
    });
    const gram=new Float32Array(88*88);
    for(let i=0;i<88;i++)for(let j=0;j<i;j++){
      let sum=0;
      for(const k of columns[i].bins)sum+=columns[i].c[k]*columns[j].c[k];
      gram[i*88+j]=gram[j*88+i]=sum;
    }
    return {columns,gram,dot:new Float32Array(88),gain:new Float32Array(88)};
  }
  // Jointly fit estimated key strengths on the attack. An octave can only
  // claim energy left after subtracting the other keys' predicted partials.
  solve(bank,keys,out){
    const {gram,dot}=bank;
    out.fill(0);
    for(let pass=0;pass<7;pass++)for(const i of keys){
      let v=dot[i]-.022;
      for(const j of keys)v-=out[j]*gram[i*88+j];
      out[i]=Math.max(0,v);
    }
    let evidence=0;
    for(const i of keys)evidence+=out[i]*(dot[i]+.022);
    return evidence;
  }
  render(bank,keys,gain){
    const m=this.mix;
    m.fill(0);
    for(const i of keys){
      if(gain[i]<=0)continue;
      const {c,bins}=bank.columns[i];
      for(const k of bins){
        m[k]+=gain[i]*c[k];
        m[k+1600]+=gain[i]*c[k+1600];
      }
    }
    return m;
  }
  prepare(attack,later){
    const y=this.y;
    let norm=0,tail=0;
    for(let k=4;k<1600;k++){
      const a=attack[k]**.6,b=later[k]**.6;
      y[k]=a;y[k+1600]=b;norm+=a*a;tail+=b*b;
    }
    if(norm<1e-10||tail<.025*norm||tail>3*norm)return false;
    this.tail=tail/norm;
    norm=1/Math.sqrt(norm);
    for(let k=4;k<3200;k++)y[k]*=norm;
    for(const b of this.banks){
      for(let i=0;i<88;i++){
        const {c,bins}=b.columns[i];
        let dot=0;
        for(const k of bins)dot+=y[k]*c[k];
        b.dot[i]=dot;
      }
      this.order.sort((i,j)=>b.dot[j]-b.dot[i]||i-j);
      b.score=this.solve(b,this.order,b.gain);
    }
    this.bankIndex=+(this.banks[1].score>this.banks[0].score);
    const bank=this.selected=this.banks[this.bankIndex];
    this.render(bank,this.order,bank.gain);
    this.order.sort((i,j)=>bank.gain[j]-bank.gain[i]||bank.dot[j]-bank.dot[i]||i-j);
    return true;
  }
  features(i){
    const {columns,gain,dot,score}=this.selected;
    const {c,bins,peaks}=columns[i],y=this.y,m=this.mix,g=gain[i];
    const alt=this.banks[1-this.bankIndex];
    const f=[i/88,this.bankIndex,this.tail,score,g,dot[i],alt.gain[i],alt.dot[i],alt.score,
      gain[i-12]||0,gain[i+12]||0,Math.max(gain[i-19]||0,gain[i-24]||0),
      Math.max(gain[i-1]||0,gain[i+1]||0),Math.max(gain[i+19]||0,gain[i+24]||0)];
    for(const start of [0,1600]){
      let observed=0,rest=0,weight=0,coverage=0,independent=0,excess=0,shared=0;
      for(const b of bins){
        const k=start+b,t=c[k],v=y[k],other=Math.max(0,m[k]-g*t);
        const r=Math.max(0,v-other),p=t*t;
        observed+=v*t;
        rest+=t*r;
        weight+=p;
        coverage+=Math.min(p,v*t*3);
        excess+=Math.max(0,g*t-v)*t;
        independent+=Math.min(p,r*t*3);
        shared+=p*Math.min(1,other/(v+.004));
      }
      const w=weight+.001;
      f.push(observed/w,rest/w,coverage/w,independent/w,excess/w,shared/w);
      let hit=0,separate=0,total=0,missing=0;
      for(const b of peaks){
        const k=start+b,t=c[k],v=y[k],other=Math.max(0,m[k]-g*t);
        const r=Math.max(0,v-other);
        const isolated=v>.008&&v>.82*Math.max(y[k-1],y[k+1]||0);
        total+=t;
        if(isolated){hit+=t;separate+=t*Math.min(1,r/(v+.001))}
        missing+=Math.max(0,.2*t-v);
      }
      f.push(hit/(total+.001),separate/(total+.001),missing/(total+.001));
      // The strongest low partials can refute an apparent subharmonic even
      // when several of its upper partials match a chord.
      for(let h=1;h<=4;h++){
        const k=Math.round(8192*this.reference*2**((i+21-69)/12)*h/44100);
        if(k<4||k>=1599){f.push(0,0,0);continue}
        const j=k+start;
        const amp=Math.max(y[j-1],y[j],y[j+1]);
        const r=Math.max(0,y[j]-m[j]+g*c[j]);
        f.push(amp,r,c[j]);
      }
    }
    return f;
  }
  confidence(f){
    const [bias,weights,out,offset]=this.model.classifier;
    let v=offset;
    for(let i=0;i<bias.length;i++){
      let z=bias[i];
      for(let j=0;j<f.length;j++)z+=weights[i*f.length+j]*f[j];
      v+=out[i]*Math.max(0,z);
    }
    return v;
  }
  // Keep a short strip of resampled audio. A second, finer FFT is needed
  // only on attacks, never at the display refresh rate.
  startStream(){
    const n=8192;
    this.buffer=new Float32Array(32768);
    this.cursor=0;
    this.re=new Float32Array(n);
    this.im=new Float32Array(n);
    this.cosine=Float32Array.from(this.re,(_,i)=>Math.cos(2*Math.PI*i/n));
    this.window=Float32Array.from(this.re,(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(n-1)));
    this.reverse=Uint16Array.from(this.re,(_,i)=>{
      let r=0;
      for(let b=0;b<13;b++){r=2*r+(i&1);i>>=1}
      return r;
    });
    this.attack=new Float32Array(1600);
    this.later=new Float32Array(1600);
    this.before=new Float32Array(1600);
    this.earlier=new Float32Array(1600);
    this.decay=new Float32Array(1600);
  }
  push(samples){
    for(let i=3584;i<4096;i++)this.buffer[this.cursor++]=samples[i];
    this.cursor&=32767;
  }
  spectrum(frames,out){
    const {re,im,cosine,reverse,window,buffer}=this;
    const start=this.cursor-frames*512-8192;
    im.fill(0);
    for(let i=0;i<8192;i++)re[reverse[i]]=window[i]*buffer[(start+i)&32767];
    for(let h=1;h<8192;h*=2)for(let i=0;i<8192;i+=2*h){
      for(let j=i,k=0;j<i+h;j++,k+=4096/h){
        const c=cosine[k],s=cosine[k+2048],a=re[j+h],b=im[j+h];
        const u=c*a-s*b,v=c*b+s*a;
        re[j+h]=re[j]-u;im[j+h]=im[j]-v;
        re[j]+=u;im[j]+=v;
      }
    }
    for(let i=0;i<1600;i++)out[i]=Math.sqrt(re[i]*re[i]+im[i]*im[i])/8192;
  }
  begin(held){
    this.spectrum(0,this.attack);
    this.decay.fill(0);
    if(!held.length)return;
    // Estimate the rate of decay of each ringing note from two spectra
    // ending before the strike. Apply each partial at most once, even for
    // two held keys that share it.
    this.spectrum(16,this.before);
    this.spectrum(24,this.earlier);
    for(const k of held){
      const {bins,c}=this.banks[0].columns[k-21];
      let recent=0,prior=0;
      for(const b of bins){
        recent+=c[b]*this.before[b];
        prior+=c[b]*this.earlier[b];
      }
      const ratio=Math.max(.5,Math.min(.98,recent/(prior+.00001)));
      for(const b of bins)this.decay[b]=Math.max(this.decay[b],ratio);
    }
    this.subtract(this.attack,2);
  }
  // Skip the extra wait when one key already explains most of the attack.
  explains(note){
    let energy=0;
    for(let b=4;b<1600;b++){
      this.y[b]=this.attack[b]**.6;
      energy+=this.y[b]**2;
    }
    if(energy<1e-10)return true;
    for(const bank of this.banks){
      const {bins,c}=bank.columns[note-21];
      let dot=0;
      for(const b of bins)dot+=c[b]*this.y[b];
      if(dot*dot>.81*energy)return true;
    }
    return false;
  }
  subtract(frame,horizon){
    for(let b=4;b<1600;b++)if(this.decay[b]){
      const pred=this.before[b]*this.decay[b]**horizon;
      frame[b]=Math.sqrt(Math.max(0,frame[b]**2-pred**2));
    }
  }
  // Forecast only the keys already proposed. Project remaining sound onto
  // every unused key. Both the early and later observations must support it.
  residuals(notes){
    const keys=notes.map(n=>n-21),bank=this.selected;
    this.solve(bank,keys,this.residualGain);
    const pred=this.render(bank,keys,this.residualGain);
    const evidence=[];
    for(let i=0;i<88;i++){
      const {bins,c}=bank.columns[i];
      let early=0,late=0,power=0;
      for(const b of bins){
        const j=b+1600;
        early+=c[b]*(this.y[b]-pred[b]);
        late+=c[j]*(this.y[j]-pred[j]);
        power+=c[j]**2;
      }
      evidence.push({note:i+21,early,late:late/(power+.001)});
    }
    return evidence;
  }
  recover(notes,blocked,protectedNotes){
    this.spectrum(0,this.later);
    this.subtract(this.later,29/8);
    this.checked=this.prepare(this.attack,this.later)&&this.selected.score>=.61;
    if(!this.checked)return notes;
    const scores=Array.from({length:88},(_,i)=>this.confidence(this.features(i)));
    const bin=n=>Math.round(8192*this.reference*2**((n-69)/12)/44100);
    const clearBass=n=>{
      const b=bin(n);
      return n<33||n>58||Math.max(this.y[b],this.y[b+1600])>.07;
    };
    // Avoid inventing a bass pitch whose upper partials match real notes
    // but whose fundamental is absent. Protect retriggers and weak octaves.
    let keep=notes.filter(n=>{
      if(protectedNotes.has(n))return true;
      const b=bin(n),score=scores[n-21];
      if(notes.length>=3&&!clearBass(n)&&notes.includes(n+12)&&
          score<3&&this.selected.gain[n-21]>.23)return false;
      if(score<-4&&notes.some(k=>Math.abs(n-k)===1)&&this.y[b]<Math.max(this.y[b-2],this.y[b+2]))return false;
      return score>=-7||Math.min(this.y[b],this.y[b+1600])>.16;
    });
    if(!keep.length)keep=notes.slice();
    for(let pass=0;pass<2&&keep.length<5;pass++){
      const proposals=this.residuals(keep);
      let next=null,best=-Infinity;
      for(const {note,early,late} of proposals){
        if(blocked.has(note)||keep.includes(note))continue;
        const score=scores[note-21];
        if(early<.067||late<.04)continue;
        // An exposed fundamental may be enough for a quiet key only if
        // it is clear of the overtones of every accepted lower pitch.
        const b=bin(note),other=keep.some(n=>{
          const ratio=2**((note-n)/12);
          return ratio>1.5&&Math.abs(ratio-Math.round(ratio))<.04*ratio;
        });
        const separate=!other&&note>=45&&note<90&&this.y[b+1600]-this.mix[b+1600]>.115&&late>.15;
        if(score<2&&!(separate&&score>-4))continue;
        if(other&&(early<.13||late<.10))continue;
        if(!clearBass(note)&&keep.some(n=>n===note+12||n===note+19))continue;
        const rank=score+4*Math.min(early,late);
        if(rank>best){best=rank;next=note}
      }
      if(next==null)break;
      keep.push(next);
    }
    return keep.sort((a,b)=>a-b);
  }
}
if(typeof module!=='undefined')module.exports={PianoResidual};
else globalThis.PianoResidual=PianoResidual;
