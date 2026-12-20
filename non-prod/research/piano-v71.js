'use strict';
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
if(typeof module!=='undefined')module.exports={StringMemory};
else globalThis.StringMemory=StringMemory;
