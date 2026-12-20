'use strict';
// A single tracker and a single set of fits. The first 199 values of
// V6.5-C's 235-vector are the exact input to V6.4-B's four-way model.
class PianoOctaveHybrid{
  constructor(extractor,model){
    const Verifier=typeof module!=='undefined'?require('./piano-v65').PianoOctaveVerifier:globalThis.PianoOctaveVerifier;
    this.extractor=extractor;
    this.verifier=new Verifier(extractor,model.combined,'c');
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
if(typeof module!=='undefined')module.exports={PianoOctaveHybrid};
else globalThis.PianoOctaveHybrid=PianoOctaveHybrid;
