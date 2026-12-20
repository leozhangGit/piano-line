"""Matched one-to-five-key scenes for a shared harmonic-family model.
Only fit_v62's explicitly named development sources are eligible. Each
group stays together. The reference chord is separate from the inputs.
"""
import sys
from pathlib import Path
import numpy as np
from fit_v62 import sources
from fit_v63 import HANN,FINE,RATE,STRIKE,LENGTH

OFFSETS=tuple(round(12*np.log2(p)) for p in range(2,13))
ENDS=LENGTH-np.array([15,8,6,4,2,0])*512
WINDOWS=ENDS[:,None]-4096+np.arange(4096)
AXIS=np.arange(LENGTH)
HZ=np.fft.rfftfreq(32768,1/RATE)
TIME=(AXIS-STRIKE)/RATE

def bank(clips):
    result={}
    for key,v in clips:
        rms=np.sqrt(np.mean(v[1984:9000]**2))
        if rms<1e-5:continue
        x=np.pad(v[:20000]/rms,(STRIKE-1984+2400,3500))
        result.setdefault(key,[]).append(x)
    return result

def generate(root,folder,index):
    folder.mkdir(parents=True,exist_ok=True)
    u1,other=sources(root)
    assert (len(u1),len(other))==(176,175)
    base=bank(u1[:-36])
    reserve=bank(u1[-36:])
    alt=bank(other)
    if index not in range(17):raise ValueError('Use indices 0 to 16. Shard 8 is development only.')
    seed=70170+index
    rng=np.random.default_rng(seed)
    pick=lambda a:a[rng.integers(len(a))]
    count=2400 if index==8 else 3200
    stats=np.zeros((len(OFFSETS),2),int)
    with (folder/f'{index}.bin').open('wb') as f:
        for i in range(count):
            heldout=index==8 and i%2==0
            src=reserve if heldout else alt if rng.random()<.22 else base
            keys=list(src)
            # Choose a harmonic first, then sample uniformly across its range.
            options=[j for j,d in enumerate(OFFSETS) if any(k+d in src for k in keys)]
            j=pick([p for p in (0,0,0,1,1,1,2,3) if p in options]) if rng.random()<.63 else pick(options)
            low=pick([k for k in keys if k+OFFSETS[j] in src])
            high=low+OFFSETS[j]
            family=[low+d for d in OFFSETS if low+d in src]
            extra=[k for k in family if k!=high]
            partners=[]
            if extra and rng.random()<.32:
                partners.append(pick(extra))
                if len(extra)>1 and rng.random()<.25:
                    partners.append(pick([k for k in extra if k not in partners]))
            rest=[]
            for _ in range(min(3-len(partners),pick([0,0,0,1,1,2,3]))):
                choices=[k for k in keys if k!=low and k not in rest and k-low not in OFFSETS]
                close=[k for k in choices if abs(k-low)<=16]
                if choices:rest.append(pick(close if close and rng.random()<.57 else choices))
            # Context is what the tracker could hear outside this family.
            context=rest.copy()
            if rest and rng.random()<.2:context.pop()
            if len(context)<3 and rng.random()<.075:
                choices=[k for k in keys if k!=low and k not in rest and k-low not in OFFSETS]
                if choices:context.append(pick(choices))
            shift=rng.integers(-720,720)
            def voice(k):
                offset=2400+shift-rng.integers(0,705)
                return pick(src[k])[offset:offset+LENGTH]
            a=voice(low).copy()
            b=voice(high)*rng.uniform(.20,1.15)
            if rng.random()<.22:a*=rng.uniform(.35,.94)
            center=440*2**((low-69)/12)*(j+2)*rng.uniform(.995,1.007)
            if rng.random()<.59:
                width=max(6,center*rng.uniform(.012,.115))
                boost=rng.uniform(.5,5.5)
                response=1+boost/(1+((HZ-center)/width)**2)
                for m in (2,3):
                    response+=boost*rng.uniform(0,.45)/(1+((HZ-m*center)/(width*m))**2)
                a=np.fft.irfft(np.fft.rfft(a,32768)*response)[:LENGTH]
            if index>8:
                # Vary brightness independently for each hammer. Change
                # relative partial strengths without inventing new keys.
                for wav in [a,b]:
                    knots=np.geomspace(45,12500,22)
                    spectrum=np.interp(HZ,knots,rng.normal(0,.34,len(knots)))
                    spectrum+=np.clip(np.log2(np.maximum(100,HZ)/550),-2,3)*rng.uniform(-.19,.19)
                    wav[:]=np.fft.irfft(np.fft.rfft(wav,32768)*np.exp(spectrum))[:LENGTH]
                if i%2:
                    # Independent lower-string partials can be strong in
                    # combinations, even when no upper key is struck.
                    for harmonic in [2,3,4]:
                        freq=440*2**((low-69)/12)*harmonic
                        if freq>=8400 or rng.random()>.56:continue
                        a=np.fft.irfft(np.fft.rfft(a,32768)*(1+rng.uniform(.4,3.3)/
                          (1+((HZ-freq)/max(8,.05*freq))**2)))[:LENGTH]
            for k in rest+partners:a+=voice(k)*rng.uniform(.28,1.15)
            if rng.random()<.44:
                k=pick([high,low,pick(keys),pick(keys)])
                tail=pick(src[k])[STRIKE+2400+rng.integers(600,3400):][:LENGTH]
                a[:len(tail)]+=tail*rng.uniform(.05,.67)*np.exp(-AXIS[:len(tail)]/rng.uniform(4500,27000))
            if rng.random()<.36:
                t=np.maximum(0,TIME+shift/RATE-rng.uniform(.0,.046))
                angle=2*np.pi*center*t
                a+=rng.uniform(.04,1.25)*(1-np.exp(-t/rng.uniform(.018,.09)))*np.exp(-t*3)*(np.sin(angle)+rng.uniform(0,.37)*np.sin(angle*2.003))
            a+=rng.normal(0,rng.uniform(.0001,.019),LENGTH)
            eq=np.exp(np.interp(np.arange(1600),np.arange(81)*20,rng.normal(0,rng.uniform(.04,.37),81)))
            delay=rng.integers(60,1520)
            echo=rng.uniform(-.32,.32)
            level=rng.uniform(.028,.195)
            rate=1+rng.normal(0,.0018)
            axis=(AXIS-STRIKE)*rate+STRIKE
            for state,x in enumerate((a.copy(),a+b)):
                if i%4:x=np.interp(axis,AXIS,x)
                x[delay:]+=echo*x[:-delay]
                x=np.tanh(x*level) if i%3==0 else np.clip(x*level,-1,1)
                z=np.fft.rfft(x[WINDOWS]*HANN)[:,:800]/4096*eq[::2]
                fine=abs(np.fft.rfft(x[-8192:]*FINE)[:1600])/8192*eq
                played=partners+([high] if state else [])
                labels=[int(low+d in played) for d in OFFSETS]
                header=[low,*context,*([0]*(3-len(context))),j,state,int(heldout),*labels]
                f.write(np.concatenate([header,abs(z[0]),fine,z[1:].real.ravel(),z[1:].imag.ravel()]).astype('<f4').tobytes())
                stats[j,state]+=1
    print(index,seed,stats[:,0].tolist(),stats.sum(),'scenes',flush=True)

if __name__=='__main__':generate(Path(sys.argv[1]),Path(sys.argv[2]),int(sys.argv[3]))
