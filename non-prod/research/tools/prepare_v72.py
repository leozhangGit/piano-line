"""Paired reconstructions with the same lower strikes, room, noise and
previous tails. The comparison differs only by one additional key.
Inputs are restricted to the explicit V7.1 development source list.
"""
from pathlib import Path
import sys
import numpy as np
from fit_v62 import sources
from fit_v63 import LENGTH,STRIKE,RATE,HANN,FINE

N=32768
HZ=np.fft.rfftfreq(N,1/RATE)
WINDOWS=LENGTH-np.array([15,8,4,0])[:,None]*512-4096+np.arange(4096)
TIME=(np.arange(LENGTH)-STRIKE)/RATE
INTERVALS=[12,12,12,19,19,19,24,24,28,31,34,36,38,40,42,43]

def bank(clips):
    result={}
    for key,src in clips:
        x=src[:37000]/np.sqrt(np.mean(src[1984:9000]**2))
        x[:1984]*=np.clip((np.arange(1984)-950)/790,0,1)
        result.setdefault(key,[]).append(np.pad(x,(STRIKE-1984+3200,8000)))
    return result

def generate(root,folder,shard,count):
    assert 0<=shard<=9
    folder.mkdir(parents=True,exist_ok=True)
    u,s=sources(root)
    assert (len(u),len(s))==(176,175)
    primary=bank(u[:140]);stein=bank(s)
    reserved=bank(u[140:]) if shard>=8 else None
    rng=np.random.default_rng(720045+shard)
    pick=lambda a: a[rng.integers(len(a))]
    with (folder/f'{shard}.bin').open('wb') as f:
        for i in range(count):
            hold=shard>=8 and i%2==0
            pool=reserved if hold else stein if rng.random()<.22 else primary
            keys=list(pool)
            if rng.random()<.86:
                while True:
                    gap=pick(INTERVALS)
                    possible=[n for n in keys if n+gap in pool]
                    if possible:break
                low=pick(possible);target=low+gap
            else:
                low=pick(keys);target=pick([n for n in keys if n!=low])
            context=[low]
            for _ in range(pick([0,0,0,0,1,1,1,2,2,3])):
                opts=[n for n in keys if n not in context and n!=target]
                related=[n for n in opts if abs(n-low)<=12 or n-low in INTERVALS]
                context.append(pick(related if related and rng.random()<.68 else opts))
            shift=rng.integers(-650,1150)
            def strike(k):
                start=3200+shift-rng.integers(-300,480)
                x=pick(pool[k])[start:start+LENGTH]
                eq=np.exp(np.interp(HZ,np.geomspace(35,15000,28),rng.normal(0,rng.uniform(.02,.38),28)))
                return np.fft.irfft(np.fft.rfft(x,N)*eq)[:LENGTH]
            a=strike(low)
            center=440*2**((target-69)/12)*rng.uniform(.993,1.009)
            if rng.random()<.67:
                width=max(6,center*rng.uniform(.015,.11))
                response=1+rng.uniform(.45,5)/(1+((HZ-center)/width)**2)
                for m in [2,3]:
                    response+=rng.uniform(0,1.4)/(1+((HZ-center*m)/(width*m))**2)
                a=np.fft.irfft(np.fft.rfft(a,N)*response)[:LENGTH]
            a*=rng.uniform(.45,1.12)
            for k in context[1:]:a+=strike(k)*rng.uniform(.25,1.12)
            b=strike(target)*rng.uniform(.15,1.08)
            if rng.random()<.58:
                for _ in range(pick([1,1,2,3])):
                    k=pick([pick(keys),pick(keys),low,target])
                    start=3200+rng.integers(4100,15100)
                    prev=pick(pool[k])[start:start+LENGTH]
                    a[:len(prev)]+=prev*rng.uniform(.06,.75)*np.exp(-np.arange(len(prev))/rng.uniform(6000,35000))
            if rng.random()<.23:
                t=np.maximum(0,TIME+shift/RATE-rng.uniform(0,.045))
                a+=rng.uniform(.05,.91)*np.sin(2*np.pi*center*t)*(1-np.exp(-30*t))*np.exp(-t*4)
            a+=rng.normal(0,rng.uniform(0,.018),LENGTH)
            gain=rng.uniform(.025,.17);delay=rng.integers(60,1500)
            echo=rng.uniform(-.26,.27);axis=(np.arange(LENGTH)-STRIKE)*(1+rng.normal(0,.0018))+STRIKE
            for label,x in enumerate((a,a+b)):
                y=np.interp(axis,np.arange(LENGTH),x)
                y[delay:]+=echo*y[:-delay]
                y=np.clip(y*gain,-1,1)
                short=np.abs(np.fft.rfft(y[WINDOWS]*HANN)[:,:800])/4096
                fine=np.abs(np.fft.rfft(y[-8192:]*FINE)[:1600])/8192
                header=[i,label,target,int(hold),*context,*([0]*(4-len(context)))]
                f.write(np.concatenate([header,short.ravel(),fine]).astype('<f4').tobytes())
    print(shard,count,'pairs',flush=True)

if __name__=='__main__':
    generate(Path(sys.argv[1]),Path(sys.argv[2]),int(sys.argv[3]),int(sys.argv[4]))
