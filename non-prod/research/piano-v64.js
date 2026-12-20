'use strict';
// A pair is a single four-way decision. State bits mean that a new hammer
// struck the lower (1) or upper (2) key. Other notes may be present in all
// four states. A/B/C share this code with the offline feature generator.
class PianoOctave{
  constructor(hammer,variant='c',weights){
    this.hammer=hammer;
    this.variant=variant;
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
    // Reuse V6.3's leave-one-out evidence for each member, including a
    // member absent from the initial transcription. No candidate flag or
    // teacher label enters the model.
    for(const n of [i,j]){
      const evidence=[];
      h.evidence(a.both,n,h.short,evidence);
      h.evidence(b.both,n,h.fine,evidence);
      f.push(...evidence);
    }
    this.widthA=f.length;
    if(this.variant==='a')return f;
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
    if(this.variant==='b')return f;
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
      if(this.variant==='c'){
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
  choose(notes,known,frames,protectedKeys,held){
    const pairs=new Set();
    for(const n of notes){
      if(n<=96)pairs.add(n);
      if(n>=33)pairs.add(n-12);
    }
    let best=null;
    for(const low of pairs){
      const high=low+12;
      if(held.includes(low)||held.includes(high))continue;
      const current=+notes.includes(low)+2*notes.includes(high);
      const observed=known.includes(low)&&known.includes(high);
      const rest=notes.filter(k=>k!==low&&k!==high);
      if(rest.length>3)continue;
      // Skip implausible new keys before doing the four fits. A quiet
      // bass fundamental can be masked in the lowest register.
      const peak=n=>{
        const k=Math.round(8192*this.reference/44100*2**((n-69)/12)),y=this.hammer.fine;
        return Math.max(y[k-1],y[k],y[k+1]);
      };
      if(current===2&&rest.length&&low>=33&&low<=58&&peak(low)<.07)continue;
      if(!observed){
        const missing=current===1?high:low;
        if(missing>45&&peak(missing)<.035)continue;
      }
      const f=this.features(low,rest,frames);
      if(!f)continue;
      const scores=this.logits(f);
      const state=scores.indexOf(Math.max(...scores));
      if(current===state)continue;
      const margin=scores[state]-Math.max(...scores.filter((_,i)=>i!==state));
      const keys=rest.slice();
      if(state&1)keys.push(low);
      if(state&2)keys.push(high);
      if(!keys.length||keys.length>5||protectedKeys.some(k=>notes.includes(k)&&!keys.includes(k)))continue;
      // Prefer the tracker on ties. Require stronger evidence to introduce
      // a new note, override a prior rejection or discard both candidates.
      // If removing a key costs appreciable reconstruction quality in
      // the fine spectrum, err on the side of keeping the quieter voice.
      const fineStart=4+12;
      const contribution=f[fineStart+(state===1?5:4)];
      let threshold=3;
      if(!observed)threshold=notes.length===1&&state===3?2.65:6;
      else if(current===3){
        const dominant=state===1&&peak(high)>.30&&peak(high)>peak(low);
        threshold=contribution<=.015 ? .45 : dominant ? 1.25 : 2.5;
      }
      if(state===0)threshold=6;
      if(!observed&&state===0)continue;
      const rank=margin-threshold;
      if(rank>0&&(!best||rank>best.rank))best={keys:keys.sort((a,b)=>a-b),state,low,rank};
    }
    // Make a single tested change. Never combine independently scored
    // replacements into a chord that had no joint reconstruction.
    return best;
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
if(typeof module!=='undefined')module.exports={PianoOctave};
else globalThis.PianoOctave=PianoOctave;
