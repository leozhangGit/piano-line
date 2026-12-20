"""Fit partial tracks from development attacks, then learn note support."""
from pathlib import Path
import sys,json
import numpy as np
from train_v2 import spectrum
from fit_v5 import train

def tracks(folder):
    banks=[]
    for name,count in [('u1',164),('stein',175)]:
        clips=sorted((folder/name).glob('*.raw'))
        assert len(clips)==count
        keys=[[] for _ in range(88)]
        for p in clips:
            x=np.fromfile(p,'<f4')
            # Frame ends span 93 to 163 ms after the nominal attack. Average
            # over small onset offsets to smooth beat phases and timing jitter.
            s=np.stack([spectrum(np.stack([x[k+j:k+j+4096] for j in (-384,0,384)])).mean(0)
                        for k in (1984,3520,5056)])
            s[:,:2]=0
            keys[int(p.name.split('-')[0])-21].append(s/np.linalg.norm(s))
        if not banks:fallback=keys
        pitches=[]
        for idx,clips in enumerate(keys):
            frames=np.mean(clips or fallback[idx],axis=0)
            y=frames.mean(0)
            peaks=np.where((y[1:-1]>y[:-2])&(y[1:-1]>=y[2:]))[0]+1
            fundamental=440*2**((idx+21-69)/12)*4096/44100
            modes=[]
            for k in peaks[np.argsort(-y[peaks])]:
                if y[k]<.012*y.max() or len(modes)>=12:break
                # Allow stretched upper partials, but ignore non-harmonic
                # mechanical transients and unrelated room peaks.
                h=max(1,round(k/fundamental))
                if abs(k-h*fundamental)>max(1.4,min(.49*fundamental,k*.025)):continue
                levels=frames[:,k]
                modes.append([int(k),*[round(float(v),6) for v in levels]])
            assert modes,idx
            pitches.append(modes)
        banks.append(pitches)
    return banks

if __name__=='__main__':
    folder,out,*files=map(Path,sys.argv[1:])
    model={'tracks':tracks(folder)}
    if files:
        data=np.concatenate([np.fromfile(p,'<f4').reshape(-1,41) for p in files])
        assert np.isfinite(data).all()
        model['cost']=train(data)
    payload=json.dumps(model,allow_nan=False,separators=(',',':'))
    out.write_text('const pianoV51='+payload+";\nif(typeof module!=='undefined')module.exports=pianoV51;\n" if files else payload)
