"""Train a compact multilabel pitch verifier on development sources only."""
import sys,json
from pathlib import Path
import numpy as np
from train_v2 import read_u1, read_stein, spectrum
from v3_takes import examples

def train(root,stein,out):
    rng=np.random.default_rng(310)
    clips=[(int(p.name[:2])+20,read_u1(p)) for p in sorted((Path(root)/'u1-recording/keys').glob('??-*.wav'))]
    assert len(clips)==88
    clips.extend((k,x) for _,k,_,use,x in examples(root) if use)
    split=len(clips)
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
    bank/=np.linalg.norm(bank,axis=2,keepdims=True)
    n=256
    w=np.zeros((801,88),np.float32)
    m=w.copy()
    v=w.copy()
    rows=np.arange(n)
    for step in range(4500):
        sel=rng.random(n)<.32
        def pick():
            return np.where(sel,rng.integers(split,len(clips),n),
                            np.where(rng.random(n)<.7,rng.integers(88,size=n),rng.integers(split,size=n)))
        a,b=pick(),pick()
        solo=rng.random(n)<.38
        b[solo]=a[solo]
        def vary(idx):
            x=bank[idx,rng.integers(0,10,n)]
            return x*np.exp(.27*rng.standard_normal((n,200),dtype=np.float32)).repeat(4,axis=1)
        x=np.hypot(vary(a),vary(b)*rng.uniform(.10,1,(n,1)).astype("f"))
        # Simulate spectral subtraction from previous strikes and room noise.
        floor=bank[pick(),rng.integers(0,10,n)]
        x=np.maximum(0,x-floor*rng.uniform(0,.25,(n,1)).astype("f")*(rng.random((n,1))<.35))
        x=x**.4
        x*=10/np.linalg.norm(x,axis=1,keepdims=True)
        x=np.column_stack((x,np.ones(n,'f')))
        err=1/(1+np.exp(-np.clip(x@w,-40,40)))
        err[rows,labels[a]]-=1
        both=labels[b]!=labels[a]
        err[rows[both],labels[b[both]]]-=1
        g=x.T@err/n+0.000005*w
        m=.9*m+.1*g
        v=.995*v+.005*g*g
        w-=.035*(1-.8*step/4500)*m/(np.sqrt(v)+1e-7)
    assert np.isfinite(w).all()
    scale=float(np.abs(w).max())/127
    data=[scale,np.rint(w/scale).astype(int).ravel().tolist()]
    Path(out).write_text('const pianoV31='+json.dumps(data,separators=(',',':'))+
                         ";\nif(typeof module!=='undefined')module.exports=pianoV31;\n")

if __name__=='__main__':
    train(*sys.argv[1:])
