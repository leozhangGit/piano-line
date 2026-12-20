'use strict';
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
      if(!(d>=0))throw Error('Bad V7 weight data');
      buffer=(buffer<<6)|d;bits+=6;
      if(bits>=8){
        bits-=8;
        const out=Math.floor(used/w);
        m[used%w*n+out]=(((buffer>>>bits)&255)<<24>>24)*scale[out];
        used++;
      }
    }
    if(used!==m.length)throw Error('Truncated V7 weights');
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
    // V6.6 supplies a starting set. No audio is analyzed twice, and no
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
if(typeof module!=='undefined')module.exports={PianoHarmonics,familyOffsets};
else globalThis.PianoHarmonics=PianoHarmonics;
