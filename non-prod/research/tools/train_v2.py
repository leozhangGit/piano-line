"""Fit the V2 monophonic piano model. NumPy only.
python tools/train_v2.py PATH_TO_KEYS PATH_TO_STEINWAY_TRAIN models/v2.js
"""
import sys,json,wave
from pathlib import Path
import numpy as np
rng=np.random.default_rng(219)
rate,N,H=44100,4096,512
window=np.hanning(N)
def read_u1(p):
    with wave.open(str(p)) as f:
        assert (f.getframerate(),f.getnchannels(),f.getsampwidth())==(rate,1,2)
        return np.frombuffer(f.readframes(f.getnframes()),'<i2')/32768.
def read_stein(p):
    raw=p.read_bytes()
    assert raw[:4]==b'FORM' and raw[26:32]==bytes.fromhex('0010400eac44')
    start=raw.index(b'SSND')+16
    x=np.frombuffer(raw[start:start+500000],'>i2').reshape(-1,2).mean(1)/32768.
    j=np.argmax(abs(x)>.08*max(abs(x)))
    return np.pad(x[j:],(1984,0))
def spectrum(x):
    return abs(np.fft.rfft(x*window,axis=-1)[...,:800])/N
def frames(x):
    return np.lib.stride_tricks.sliding_window_view(np.pad(x,(N,0)),N)[::H]
def fingerprint(x):
    # Average the normalized early spectra to tolerate shifts in attack timing.
    a=spectrum(frames(x[:6600])[9:13])**.65
    a=np.mean(a/np.linalg.norm(a,axis=1)[:,None],axis=0)
    top=np.argsort(-a)[:52]
    a/=np.linalg.norm(a[top])
    return [[int(i),round(a[i],5)] for i in top if a[i]>.017]
def modes(x,key):
    # Estimate actual stretched partials, including strong upper modes in the bass.
    x=x[1984:]
    size=65536
    lo=440*2**((key-69)/12)
    j=4400 if np.max(abs(x[:4400]))>.999 else 0
    s=abs(np.fft.rfft(x[j:j+12128]*np.hanning(12128),size))
    peaks=np.where((s[1:-1]>s[:-2])&(s[1:-1]>s[2:]))[0]+1
    result=[]
    for h in range(1,41):
        if lo*h>9600:break
        f=peaks*rate/size
        mask=(f>lo*h-min(.023*h,.38)*lo)&(f<lo*h+min(.052*h,.48)*lo)
        ks=peaks[mask]
        if not len(ks):continue
        k=ks[s[ks].argmax()]
        if s[k]<s.max()*.009 and h!=1:continue
        a,b,c=np.log(s[k-1:k+2]+1e-12)
        freq=(k+.5*(a-c)/(a-2*b+c))*rate/size
        ts=np.arange(max(j,600),min(len(x)-4096,22500),1100)
        phasor=window*np.exp(-2j*np.pi*freq*np.arange(N)/rate)
        amp=abs(np.array([x[i:i+N]@phasor for i in ts]))
        slope,intercept=np.polyfit((ts+N/2)/rate,np.log(amp+1e-8),1)
        decay=float(np.clip(-slope,.45,12))
        level=np.median(amp[:5]*np.exp(decay*(ts[:5]+N/2)/rate))
        result.append([freq,level,decay])
    result=sorted(result,key=lambda r:-r[1])[:18]
    scale=sum(r[1]**2 for r in result)**.5
    return [[round(f,2),round(v/scale,5),round(d,3)] for f,v,d in result if v>.002*scale]
def fit_key(key,takes):
    partials=modes(takes[0],key)
    t=np.arange(5600)/rate
    predicted=sum(a*np.sin(2*np.pi*f*t)*np.exp(-d*t) for f,a,d in partials)
    predicted=np.pad(predicted*np.minimum(t/.006,1),(1984,0))
    # Include the synthesized attack as an extra reference for clean, dry tones.
    return [partials,*[fingerprint(a) for a in takes],fingerprint(predicted)]
def features(x):
    # Mirror V2Detector: compare each band with a decaying envelope of earlier energy.
    a=spectrum(frames(x))
    a[:,0:2]=0
    forecast=np.zeros_like(a)
    for i in range(1,len(a)):forecast[i]=np.maximum(a[i-1],forecast[i-1]*.91)
    p=np.roll(forecast,2,axis=0);p[:3]=0
    cols=[]
    for start,end in [(2,800),(2,50),(50,200),(200,800)]:
        y=a[:,start:end];z=p[:,start:end]
        energy=np.linalg.norm(y,axis=1)
        residual=np.linalg.norm(np.maximum(y-z,0),axis=1)
        cols.extend([residual/(energy+.00015),np.log1p(2400*residual),np.log1p(2400*energy)])
    return np.stack(cols,axis=1)
def train(bank):
    X=[];Y=[]
    for _ in range(120):
        x=rng.normal(0,10**rng.uniform(-5,-2.6),rate*6)
        t=.18;times=[]
        while t<5.65:
            key=int(rng.integers(21,109))
            a=bank[key][rng.integers(len(bank[key]))][:rate*2]
            v=a/(np.max(abs(a))+1e-8)*10**rng.uniform(-1.45,-.18)
            i=int(t*rate)-1984
            n=min(len(v),len(x)-i)
            x[i:i+n]+=v[:n]
            times.append(t)
            t+=rng.uniform(.125,.45) if rng.random()<.7 else rng.uniform(.45,1.6)
        f=features(x)
        times=np.array(times)
        ages=np.arange(len(f))*H/rate
        y=np.any((ages[:,None]-times>.021)&(ages[:,None]-times<.058),axis=1)
        X.append(f);Y.append(y)
    X=np.concatenate(X);Y=np.concatenate(Y)[:,None]
    mean=X.mean(0);std=X.std(0)+.001
    X=(X-mean)/std
    # A small neural onset head over recurrent spectral features, trained with Adam.
    params=[rng.normal(0,.25,(12,16)),np.zeros(16),rng.normal(0,.25,(16,1)),np.zeros(1)]
    m=[0]*4;v=[0]*4;step=0
    for epoch in range(24):
        for ix in np.array_split(rng.permutation(len(X)),120):
            a,b,c,d=params;h=np.tanh(X[ix]@a+b)
            err=(1/(1+np.exp(-(h@c+d)))-Y[ix])*(1+2*Y[ix])/len(ix)
            dh=(err@c.T)*(1-h*h)
            step+=1
            for i,g in enumerate([X[ix].T@dh,dh.sum(0),h.T@err,err.sum(0)]):
                m[i]=.9*m[i]+.1*g;v[i]=.999*v[i]+.001*g*g
                params[i]-=.006*m[i]/(1-.9**step)/(np.sqrt(v[i]/(1-.999**step))+1e-8)
    return [arr.round(6).flatten().tolist() for arr in [mean,std,*params]]
if __name__=='__main__':
    bank={int(p.name[:2])+20:[read_u1(p)] for p in Path(sys.argv[1]).glob('??-*.wav')}
    assert set(bank)==set(range(21,109))
    for p in sorted(Path(sys.argv[2]).glob('*.aiff')):
        if p.stem.split('-')[1] in ('pp','ff'):bank[int(p.stem.split('-')[0])].append(read_stein(p))
    assert sum(map(len,bank.values()))==263
    model={'keys':[fit_key(k,bank[k]) for k in sorted(bank)],'onset':train(bank)}
    Path(sys.argv[3]).write_text("'use strict';\nconst pianoV2="+json.dumps(model,separators=(',',':'))+";\nif(typeof module!=='undefined')module.exports=pianoV2;\n")
