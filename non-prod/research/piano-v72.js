'use strict';
// Reconstruct attacks with and without each proposed hammer. Each instrument
// supplies its own short spectral trajectories and fine-resolution templates.
const v72Intervals=[12,19,24,28,31,34,36,38,40,42,43];
const v72Weights=new WeakMap();
function v72Layers(model){
  if(!v72Weights.has(model))v72Weights.set(model,model.layers.map(([q,s,b])=>({
    w:Float32Array.from(q,(x,i)=>x*s[i%b.length]),b:Float32Array.from(b)
  })));
  return v72Weights.get(model);
}
class GenerativeVerifier{
  constructor(hammer,model){
    this.h=hammer;
    this.model=model;
    if(model){
      this.layers=v72Layers(model);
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
      const offsets=keys.map(k=>note-k),parents=offsets.filter(x=>v72Intervals.includes(x));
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
        for(let j=0;j<keys.length;j++)if(v72Intervals.includes(offsets[j]))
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
  // V7.1's oscillator projection removes the predictable ringing component.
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
if(typeof module!=='undefined')module.exports={GenerativeVerifier,v72Intervals};
else globalThis.GenerativeVerifier=GenerativeVerifier;
