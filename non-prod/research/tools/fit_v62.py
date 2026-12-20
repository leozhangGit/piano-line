"""Build V6.2 spectra from an explicit development allowlist. See V62.md."""
import json, sys
from pathlib import Path
import numpy as np
from train_v2 import read_u1
from v3_takes import examples
from fit_v61 import stein_attack
from fit_v5 import train

N, BINS, RATE = 8192, 1600, 44100
WINDOW=np.hanning(N)
# End the first window 163 ms after onset, the second 13 hops later.
FIRST=round(.163*RATE)-N
LATER=13*512
def spectrum(y):
    x=np.stack([y[:N],y[LATER:LATER+N]])
    return abs(np.fft.rfft(x*WINDOW))[:,:BINS]/N

def sources(root):
    keys=sorted((root/'u1-recording/keys').glob('??-*.wav'))
    primary=[(int(p.name[:2])+20,read_u1(p)) for p in keys]
    assert [k for k,x in primary]==list(range(21,109))
    extra=[(k,x) for name,k,t,use,x in examples(root) if use]
    # Only the first two isolated strikes from each J1 file. No J1 chord
    # windows, no J2 labels and no directory scan of personal recordings.
    solo=[]
    refs=json.loads((root/'j1/refs.json').read_text())
    for name in ['1054','1055','1057','1058','1059','1060']:
        for i in range(2):
            r=refs[name][i]
            k,=r['keys']
            j=round(r['t']*RATE)-1984
            assert j>=0 and j+18000<round(refs[name][i+1]['t']*RATE)
            y=np.fromfile(root/'j1'/(name+'.raw'),'<i2',count=18000,offset=j*2)
            assert len(y)==18000 and abs(y.astype(float)).max()<32767
            solo.append((k,y/32768.))
    other=[(int(p.stem.split('-')[0]),stein_attack(p)) for p in sorted((root/'train').glob('*.aiff'))
           if p.stem.endswith(('-pp','-ff'))]
    assert (len(extra),len(solo),len(other))==(76,12,175)
    return [primary+extra+solo,other]

def prepare(root,folder):
    folder.mkdir(parents=True,exist_ok=True)
    pools=[];banks=[]
    for idx,clips in enumerate(sources(root)):
        bank={};frames={}
        for k,x in clips:
            rms=np.sqrt(np.mean(x[1984:9000]**2))
            if rms<1e-5:continue
            # Pad only outside the known source. Offset the short development
            # excerpts earlier to keep the late frame inside the recording.
            b=min(len(x)-N-LATER,1984+FIRST)
            if b<0:continue
            y=x[b:b+N+LATER]
            f=spectrum(y)
            if np.linalg.norm(f[1])>2*np.linalg.norm(f[0]) or np.linalg.norm(f[1])<.04*np.linalg.norm(f[0]):continue
            bank.setdefault(k,[]).append(np.pad(y/rms,(1600,1600)))
            f[:,:4]=0
            f=f**.6
            frames.setdefault(k,[]).append(f/np.linalg.norm(f[0]))
        if not idx:
            assert len(frames)==88
            default=frames
        print('instrument',idx,'usable sources',sum(map(len,bank.values())),'keys',len(frames))
        table=[]
        for k in range(21,109):
            f=np.mean(frames.get(k,default[k]),axis=0)
            top=np.argsort(-np.sum(f*f,axis=0))[:56]
            f/=np.linalg.norm(f[0,top])
            table.append([[int(b),float(round(f[0,b],6)),float(round(f[1,b],6))] for b in top])
        pools.append(bank);banks.append(table)
    (folder/'profiles.json').write_text(json.dumps(dict(banks=banks),separators=(',',':')))
    rng=np.random.default_rng(620)
    def pick(lst):return lst[rng.integers(len(lst))]
    with (folder/'mixtures.bin').open('wb') as out:
        for i in range(14000):
            pool=pools[int(rng.random()>.78)]
            n=1+i%5
            ks=list(pool)
            if rng.random()<.42:
                lo=int(rng.integers(27,76));ks=[k for k in ks if lo<=k<=lo+25]
            keys=[pick(ks)]
            if n>1 and rng.random()<.32:
                u=keys[0]+pick([12,12,19,24,7,1,2,-12])
                if u in pool:keys.append(u)
            while len(keys)<n:
                k=pick(ks)
                if k not in keys:keys.append(k)
            y=np.zeros(N+LATER)
            shift=int(rng.integers(-600,601))
            for j,k in enumerate(keys):
                v=pick(pool[k]);b=1600+shift-int(rng.integers(0,811))
                g=1 if j==0 else rng.uniform(.28,1.1)
                y+=v[b:b+len(y)]*g
            y*=rng.uniform(.04,.26)
            y+=rng.normal(0,rng.uniform(0,.002),len(y))
            if i%3==1:y=np.tanh(y*1.6)
            else:np.clip(y,-1,1,out=y)
            f=spectrum(y)
            # Smooth changes in frequency response and partial amplitudes.
            eq=rng.normal(0,.25,81)
            f*=np.exp(np.interp(np.arange(BINS),np.arange(81)*20,eq))
            np.array(keys+[0]*(5-n),'<f4').tofile(out)
            f.astype('<f4').tofile(out)
    print('Generated 14000 analytic training examples')

def fit(folder,target):
    model=json.loads((folder/'profiles.json').read_text())
    cols=int((folder/'width').read_text())
    data=np.fromfile(folder/'features.bin','<f4').reshape(-1,cols+1)
    assert np.isfinite(data).all()
    print('Training rows',len(data),'positive',int(data[:,0].sum()),'inputs',cols)
    model['classifier']=[np.round(v,6).tolist() for v in train(data)]
    target.write_text('const pianoV62='+json.dumps(model,separators=(',',':'),allow_nan=False)+
                      ";\nif(typeof module!=='undefined')module.exports=pianoV62;\n")

if __name__=='__main__':
    op,a,b=sys.argv[1:]
    {'prepare':prepare,'fit':fit}[op](Path(a),Path(b))
