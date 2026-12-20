'use strict';
// Examine each shared mode as a time series of complex FFT coefficients.
// The last three frames are optional, never a reason to delay publication.
const v73Hops=[-14,-10,-8,-6,-4,-2,0,4,8,12];
const v73Gaps=[12,19,24];
class OctaveEvidence{
  constructor(model,reference=440,strong=false){
    this.strong=strong;
    this.profile=model.profile;
    this.ratio=reference/440*4096/44100;
    if(model.network){
      const Net=typeof module!=='undefined'?require('./piano-v72').GenerativeVerifier:globalThis.GenerativeVerifier;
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
      if(v73Gaps.includes(high-low))pairs.push({low,high});
    }
    if(!pairs.length)return [];
    const full=age>=12&&e.forecast==='checked';
    const w=this.window(v73Hops.slice(0,full?10:7).map(j=>d.frame(tick+j)));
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
    const logit=harmonic?d.octave.predict(harmonic)[v73Gaps.indexOf(high-low)]:0;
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
        const limit=!this.strong&&r.ringing<=.10 ? -4.5 : third ? -3.5 : -3;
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
    const p=v73Gaps.indexOf(high-low)+2;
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
if(typeof module!=='undefined')module.exports={OctaveEvidence,v73Hops,v73Gaps};
else globalThis.OctaveEvidence=OctaveEvidence;
