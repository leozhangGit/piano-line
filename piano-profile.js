'use strict';

// Analyze only during calibration, outside the audio thread. A long window
// separates low harmonics. A short one captures the quickly fading high keys.
function calibrationPeaks(samples,rate,high){
  const n=high?16384:32768,step=Math.max(1,Math.floor(rate/32000));
  const signal=Math.min(n,Math.floor(samples.length/step),high?Math.round(.33*rate/step):n);
  if(signal*step<.12*rate)return [];
  const re=new Float64Array(n),im=new Float64Array(n);
  for(let i=0,j=0;i<signal;i++){
    let x=0;
    for(let k=0;k<step;k++)x+=samples[i*step+k];
    re[j]=x/step*(.5-.5*Math.cos(2*Math.PI*i/(signal-1)));
    let bit=n>>1;
    while(bit&&(j&bit)){j^=bit;bit>>=1}
    j|=bit;
  }
  for(let h=1;h<n;h*=2){
    for(let j=0;j<h;j++){
      const c=Math.cos(Math.PI*j/h),s=-Math.sin(Math.PI*j/h);
      for(let i=j;i<n;i+=2*h){
        const a=c*re[i+h]-s*im[i+h],b=c*im[i+h]+s*re[i+h];
        re[i+h]=re[i]-a;im[i+h]=im[i]-b;
        re[i]+=a;im[i]+=b;
      }
    }
  }
  const delta=rate/(step*n),limit=Math.min(n/2-1,Math.floor(8500/delta));
  for(let i=0;i<=limit+1;i++)re[i]=Math.hypot(re[i],im[i])/signal;
  const peaks=[];
  for(let i=Math.ceil(24/delta);i<=limit;i++){
    const a=re[i-1],b=re[i],c=re[i+1];
    if(b<.00002||b<=a||b<=c)continue;
    const shift=.5*(a-c)/(a+c-2*b);
    peaks.push([(i+shift)*delta,b-.25*(a-c)*shift]);
  }
  return peaks.sort((a,b)=>b[1]-a[1]).slice(0,36);
}

function measureKey(samples,rate,key,reference){
  const peaks=calibrationPeaks(samples,rate,key>=85);
  const base=reference*2**((key-69)/12),modes=new Map();
  if(!peaks.length)return null;
  let total=0,matched=0;
  for(const [frequency,power] of peaks){
    // In the top register the thump of the key mechanism can carry
    // more energy than the rapidly decaying string.
    total+=power**2*(key>=92&&frequency<1200 ? .025 : 1);
    const h=Math.round(frequency/base);
    if(h<1||h>24||power<.045*peaks[0][1])continue;
    const cents=1200*Math.log2(frequency/(base*h));
    // Allow stretch and inharmonicity at the ends of the keyboard.
    const tolerance=key>=93&&cents>0?68:key<37&&cents<0?55:46;
    if(Math.abs(cents)>tolerance+Math.min(30,h*h*.28))continue;
    matched+=power**2;
    if(!modes.has(h))modes.set(h,[frequency,power]);
  }
  const fundamental=modes.get(1);
  // A strong subharmonic usually means the player is an octave too low.
  if(key>=33&&peaks.some(([hz,p])=>Math.abs(1200*Math.log2(hz*2/base))<38&&
    p>peaks[0][1]*(key>=92 ? .77 : .21)))return null;
  // If several strong peaks lie halfway between consecutive harmonics,
  // the requested note is likely a partial of the key one octave down.
  const between=peaks.filter(([hz,p])=>{
    const ratio=hz/base;
    return ratio<6&&Math.abs(ratio%1-.5)<.09&&p>peaks[0][1]*.14;
  });
  if(key>=33&&key<85&&between.length>=2)return null;
  // Bass hammers can have little fundamental. An octave alone cannot
  // substitute for the requested bass key, even with a strong second mode.
  const bass=key<48&&modes.size>=3&&[...modes.keys()].some(h=>h%2===1&&h<=7);
  if((!fundamental&&!bass)||matched<total*(key>=92 ? .37 : .55))return null;
  const partials=[...modes.values()].slice(0,6).map(([f,p])=>
    [Math.round(f*100)/100,Math.round(p/peaks[0][1]*10000)/10000]);
  const tuning=fundamental&&key>=48&&key<=81?fundamental[0]*2**((69-key)/12):null;
  return {partials,tuning};
}
function profileReference(profile){
  // Only infer a different reference after three central keys agree.
  if(!profile)return null;
  const values=Object.values(profile.tunings).filter(n=>Number.isFinite(n)&&Math.abs(n-profile.reference)<=10).sort((a,b)=>a-b);
  const median=values[Math.floor(values.length/2)];
  const close=values.filter(n=>Math.abs(n-median)<2.5);
  return close.length<3?profile.reference:Math.round(10*close.reduce((a,b)=>a+b,0)/close.length)/10;
}
function validProfile(p){
  if(!p||typeof p.id!=='string'||!p.id||typeof p.name!=='string'||!p.name.trim()||
    ![432,440,442].includes(p.reference)||!p.tunings||typeof p.tunings!=='object'||!p.partials)return false;
  const entries=Object.entries(p.partials);
  return entries.length>0&&entries.length<=88&&entries.every(([n,shape])=>
    String(+n)===n&&Number.isInteger(+n)&&+n>=21&&+n<=108&&Array.isArray(shape)&&shape.length>0&&shape.length<=18&&
    shape.every(pair=>Array.isArray(pair)&&pair.length===2&&pair.every(Number.isFinite)&&pair[0]>=20&&pair[0]<8600&&pair[1]>0&&pair[1]<=1));
}
function migrateProfile(old){
  if(!old?.shapes||![432,440,442].includes(old.reference))return null;
  const partials={};
  for(const [key,shape] of Object.entries(old.shapes)){
    if(!Array.isArray(shape))continue;
    const peaks=shape.filter(p=>Array.isArray(p)&&Number.isInteger(p[0])&&p[0]>=21&&p[0]<136)
      .map(([n,gain])=>[old.reference*2**((n-69)/12),gain]).filter(([hz])=>hz<8500);
    if(peaks.length)partials[key]=peaks;
  }
  const profile={id:'previous',name:'My previous piano',reference:old.reference,partials,tunings:{}};
  return validProfile(profile)?profile:null;
}
if(typeof module!=='undefined')module.exports={measureKey,profileReference,validProfile,migrateProfile};
