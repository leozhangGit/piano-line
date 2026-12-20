'use strict';
// Conditional upper-octave verification. The original V6.3 proposal must
// already contain both notes. Each mode returns log odds for keeping the
// upper key. No onset or additional key can be proposed by this stage.
class PianoOctaveVerifier{
  constructor(features,model,mode){
    this.extractor=features;
    this.model=model;
    this.mode=mode;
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
    if(this.mode==='a')return this.contrast(f);
    if(this.mode==='b')return this.acoustic(f);
    const a=this.contrast(f),b=this.acoustic(f);
    const inputs=[a,b,Math.min(a,b),Math.max(a,b),f[1],f[3],f[9],f[20],
      f[21],f[23],f[25],f[26],f[27],f[108],f[118],f[128],f[143],f[148],f[182],f[183],f[184]];
    const w=this.model.gate;
    let result=w[0];
    for(let i=0;i<inputs.length;i++)result+=inputs[i]*w[i+1];
    return result;
  }
  choose(notes,known,frames,protectedKeys,held){
    let best=null;
    for(const low of notes){
      const high=low+12;
      if(!notes.includes(high)||protectedKeys.includes(high)||held.includes(high))continue;
      const rest=notes.filter(n=>n!==low&&n!==high);
      const f=this.extractor.features(low,rest,frames);
      if(!f)continue;
      const confidence=this.score(f);
      if(!Number.isFinite(confidence))continue;
      // Different score scales. Select each operating point on development
      // clips with at least 95% of proposed, real upper keys retained.
      const limit={a:-1.5,b:-2.5,c:-.5}[this.mode];
      if(confidence<limit&&(!best||confidence<best.confidence)){
        best={low,state:1,keys:notes.filter(n=>n!==high),confidence};
      }
    }
    return best;
  }
}
if(typeof module!=='undefined')module.exports={PianoOctaveVerifier};
else globalThis.PianoOctaveVerifier=PianoOctaveVerifier;
