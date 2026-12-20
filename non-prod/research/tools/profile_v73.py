"""Measure partial frequencies and relative powers on the 88 U1 calibration keys."""
import sys,json
from pathlib import Path
import numpy as np
from fit_v62 import sources

def profile(root,folder):
    u,_=sources(root)
    hz=np.fft.rfftfreq(65536,1/44100)
    table=[]
    for key,x in u[:88]:
        f=440*2**((key-69)/12)
        z=x[1984:1984+9600]
        a=abs(np.fft.rfft(z*np.hanning(len(z)),65536))
        norm=np.sqrt((a[30:12500]**2).sum())
        partials=[]
        for p in range(1,25):
            target=p*f
            radius=min(f*.36,3+target*.018)
            bins=np.flatnonzero((hz>=target-radius)&(hz<=target+radius*1.8)&(hz<8550))
            if not len(bins):break
            k=bins[np.argmax(a[bins]/(1+((hz[bins]-target)/radius)**2))]
            power=np.linalg.norm(a[k-7:k+8])/norm
            partials.append([round(float(hz[k] if power>.012 else target),3),round(float(power),5)])
        table.append(partials)
    assert len(table)==88
    (folder/'profile.json').write_text(json.dumps(table,separators=(',',':')))
if __name__=='__main__':profile(Path(sys.argv[1]),Path(sys.argv[2]))
