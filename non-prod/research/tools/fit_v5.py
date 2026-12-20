"""Generate V5 sustain spectra and learn the cost of retaining each candidate."""
import json,sys
from pathlib import Path
import numpy as np
from train_v2 import spectrum
from fit_v3 import bank

def templates(folder):
    banks=[]
    for name,count in [('u1',164),('stein',175)]:
        clips=sorted((folder/name).glob('*.raw'))
        assert len(clips)==count
        groups=[[] for _ in range(88)]
        for p in clips:
            x=np.fromfile(p,'<f4')
            # The sustain window ends 135 to 165 ms after the strike.
            y=spectrum(np.stack([x[i:i+4096] for i in (3840,4352,4864)])).mean(0)
            y[:2]=0
            y=y**.55
            groups[int(p.name.split('-')[0])-21].append(y/np.linalg.norm(y))
        if not banks: fallback=groups
        banks.append(bank([np.mean(g or fallback[i],axis=0) for i,g in enumerate(groups)]))
    return banks

def train(data):
    rng=np.random.default_rng(501)
    y=data[:,0]
    x=data[:,1:]
    mean=x.mean(0,dtype='d').astype('f')
    std=np.maximum(.0001,x.std(0,dtype='d')).astype('f')
    x=np.column_stack(((x-mean)/std,np.ones(len(x),'f')))
    d=x.shape[1]
    n=40
    params=rng.normal(0,.14,d*n+n+1).astype('f')
    a=params[:d*n].reshape(d,n)
    b=params[d*n:-1]
    m=np.zeros_like(params)
    v=m.copy()
    for t in range(4200):
        rows=rng.integers(0,len(x),512)
        z=x[rows]
        h=np.maximum(0,z@a)
        err=(1/(1+np.exp(-np.clip(h@b+params[-1],-40,40)))-y[rows])/len(rows)
        g=np.concatenate(((z.T@((h>0)*(err[:,None]*b))).ravel(),h.T@err,[err.sum()]))
        m=.9*m+.1*g
        v=.99*v+.01*g*g
        params-=.008*(1-.9*t/4200)*m/(np.sqrt(v)+1e-7)
    w=a[:-1]/std[:,None]
    return [(a[-1]-mean@w).tolist(),w.T.ravel().tolist(),b.tolist(),float(params[-1])]

if __name__=='__main__':
    folder,out,*files=map(Path,sys.argv[1:])
    model={'late':templates(folder)}
    if files:
        data=np.concatenate([np.fromfile(p,'<f4').reshape(-1,25) for p in files])
        assert np.isfinite(data).all()
        model['cost']=train(data)
    payload=json.dumps(model,allow_nan=False,separators=(',',':'))
    out.write_text('const pianoV5='+payload+";\nif(typeof module!=='undefined')module.exports=pianoV5;\n" if files else payload)
