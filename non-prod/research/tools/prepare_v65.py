"""Generate matched microphone-like clips for the V6.5 decision stage.
Only development material listed by fit_v62.sources is read. Each pair
stays together throughout the gate-training and evaluation split.
"""
from pathlib import Path
import sys
import numpy as np
from fit_v62 import sources

RATE=44100
N=24576
ONSET=5632
TIME=(np.arange(N)-ONSET)/RATE
FREQ=np.fft.rfftfreq(32768,1/RATE)

def generate(root,folder,*,stress=False):
    folder.mkdir(parents=True,exist_ok=True)
    pools=[]
    for src in sources(root):
        pool={}
        for k,y in src:
            rms=np.sqrt(np.mean(y[1984:9000]**2))
            if rms<1e-5:continue
            x=np.zeros(N)
            m=min(len(y),N-6000)
            x[:m]=y[:m]/rms
            x[:1984]*=np.linspace(0,1,1984)**2
            x[m-1600:m]*=np.linspace(1,0,1600)
            pool.setdefault(k,[]).append(x)
        pools.append(pool)
    runs=[('stress',6606,800)] if stress else [('gate',6501,3600),('probe',6502,900)]
    for name,seed,count in runs:
        labels=[]
        rng=np.random.default_rng(seed)
        def pick(items):return items[rng.integers(len(items))]
        with (folder/(name+'.raw')).open('wb') as f:
            for i in range(count):
                bank=pools[int(rng.random()<.18)]
                low=pick([k for k in bank if k+12 in bank])
                high=low+12
                shift=rng.integers(-250,251)
                def key(n):
                    return np.roll(pick(bank[n]),ONSET-1984+shift+rng.integers(0,640))
                a,b=key(low),key(high)*rng.uniform(.28,1.28)
                # Change the spectrum of the lower key before adding any
                # other key. Vary partial balance, resonances and tilt.
                freq=440*2**((high-69)/12)
                width=max(9,freq*rng.uniform(.024,.13))
                boost=rng.uniform(1.2,5) if rng.random()<.78 else 0
                center=freq*rng.uniform(.992,1.01)
                response=1+boost/(1+((FREQ-center)/width)**2)
                for h in [2,3]:
                    response+=boost*rng.uniform(0,.45)/(1+((FREQ-h*center)/(h*width))**2)
                a=np.fft.irfft(np.fft.rfft(a,32768)*response)[:N]
                rest=[]
                for _ in range(pick([0,0,0,1,1,2,3])):
                    k=pick([k for k in bank if k not in [low,high,*rest]])
                    a+=key(k)*rng.uniform(.45,1.18)
                    rest.append(k)
                if rng.random()<.55:
                    # A real, already sounding tail. This note did not
                    # strike again at the event we are scoring.
                    k=pick(list(bank))
                    prev=pick(bank[k])[rng.integers(2800,5700):]
                    a[:len(prev)]+=prev*rng.uniform(.06,.72)*np.exp(-np.arange(len(prev))/9200)
                if rng.random()<.33:
                    t=np.maximum(0,TIME-rng.uniform(.0,.05))
                    a+=rng.uniform(.05,.93)*(1-np.exp(-t/.045))*np.sin(2*np.pi*center*t)*np.exp(-t*3)
                eq=np.exp(np.interp(FREQ,np.arange(0,22500,180),rng.normal(0,.31,125)))
                delay=rng.integers(50,1480)
                echo=rng.uniform(-.28,.35)
                gain=rng.uniform(.033,.195)
                rate=rng.normal(1,.0019)
                axis=np.arange(N)
                noise=rng.normal(0,rng.uniform(.00004,.0012),N)
                for state,y in enumerate((a,a+b)):
                    x=np.fft.irfft(np.fft.rfft(y,32768)*eq)[:N]
                    x[delay:]+=echo*x[:-delay]
                    x=np.interp((axis-ONSET)*rate+ONSET,axis,x)
                    x=np.tanh(x*gain) if i%2 else np.clip(x*gain,-1,1)
                    if stress:
                        labels.append('\t'.join(map(str,[i,low,state,0,*rest])))
                    else:
                        f.write(np.array([i,low,state],'<f4').tobytes())
                    f.write((x+noise).astype('<f4').tobytes())
        if stress:(folder/'stress.tsv').write_text('\n'.join(labels)+'\n')
        print(name,count,'matched pairs',flush=True)

if __name__=='__main__':generate(*map(Path,sys.argv[1:]))
