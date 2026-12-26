'use strict';
// Private stages shared by the offline analyzer and the AudioWorklet.
// Only the two complete pipelines are reachable through createDetector.
const createPianoDetector=(()=>{
// Independent of the DOM. Used by the audio worklet, lab and development
// generator so that all three fit and score exactly the same hypotheses.
class PianoForecast{
  constructor(model,reference=440){
    this.model=model;
    this.reference=reference;
    this.columns=new Map();
    this.y=new Float32Array(3200);
  }
  column(bank,note){
    const id=128*bank+note;
    if(this.columns.has(id))return this.columns.get(id);
    const values=new Float32Array(3200),bins=[];
    for(const mode of this.model.banks[bank][note-21]){
      const f=mode[0]*this.reference/440,b=Math.floor(f);
      if(b<2||b>=799)continue;
      for(let j=b;j<=Math.ceil(f);j++){
        if(!values[j]&&!values[j+800]&&!values[j+1600]&&!values[j+2400])bins.push(j);
        for(let h=0;h<4;h++)values[h*800+j]+=mode[h+1]*(1-Math.abs(f-j));
      }
    }
    const col={bins,values};
    this.columns.set(id,col);
    return col;
  }
  // Fit one nonnegative gain per key using just the attack frames. Each
  // competing explanation is refitted after a candidate is removed.
  fit(bank,notes){
    const cols=notes.map(n=>this.column(bank,n)),count=cols.length;
    const gram=new Float64Array(count*count),dot=new Float64Array(count);
    for(let i=0;i<count;i++){
      const a=cols[i].values;
      for(const b of cols[i].bins){
        dot[i]+=a[b]*this.y[b]+a[800+b]*this.y[800+b];
        for(let j=0;j<=i;j++){
          const v=cols[j].values;
          gram[i*count+j]+=a[b]*v[b]+a[800+b]*v[800+b];
        }
      }
      for(let j=0;j<i;j++)gram[j*count+i]=gram[i*count+j];
    }
    const solve=omit=>{
      const g=new Float64Array(count);
      for(let p=0;p<10;p++)for(let i=0;i<count;i++){
        if(i===omit)continue;
        let x=dot[i];
        for(let j=0;j<count;j++)if(i!==j)x-=gram[i*count+j]*g[j];
        g[i]=Math.max(0,x/(.004+gram[i*count+i]));
      }
      return g;
    };
    const gains=solve(-1);
    let error=1;
    for(let i=0;i<count;i++){
      error-=2*gains[i]*dot[i];
      for(let j=0;j<count;j++)error+=gains[i]*gains[j]*gram[i*count+j];
    }
    return {cols,gains,error,solve,bank,notes};
  }
  predict(fit,gains){
    const prediction=new Float32Array(3200);
    for(let i=0;i<gains.length;i++){
      if(!gains[i])continue;
      const col=fit.cols[i];
      for(const b of col.bins)for(let k=b;k<3200;k+=800)
        prediction[k]+=gains[i]*col.values[k];
    }
    return prediction;
  }
  prepare(notes,early,before){
    this.y.fill(0);
    let energy=0;
    for(let j=0;j<2;j++)for(let k=2;k<800;k++){
      const v=Math.max(0,early[j][k]-(before ? .75*before[k] : 0));
      energy+=v*v;
      this.y[800*j+k]=v;
    }
    if(energy<1e-12)return null;
    this.norm=1/Math.sqrt(energy);
    for(let k=0;k<1600;k++)this.y[k]*=this.norm;
    const a=this.fit(0,notes),b=this.fit(1,notes);
    const fit=a.error<=b.error?a:b;
    const full=this.predict(fit,fit.gains);
    // Freeze the forecasts before any later samples are observed.
    const without=notes.map((_,i)=>this.predict(fit,fit.solve(i)));
    return {fit,full,without,before:before?.slice(),norm:this.norm,attack:this.y.slice(0,1600)};
  }
  evaluate(plan,later){
    const {fit,full,without,before,norm,attack}=plan;
    this.y.set(attack);
    let energy=0,loss=0;
    for(let j=0;j<2;j++)for(let k=2;k<800;k++){
      const v=Math.max(0,later[j][k]-(before ? .48*before[k] : 0))*norm;
      const bin=(2+j)*800+k;
      this.y[bin]=v;
      energy+=v*v;
      loss+=(v-full[bin])**2;
    }
    const features=fit.notes.map((n,i)=>{
      const gain=fit.gains[i],other=without[i],col=fit.cols[i];
      const f=[gain,fit.error,loss,energy];
      const distinct=[];
      for(const start of [0,1600]){
        let benefit=0,distance=0,overlap=0,independent=0,observed=0,weight=0;
        // Refitting changes other keys too. Compare the error over the
        // entire spectrum, including bins outside this key's partials.
        let unique=0,support=0,coverage=0;
        for(let k=start+2;k<start+1600;k++){
          const target=col.values[k],v=this.y[k],pred=full[k],alt=other[k];
          benefit+=(v-alt)**2-(v-pred)**2;
          distance+=(pred-alt)**2;
          if(!target)continue;
          // Partials distinctive to this key deserve more weight than
          // shared peaks already explained by a lower key.
          const w=target**.65/(1+alt/(target*gain+.001));
          unique+=w;
          support+=w*Math.min(2,Math.max(0,v-alt)/(target*gain+.001));
          coverage+=w*Math.min(1,Math.max(0,v-alt)/(.1*target+.003));
          const share=Math.min(1,alt/(pred+.005));
          overlap+=share*target*target;
          independent+=target*Math.max(0,v-alt);
          observed+=v*target;
          weight+=target*target;
        }
        distinct.push(support/(unique+.001),coverage/(unique+.001));
        f.push(benefit,benefit/(distance+.002),Math.sqrt(distance),
          overlap/(weight+.001),independent/(gain*weight+.01),observed/(weight+.001));
      }
      return f.concat(distinct);
    });
    return {features,energy,loss};
  }
  support(f){
    const [bias,w,out,intercept]=this.model.support;
    let score=intercept;
    for(let i=0;i<bias.length;i++){
      let v=bias[i];
      for(let j=0;j<f.length;j++)v+=w[i*f.length+j]*f[j];
      score+=out[i]*Math.max(0,v);
    }
    return score;
  }
}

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

// Does a proposed pitch have its own attack? Use the same feature extraction
// for training, replay and the AudioWorklet. A note can explain shared energy
// without explaining how it rose. Measure both, before accepting the note.
class PianoHammer{
  constructor(model,residual){
    this.model=model;
    this.slowModes=new Set();
    this.reference=residual.reference;
    this.banks=model.banks.map((bank,i)=>({
      short:bank.map(modes=>this.column(modes)),
      fine:residual.banks[i].columns
    }));
    this.fine=new Float32Array(1600);
    this.raw=new Float32Array(1600);
    this.short=new Float32Array(2400);
    this.prior=new Float32Array(800);
    this.mix=new Float32Array(2400);
  }
  column(modes){
    const c=new Float32Array(2400),active=new Set();
    for(const [bin,...values] of modes){
      const center=bin*this.reference/440;
      for(let i=Math.floor(center);i<=Math.ceil(center);i++){
        if(i<2||i>=799)continue;
        for(let j=0;j<3;j++){
          const k=i+800*j;
          c[k]+=values[j]*(1-Math.abs(i-center));
          active.add(k);
        }
      }
    }
    const bins=Array.from(active);
    let norm=0;
    for(const k of bins)norm+=c[k]*c[k];
    const scale=1/(Math.sqrt(norm)||1);
    for(const k of bins)c[k]*=scale;
    return {bins,c};
  }
  observe(before,early,middle,end,fine){
    const y=this.short;
    let norm=0,power=0,tail=0;
    // Compare power growth with a frame ending just before the attack.
    // Keep some pre-existing energy, so an actual repeated key can still win.
    for(let b=2;b<800;b++){
      const p=before[b];
      this.prior[b]=p**.6;
      tail+=this.prior[b]**2;
      for(let j=0;j<2400;j+=800){
        const a=j===0?early[b]:j===800?middle[b]:end[b];
        const v=a*a;
        y[b+j]=Math.max(.04*v,v-.85*p*p)**.3;
        norm+=y[b+j]**2;
      }
    }
    for(let b=4;b<1600;b++){
      this.fine[b]=fine[b]**.6;
      power+=this.fine[b]**2;
    }
    this.ready=norm>1e-9&&power>1e-9;
    if(!this.ready)return;
    this.ringing=Math.min(2,Math.sqrt(tail/norm));
    const shortScale=1/Math.sqrt(norm),fineScale=1/Math.sqrt(power);
    for(let i=0;i<800;i++)this.prior[i]*=shortScale;
    for(let i=0;i<2400;i++)y[i]*=shortScale;
    for(let i=0;i<1600;i++)this.fine[i]*=fineScale;
  }
  capture(detector,clean){
    // The current FFT is reusable when no held notes were subtracted.
    const {tick,recovery}=detector;
    if(!clean)recovery.spectrum(0,this.raw);
    this.observe(detector.frame(tick-15).mag,detector.frame(tick-8).mag,
      detector.frame(tick-4).mag,detector.mag,clean?recovery.attack:this.raw);
  }
  // Non-negative least squares for the whole proposed set and, separately,
  // each alternative where one hammer did not strike.
  fit(table,keys,y){
    const n=keys.length,cols=keys.map(k=>table[k-21]);
    const dot=new Float64Array(n),gram=new Float64Array(n*n);
    for(let i=0;i<n;i++){
      const {bins,c}=cols[i];
      for(const b of bins){
        dot[i]+=y[b]*c[b];
        for(let j=0;j<i;j++)gram[i*n+j]+=c[b]*cols[j].c[b];
      }
      for(let j=0;j<i;j++)gram[j*n+i]=gram[i*n+j];
    }
    const solve=omit=>{
      const g=new Float64Array(n);
      for(let pass=0;pass<9;pass++)for(let i=0;i<n;i++){
        if(i===omit)continue;
        let v=dot[i]-.008;
        for(let j=0;j<n;j++)v-=gram[i*n+j]*g[j];
        g[i]=Math.max(0,v);
      }
      let quality=0;
      for(let i=0;i<n;i++)quality+=g[i]*(dot[i]+.008);
      return {g,quality};
    };
    return {cols,gram,dot,solve,...solve(-1)};
  }
  evidence(fit,i,y,out){
    const {gram,dot,g,cols,quality}=fit,n=cols.length;
    const alt=fit.solve(i),diff=quality-alt.quality,m=this.mix;
    m.fill(0);
    let overlap=0;
    for(let j=0;j<n;j++)if(j!==i){
      const {bins,c}=cols[j];
      overlap=Math.max(overlap,gram[i*n+j]);
      for(const b of bins)m[b]+=alt.g[j]*c[b];
    }
    out.push(dot[i],g[i],diff,diff/(.003+g[i]**2),overlap);
    const {bins,c}=cols[i],short=y===this.short;
    // For each part of the attack count the peaks left unexplained when
    // the other keys are free to change strength. A single shared partial
    // offers much less evidence than several independently rising modes.
    for(let j=0;j<(short?3:1);j++){
      let mass=0,raw=0,res=0,own=0,coverage=0,missing=0,prior=0,peaks=0,distinct=0,max=0;
      for(const b of bins){
        if(short&&Math.floor(b/800)!==j)continue;
        const t=c[b],s=t*t,v=y[b],r=Math.max(0,v-m[b]),gain=g[i];
        mass+=s;raw+=t*v;res+=t*r;
        own+=s*r/(v+.002);
        coverage+=Math.min(s,r*t/(gain+.04));
        missing+=t*Math.max(0,gain*t-v);
        if(short)prior+=t*this.prior[b%800];
        if(t>=c[b-1]&&t>c[b+1]&&v>.75*Math.max(y[b-1],y[b+1]||0)){
          peaks+=s;
          if(r>.01&&r>.22*v){distinct++;max=Math.max(max,r*t)}
        }
      }
      const w=mass+.002;
      out.push(mass,raw/w,res/w,own/w,coverage/w,missing/w,peaks/w,distinct/10,max/(res+.002));
      if(short)out.push(prior/w);
    }
  }
  features(keys){
    if(!this.ready)return null;
    const models=this.banks.map(bank=>{
      const a=this.fit(bank.short,keys,this.short),b=this.fit(bank.fine,keys,this.fine);
      return {a,b,score:a.quality+b.quality};
    });
    const index=+(models[1].score>models[0].score);
    const {a,b}=models[index],alt=models[1-index];
    this.fitQuality={attack:a.quality,fine:b.quality};
    this.slowModes.clear();
    const strongest=(note,deltas)=>{
      let amp=0;
      for(let i=0;i<keys.length;i++)if(deltas.includes(note-keys[i]))amp=Math.max(amp,b.g[i]);
      return amp;
    };
    return keys.map((note,i)=>{
      const f=[(note-21)/88,index,this.ringing,a.quality,b.quality,alt.score,alt.a.g[i],alt.b.g[i],
        strongest(note,[12]),strongest(note,[-12]),strongest(note,[19,24,28,31,34,36]),
        strongest(note,[-19,-24,-28,-31]),strongest(note,[1,-1,2,-2])];
      this.evidence(a,i,this.short,f);
      this.evidence(b,i,this.fine,f);
      // Direct evidence for the first four partials. Use the fine residual
      // left by the last counterfactual fit, including weak fundamentals.
      const freq=8192*this.reference*2**((note-69)/12)/44100;
      for(let h=1;h<=4;h++){
        const k=Math.round(h*freq);
        if(k>=1598){f.push(0,0,0,0);continue}
        const y=this.fine,v=Math.max(y[k-1],y[k],y[k+1]);
        f.push(v,Math.max(0,y[k]-this.mix[k]),b.cols[i].c[k],
          (v-Math.max(y[k-2],y[k+2]))/(.04+v+Math.max(y[k-2],y[k+2])));
      }
      // Follow this instrument's measured peaks, including stretched
      // upper partials. Compare the onset shape and count contributions
      // above the local floor outside the loudest overlapping mode.
      let clear=0,partials=0,early=0,late=0,shared=0;
      for(const k of b.cols[i].peaks){
        if(k>=1597)continue;
        const p=Math.round(k/2),v=this.fine[k],r=Math.max(0,v-this.mix[k]);
        const floor=Math.max(this.fine[k-3],this.fine[k+3]);
        const strength=Math.max(0,Math.min(v-floor,r))/(.02+v);
        const onset=this.short[p],body=this.short[p+800],end=this.short[p+1600];
        const rise=Math.max(0,Math.max(onset,body)-this.prior[p]);
        const w=strength*rise/(.01+onset+body+end);
        clear+=strength;
        if(strength>.25)partials++;
        early+=w;
        late+=strength*end/(.01+onset+body+end);
        shared+=Math.min(v,this.mix[k]);
      }
      f.push(clear,partials,early,late,shared);
      // A loud, slowly emerging octave that consists almost entirely of
      // one narrow peak can fool the strength fit. Require corroborating
      // partials before assigning it a second hammer.
      const fundamental=Math.round(freq/2);
      const start=this.short[fundamental],end=this.short[1600+fundamental];
      if(strongest(note,[12])>.55&&b.cols[i].c[Math.round(freq)]>.35&&
          end>.12&&start<.52*end&&partials<=2)this.slowModes.add(note);
      return f;
    });
  }
  select(notes,scores,releases){
    const best=Math.max(...scores);
    // If every fit is weak the attack is ambiguous. Keep the tracker
    // result. In crowded clusters demand stronger evidence for deletion.
    if(!(best>0))return notes;
    return notes.filter((n,i)=>{
      if(scores[i]===best||releases.some(r=>r.note===n))return true;
      // Some genuine upper notes grow slowly too. Strong evidence for
      // a separate impact takes precedence over the narrow-mode check.
      if(this.slowModes.has(n)&&scores[i]<2)return false;
      const harmonic=notes.some(k=>[12,19,24,28,31].includes(Math.abs(k-n)));
      return scores[i]>(harmonic||notes.length===2?-2.75:-4);
    });
  }
  logit(f){
    const [bias,w,out,offset]=this.model.classifier;
    let score=offset;
    for(let i=0;i<bias.length;i++){
      let v=bias[i];
      for(let j=0;j<f.length;j++)v+=w[i*f.length+j]*f[j];
      score+=Math.max(0,v)*out[i];
    }
    return score;
  }
}

// A pair is a single four-way decision. State bits mean that a new hammer
// struck the lower (1) or upper (2) key. Other notes may be present in all
// four states. 
class PianoOctave{
  constructor(hammer,weights){
    this.hammer=hammer;
    this.weights=weights;
    this.reference=hammer.reference;
  }
  // Fit four reconstructions with the same other keys. Re-optimize their
  // strengths each time. The order always ends with the octave pair.
  comparison(table,keys,y){
    const h=this.hammer,n=keys.length,i=n-2,j=n-1;
    const both=h.fit(table,keys,y);
    const neither=h.fit(table,keys.slice(0,i),y);
    const low=both.solve(j),high=both.solve(i);
    const base=neither.quality,ql=low.quality,qh=high.quality,qb=both.quality;
    const f=[base,ql-base,qh-base,qb-base,qb-qh,qb-ql,ql-qh,
      low.g[i],high.g[j],both.g[i],both.g[j],both.gram[i*n+j]];
    return {both,neither,f};
  }
  features(low,rest,frames){
    const h=this.hammer;
    if(!h.ready)return;
    const keys=[...rest,low,low+12],i=rest.length,j=i+1;
    const models=h.banks.map(bank=>{
      const a=this.comparison(bank.short,keys,h.short),b=this.comparison(bank.fine,keys,h.fine);
      return {a,b,score:a.both.quality+b.both.quality};
    });
    const index=+(models[1].score>models[0].score);
    const {a,b}=models[index],alt=models[1-index];
    const f=[(low-21)/76,rest.length,index,h.ringing,...a.f,...b.f,...alt.a.f,...alt.b.f];
    // Reuse the hammer verifier’s leave-one-out evidence for each member, including a
    // member absent from the initial transcription. No candidate flag or
    // teacher label enters the model.
    for(const n of [i,j]){
      const evidence=[];
      h.evidence(a.both,n,h.short,evidence);
      h.evidence(b.both,n,h.fine,evidence);
      f.push(...evidence);
    }
    this.widthA=f.length;
    // Measure both odd and even partials after subtracting other notes.
    // Pick the local center from the measured instrument templates, then
    // refine it with the observed peak to follow tuning and string stretch.
    const mix=h.mix;
    mix.fill(0);
    for(let r=0;r<i;r++){
      const {bins,c}=b.both.cols[r];
      for(const k of bins)mix[k]+=c[k]*b.neither.g[r];
    }
    const fundamental=this.reference*8192/44100*2**((low-69)/12);
    const lower=b.both.cols[i].c,upper=b.both.cols[j].c;
    const series=Array.from({length:5},()=>[0,0,0,0]);
    const phases=Array.from({length:3},()=>[0,0,0,0,0]);
    let odd=0,even=0,unique=0,total=0;
    for(let p=1;p<=12;p++){
      const ideal=p*fundamental;
      if(ideal>1596)break;
      let k=Math.round(ideal),best=-1;
      const radius=Math.min(.38*fundamental,2+.021*ideal);
      for(let m=Math.max(4,Math.ceil(ideal-radius));m<=Math.min(1596,ideal+radius);m++){
        const fit=lower[m]+(p%2?0:upper[m]);
        const score=(.016+fit)*(.015+h.fine[m])/(1+.08*Math.abs(m-ideal));
        if(score>best){best=score;k=m}
      }
      const res=Math.max(0,h.fine[k]-mix[k]);
      const group=p%2?0:p===2?1:2;
      if(group)even+=res;else odd+=res;
      unique+=res*upper[k]/(.02+upper[k]+lower[k]);
      total+=res;
      if(p<=6)f.push(res,lower[k],upper[k],res-lower[k]*b.f[7],res-upper[k]*b.f[8]);
      this.phase(frames,k,group,res,phases[group],series);
    }
    while(f.length<this.widthA+30)f.push(0);
    f.push(odd,even,(even-odd)/(.04+total),unique/(.04+total));
    for(const [weight,drift,spread,jump,change] of phases){
      const d=weight+.005;
      f.push(weight,drift/d,spread/d,jump/d,change/d);
    }
    this.widthB=f.length;
    // Ordered five-frame trajectories plus successive changes give the
    // temporal head a 93 ms receptive field, ending on the same frame.
    const normal=series.flat().reduce((a,b)=>a+b,0)+1e-10;
    let prev;
    for(const row of series){
      const values=row.map(x=>x/normal);
      f.push(...values);
      if(prev)f.push(...values.map((v,k)=>v-prev[k]));
      prev=values;
    }
    return f;
  }
  phase(frames,k,group,res,stats,series){
    const bin=Math.round(k/2);
    // A 1024-sample hop advances phase by pi/2 times the fractional
    // 4096-bin frequency. Conjugate products cancel the unknown start phase.
    const angle=k*Math.PI/4,c=Math.cos(angle),s=Math.sin(angle);
    let lastRe=0,lastIm=0,lastMag=0,previous;
    for(let j=0;j<5;j++){
      const frame=frames[j],r=frame.re[bin],im=frame.im[bin],amp=Math.sqrt(r*r+im*im);
      {
        series[j][group]+=amp;
        series[j][3]+=amp*res;
      }
      if(j&&lastMag*amp>0){
        const real=r*lastRe+im*lastIm,imag=im*lastRe-r*lastIm;
        const drift=Math.atan2(imag*c-real*s,real*c+imag*s)/Math.PI;
        const balance=2*Math.min(lastMag,amp)/(lastMag+amp);
        const w=res*balance;
        stats[0]+=w;stats[1]+=w*drift;stats[2]+=w*Math.abs(drift);
        if(previous!==undefined)stats[3]+=w*Math.abs(drift-previous);
        stats[4]+=w*(1-balance);
        previous=drift;
      }
      lastRe=r;lastIm=im;lastMag=amp;
    }
  }
  logits(f){
    const {bias,w,out,offset}=this.weights;
    const score=offset.slice();
    for(let i=0;i<bias.length;i++){
      let x=bias[i];
      for(let j=0;j<f.length;j++)x+=w[i*f.length+j]*f[j];
      if(x>0)for(let j=0;j<4;j++)score[j]+=x*out[i*4+j];
    }
    return score;
  }
}

// Conditional upper-octave verification. The original hammer proposal must
// already contain both notes. Each mode returns log odds for keeping the
// upper key. No onset or additional key can be proposed by this stage.
class PianoOctaveVerifier{
  constructor(model){
    this.model=model;
    this.hidden=new Float64Array(64);
  }
  contrast(f){
    const [w,b,v,o,u,c]=this.model.projection,h=this.hidden;
    for(let i=0;i<h.length;i++){
      let a=b[i];
      for(let j=0;j<f.length;j++)a+=w[i*f.length+j]*f[j];
      h[i]=Math.max(0,a);
    }
    let value=c[0];
    for(let i=0;i<u.length;i++){
      let a=o[i];
      for(let j=0;j<h.length;j++)a+=v[i*h.length+j]*h[j];
      value+=Math.tanh(a)*u[i];
    }
    return value;
  }
  acoustic(f){
    // Conditional Student t likelihoods for a lower key alone and for
    // two hammers, split by root and the presence of other chord tones.
    const scale=.05+f[23];
    const x=[f[150]/scale,f[155]/scale,f[160]/scale,f[165]/scale,f[170]/scale,
      f[175]/scale,f[26]/scale,f[13]/(.05+f[11]),f[3],f[108],f[118],f[128],f[143],f[183]];
    const offset=4*Math.round(f[0]*76)+(f[1]>0?2:0);
    const density=params=>{
      // Packed log determinant, mean and lower triangular whitening matrix.
      let pos=1+x.length,dist=0;
      for(let i=0;i<x.length;i++){
        let dot=0;
        for(let j=0;j<=i;j++)dot+=params[pos++]*(x[j]-params[1+j]);
        dist+=dot*dot;
      }
      return -params[0]-.5*(6+x.length)*Math.log1p(dist/6);
    };
    const d=this.model.densities;
    return density(d[offset+1])-density(d[offset]);
  }
  score(f){
    const a=this.contrast(f),b=this.acoustic(f);
    const inputs=[a,b,Math.min(a,b),Math.max(a,b),f[1],f[3],f[9],f[20],
      f[21],f[23],f[25],f[26],f[27],f[108],f[118],f[128],f[143],f[148],f[182],f[183],f[184]];
    const w=this.model.gate;
    let result=w[0];
    for(let i=0;i<inputs.length;i++)result+=inputs[i]*w[i+1];
    return result;
  }
}

// A single tracker and a single set of fits. The first 199 values of
// the 235-vector are the exact input to the four-way model.
class PianoOctaveHybrid{
  constructor(extractor,model){
    const Verifier=PianoOctaveVerifier;
    this.extractor=extractor;
    this.verifier=new Verifier(model.combined);
    this.weights=model.hybrid;
  }
  evidence(f,known){
    const [none,lower,upper,both]=this.extractor.logits(f.slice(0,199));
    const margin=both-Math.max(none,lower,upper);
    const c=this.verifier.score(f);
    // Short and fine improvements when both keys are fitted versus
    // re-fitting the chord with the lower key alone. Include both banks.
    const a=f[9]+f[21],b=f[33]+f[45];
    const support=f[26]/(.05+f[23]);
    return [margin,c,lower-Math.max(none,upper,both),both-lower,
      Math.min(c,margin),Math.max(c,margin),+known,f[0],f[1],f[2],f[3],
      a,b,Math.min(a,b),f[9],f[21],f[20],f[23],f[25],f[26],support,
      f[13]/(.05+f[11]),f[108],f[118],f[128],f[143],f[148],
      f[182],f[183],f[184],f[188],f[193],f[198]];
  }
  score(x,present){
    const w=present?this.weights.keep:this.weights.add;
    let value=w[0];
    for(let i=0;i<x.length;i++)value+=w[i+1]*x[i];
    return value;
  }
  choose(notes,known,frames,protect,held){
    const hasPair=notes.some(k=>notes.includes(k+12));
    const limits=this.weights.limits;
    let best=null;
    for(const low of notes){
      const high=low+12,heard=notes.includes(high);
      if(high>108||protect.includes(high)||held.includes(high))continue;
      // Existing pairs get first priority. Never replace a rejected upper
      // key with a different addition or grow a chain of octaves.
      if(!heard&&(hasPair||notes.length>=5))continue;
      const f=this.extractor.features(low,notes.filter(n=>n!==low&&n!==high),frames);
      if(!f)continue;
      const x=this.evidence(f,known.includes(high));
      const [margin,c]=x,value=this.score(x,heard);
      if(!Number.isFinite(value))continue;
      if(heard){
        // C is the baseline verifier. Resolve a disagreement with B only
        // when the learned score supports changing C's decision.
        // In a chord B can also resolve a weak upper whose removal costs
        // very little in both reconstructions. Use B's original tolerances.
        const weak=f[1]>0&&f[9]<=.015&&f[21]<=.015&&x[2]>.45;
        const drop=c<-.5 ? !(margin>0&&value>limits.rescue) :
          x[2]>0&&value<(weak?0:limits.reject);
        if(drop&&(!best||value<best.confidence))
          best={keys:notes.filter(k=>k!==high),low,state:1,confidence:value};
      }else{
        // A still-ringing key can imitate the missing hammer. Require B's
        // full solo restoration margin while other strings remain active.
        const minMargin=held.length?Math.max(2.65,limits.margin):limits.margin;
        if(margin>minMargin&&c>=-.5&&value>limits.add&&(!best||value>best.confidence))
          best={keys:notes.concat(high).sort((a,b)=>a-b),low,state:3,confidence:value};
      }
    }
    return best;
  }
}

// A single lower string can support several real upper strikes at once.
// Index j represents the nearest piano key to partial j+2 of the root.
const familyOffsets=Array.from({length:11},(_,i)=>Math.round(12*Math.log2(i+2)));
const familyCache=new WeakMap();
function familyLayers(model){
  if(familyCache.has(model))return familyCache.get(model);
  // AudioWorkletGlobalScope need not provide atob. Decode the immutable
  // int8 matrices once per model. Transpose for sparse ReLU activations.
  const lookup=new Int16Array(128).fill(-1);
  Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/').forEach((k,i)=>lookup[k.charCodeAt(0)]=i);
  const widths=[128,96,64,1056,768,256];
  const result=model.layers.map(({data,bias,scale},index)=>{
    const w=widths[index],n=bias.length,m=new Float32Array(w*n);
    let used=0,bits=0,buffer=0;
    for(let i=0;i<data.length&&data[i]!=='=';i++){
      const d=lookup[data.charCodeAt(i)];
      if(!(d>=0))throw Error('Bad harmonic weight data');
      buffer=(buffer<<6)|d;bits+=6;
      if(bits>=8){
        bits-=8;
        const out=Math.floor(used/w);
        m[used%w*n+out]=(((buffer>>>bits)&255)<<24>>24)*scale[out];
        used++;
      }
    }
    if(used!==m.length)throw Error('Truncated harmonic weights');
    return {m,w,n,bias:Float32Array.from(bias)};
  });
  familyCache.set(model,result);
  return result;
}
function familyLayer(layer,x,y,x0=0,y0=0,relu=true){
  const {w,n,m,bias}=layer;
  y.set(bias,y0);
  for(let i=0;i<w;i++){
    const v=x[i+x0];
    if(v===0)continue;
    for(let j=0,k=i*n;j<n;j++)y[y0+j]+=v*m[k+j];
  }
  if(relu)for(let j=y0;j<y0+n;j++)if(y[j]<0)y[j]=0;
}
class PianoHarmonics{
  constructor(hammer,weights,prior){
    this.prior=prior;
    this.hammer=hammer;
    this.weights=weights;
    this.input=new Float32Array(11*128);
    if(weights){
      this.layers=familyLayers(weights);
      this.x=new Float32Array(128);
      this.local=new Float32Array(1056);
      this.hidden=new Float32Array(64);
      this.joint=new Float32Array(768);
      this.final=new Float32Array(256);
      this.out=new Float32Array(11);
    }
  }
  predict(features){
    const {x,local,hidden,joint,final,out,layers}=this;
    const {mean,scale}=this.weights;
    local.fill(0);
    let active=0;
    for(let i=0;i<11&&features[128*i]>0;i++){
      for(let k=0;k<128;k++)x[k]=Math.max(-6,Math.min(6,(features[i*128+k]-mean[k])*scale[k]));
      familyLayer(layers[0],x,local,0,i*96);
      active++;
    }
    familyLayer(layers[3],local,joint);
    familyLayer(layers[4],joint,final);
    familyLayer(layers[5],final,out,0,0,false);
    for(let i=0;i<active;i++){
      familyLayer(layers[1],local,hidden,i*96);
      let v=layers[2].bias[0];
      for(let k=0;k<64;k++)v+=hidden[k]*layers[2].m[k];
      out[i]+=v;
    }
    out.fill(-Infinity,active);
    return out;
  }
  choose(notes,known,frames,protect,held){
    // The octave fit supplies a starting set. No audio is analyzed twice, and no
    // tentative key is committed to the tracker until the final decision.
    const prior=this.prior?.choose(notes,known,frames,protect,held);
    const initial=prior?.keys||notes;
    const evidence=new Map();
    for(const low of initial){
      if(low>96)continue;
      const context=initial.filter(k=>k!==low&&!familyOffsets.includes(k-low));
      if(context.length>3)continue;
      const f=this.features(low,context,frames);
      if(!f)continue;
      const z=this.predict(f);
      for(let i=0;i<11;i++){
        const high=low+familyOffsets[i],score=z[i];
        if(!Number.isFinite(score)||protect.includes(high)||held.includes(high))continue;
        // A pitch can belong to several overlapping families. Preserve it
        // if any of the lower voices provides strong independent support.
        if(!evidence.has(high)||score>evidence.get(high).score)
          evidence.set(high,{low,high,partial:i+2,score});
      }
    }
    const keys=[],edits=[];
    for(const note of initial){
      const e=evidence.get(note);
      if(e&&e.score< -1&&keys.includes(e.low))edits.push(e);
      else keys.push(note);
    }
    // Require substantially stronger evidence to invent a missed attack.
    // Do not construct chains of proposed notes or exceed five keys.
    if(!edits.length&&keys.length<5&&!prior){
      let best;
      for(const e of evidence.values()){
        if(keys.includes(e.high)||e.score<=(held.length?5:4))continue;
        if(!best||e.score>best.score)best=e;
      }
      if(best){edits.push(best);keys.push(best.high);keys.sort((a,b)=>a-b)}
    }
    if(keys.join()===notes.join())return null;
    if(prior){
      const high=prior.low+12;
      if(keys.includes(high)!==notes.includes(high))
        edits.unshift({low:prior.low,high,partial:2,prior:true});
    }
    return {keys,edits};
  }
  // Estimate drift across the five complex spectra. The expected advance
  // between frames, separated by 1024 samples, is pi/4 per fine FFT bin.
  phase(frames,k){
    const b=Math.min(799,Math.round(k/2)),a=k*Math.PI/4,co=Math.cos(a),si=Math.sin(a);
    let x=0,y=0,w=0,first=0,last=0;
    for(let j=0;j<5;j++){
      const u=frames[j].re[b],v=frames[j].im[b],p=u*u+v*v;
      if(j<=1)first+=p;
      if(j>=3)last+=p;
      if(!j)continue;
      const r=frames[j-1].re[b],s=frames[j-1].im[b];
      const re=r*u+s*v,im=r*v-s*u;
      x+=co*re+si*im;y+=co*im-si*re;w+=Math.sqrt(p*(r*r+s*s));
    }
    return [x/(w+1e-20),y/(w+1e-20),(last-first)/(last+first+1e-20)];
  }
  // Refit the other keys and the lower string, then measure what is left
  // at each candidate's own partials. No proposed upper labels enter here.
  features(low,context,frames){
    const h=this.hammer;
    if(!h.ready)return;
    const keys=[...context,low],i=context.length,j=i+1;
    const banks=h.banks.map(t=>{
      const a=h.fit(t.short,keys,h.short),b=h.fit(t.fine,keys,h.fine);
      return {a,b,t,quality:a.quality+b.quality};
    });
    const bank=+(banks[1].quality>banks[0].quality);
    const {a,b,t}=banks[bank],other=banks[1-bank];
    const row=this.input;
    row.fill(0);
    for(let m=0;m<11;m++){
      const high=low+familyOffsets[m];
      if(high>108)break;
      const chord=[...keys,high];
      const s=h.fit(t.short,chord,h.short),f=h.fit(t.fine,chord,h.fine);
      const alt=h.fit(other.t.fine,chord,h.fine);
      const v=[(low-20)/88,(high-20)/88,(m+2)/12,i,bank,h.ringing,
        a.quality,b.quality,a.g[i],b.g[i],s.g[i],f.g[i],
        other.b.quality,alt.quality-other.b.quality,alt.g[j],
        s.gram[i*chord.length+j],f.gram[i*chord.length+j],
        s.g[j]/(.05+a.g[i]),f.g[j]/(.05+b.g[i])];
      h.evidence(s,j,h.short,v);
      h.evidence(f,j,h.fine,v); // leaves the best fit without high in h.mix
      const fundamental=8192*h.reference/44100*2**((high-69)/12);
      const lower=b.cols[i].c,upper=f.cols[j].c;
      for(let n=1;n<=6;n++){
        const target=n*fundamental;
        if(target>1596)break;
        const radius=Math.min(.39*fundamental,2+.018*target);
        let k=Math.round(target),best=-1;
        for(let u=Math.max(4,Math.ceil(target-radius));u<=Math.min(1596,target+radius);u++){
          const p=(.02+upper[u]+lower[u])*(.02+h.fine[u])/(1+.08*Math.abs(u-target));
          if(p>best){best=p;k=u}
        }
        const observed=h.fine[k],res=observed-h.mix[k],q=Math.round(k/2);
        v.push(observed,lower[k],upper[k],res,res/(observed+.02),
          h.prior[q],(k-target)/radius,...this.phase(frames,k));
      }
      row.set(v,128*m);
    }
    return row;
  }
}

const memoryWeights=new WeakMap();
function memoryLayers(model){
  if(!memoryWeights.has(model))memoryWeights.set(model,model.layers.map(([q,scale,bias])=>{
    const n=bias.length;
    return {w:Float32Array.from(q,(v,i)=>v*scale[i%n]),bias:Float32Array.from(bias)};
  }));
  return memoryWeights.get(model);
}
// A causal harmonic oscillator bank. All time constants are in 512-sample
// hops at the tracker's 44.1 kHz analysis rate. Phase and envelope estimates
// are saved BEFORE a new hammer can change them.
class StringMemory{
  constructor(d,model){
    this.model=model;
    this.pending=[];
    const bins=()=>new Float32Array(800),notes=()=>new Float32Array(88);
    this.states=Array.from({length:32},()=>({
      cross:bins(),quad:bins(),power:bins(),envelope:bins(),tail:notes(),flux:0
    }));
    this.frames=Array.from({length:4},()=>({
      delta:bins(),growth:bins(),phase:bins(),raw:bins(),
      fits:d.fits.slice(0,2).map(t=>({dot:notes(),gain:notes(),matrix:t.matrix}))
    }));
    this.tones=d.keys.map(k=>k.bins);
    this.tables=d.fits.slice(0,2).map(t=>t.templates.map(list=>{
      const a=[];
      for(const [b,w] of list){
        const x=b*d.reference/440,i=Math.floor(x);
        if(i<799)a.push(i,w*(1-x+i),w*(x-i));
      }
      return Float32Array.from(a);
    }));
    this.decay=bins();
    // Fallback for quiet bins. Where available, use the per-string
    // amplitude decay learned from the isolated Yamaha notes.
    this.decay.fill(.971);
    const weight=bins();
    for(const key of d.guide.model.keys)for(const [freq,g,rate] of key[0]){
      const bin=Math.round(freq*d.reference/440*4096/44100);
      for(let b=Math.max(2,bin-1);b<=Math.min(799,bin+1);b++)if(g>weight[b]){
        this.decay[b]=Math.exp(-Math.max(.35,Math.min(16,rate))*d.hop);
        weight[b]=g;
      }
    }
    this.order=Array.from({length:88},(_,i)=>i);
    this.rank=notes();
    if(model){
      this.layers=memoryLayers(model);
      this.hidden=[128,96,48,1].map(n=>new Float32Array(n));
    }
  }
  update(d){
    const t=d.tick,now=d.frame(t),old=d.frame(t-1),pre=d.frame(t-2);
    const s=this.states[t&31],p=this.states[(t-1)&31];
    let flux=0;
    for(let b=2;b<800;b++){
      const x=now.re[b],y=now.im[b],u=old.re[b],v=old.im[b];
      s.cross[b]=.77*p.cross[b]+x*u+y*v;
      s.quad[b]=.77*p.quad[b]+y*u-x*v;
      s.power[b]=.77*p.power[b]+(x*x+y*y+u*u+v*v)*.5;
      s.envelope[b]=Math.max(now.mag[b],p.envelope[b]*this.decay[b]);
      const rise=now.mag[b]-pre.mag[b];
      if(rise>0)flux+=rise*rise*(b<24?.5:b<100?1:3);
    }
    for(let i=0;i<88;i++)s.tail[i]=Math.max(now.level[i],p.tail[i]*.978);
    s.flux=Math.sqrt(flux);
  }
  flux(t){return this.states[t&31].flux}
  score(row){
    const {mean,scale}=this.model;
    const input=this.hidden[0];
    for(let i=0;i<128;i++)input[i]=Math.max(-6,Math.min(6,(row[i]-mean[i])*scale[i]));
    for(let j=0;j<3;j++){
      const {w,bias}=this.layers[j],x=this.hidden[j],y=this.hidden[j+1];
      y.set(bias);
      for(let i=0;i<x.length;i++){
        if(!x[i])continue;
        for(let a=0,b=i*y.length;a<y.length;a++)y[a]+=x[i]*w[b+a];
      }
      if(j<2)for(let i=0;i<y.length;i++)if(y[i]<0)y[i]=0;
    }
    return this.hidden[3][0];
  }
  decide(d,q,original){
    const gap=q.start-d.lastStrike;
    if(d.lastStrike<0||gap<.077||gap>1.25||q.repeat||d.flushing)return original;
    const view=this.analyze(d,q);
    if(!view||view.level<d.threshold*.40||view.tick-11<d.tick-31)return original;
    const base=original||[],scores=new Map();
    for(const {note,v} of view.rows)scores.set(note,this.score(v));
    const strong=[...scores.keys()].filter(n=>scores.get(n)>2.0&&q.start-d.keys[n-21].last>=.085)
      .sort((a,b)=>scores.get(b)-scores.get(a));
    let notes=base.slice();
    if(!notes.length){
      if(!strong.length||scores.get(strong[0])<2.65||gap>.72||view.prior<.0004||
          (q.pulse&&view.level<.46*view.prior)||d.queue[0]?.start-q.start<.082)return original;
      notes=strong.filter((n,i)=>!i||scores.get(n)>3.3).slice(0,5);
      d.fast=true;
    }else if(view.prior>.0004){
      // When several keys were proposed over a ringing string, require
      // independent evidence for a weak partial above a clear new hammer.
      // This rule only covers fast, overlapping events. Never apply it to
      // an isolated octave or to a pitch the guide heard as a retrigger.
      const low=q.guide?.note;
      if(base.length>1&&base.includes(low)&&scores.get(low)>1&&gap<.4&&
          view.prior>.1*view.level&&!d.queue.length)
        notes=notes.filter(n=>![12,19,24,28,31,34,36,38,40,42,43].includes(n-low)||
          scores.get(n)>-.5||d.active.has(n));
      if(strong.length)notes=notes.filter(n=>!(scores.get(n)<-1.8));
      for(const n of strong)if(!notes.includes(n)&&scores.get(n)>3.3&&notes.length<5)notes.push(n);
    }
    notes.sort((a,b)=>a-b);
    const onset=view.tick*d.hop-.054;
    if(gap<.33&&onset<q.start&&onset-d.lastStrike>.084&&
        notes.some(n=>scores.get(n)>1.4)&&notes.every(n=>onset-d.keys[n-21].last>=.085))
      q.start=onset;
    if(!notes.length||notes.join()===base.join())return original;
    q.memory={added:notes.filter(n=>!base.includes(n)),removed:base.filter(n=>!notes.includes(n))};
    return notes;
  }
  // The normal onset gate can miss a soft attack within a ringing chord.
  // Queue an extra hypothesis only for a distinct, separated local rise.
  pulse(d){
    // Keep pulses outside the main queue until their complete window is
    // ready. An unconfirmed pulse must never interrupt a chord forecast.
    if(this.pending.length&&d.tick-this.pending[0].anchor>=12){
      const q=this.pending.shift();
      if(q.start-d.lastStrike>=.09&&!d.queue.some(a=>Math.abs(a.start-q.start)<.09)){
        d.queue.push(q);
        d.queue.sort((a,b)=>a.start-b.start);
      }
    }
    const p=d.tick-2,t=p*d.hop-.054,peak=this.flux(p);
    if(d.lastStrike<0||t-d.lastStrike<.08||t-d.lastStrike>1.2||d.flushing||
       peak<Math.max(d.threshold*.28,d.frame(p).rms*.031)||
       peak<=this.flux(p-1)||peak<this.flux(p+1)||peak<this.flux(p+2)||
       peak<this.flux(p-4)*1.45||d.queue.some(q=>Math.abs(q.start-t)<.071))return;
    const anchor=p-2;
    this.pending.push({begin:anchor,anchor,start:t,peak:d.frame(p).rms,
      local:true,pulse:true,before:d.frame(p-5).mag.slice()});
  }
  // Project a pre-attack complex spectrum to four attack frames. Incoherent
  // decay is handled by an amplitude floor instead of phase subtraction.
  project(d,p){
    const t=p-4,prior=d.frame(t),s=this.states[t&31],frames=this.frames;
    let priorEnergy=0;
    for(let b=2;b<800;b++){
      const r=s.cross[b],u=s.quad[b],norm=Math.sqrt(r*r+u*u)+1e-15;
      const co=r/norm,si=u/norm,co2=co*co-si*si,si2=2*co*si;
      const agreement=Math.min(1,norm/(s.power[b]+1e-12));
      const a=prior.mag[b],floor=Math.min(s.envelope[b],a*1.5);
      priorEnergy+=a*a;
      const decay=this.decay[b],decay2=decay*decay;
      const cx=co2*decay2,cy=si2*decay2;
      let x=(cx*prior.re[b]-cy*prior.im[b])/4096,y=(cy*prior.re[b]+cx*prior.im[b])/4096;
      let baseline=(.75*a+.25*floor)*decay2;
      for(let j=0;j<4;j++){
        const o=d.frame(p+2*j),f=frames[j];
        const next=cx*x-cy*y;
        y=cy*x+cx*y;x=next;baseline*=decay2;
        const re=o.re[b]/4096-x,im=o.im[b]/4096-y,v=o.mag[b];
        const err=Math.sqrt(re*re+im*im),rise=Math.max(0,v-baseline);
        const innovation=Math.min(v,err)*agreement*agreement;
        f.delta[b]=Math.max(.08*v,rise,.72*innovation);
        f.growth[b]=rise;
        f.phase[b]=innovation;
        f.raw[b]=v;
      }
    }
    this.before=Math.sqrt(priorEnergy);
    for(const f of frames)this.fit(f);
  }
  fit(f){
    let scale=0,raw=0,delta=0;
    for(let b=2;b<800;b++){
      const v=f.delta[b];
      raw+=f.raw[b]**2;delta+=v*v;
      f.delta[b]=v**.65;
      scale+=f.delta[b]**2;
    }
    scale=1/Math.sqrt(scale+1e-18);
    f.rawNorm=Math.sqrt(raw);f.norm=Math.sqrt(delta);
    for(let k=0;k<2;k++){
      const table=this.tables[k],bank=f.fits[k],{dot,gain,matrix}=bank,y=f.delta;
      for(let i=0;i<88;i++){
        const a=table[i];
        let z=0;
        for(let j=0;j<a.length;j+=3)z+=y[a[j]]*a[j+1]+y[a[j]+1]*a[j+2];
        dot[i]=z*scale;
      }
      this.order.sort((i,j)=>dot[j]-dot[i]||i-j);
      gain.fill(0);
      for(let pass=0;pass<5;pass++)for(let j=0;j<20;j++){
        const i=this.order[j];
        let v=dot[i]-.045;
        for(let l=0;l<20;l++){
          const m=this.order[l];
          v-=gain[m]*matrix[i*88+m];
        }
        gain[i]=Math.max(0,v);
      }
      let quality=0;
      for(let i=0;i<88;i++)quality+=gain[i]*(dot[i]+.045);
      bank.quality=quality;
    }
  }
  analyze(d,q){
    const center=q.anchor+2;
    let p=center;
    // At most the current hop is visible, even on an interrupted onset.
    for(let t=center-4;t<=Math.min(center+3,d.tick-6);t++)
      if(this.flux(t)>this.flux(p)*(1+.06*Math.abs(t-center)))p=t;
    if(p>d.tick-6||p-4<d.tick-31)return;
    this.project(d,p);
    const s=this.states[(p-4)&31],prior=d.frame(p-4);
    const frames=this.frames,rank=this.rank;
    const potential=Math.max(...frames.map(f=>f.norm));
    for(let i=0;i<88;i++){
      let score=0;
      for(let j=0;j<4;j++){
        const f=frames[j],a=f.fits[0],b=f.fits[1];
        score+=(j===0?.5:1)*(.5*(a.gain[i]+b.gain[i])+.18*(a.dot[i]+b.dot[i]));
      }
      rank[i]=score;
    }
    this.order.sort((i,j)=>rank[j]-rank[i]||i-j);
    const top=this.order[0],second=this.order[1];
    const rows=[];
    const high=this.flux(p),earlier=Math.max(this.flux(p-6),this.flux(p-5),this.flux(p-4));
    for(let r=0;r<12;r++){
      const i=this.order[r],note=i+21,tones=this.tones[i];
      const v=[i/88,r/12,rank[i],rank[top],rank[second],Math.log1p(800*potential),
        this.before/(.0003+this.before+potential),Math.log1p(high*1200),high/(.0002+high+earlier),
        Math.log1p(1000*s.tail[i]),prior.level[i]/(.0002+s.tail[i]),
        Math.min(2,q.start-d.keys[i].last),+(d.active.has(note))];
      for(const offset of [12,19,24,28,-12,-19,-24])
        v.push(rank[i-offset]||0);
      v.push(Math.max(rank[i-1]||0,rank[i+1]||0),Math.max(rank[i-2]||0,rank[i+2]||0));
      for(const f of frames){
        const [a,b]=f.fits;
        v.push(a.quality,b.quality,a.dot[i],b.dot[i],a.gain[i],b.gain[i],
          f.norm/(.00015+potential),f.norm/(.00015+f.rawNorm));
        let raw=0,rise=0,phase=0,mass=0,peaks=0,distinct=0;
        for(let j=0;j<tones.length;j++){
          const {bin,weight}=tones[j];
          let k=bin;
          if(f.raw[k-1]>f.raw[k])k--;
          if(f.raw[bin+1]>f.raw[k])k=bin+1;
          const level=f.raw[k],fresh=f.growth[k],error=f.phase[k];
          raw+=weight*level;rise+=weight*fresh;phase+=weight*error;
          if(fresh>.30*level&&fresh>.003*f.rawNorm)distinct++;
          if(k===bin)peaks+=weight;
          mass+=weight;
          if(j<3)v.push(level/(.00008+f.rawNorm),fresh/(.00008+level),error/(.00008+level));
        }
        for(let j=tones.length;j<3;j++)v.push(0,0,0);
        v.push(raw/(.00015+f.rawNorm),rise/(.00015+raw),phase/(.00015+raw),
          raw/(.00015+raw+s.tail[i]),peaks/(mass+.01),distinct/6);
      }
      // Contrast the new residual with earlier hammer energy, the
      // preceding partial envelope and comparable nearby pulses.
      const past=d.frame(p-8),early=d.frame(p-11);
      const scale=potential+.0003;
      v.push(potential/(.001+d.lastLevel+potential),
        prior.rms/(.0001+prior.rms+potential),Math.min(2,q.start-d.lastStrike),
        Math.min(2,d.frame(p).rms/(.001+d.lastLevel)),
        this.flux(p-1)/(.0002+high),this.flux(p+1)/(.0002+high),
        past.level[i]/(.0001+s.tail[i]),early.level[i]/(.0001+s.tail[i]),
        Math.log1p(prior.level[i]/scale),Math.log1p(past.level[i]/scale),
        Math.log1p(early.level[i]/scale),Math.log1p(s.tail[i]/scale),
        Math.log1p(s.envelope[tones[0].bin]/scale),Math.log1p(earlier/scale));
      rows.push({note,v});
    }
    return {rows,tick:p,prior:this.before,level:potential};
  }
}

// Reconstruct attacks with and without each proposed hammer. Each instrument
// supplies its own short spectral trajectories and fine-resolution templates.
const verificationIntervals=[12,19,24,28,31,34,36,38,40,42,43];
const layerWeights=new WeakMap();
function networkLayers(model){
  if(!layerWeights.has(model))layerWeights.set(model,model.layers.map(([q,s,b])=>({
    w:Float32Array.from(q,(x,i)=>x*s[i%b.length]),b:Float32Array.from(b)
  })));
  return layerWeights.get(model);
}
class GenerativeVerifier{
  constructor(hammer,model){
    this.h=hammer;
    this.model=model;
    if(model){
      this.layers=networkLayers(model);
      if(model.gate)this.gate=new GenerativeVerifier(null,model.gate);
      this.scratch=[new Float32Array(model.mean.length),...this.layers.map(layer=>new Float32Array(layer.b.length))];
    }
  }
  // Sufficient statistics for ||y - sum(gain * template)||^2. All notes
  // are allowed to change level after a key is omitted, including bass.
  design(table,keys,y){
    const cols=keys.map(k=>table[k-21]),n=cols.length;
    const row=()=>new Float64Array(n*(n+1));
    const full=row(),late=row();
    for(let i=0;i<n;i++){
      const {c,bins}=cols[i];
      for(const k of bins){
        const a=c[k],z=y[k]*a;
        full[i]+=z;
        const later=k>=1600;
        if(later)late[i]+=z;
        for(let j=0;j<=i;j++){
          const m=n+i*n+j,d=a*cols[j].c[k];
          full[m]+=d;
          if(later)late[m]+=d;
        }
      }
    }
    for(let i=0;i<n;i++)for(let j=0;j<i;j++){
      full[n+j*n+i]=full[n+i*n+j];
      late[n+j*n+i]=late[n+i*n+j];
    }
    return {full,late,cols,n,y};
  }
  solve(A,omit=-1){
    const n=A.n,g=new Float64Array(n);
    for(let pass=0;pass<10;pass++)for(let i=0;i<n;i++){
      if(i===omit)continue;
      const p=n+i*n;
      let v=A.fit[i]-.006;
      for(let j=0;j<n;j++)if(i!==j)v-=A.fit[p+j]*g[j];
      g[i]=Math.max(0,v/(A.fit[p+i]+.009));
    }
    return g;
  }
  // The observation energy cancels in a difference between hypotheses.
  explained(A,g){
    let value=0;
    for(let i=0;i<g.length;i++){
      let v=2*A[i];
      for(let j=0;j<g.length;j++)v-=A[g.length+i*g.length+j]*g[j];
      value+=v*g[i];
    }
    return value;
  }
  predict(cols,k,g){
    let y=0;
    for(let j=0;j<g.length;j++)y+=cols[j].c[k]*g[j];
    return y;
  }
  // Hold out the strongest expected partial, including its main lobe.
  // Predict that region from the other partials and vice versa.
  mask(A,center,fine){
    const {n,cols,y}=A,masked=new Float64Array(A.full.length);
    const width=fine?2:1,frames=fine?1:3;
    for(let t=0;t<frames;t++)for(let b=center-width;b<=center+width;b++){
      if(b<2||b>=(fine?1600:800))continue;
      const k=b+800*t;
      for(let i=0;i<n;i++){
        const c=cols[i].c[k];
        masked[i]+=y[k]*c;
        for(let j=0;j<n;j++)masked[n+i*n+j]+=c*cols[j].c[k];
      }
    }
    return masked;
  }
  counter(A,i,hold,out){
    const fit=A.full.slice();
    for(let k=0;k<fit.length;k++)fit[k]-=hold[k];
    const options={n:A.n,fit};
    const full=this.solve(options),omit=this.solve(options,i);
    const gain=this.explained(fit,full)-this.explained(fit,omit);
    const error=this.explained(hold,full)-this.explained(hold,omit);
    out.push(full[i],gain,error,error/(.002+full[i]*full[i]));
    return error;
  }
  summary(A,i,center,fine,out){
    const {full,n,cols,y}=A,a=A.gain,b=this.solve({fit:full,n},i);
    const alt=this.explained(full,b),gain=A.quality-alt;
    const mask=this.mask(A,center,fine);
    const main=this.explained(mask,a)-this.explained(mask,b);
    const independent=gain-main;
    let overlap=0,shift=0;
    for(let j=0;j<n;j++)if(j!==i){
      overlap=Math.max(overlap,full[n+i*n+j]);
      shift+=Math.abs(b[j]-a[j]);
    }
    out.push(A.quality,alt,a[i],full[i],gain,main,independent,
      independent/(gain+.002),mask[n+i*n+i],overlap,shift);
    const blind=this.counter(A,i,mask,out);
    if(!fine)this.counter(A,i,A.late,out);
    const {c,bins}=cols[i];
    let shortfall=0,surplus=0,support=0,count=0,unique=0,top=0,sum=0;
    for(const k of bins){
      const before=this.predict(cols,k,b),after=this.predict(cols,k,a);
      const excess=y[k]-before,predicted=after-before;
      shortfall+=Math.max(0,after-y[k])*c[k];
      surplus+=Math.max(0,excess)*c[k];
      support+=c[k]*Math.min(Math.max(0,excess),a[i]*c[k]);
      if(excess>.28*y[k]&&excess>.01&&c[k]>.025)count++;
      if(before<.24*y[k])unique+=c[k]*y[k];
      const advantage=predicted*(2*excess-predicted);
      sum+=Math.abs(advantage);top=Math.max(top,advantage);
    }
    out.push(shortfall,surplus,support,support/(a[i]+.02),count/20,unique,
      top/(sum+.001),gain/(sum+.001));
    return {gain,blind,independent};
  }
  reconstruct(keys){
    const h=this.h;
    if(!h.ready||keys.length<2||keys.length>5)return [];
    const models=h.banks.map(t=>{
      const short=this.design(t.short,keys,h.short),fine=this.design(t.fine,keys,h.fine);
      for(const a of [short,fine]){
        a.gain=this.solve({n:a.n,fit:a.full});
        a.quality=this.explained(a.full,a.gain);
      }
      return {short,fine,quality:short.quality+fine.quality};
    });
    const chosen=+(models[1].quality>models[0].quality);
    return keys.map((note,i)=>{
      const offsets=keys.map(k=>note-k),parents=offsets.filter(x=>verificationIntervals.includes(x));
      const out=[(note-21)/88,keys.length,h.ringing,chosen,+offsets.includes(12),+offsets.includes(19),
        +offsets.includes(24),parents.length,+offsets.some(x=>x&&Math.abs(x)<=2)];
      let best;
      for(const m of models){
        const {short,fine}=m,c=fine.cols[i].c,peaks=fine.cols[i].peaks;
        let center=peaks[0]||4;
        for(const b of fine.cols[i].bins)if(c[b]>c[center])center=b;
        const a=this.summary(short,i,Math.round(center/2),false,out);
        const b=this.summary(fine,i,center,true,out);
        let parent=0;
        for(let j=0;j<keys.length;j++)if(verificationIntervals.includes(offsets[j]))
          parent=Math.max(parent,fine.gain[j]);
        out.push(parent,fine.gain[i]/(.05+parent),short.gain[i]/(.05+fine.gain[i]));
        if(m===models[chosen])best={fit:m.quality/2,improvement:(a.gain+b.gain)/2,
          outside:(a.independent+b.independent)/2,blind:(a.blind+b.blind)/2,parent};
      }
      // Compare the actual and predicted energy at the candidate's five
      // leading modes with the alternative chord refitted without it.
      const {fine}=models[chosen],alt=this.solve({n:fine.n,fit:fine.full},i);
      const {peaks,c}=fine.cols[i];
      for(let j=0;j<5;j++){
        const k=peaks[j];
        if(k==null){out.push(0,0,0,0,0,0,0,0);continue}
        const v=h.fine[k],r=this.predict(fine.cols,k,alt),pred=this.predict(fine.cols,k,fine.gain);
        const b=Math.min(799,Math.round(k/2));
        out.push(c[k],v,v-r,v-pred,h.short[b],h.short[800+b],h.short[1600+b],h.prior[b]);
      }
      return {note,features:out,...best};
    });
  }
  // The oscillator projection removes the predictable ringing component.
  // Fit the residual at four instants within the original attack window.
  // project() only overwrites analysis scratch, never the history or queue.
  temporal(d,e,rows){
    if(!rows.length)return rows;
    const m=d.memory,t=e.forecast?d.attackTick:d.tick;
    m.project(d,t-6);
    for(const row of rows){
      const i=row.note-21,v=[];
      for(const f of m.frames){
        const [a,b]=f.fits;
        let rise=0,raw=0,change=0;
        for(const {bin,weight} of m.tones[i]){
          let k=bin;
          if(f.raw[k-1]>f.raw[k])k--;
          if(f.raw[bin+1]>f.raw[k])k=bin+1;
          raw+=weight*f.raw[k];rise+=weight*f.growth[k];change+=weight*f.phase[k];
        }
        v.push(a.gain[i],b.gain[i],a.dot[i],b.dot[i],a.quality,b.quality,
          f.norm/(.0002+f.rawNorm),raw/(.0002+f.rawNorm),rise/(.0002+raw),change/(.0002+raw));
      }
      row.temporal=v;
    }
    return rows;
  }
  assess(e,rows){
    for(const r of rows)r.score=this.score(r.features);
    for(const r of rows){
      const other=Math.max(...rows.filter(x=>x!==r).map(x=>x.score));
      r.repeat=e.releases.some(x=>x.note===r.note);
      r.support=this.gate.score([...r.features,...r.temporal,r.score,other,
        +!!e.memory?.added.includes(r.note),+!!e.harmonics?.restored.includes(r.note),
        +r.repeat,+!!e.forecast]);
    }
    return rows;
  }
  evaluate(d,e){
    const rows=this.reconstruct(e.notes);
    return this.assess(e,this.temporal(d,e,rows));
  }
  decide(rows){
    // Only remove a single, strongly contradicted pitch. An explicit
    // release and retrigger of the same key is protected.
    if(rows.length<2||rows.some(r=>!Number.isFinite(r.support)||!Number.isFinite(r.score)))return;
    const worst=rows.reduce((a,b)=>a.support<b.support?a:b);
    // Require both heads to favor the smaller set and a clear surviving
    // hammer. In a ringing passage, residual energy is a competing source.
    // Upper-register notes and distant partials have fewer reliable modes.
    const sparse=worst.note>=84||rows.some(r=>worst.note-r.note>=36);
    // A weak main peak can still belong to a real octave. Protect it if
    // most of its reconstruction gain is independently explained by modes
    // outside that peak, beyond a small floor for numerical noise.
    if(worst.parent>0&&worst.outside>Math.max(.02,.5*worst.improvement))return;
    const limit=sparse?-3.5:this.h.ringing>.10?-2.5:-3;
    if(worst.repeat||worst.score>=0||worst.support>=limit||
        !rows.some(r=>r.support>1&&r.score>2))return;
    const {note,score,support,improvement,outside,blind}=worst;
    return {dropped:[note],score,support,improvement,outside,blind};
  }
  score(features){
    const {mean,scale}=this.model,x=this.scratch[0];
    for(let i=0;i<x.length;i++)x[i]=Math.max(-6,Math.min(6,(features[i]-mean[i])*scale[i]));
    for(let k=0;k<this.layers.length;k++){
      const {w,b}=this.layers[k],input=this.scratch[k],y=this.scratch[k+1];
      y.set(b);
      for(let i=0;i<input.length;i++)if(input[i]){
        for(let j=0,l=i*y.length;j<y.length;j++)y[j]+=input[i]*w[l+j];
      }
      if(y.length>1)for(let j=0;j<y.length;j++)y[j]=Math.max(0,y[j]);
    }
    return this.scratch.at(-1)[0];
  }
}

// Examine each shared mode as a time series of complex FFT coefficients.
// The last three frames are optional, never a reason to delay publication.
const motionHops=[-14,-10,-8,-6,-4,-2,0,4,8,12];
const motionGaps=[12,19,24];
class OctaveEvidence{
  constructor(model,reference=440){
    this.profile=model.profile;
    this.ratio=reference/440*4096/44100;
    if(model.network){
      const Net=GenerativeVerifier;
      this.net=new Net(null,model.network);
      if(model.gate)this.gate=new Net(null,model.gate);
    }
  }
  evaluate(d,e){
    const tick=e.forecast?d.attackTick:d.tick;
    const age=d.tick-tick;
    if(age<0||age>17||e.notes.length<2||e.notes.length>5)return [];
    const pairs=[];
    for(const low of e.notes)for(const high of e.notes){
      if(motionGaps.includes(high-low))pairs.push({low,high});
    }
    if(!pairs.length)return [];
    const full=age>=12&&e.forecast==='checked';
    const w=this.window(motionHops.slice(0,full?10:7).map(j=>d.frame(tick+j)));
    if(!w)return [];
    const out=[];
    for(const {low,high} of pairs){
      const rest=e.notes.filter(k=>k!==low&&k!==high);
      const x=this.features(w,low,high,rest);
      const score=this.net.score(x);
      out.push({low,high,score,full,repeat:e.releases.some(r=>r.note===high),
        restored:!!e.harmonics?.restored.includes(high),added:!!e.added?.includes(high),
        ringing:x[4],gain:x[14],strength:x[15],dot:x[16],independent:x.at(-3)});
    }
    return out;
  }
  // Blend the motion score with independent evidence already computed for
  // this proposal. Allow for very strong lower partials, masking by a third
  // note, and disagreements between reconstruction and phase evidence.
  inputs(d,e,r,rows){
    const {low,high}=r,hi=rows.find(x=>x.note===high),lo=rows.find(x=>x.note===low);
    const other=rows.filter(x=>x!==lo&&x!==hi);
    const tick=e.forecast?d.attackTick:d.tick;
    const frames=[8,6,4,2,0].map(j=>d.frame(tick-j));
    const rest=other.map(x=>x.note);
    const harmonic=d.octave.features(low,rest,frames);
    const logit=harmonic?d.octave.predict(harmonic)[motionGaps.indexOf(high-low)]:0;
    const prior=d.octave.prior;
    let four=0,density=0;
    if(high-low===12){
      const features=prior.extractor.features(low,rest,frames);
      if(features)[four,density]=prior.evidence(features,true);
    }
    const side=x=>[x.score,x.support,x.improvement,x.outside,x.blind,x.parent,
      x.outside/(.005+x.improvement),x.blind/(.005+x.improvement),
      x.features[21],x.features[28],x.features[33],x.features[48],x.features[51],
      x.features[64],x.features[81],x.features[103],
      ...[0,1].flatMap(b=>[0,1,2,3].map(t=>x.temporal[10*t+b]))];
    return [r.score,(high-low)/24,+r.full,+r.restored,+r.added,+r.repeat,r.ringing,
      r.gain,r.strength,r.dot,r.independent,other.length,hi.fit,logit,four,density,
      +!!e.memory?.added.includes(high),+!!e.memory?.added.includes(low),
      Math.max(0,...other.map(x=>x.support)),Math.max(0,...other.map(x=>x.score)),
      hi.improvement/(.005+lo.improvement),hi.blind/(.005+lo.improvement),
      ...side(hi),...side(lo)];
  }
  assess(d,e,rows){
    return this.evaluate(d,e).map(r=>{
      const x=this.inputs(d,e,r,rows);
      return {...r,support:this.gate.score(x),upperPair:x[22],upperGate:x[23],lowerPair:x[46],lowerGate:x[47],improvement:x[24],outside:x[25],size:e.notes.length};
    });
  }
  decide(evidence){
    let worst;
    for(const r of evidence){
      if(![r.support,r.score,r.upperGate,r.lowerGate,r.outside,r.improvement].every(Number.isFinite))continue;
      // A real upper may have a weak fundamental. Respect broad support
      // in the remaining modes, especially when very few are observable.
      const sparse=r.high>=84;
      if(r.repeat||r.lowerGate<=0||r.upperGate>=0||
          r.outside>Math.max(.02,(sparse ? .4 : .5)*r.improvement))continue;
      const third=r.high-r.low===19;
      if(r.size>2){
        // Third harmonics and crossing voices are ambiguous inside chords.
        // Require the full observation for mixtures of three or more keys.
        if(!r.full||third||r.support>=-5||r.score>=1)continue;
      }else{
        // When little preceding energy remains, the upper key cannot be
        // explained by a ringing tail. Demand stronger evidence to omit it.
        const limit=third ? -3.5 : -3;
        if(r.support>=limit)continue;
      }
      if(!worst||r.support<worst.support)worst=r;
    }
    if(!worst)return;
    const {low,high,score,support,full}=worst;
    return {motion:true,dropped:[high],low,score,support,full};
  }
  window(frames){
    const norms=[];
    for(const f of frames){
      let sum=0;
      for(let i=2;i<800;i++)sum+=f.re[i]*f.re[i]+f.im[i]*f.im[i];
      norms.push(Math.sqrt(sum));
    }
    const level=Math.max(...norms.slice(1,7));
    if(!(level>1e-6))return;
    return {frames,norms,level};
  }
  // Estimate the phase change relative to a sinusoid at the measured
  // frequency. Ratios cancel unknown gain and absolute starting phase.
  mode(w,bin,radius){
    const {frames,level}=w;
    if(bin>797||bin<2)return;
    let k=Math.round(bin),best=-1;
    for(let b=Math.max(2,Math.ceil(bin-radius));b<=Math.min(798,bin+radius);b++){
      let sum=0;
      for(let i=2;i<=6;i++){
        const f=frames[i];
        sum+=f.re[b]**2+f.im[b]**2;
      }
      const value=sum/(1+.3*(b-bin)**2);
      if(value>best){best=value;k=b}
    }
    const amplitudes=[];
    let early=0,late=0;
    for(let j=0;j<frames.length;j++){
      const {re,im}=frames[j];
      const a=Math.sqrt(re[k]**2+im[k]**2)/level;
      amplitudes.push(a);
      if(j>=1&&j<=3)early+=a/3;
      if(j>=4&&j<=6)late+=a/3;
    }
    const prior=amplitudes[0],fresh=Math.sqrt(Math.max(.015*late**2,late**2-.84*prior**2));
    const phase=(start,end,hop)=>{
      const angle=bin*hop*Math.PI/4,co=Math.cos(angle),si=Math.sin(angle);
      let r=0,q=0,mass=0;
      for(let j=start;j<=end;j++){
        const a=frames[j-1],b=frames[j];
        const x=a.re[k]*b.re[k]+a.im[k]*b.im[k],y=a.re[k]*b.im[k]-a.im[k]*b.re[k];
        r+=co*x+si*y;q+=co*y-si*x;
        mass+=Math.sqrt(x*x+y*y);
      }
      const den=mass+.000003*level*level;
      return [r/den,q/den];
    };
    const sustain=frames.length===10;
    const tail=sustain?(amplitudes[7]+amplitudes[8]+amplitudes[9])/3:0;
    const shape=[(k-bin)/radius,prior/(.008+prior+late),early/(.008+early+late),
      amplitudes[2]/(.008+late+amplitudes[2]),amplitudes[6]/(.008+late+amplitudes[6]),
      ...phase(2,4,2),...phase(5,6,2),tail/(.008+tail+late),
      ...(sustain?phase(7,9,4):[0,0])];
    return {fresh,shape};
  }
  features(w,low,high,rest){
    const p=motionGaps.indexOf(high-low)+2;
    if(p<2||!w)return;
    const {level,norms}=w,lower=this.profile[low-21],upper=this.profile[high-21];
    const x=[(low-21)/88,p/4,rest.length,+!!norms[9],Math.min(3,norms[0]/level)];
    for(let j=1;j<=9;j++)x.push(Math.min(3,(norms[j]||0)/level));
    // Estimate lower level using modes which the proposed upper key cannot
    // produce. Keep both level and shape, including weak or missing modes.
    const base=lower[0][0]*this.ratio;
    const radius=f=>Math.max(1,Math.min(base*.36,1.35+.01*f));
    const unique=[];
    for(let i=0;i<Math.min(16,lower.length);i++){
      if((i+1)%p===0)continue;
      const [hz,a]=lower[i],bin=hz*this.ratio;
      const m=this.mode(w,bin,radius(bin));
      if(m)unique.push({...m,a});
    }
    let energy=0,weight=0,dot=0;
    for(const {fresh,a} of unique){
      energy+=fresh*fresh;weight+=a*a;dot+=a*fresh;
    }
    const gain=dot/(.002+weight),strength=Math.sqrt(energy);
    x.push(gain,strength,dot/(.001+Math.sqrt(weight*energy)));
    for(let j=0;j<5;j++){
      const m=unique[j];
      x.push(...(m?[m.fresh,m.a,m.fresh-m.a*gain,m.shape[1],m.shape[2],m.shape[5],m.shape[6]]:[0,0,0,0,0,0,0]));
    }
    // Compare the upper's own stretched series with the lower note's
    // corresponding partials, allowing for overlap with the other keys.
    let upperEnergy=0,upperDot=0,excess=0,independent=0;
    for(let j=0;j<6;j++){
      const mode=upper[j],shared=lower[(j+1)*p-1];
      const bin=mode?.[0]*this.ratio;
      const m=mode&&this.mode(w,bin,radius(bin));
      if(!m){for(let z=0;z<24;z++)x.push(0);continue}
      const expected=shared?shared[1]:0,offset=shared?shared[0]*this.ratio-bin:0;
      const {fresh,shape}=m,actual=mode[1];
      let overlap=0;
      for(const k of rest)for(const [freq,a] of this.profile[k-21])
        overlap=Math.max(overlap,a/(1+(freq*this.ratio-bin)**2));
      const delta=fresh-expected*gain;
      const ratio=fresh/(.01+fresh+expected*gain);
      upperDot+=actual*fresh;upperEnergy+=fresh*fresh;
      excess+=actual*Math.max(0,delta);
      if(j>0)independent+=actual*Math.max(0,delta);
      x.push(fresh,actual,expected,delta,ratio,overlap,Math.max(-4,Math.min(4,offset)),
        fresh/(.025+fresh+strength),Math.log1p(fresh*120),fresh*actual,delta*actual,
        actual/(.01+actual+expected),...shape);
    }
    x.push(Math.sqrt(upperEnergy),upperDot,excess,independent,
      upperDot/(.01+Math.sqrt(upperEnergy)),upperDot/(.015+strength+upperDot));
    return x;
  }
}


// Medium admits softer attacks. Keep the extra pitch checks at the original
// signal level so newly audible piano tails and damper sounds still face them.
const mediumThreshold=.0055,quietAttackLimit=.0144;

// Fixed analysis time base, independent of display refresh and microphone rate.
class AttackGuide{
  constructor(model,threshold=mediumThreshold,reference=440){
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
    // A quiet damper thump can resemble an attack.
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
        const note=this.bank&&prior&&hit.peak>=quietAttackLimit?this.reconstruct(prior):prior;
        // For a quiet attack, confirm pitch across three more hops.
        if(hit.peak<quietAttackLimit&&note&&hit.peak>=this.threshold*1.8){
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
            (hit.peak>=quietAttackLimit||this.weakPitch(note,hit.peak))){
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

class BassGuide extends AttackGuide{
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
    // Reuse the two-frame decoder to score every possible attack.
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

// Cache the expanded pitch weights outside the audio processing loop.
const verifierCache=new WeakMap();
class PitchHead extends AttackGuide{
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
}

// Shared sparse reconstruction and per-pitch decisions for any attack size.
// The pitch head proposes all 88 keys. Two nonnegative fits separate their
// overlapping harmonics before a shared classifier decides which keys to keep.
class SparseFit extends PitchHead{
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
}

// Attack and sustain share a pitch set, with independent nonnegative levels.
// Removing a key refits all remaining levels, including octave competitors.
class JointFit extends SparseFit{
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
class HarmonicFit extends JointFit{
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
  support(i,fitScore){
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
    f[24]=fitScore;f[25]=levels[j];f[26]=under;f[27]=above;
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

// The tracker keeps separate clocks for hammer strikes and ringing pitches. The bass
// transient path and the multi-key solver consume the same FFT. Several
// overlapping attack windows may be in flight while earlier notes ring.
class KeyTracker extends HarmonicFit{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    this.guide=new BassGuide(model.continuous,threshold,reference);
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
  // Practice only. Measure fresh energy in the actual onset window, before
  // delayed verification or a new strike can replace it. No score enters the
  // detector. These are evidence tiers, not calibrated probabilities.
  attackEvidence(q){
    const pre=this.frame(q.anchor-3),early=this.frame(q.anchor+5),late=this.frame(q.anchor+9);
    const strength=new Uint8Array(88);
    for(let i=0;i<88;i++){
      const a=early.level[i],b=late.level[i],base=pre.level[i];
      const rise=Math.min(a,b)-base;
      if(rise<Math.max(.0005,.035*q.peak))continue;
      strength[i]=1;
      if(rise<Math.max(.001,.10*q.peak)||Math.min(a,b)<1.6*base)continue;
      let peaks=0;
      for(const {bin:k} of this.keys[i].bins){
        const m=late.mag;
        if(k<3||k>796)continue;
        if(m[k]>.014*q.peak&&m[k]>1.6*pre.mag[k]&&m[k]>1.3*Math.max(m[k-2],m[k+2]))peaks++;
      }
      if(peaks)strength[i]=2;
      if(peaks>=2&&rise>.22*q.peak&&Math.min(a,b)>2.4*base)strength[i]=3;
    }
    // An abrupt rise can be clear even when the model disagrees about
    // the pitches. A ringing tail alone is not a timing reference.
    // Under pedal, total power may hardly change. A burst in the
    // upper bands can still isolate the hammer from the old sound.
    let burst=0;
    for(let h=-2;h<=5;h++)burst=Math.max(burst,this.peaks[(q.anchor+h)&31]);
    const prior=Math.max(this.peaks[(q.anchor-5)&31],this.peaks[(q.anchor-4)&31]);
    const attack=!!(q.guide||q.repeat||burst>Math.max(32,1.6*prior)||
      Math.max(early.rms,late.rms)>Math.max(1.7*pre.rms,2*this.threshold));
    // A fresh hammer on a ringing key can be clear in several harmonics
    // without doubling the overall level. Preserve the independent repeat
    // detector's decision for Practice only. No written pitch is used here.
    const n=q.repeat??(this.lastAccepted.length===1?this.lastAccepted[0]:null);
    let restrike;
    if(attack&&n&&(!q.guide||q.guide.note===n)){
      const elapsed=q.start-this.keys[n-21].last;
      if(elapsed>=.085&&elapsed<=.60&&(q.repeat||strength[n-21]<2&&!q.guide&&
          (this.renewal(n,q.anchor+5)||q.memory?.added.includes(n)&&this.guide.classify(true)===n)))restrike=n;
    }
    // A quick return to a key under another ringing note can have a
    // strong local onset without a rise in total power. Require a new
    // fundamental in both windows. This is not a timing reference.
    let localRise;
    if(!attack&&q.local&&n&&strength[n-21]>=2&&q.start-this.keys[n-21].last<=.60){
      const k=Math.round(this.reference*2**((n-69)/12)*4096/44100);
      const fundamental=frame=>Math.max(frame.mag[k-1],frame.mag[k],frame.mag[k+1]);
      if(Math.min(fundamental(early),fundamental(late))>Math.max(4*fundamental(pre),.15*q.peak)&&
          Math.min(early.level[n-21],late.level[n-21])>4*pre.level[n-21])localRise=n;
    }
    return {strength,attack,guide:q.guide?.note,restrike,localRise,verified:[],disputed:[]};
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
    // A confirmed onset and the current spectrum can agree on a single
    // pitch before the polyphonic solver has its full 12-hop window.
    // Send a display-only message, never a note or a keyboard change.
    if(this.practice&&this.preview&&!this.flushing&&!this.waiting&&q&&!q.previewChecked&&
        (q.guide||q.repeat)&&this.tick-q.anchor<12&&q.start-this.lastStrike>=.085){
      q.previewChecked=true;
      const n=q.guide?.note??q.repeat;
      if(n===this.guide.classify(true)){
        q.previewSent=true;
        this.preview({preview:true,candidate:{early:true,start:q.start,notes:[n],
          evidence:{guide:n,attack:true,verified:[]}}});
      }
    }
    let hit;
    const releases=[];
    if(q&&this.tick-q.anchor>=12){
      this.queue.shift();
      const notes=this.decide(q);
      if(!notes?.length&&q.previewSent)this.preview({preview:true,candidate:null});
      if(notes?.length){
        this.lastAccepted=notes;
        this.lastLevel=q.peak;
        this.lastStrike=q.start;
        hit={notes,note:notes.at(-1),start:q.start,at:t,db:20*Math.log10(q.peak)};
        if(q.memory)hit.memory=q.memory;
        if(this.practice)hit.evidence=this.attackEvidence(q);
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

// The forecast verifies multi-pitch attacks after their first two observation
// windows. The key tracker keeps running, including during the forecast.
class ForecastTracker extends KeyTracker{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Forecast=PianoForecast;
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
      // Snapshot the first-stage scores before the tracker analyzes the next sound.
      // A fresh strike on an already-open key also closes the previous note.
      plan.initial=event.notes.map(n=>event.releases.some(r=>r.note===n)?Infinity:this.logits[n-21]);
    }
    this.waiting={event,plan,tick:this.tick,delayed:[]};
    // Practice may preview one more position while this particular attack
    // is being verified. Sustained keys in "sounding" are not new attacks.
    if(this.preview){
      const preview={preview:true,sounding:event.sounding.slice()};
      if(this.practice)preview.candidate={start:event.start,notes:event.notes.slice(),evidence:event.evidence};
      this.preview(preview);
    }
  }
  finish(send){
    if(this.flushing)return;
    this.flushing=true;
    this.feed(new Float32Array(13230),44100,send);
  }
}

class ResidualTracker extends ForecastTracker{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Residual=PianoResidual;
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

class HammerTracker extends ResidualTracker{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Hammer=PianoHammer;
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

// Reuse the hammer decision window. Keep the complex FFT only for
// this detector. The ring covers the eight early hops plus the longest
// thirteen-hop confirmation delay, including a preempted forecast.
class OctaveTracker extends HammerTracker{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Octave=PianoOctave;
    this.octave=new Octave(this.hammer,model.octave);
    {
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
    }else if(event?.notes?.length===1&&!event.hammerRejected&&!this.flushing&&!this.queue.length){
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

class HybridTracker extends OctaveTracker{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Hybrid=PianoOctaveHybrid;
    this.octave=new Hybrid(this.octave,model);
  }
}

class HarmonicTracker extends HybridTracker{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Family=PianoHarmonics;
    this.octave=new Family(this.hammer,model.family,this.octave);
  }
}

class MemoryTracker extends HarmonicTracker{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Memory=StringMemory;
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

// The tracker keeps its complete history, even for suppressed partials. Filter
// only the published take, pairing each release with its precise attack.
class GeneralPiano1 extends MemoryTracker{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Verifier=GenerativeVerifier;
    this.verifier=new Verifier(this.hammer,model.verification);
    this.verdicts=new WeakMap();
    this.muted=new Map();
  }
  checkAttack(e){
    super.checkAttack(e);
    if(e.notes.length<2)return;
    const rows=this.verifier.evaluate(this,e);
    if(e.evidence)for(const r of rows){
      if(r.score>2&&r.support>2&&r.improvement>.025)e.evidence.verified.push(r.note);
      else if(r.score<0||r.support<0)e.evidence.disputed.push(r.note);
    }
    const decision=this.verifyAttack(e,rows);
    if(decision)this.verdicts.set(e,decision);
  }
  verifyAttack(e,rows){
    return this.verifier.decide(rows);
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

// Only reconsider upper pitches which passed the first verification. A decision at either
// stage is published through the same per-onset release filter.
class GeneralPiano2 extends GeneralPiano1{
  constructor(model,threshold,reference){
    super(model,threshold,reference);
    const Evidence=OctaveEvidence;
    this.motion=new Evidence(model.motion,this.reference);
  }
  verifyAttack(e,rows){
    const original=super.verifyAttack(e,rows);
    if(original||!rows.length)return original;
    return this.motion.decide(this.motion.assess(this,e,rows));
  }
}

// A saved profile changes tuning for the entire detector. Only calibrated
// notes use measured partials to track fresh energy and independent releases.
function createDetector(model,threshold=mediumThreshold,reference=440,profile=null){
  if(!model?.verification)throw Error('General piano weights required');
  const Detector=model.motion?GeneralPiano2:GeneralPiano1;
  const detector=new Detector(model,threshold,reference);
  if(profile){
    for(const [note,partials] of Object.entries(profile)){
      const key=detector.keys[Number(note)-21];
      if(!key||!Array.isArray(partials))continue;
      const bins=new Map();
      for(const [hz,weight] of partials){
        const bin=Math.round(hz*4096/44100);
        if(bin>=2&&bin<=798&&weight>0&&weight<=1)
          bins.set(bin,Math.max(weight,bins.get(bin)||0));
      }
      if(!bins.size)continue;
      const norm=Math.hypot(...bins.values());
      key.bins=Array.from(bins,([bin,w])=>({bin,weight:w/norm}));
    }
  }
  return detector;
}

if(typeof AudioWorkletProcessor!=='undefined'){
  registerProcessor('piano-line',class extends AudioWorkletProcessor{
    constructor(options){
      super();
      const {model,threshold,reference,profile}=options.processorOptions;
      this.live=true;
      this.port.onmessage=({data})=>{
        if(data==='skip'&&this.detector?.practice){
          this.skipThrough=this.detector.count/44100;
          return;
        }
        if(data==='finish'&&this.detector instanceof KeyTracker){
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
      this.detector=createDetector(model,threshold,reference,profile);
      this.detector.practice=!!options.processorOptions.practice;
      this.nextClock=0;
      this.send=event=>{
        if(event.note&&event.start<=this.skipThrough){
          // Preserve live keyboard and release updates for a delayed note.
          this.port.postMessage({sounding:event.sounding,releases:event.releases});
        }else this.port.postMessage(event);
      };
      this.detector.preview=this.send;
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
      }else{
        this.detector.feed(input,sampleRate,this.send);
        // Measure timing on the microphone sample clock even in silence.
        // Main-thread frames and the pitch verifier can arrive much later.
        if(this.detector.practice&&this.detector.count>=this.nextClock){
          this.nextClock=this.detector.count+1536;
          this.send({clock:this.detector.count/44100});
        }
      }
      return true;
    }
  });
}

return createDetector;
})();
if(typeof module!=='undefined')module.exports=createPianoDetector;
