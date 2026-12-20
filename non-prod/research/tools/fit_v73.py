"""A small classifier for the octave and harmonic motion.
Pairs stay together in the development split and within each minibatch.
"""
from pathlib import Path
import json,sys
import numpy as np

from fit_v72 import forward, objective

def load(folder,ids):
    a=np.concatenate([np.fromfile(folder/f'{j}.features','<f4').reshape(-1,214) for j in ids])
    assert (a[::2,0]==0).all() and (a[1::2,0]==1).all()
    assert (a[::2,1:12]==a[1::2,1:12]).all()
    assert np.isfinite(a).all()
    return a[:,12:].copy(),a[:,:1].copy(),a[:,4].copy()

def main(folder):
    x,y,flag=load(folder,range(8))
    test,labels,reserve=load(folder,[8])
    assert not flag.any() and len(x)==64000 and len(test)==4800
    mu=x.mean(0,dtype='d').astype('f');std=x.std(0,dtype='d').astype('f').clip(.0005)
    for a in [x,test]:
        a-=mu;a/=std;np.clip(a,-6,6,out=a)
    rng=np.random.default_rng(73162)
    p=[]
    for n,k in [(202,96),(96,48),(48,1)]:
        p.extend([rng.normal(0,np.sqrt(1.5/n),(n,k)).astype('f'),np.zeros(k,'f')])
    print('parameters',sum(w.size for w in p),'cases',len(x),'dev',len(test))
    m=[np.zeros_like(w) for w in p];v=[a.copy() for a in m]
    best=np.inf;step=0
    for epoch in range(32):
        lr=.0017 if epoch<15 else .00065 if epoch<24 else .00022
        ids=(2*rng.permutation(len(x)//2)[:,None]+[0,1]).reshape(-1,256)
        for idx in ids:
            a=x[idx];b=y[idx]
            z,h,j=forward(a,p)
            dz=1/(1+np.exp(-z.clip(-50,50)))-b
            # Prefer the actual additional hammer over the same chord
            # with only boosted lower partials.
            gap=z[1::2]-z[::2]
            rank=.28/(1+np.exp((gap-1).clip(-50,50)))
            dz[::2]+=rank;dz[1::2]-=rank
            dz/=len(b)
            dj=(dz@p[4].T)*(j>0)
            dh=(dj@p[2].T)*(h>0)
            grads=(a.T@dh,dh.sum(0),h.T@dj,dj.sum(0),j.T@dz,dz.sum(0))
            step+=1
            alpha=lr*np.sqrt(1-.999**step)/(1-.9**step)
            for w,M,V,g in zip(p,m,v,grads):
                M*=.9;M+=.1*g;V*=.999;V+=.001*g*g
                w*=1-lr*.035
                w-=np.float32(alpha)*M/(np.sqrt(V)+1e-7)
        z=forward(test,p)[0]
        loss=objective(z,labels)
        print('epoch',epoch+1,'loss %.6f'%loss,'correct',int(((z>=0)==labels).sum()),flush=True)
        if loss<best:
            best=loss;winner=[a.copy() for a in p]
    layers=[]
    for w,b in zip(winner[::2],winner[1::2]):
        scale=np.maximum(np.abs(w).max(0),1e-7)/127
        q=np.rint(w/scale).clip(-127,127).astype('int8')
        w[:]=q*scale
        layers.append([q.ravel().tolist(),scale.tolist(),b.tolist()])
    z=forward(test,winner)[0]
    print('quantized loss',objective(z,labels),'correct',int(((z>=0)==labels).sum()))
    for cutoff in [-8,-7,-6,-5,-4,-3,-2,-1,0]:
        drop=z<cutoff
        print('below',cutoff,'correct removals',int(drop[::2].sum()),'false removals',int(drop[1::2].sum()),'out of',len(test)//2,'each')
    z.astype('<f4').tofile(folder/'check.f32')
    model=dict(mean=mu.tolist(),scale=(1/std).tolist(),layers=layers)
    model=dict(profile=json.loads((folder/'profile.json').read_text()),network=model)
    (folder/'v73.js').write_text('const pianoV73='+json.dumps(model,allow_nan=False,separators=(',',':'))+";\nif(typeof module!=='undefined')module.exports=pianoV73;\n")

if __name__=='__main__':main(Path(sys.argv[1]))
