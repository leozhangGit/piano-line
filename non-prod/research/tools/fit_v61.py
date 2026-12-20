"""Estimate four-frame acoustic templates on development notes only.
The gain units of the future frames are fixed by the first two spectra.
"""
import json, sys
from pathlib import Path
import numpy as np
from train_v2 import read_u1, read_stein, spectrum
from v3_takes import examples
from fit_v5 import train

def stein_attack(path):
    # A brief mechanical click can precede the hammer by hundreds of ms.
    # Align to the first sustained 10 ms energy rise in the isolated take.
    x=read_stein(path)[1984:]
    n=min(len(x)//441,120)
    level=np.linalg.norm(x[:441*n].reshape(n,441),axis=1)
    active=level>.20*level.max()
    good=np.flatnonzero(active[:-1]&active[1:])
    start=441*good[0] if good.size else 0
    return np.pad(x[start:],(1984,0))

def prepare(root, out):
    files=sorted((root/'u1-recording/keys').glob('??-*.wav'))
    primary=[(int(p.name[:2])+20,read_u1(p)) for p in files]
    assert [k for k,x in primary]==list(range(21,109))
    # Additional clips are cut to 350 ms by the V3 development loader.
    # Keep only the reviewed development subset, including tapered repeats.
    extra=[(k,x) for label,k,t,eligible,x in examples(root) if eligible]
    stein=[(int(p.stem.split('-')[0]),stein_attack(p)) for p in sorted((root/'train').glob('*.aiff'))
           if p.stem.endswith(('-pp','-ff'))]
    assert (len(extra),len(stein))==(76,175)
    out.mkdir(parents=True,exist_ok=True)
    shifts=(-512,-256,0,256,512)
    # Last attack frame ends 163 ms after nominal onset. First forecast
    # window starts 104 ms after that frame's start, with no overlap.
    offsets=[1984+round(.163*44100)+512*h-4096 for h in (-4,0,9,13)]
    banks=[]
    for instrument,clips in enumerate([primary+extra,stein]):
        groups=[[] for _ in range(88)]
        pool=[]
        for k,x in clips:
            if len(x)<offsets[-1]+4096+512:
                # The shorter examples still supply sets of four aligned
                # early/late frames, with earlier offsets to avoid padding.
                jitter=[j for j in range(-1024,513,256)
                        if offsets[0]+j>=0 and offsets[-1]+4096+j<=len(x)]
            else: jitter=shifts
            for j in jitter:
                f=spectrum(np.stack([x[b+j:b+j+4096] for b in offsets]))
                f[:,:2]=0
                norm=np.linalg.norm(f[:2])
                if norm<1e-6 or np.linalg.norm(f[3])<norm*.035:continue
                if np.linalg.norm(f[2:])>2*norm:continue
                f/=norm
                pool.append(np.r_[k, f.ravel()])
                groups[k-21].append(f)
        if not instrument: fallback=groups
        pitches=[]
        for i,group in enumerate(groups):
            f=np.mean(group or fallback[i],axis=0)
            # Retain partials with energy in either stage. One normalization
            # per key preserves the measured decay and the spectral changes.
            top=np.argsort(-np.sum(f*f,axis=0))[:56]
            f/=np.linalg.norm(f[:2,top])
            pitches.append([[int(b),*[round(v,6) for v in f[:,b]]] for b in top])
        banks.append(pitches)
        np.asarray(pool,dtype='<f4').tofile(out/('stein.bin' if instrument else 'u1.bin'))
        print('U1' if not instrument else 'Steinway',len(clips),'sources',len(pool),'usable frame sets')
    (out/'forecast.json').write_text(json.dumps({'banks':banks},separators=(',',':')))

def fit(folder, target):
    model=json.loads((folder/'forecast.json').read_text())
    data=np.fromfile(folder/'trials.bin','<f4').reshape(-1,21)
    assert np.isfinite(data).all()
    print('Verification rows',len(data),'positive',int(data[:,0].sum()))
    model['support']=[np.round(v,6).tolist() for v in train(data)]
    target.write_text('const pianoV61='+json.dumps(model,separators=(',',':'))+
                      ";\nif(typeof module!=='undefined')module.exports=pianoV61;\n")

if __name__=='__main__':
    command,a,b=sys.argv[1:]
    {'prepare':prepare,'fit':fit}[command](Path(a),Path(b))
