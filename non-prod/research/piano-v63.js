'use strict';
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
    // The current V6.2 FFT is reusable when no held notes were subtracted.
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
if(typeof module!=='undefined')module.exports={PianoHammer};
else globalThis.PianoHammer=PianoHammer;
