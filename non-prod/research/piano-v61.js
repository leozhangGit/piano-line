'use strict';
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
if(typeof module!=='undefined')module.exports={PianoForecast};
else globalThis.PianoForecast=PianoForecast;
