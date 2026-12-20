"""Export only the development source windows already allowlisted for V7.
The last 36 U1 windows are for development checks only. The generated
segments live outside the static site and are never shipped with it.
"""
from pathlib import Path
import sys
import numpy as np
from fit_v62 import sources

def prepare(root,out):
    u,s=sources(root)
    assert (len(u),len(s))==(176,175)
    out.mkdir(parents=True,exist_ok=True)
    for name,clips in [('u1',u[:88]),('extra',u[88:140]),('reserved',u[140:]),('stein',s)]:
        with (out/(name+'.f32')).open('wb') as f:
            for k,x in clips:
                level=np.sqrt(np.mean(x[1984:9000]**2))
                assert level>1.e-5
                y=x[:37000]*.085/level
                y[:1984]*=np.clip((np.arange(1984)-950)/790,0,1)
                y[-1200:]*=np.linspace(1,0,1200)
                np.array([k,len(y)],dtype='<f4').tofile(f)
                y.astype('<f4').tofile(f)
        print(name,len(clips))

if __name__=='__main__':prepare(*map(Path,sys.argv[1:]))
