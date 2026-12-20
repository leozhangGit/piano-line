"""Paired training audio for the V6.6 octave disagreement model.
The only sources come from the explicit fit_v62 list. Labels stay in a
sidecar. Keys, time, room, noise and the earlier tail are shared by a pair.
"""
from pathlib import Path
import sys
import numpy as np
from fit_v62 import sources

N,START,FS=24576,5632,44100
FREQ=np.fft.rfftfreq(32768,1/FS)
AXIS=np.arange(N)
TIME=(AXIS-START)/FS

def bank(clips):
    result={}
    for key,clip in clips:
        rms=np.sqrt(np.mean(clip[1984:9000]**2))
        if rms<1e-5: continue
        v=np.zeros(N)
        m=min(len(clip),N-6100)
        v[:m]=clip[:m]/rms
        v[:1984]*=np.linspace(0,1,1984)**2
        v[m-1200:m]*=np.linspace(1,0,1200)
        result.setdefault(key,[]).append(v)
    return result

def generate(root,folder,*,check_only=False):
    folder.mkdir(parents=True,exist_ok=True)
    u1,other=sources(root)
    assert (len(u1),len(other))==(176,175)
    # The new gate never fits on the last 24 alternate windows or 12 J1
    # solos. The pre-existing B and C models already use these sounds.
    train=bank(u1[:-36])
    test=bank(u1[-36:])
    piano=bank(other)
    for name,seed,size in [('fit',66101,8000),('check',66102,1600)]:
        if check_only and name!='check':continue
        rng=np.random.default_rng(seed)
        def pick(a):return a[rng.integers(len(a))]
        with (folder/(name+'.raw')).open('wb') as audio,(folder/(name+'.tsv')).open('w') as labels:
            for g in range(size):
                reserved=name=='check' and g%2==0
                src=test if reserved else piano if rng.random()<.15 else train
                low=pick([k for k in src if k+12 in src])
                high=low+12
                offset=START-1984+rng.integers(-300,300)
                def key(k):
                    return np.roll(pick(src[k]),offset+rng.integers(0,700))
                a=key(low)
                b=key(high)*rng.uniform(.22,1.03)
                hard=rng.random()<.62
                f=440*2**((high-69)/12)
                center=f*rng.uniform(.994,1.008)
                if hard:
                    # Amplify an existing partial, without a second attack.
                    width=max(7,f*rng.uniform(.019,.126))
                    boost=rng.uniform(.75,5.2)
                    gain=1+boost/(1+((FREQ-center)/width)**2)
                    for h in [2,3]:
                        gain+=boost*rng.uniform(0,.58)/(1+((FREQ-h*center)/(h*width))**2)
                    a=np.fft.irfft(np.fft.rfft(a,32768)*gain)[:N]
                rest=[]
                for _ in range(pick([0,0,0,0,1,1,2,3])):
                    k=pick([n for n in src if n not in [low,high,*rest]])
                    rest.append(k)
                    a+=key(k)*rng.uniform(.4,1.18)
                if rng.random()<.33:
                    # Include a ringing octave string from an earlier note.
                    k=high if rng.random()<.44 else pick(list(src))
                    tail=pick(src[k])[rng.integers(3000,6700):]
                    a[:len(tail)]+=tail*rng.uniform(.05,.45)*np.exp(-AXIS[:len(tail)]/11025)
                if rng.random()<.27:
                    t=np.maximum(0,TIME-rng.uniform(.0,.048))
                    a+=rng.uniform(.05,1.27)*(1-np.exp(-t/.045))*np.sin(2*np.pi*center*t)*np.exp(-t*3)
                eq=np.exp(np.interp(FREQ,np.arange(0,22500,180),rng.normal(0,rng.uniform(.02,.35),125)))
                delay=rng.integers(50,1480)
                echo=rng.uniform(-.26,.26)
                gain=rng.uniform(.025,.165)
                rate=rng.normal(1,.00165)
                noise=rng.normal(0,rng.uniform(.00003,.00094),N)
                for state,y in enumerate((a,a+b)):
                    x=np.fft.irfft(np.fft.rfft(y,32768)*eq)[:N]
                    x[delay:]+=echo*x[:-delay]
                    x=np.interp((AXIS-START)*rate+START,AXIS,x)
                    x=np.tanh(x*gain) if g%3==0 else np.clip(x*gain,-1,1)
                    audio.write((x+noise).astype('<f4').tobytes())
                    print(g,low,state,int(reserved),*rest,sep='\t',file=labels)
        print(name,size,'pairs',flush=True)

if __name__=='__main__':generate(*map(Path,sys.argv[1:]))
