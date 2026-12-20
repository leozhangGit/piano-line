"""Matched octave and related harmonic attacks made from allowlisted clips.
Each scene has a twin with a real upper strike. The hammer delay, loudness
and tuning of the upper key are independent of the shared nuisance sounds.
"""
import sys
from pathlib import Path
import numpy as np
from fit_v62 import sources

N=24576
STRIKE=4096+14*512
RATE=44100
AXIS=np.arange(N)
FREQ=np.fft.rfftfreq(32768,1/RATE)

def bank(clips):
    table={}
    for k,x in clips:
        y=x[:37000].copy()/np.sqrt(np.mean(x[1984:9000]**2))
        y[:1984]*=np.clip((np.arange(1984)-950)/790,0,1)
        y[-900:]*=np.linspace(1,0,900)
        table.setdefault(k,[]).append(y)
    return table

def generate(root,folder,shard,count):
    assert 0<=shard<=9
    u,s=sources(root)
    assert len(u)==176 and len(s)==175
    piano=bank(u[:140]);other=bank(s)
    reserve=bank(u[140:]) if shard>=8 else None
    rng=np.random.default_rng(731491+shard*1049)
    pick=lambda a:a[rng.integers(len(a))]
    U=rng.uniform
    # One 93 ms FFT just before the attack, a first verdict, then the
    # optional 139 ms of extra history available during chord confirmation.
    axes=np.arange(37000)
    with (folder/f'{shard}.sounds').open('wb') as f:
        for i in range(count):
            held=shard>=8 and i%2==0
            pool=reserve if held else other if rng.random()<.24 else piano
            keys=list(pool)
            gap=pick([d for d in (12,12,12,12,19,19,24) if any(k+d in pool for k in keys)])
            low=pick([k for k in keys if k+gap in pool]);high=low+gap
            size=pick([0,0,0,0,0,1,1,1,2,2,3])
            rest=[]
            for _ in range(size):
                candidates=[k for k in keys if k not in [low,high]+rest]
                related=[k for k in candidates if k-low in (7,12,19,24,28,31) or high-k in (12,19,24)]
                near=[k for k in candidates if abs(k-low)<19]
                rest.append(pick(related if related and rng.random()<.26 else near if near and rng.random()<.68 else candidates))
            shift=rng.integers(-1024,1490)
            tuning=U(.994,1.006)
            def strike(k,early=0):
                x=pick(pool[k])
                start=STRIKE+shift+rng.integers(-370,370)-early
                axis=(AXIS-start)*(tuning+U(-.0013,.0013))+1984
                y=np.interp(axis,axes[:len(x)],x,left=0,right=0)
                # Independent key color and attack length, with extra
                # energy variations at the harmonics of individual strings.
                eq=np.exp(np.interp(FREQ,np.geomspace(30,16500,30),rng.normal(0,U(.06,.39),30)))
                y=np.fft.irfft(np.fft.rfft(y,32768)*eq)[:N]
                if rng.random()<.25:
                    stop=start+rng.integers(3800,10200)
                    y*=np.exp(-np.maximum(0,AXIS-stop)/U(960,3200))
                return y
            a=strike(low)*U(.5,1.12)
            hz=440*2**((high-69)/12)*U(.982,1.018)
            db=0
            if rng.random()<.50:
                db=U(2,16)
                width=max(5,hz*U(.016,.09))
                eq=1+(10**(db/20)-1)/(1+((FREQ-hz)/width)**2)
                if rng.random()<.45:
                    for p in [2,3]:
                        eq+=U(.2,1.6)/(1+((FREQ-hz*p)/(p*width))**2)
                a=np.fft.irfft(np.fft.rfft(a,32768)*eq)[:N]
            for k in rest:a+=strike(k)*U(.25,1.03)
            if rng.random()<.49:
                for _ in range(pick([1,1,1,2,3])):
                    k=pick([low,high,pick(keys),pick(keys),pick(keys)])
                    a+=strike(k,rng.integers(5100,15600))*U(.08,.75)
            if rng.random()<.18:
                t=np.maximum(0,(AXIS-STRIKE-shift)/RATE-U(.008,.059))
                a+=U(.06,.82)*np.sin(2*np.pi*hz*t)*(1-np.exp(-34*t))*np.exp(-4.1*t)
            gain=U(.16,.48) if rng.random()<.33 else U(.48,1.18)
            b=strike(high)*gain
            a+=rng.normal(0,U(.0005,.025),N)
            volume=U(.024,.143)
            delays=[(rng.integers(51,1900),U(-.29,.30)) for _ in range(2)]
            full=int(rng.random()<.52)
            for flag,y in enumerate([a,a+b]):
                x=y.copy()
                for delay,echo in delays:x[delay:]+=y[:-delay]*echo
                np.array([flag,low,high,full,int(held),gain,db,len(rest),*rest,*([0]*(3-size)),i],'<f4').tofile(f)
                np.clip(x*volume,-1,1).astype('<f4').tofile(f)
    print(shard,count,'matched pairs')

if __name__=='__main__':generate(Path(sys.argv[1]),Path(sys.argv[2]),int(sys.argv[3]),int(sys.argv[4]))
