"""Train a compact multilabel pitch verifier on development sources only."""
import sys,json
from pathlib import Path
import numpy as np
from train_v2 import read_u1, read_stein, spectrum
from v3_takes import examples

def train(root,stein,out,variant='v4'):
    assert variant in ('v4','v41','v42')
    specialize=variant=='v42'
    u1_only=variant!='v4'
    rng=np.random.default_rng(410)
    clips=[(int(p.name[:2])+20,read_u1(p)) for p in sorted((Path(root)/'u1-recording/keys').glob('??-*.wav'))]
    assert len(clips)==88
    clips.extend((k,x) for _,k,_,use,x in examples(root) if use)
    split=len(clips)
    if not u1_only:
        clips.extend((int(p.stem.split('-')[0]),read_stein(p)) for p in sorted(Path(stein).glob('*.aiff')) if p.stem.endswith(('-pp','-ff')))
        assert len(clips)-split==175
    labels=np.array([k-21 for k,x in clips])
    # Vary the analysis offset and the relative strength of the harmonics.
    bank=[]
    for k,x in clips:
        frames=spectrum(np.stack([x[i:i+4096] for i in range(0,5601,400)]))
        frames[:,:2]=0
        bank.append([frames[i:i+6].mean(0) for i in range(10)])
    bank=np.asarray(bank,np.float32)
    rms=np.array([np.std(x[:8820]) for _,x in clips],dtype='f')
    bank/=rms[:,None,None]
    bank/=np.median(np.linalg.norm(bank,axis=2))
    n=256
    w=np.zeros((801,88),np.float32)
    if specialize:
        src=Path(__file__).resolve().parents[1]/'models/v4.js'
        scale,weights=json.loads(src.read_text().split('=',1)[1].split(';',1)[0])
        w[:]=np.asarray(weights).reshape(w.shape)*scale
        rng=np.random.default_rng(412)
    m=np.zeros_like(w)
    v=np.zeros_like(w)
    rows=np.arange(n)
    steps=1400 if specialize else 5000
    lr=.006 if specialize else .035
    for step in range(steps):
        sel=rng.random(n)<.32
        def pick():
            if u1_only:
                return np.where(rng.random(n)<.7,rng.integers(88,size=n),rng.integers(split,size=n))
            return np.where(sel,rng.integers(split,len(clips),n),
                            np.where(rng.random(n)<.7,rng.integers(88,size=n),rng.integers(split,size=n)))
        count=rng.integers(1,6,n)
        target=np.zeros((n,88),'f')
        energy=np.zeros((n,800),'f')
        for voice in range(5):
            idx=pick()
            active=count>voice
            target[rows[active],labels[idx[active]]]=1
            x=bank[idx,np.clip(np.rint(rng.normal(2.3,1.65,n)).astype(int),0,9)]
            x=x*np.exp(.15*rng.standard_normal((n,200),dtype=np.float32)).repeat(4,axis=1)
            gain=rng.uniform(.46,1,(n,1)).astype('f')
            energy+=(x*gain)**2*active[:,None]
        x=np.sqrt(energy)
        # Simulate spectral subtraction from previous strikes and room noise.
        floor=bank[pick(),rng.integers(0,10,n)]
        x=np.maximum(0,x-floor*rng.uniform(0,.18,(n,1)).astype("f")*(rng.random((n,1))<.35))
        x=x**.4
        x*=10/np.linalg.norm(x,axis=1,keepdims=True)
        x=np.column_stack((x,np.ones(n,'f')))
        err=1/(1+np.exp(-np.clip(x@w,-40,40)))
        err-=target
        g=x.T@err/n+0.000005*w
        m=.9*m+.1*g
        v=.995*v+.005*g*g
        w-=lr*(1-.8*step/steps)*m/(np.sqrt(v)+1e-7)
    assert np.isfinite(w).all()
    scale=float(np.abs(w).max())/127
    data=[scale,np.rint(w/scale).astype(int).ravel().tolist()]
    if u1_only:
        Path(out).write_text(json.dumps(data,separators=(',',':'),allow_nan=False))
        return
    Path(out).write_text('const pianoV4='+json.dumps(data,separators=(',',':'))+
                         ";\nif(typeof module!=='undefined')module.exports=pianoV4;\n")

if __name__=='__main__':
    train(*sys.argv[1:])
