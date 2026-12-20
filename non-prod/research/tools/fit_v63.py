"""Offline V6.3 training. Use only V6.2's explicit development allowlist."""
import json, sys
from pathlib import Path
import numpy as np
from fit_v62 import sources
from fit_v5 import train

RATE=44100
LENGTH=15360
STRIKE=LENGTH-14*512
HANN=np.hanning(4096)
FINE=np.hanning(8192)

def frames(x):
    # Former sound, hammer transient, two later frames and a high-resolution
    # view of the same attack. No audio after the initial decision is needed.
    ends=LENGTH-np.array([15,8,4,0])*512
    short=np.stack([x[k-4096:k] for k in ends])
    a=abs(np.fft.rfft(short*HANN)[:,:800])/4096
    b=abs(np.fft.rfft(x[-8192:]*FINE)[:1600])/8192
    return a,b

def prepare(root,folder):
    folder.mkdir(parents=True,exist_ok=True)
    rng=np.random.default_rng(630)
    def pick(a):return a[rng.integers(len(a))]
    tables=[];pools=[]
    for index,clips in enumerate(sources(root)):
        table={};pool={}
        for key,wave in clips:
            rms=np.sqrt(np.mean(wave[1984:9000]**2))
            if rms<1e-5:continue
            x=np.pad(wave[:18000]/rms,(STRIKE-1984+1800,2500))
            views=[]
            for delay in (-384,0,384):
                a,_=frames(x[1800+delay:1800+delay+LENGTH])
                b=a[1:]**.6
                b[:,:2]=0
                if np.linalg.norm(b[2])>1e-5:views.append(b/np.linalg.norm(b))
            if not views:continue
            table.setdefault(key,[]).append(np.mean(views,axis=0))
            pool.setdefault(key,[]).append(x)
        if not index:
            default=table
            assert len(table)==88
        bank=[]
        for key in range(21,109):
            v=np.mean(table.get(key,default[key]),axis=0)
            top=np.argsort(-np.sum(v*v,axis=0))[:40]
            v/=np.linalg.norm(v[:,top])
            bank.append([[int(i),*np.round(v[:,i],6).tolist()] for i in top])
        print('Attack bank',index,sum(map(len,pool.values())),'recordings',len(pool),'keys',flush=True)
        pools.append(pool);tables.append(bank)
    (folder/'hammer.json').write_text(json.dumps({'banks':tables},separators=(',',':')))
    seconds=np.arange(LENGTH)/RATE
    examples=26000
    modes=0;tails=0
    with (folder/'strikes.bin').open('wb') as f:
        for i in range(examples):
            pool=pools[int(rng.random()<.22)]
            keys=list(pool)
            n=1+i%5
            if i%11==0:n=1
            choices=keys
            if rng.random()<.36:
                lo=rng.integers(24,78)
                choices=[k for k in keys if lo<=k<=lo+18]
            truth=[pick(choices)]
            if n>1 and rng.random()<.52:
                k=truth[0]+pick([12,12,19,24,-12,7,1,2,-1,-19])
                if k in pool:truth.append(k)
            while len(truth)<n:
                k=pick(choices)
                if k not in truth:truth.append(k)
            x=np.zeros(LENGTH)
            shift=int(rng.integers(-768,769))
            for j,k in enumerate(truth):
                y=pick(pool[k])
                a=1800+shift-(int(rng.integers(0,820)) if j else 0)
                x+=y[a:a+LENGTH]*(1 if not j else rng.uniform(.26,1.25))
            # Hard negatives include octaves, twelfths and neighboring pitches.
            fake=[]
            for _ in range(24):
                k=pick(truth)+pick([12,12,19,24,28,31,-12,-12,-19,-24,-7,-1,1,7,2,-2])
                if 21<=k<=108 and k not in truth+fake:fake.append(k)
                if len(fake)==2:break
            if not fake:fake=[pick([k for k in keys if k not in truth])]
            # A prior sound with a natural ringing tail, already present before
            # this attack. It is not a new target even when loud.
            if rng.random()<.31:
                k=pick([k for k in keys if k not in truth])
                w=pick(pool[k])[STRIKE+1800:]
                b=int(rng.integers(500,2600))
                y=w[b:b+LENGTH]
                if len(y)>=STRIKE+3000:
                    scale=rng.uniform(.08,.78)*np.exp(-seconds[:len(y)]*rng.uniform(.3,4))
                    x[:len(y)]+=y*scale
                    if k not in fake:fake[-1]=k
                    tails+=1
            # Approximate sympathetic response as one or two narrow modes
            # with a slow rise. Deliberately no independent hammer transient.
            if rng.random()<.35:
                k=pick(fake)
                t=np.maximum(0,seconds-(STRIKE-shift)/RATE-rng.uniform(0,.034))
                frequency=440*2**((k-69)/12)*rng.uniform(.997,1.004)
                env=(1-np.exp(-t/rng.uniform(.025,.11)))*np.exp(-rng.uniform(.5,4)*t)
                p=2*np.pi*frequency*t
                x+=rng.uniform(.05,.48)*env*(np.sin(p)+rng.uniform(0,.29)*np.sin(2.002*p))
                modes+=1
            x*=rng.uniform(.035,.29)
            if i%3==0:x=np.tanh(x*1.7)
            else:np.clip(x,-1,1,out=x)
            x+=rng.normal(0,rng.uniform(.00001,.0018),len(x))
            a,b=frames(x)
            eq=np.exp(np.interp(np.arange(1600),np.arange(81)*20,rng.normal(0,.24,81)))
            a*=eq[::2];b*=eq
            # Some first estimates miss a real key or have no distractor.
            candidates=truth.copy()
            if n>=2 and rng.random()<.21:candidates.pop(rng.integers(n))
            if len(candidates)<2 or rng.random()<.85:candidates+=fake[:1+int(rng.random()<.36)]
            rng.shuffle(candidates)
            header=truth+[0]*(5-len(truth))+candidates+[0]*(7-len(candidates))
            np.array(header,'<f4').tofile(f)
            a.astype('<f4').tofile(f);b.astype('<f4').tofile(f)
        # Counterfactual pairs. The chord, level, timing, EQ and key list
        # stay fixed. In the second example one key actually strikes.
        for i in range(7500):
            pool=pools[int(rng.random()<.20)]
            keys=list(pool)
            distance=pick([12,12,12,19,19,24,28,31,7,1,-12,-12,-19,-24])
            lower=pick([k for k in keys if k+distance in pool])
            test=lower+distance
            rest=[lower]
            n=1+i%4
            while len(rest)<n:
                k=pick(keys)
                if k not in rest and k!=test:rest.append(k)
            candidates=rest+[test]
            rng.shuffle(candidates)
            shift=int(rng.integers(-460,601))
            x=np.zeros(LENGTH)
            for k in rest:
                start=1800+shift-int(rng.integers(0,400))
                x+=pick(pool[k])[start:start+LENGTH]*rng.uniform(.7,1.24)
            if i%3==0:
                t=np.maximum(0,seconds-(STRIKE-shift)/RATE)
                p=t*2*np.pi*440*2**((test-69)/12)*rng.uniform(.998,1.002)
                x+=rng.uniform(.08,.48)*(1-np.exp(-t/.065))*np.sin(p)
            strength=rng.uniform(.05,.26)
            eq=np.exp(np.interp(np.arange(1600),np.arange(81)*20,rng.normal(0,.18,81)))
            x+=rng.normal(0,.003,len(x))
            start=1800+shift-int(rng.integers(0,610))
            y=pick(pool[test])[start:start+LENGTH]*rng.uniform(.24,1.08)
            for truth,mix in [(rest,x),(rest+[test],x+y)]:
                wave=mix*strength
                a,b=frames(np.tanh(wave*1.6) if i%5==0 else np.clip(wave,-1,1))
                a*=eq[::2];b*=eq
                header=truth+[0]*(5-len(truth))+candidates+[0]*(7-len(candidates))
                np.array(header,'<f4').tofile(f)
                a.astype('<f4').tofile(f);b.astype('<f4').tofile(f)
    print(examples,'mixes',modes,'resonances',tails,'tails and 7500 matched pairs',flush=True)

def fit(folder,target):
    model=json.loads((folder/'hammer.json').read_text())
    width=int((folder/'width').read_text())
    data=np.fromfile(folder/'events.bin','<f4').reshape(-1,width+1)
    assert np.isfinite(data).all()
    print(len(data),'rows',int(data[:,0].sum()),'positive',width,'features',flush=True)
    model['classifier']=[np.round(v,6).tolist() for v in train(data)]
    target.write_text('const pianoV63='+json.dumps(model,separators=(',',':'),allow_nan=False)+
                      ";\nif(typeof module!=='undefined')module.exports=pianoV63;\n")

if __name__=='__main__':
    op,a,b=sys.argv[1:]
    {'prepare':prepare,'fit':fit}[op](Path(a),Path(b))
