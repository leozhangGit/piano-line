'use strict';

// A fingerprint is a sparse, normalized list of [MIDI band, amplitude] pairs.
// Use peaks rather than raw FFT bin positions so different sample rates work.
function pianoVector(peaks){
  const vector=new Float32Array(136);
  let max=-Infinity;
  for(const p of peaks.values())max=Math.max(max,p.level);
  for(const p of peaks.values()){
    if(p.level>=max-35)vector[p.key]=10**((p.level-max)/28);
  }
  return vector;
}
function makeFingerprint(key,frames,reference){
  if(frames.length<3)return null;
  const summed=new Float32Array(136);
  for(const peaks of frames){
    const v=pianoVector(peaks);
    for(let i=21;i<v.length;i++)summed[i]+=v[i]/frames.length;
  }
  const fundamental=reference*2**((key-69)/12);
  const shape=[];
  let energy=0,total=0;
  // Reject incorrect keys, unrelated music and strong lower tones. Allow the
  // second partial to dominate when a bass fundamental is weak.
  for(let i=21;i<summed.length;i++){
    const amplitude=summed[i];
    total+=amplitude**2;
    const ratio=reference*2**((i-69)/12)/fundamental;
    const harmonic=Math.round(ratio);
    if(amplitude<.075||harmonic<1||harmonic>18||Math.abs(ratio/harmonic-1)>.035)continue;
    shape.push([i,amplitude]);
    energy+=amplitude**2;
  }
  if(energy<.2||energy<.70*total||summed[key]<.12)return null;
  return shape.map(([i,value])=>[i,value/Math.sqrt(energy)]);
}

// Fit all learned keys together by non-negative coordinate descent. A partial
// explained by a lower key should not by itself light up an octave above it.
class PianoProfile{
  constructor(shapes,tuning=null,strikes=null){
    this.strikes=strikes;
    this.tuning=tuning;
    this.keys=Object.keys(shapes).map(Number);
    this.shapes=this.keys.map(k=>shapes[k]);
    this.levels=new Float32Array(this.keys.length);
  }
  estimate(peaks,baseline){
    const residual=pianoVector(peaks);
    const weights=new Float32Array(this.keys.length);
    const power=v=>v.reduce((a,b)=>a+b*b,0);
    const total=power(residual);
    if(!total){this.levels.fill(0);return baseline}
    if(this.strikes){
      // Match isolated strikes before fitting quieter residual peaks as keys.
      let best=0,index=-1;
      this.shapes.forEach((shape,j)=>{
        const key=this.keys[j];
        if(this.strikes?.[key]&&residual[key]>.2)shape=this.strikes[key];
        let dot=0;
        for(const [i,a] of shape)dot+=a*residual[i];
        if(dot>best){best=dot;index=j}
      });
      if(best*best>.75*total){
        this.levels.fill(0);
        return [this.keys[index]];
      }
      // Keep the detector’s chord result when a single strike is a poor fit.
      if(baseline.length>=3){this.levels.fill(0);return baseline}
    }
    for(let pass=0;pass<6;pass++){
      this.shapes.forEach((shape,j)=>{
        let projection=0;
        for(const [i,a] of shape)projection+=a*residual[i];
        const change=Math.max(-weights[j],projection-.035);
        weights[j]+=change;
        for(const [i,a] of shape)residual[i]-=change*a;
      });
    }
    // Keep the general detector for unfamiliar instruments and registers.
    if(power(residual)>.28*total){this.levels.fill(0);return baseline}
    const strongest=Math.max(...weights);
    const found=[];
    this.keys.forEach((key,j)=>{
      const level=this.levels[j]=.55*weights[j]+.45*this.levels[j];
      if(level>Math.max(.14,strongest*.19))found.push({key,level});
    });
    for(const key of baseline){
      if(!this.keys.includes(key)&&residual[key]>.16)found.push({key,level:residual[key]});
    }
    if(!found.length)return baseline;
    return found.sort((a,b)=>b.level-a.level).slice(0,10).map(p=>p.key).sort((a,b)=>a-b);
  }
}
if(typeof module!=='undefined')module.exports={PianoProfile,makeFingerprint,pianoVector};
