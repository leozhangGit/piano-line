"""Supervised strike scoring on continuous sequences. The three sidecar
columns (ground truth, first-pass decision, pulse flag) never enter x.
"""
import sys,json,time
from pathlib import Path
import numpy as np

def load(path,shards):
    a=np.concatenate([np.fromfile(path/f'{s}.seq','<f4').reshape(-1,131) for s in shards])
    assert len(a)%12==0 and np.isfinite(a).all()
    return a[:,3:].copy(),a[:,0:1].copy()

def predict(x,p):
    w,b,v,c,u,e=p
    h=np.maximum(x@w+b,0)
    k=np.maximum(h@v+c,0)
    return k@u+e,h,k

def report(z,y):
    loss=np.logaddexp(0,z)-z*y
    print('loss %.6f'%loss.mean(),'correct pitch sets',np.sum(((z>=0)==y).reshape(-1,12).all(1)),'/',len(y)//12,
        'fp',np.sum((z>=0)&(y==0)),'fn',np.sum((z<0)&(y==1)),flush=True)
    return loss.mean()

def main(path):
    x,y=load(path,range(8))
    test,labels=load(path,[8])
    mu=x.mean(0,dtype='d').astype('f');std=x.std(0,dtype='d').astype('f').clip(.015)
    for a in [x,test]:
        a-=mu;a/=std;np.clip(a,-6,6,out=a)
    rng=np.random.default_rng(7101)
    p=[]
    for a,b in [(128,96),(96,48),(48,1)]:
        p.extend([rng.normal(0,np.sqrt(1.4/a),(a,b)).astype('f'),np.zeros(b,'f')])
    print('parameters',sum(w.size for w in p),'proposals',len(x)//12,'candidates',len(y),'true',int(y.sum()),flush=True)
    m=[np.zeros_like(u) for u in p];v=[a.copy() for a in m]
    start=time.monotonic();best=1;step=0
    for epoch in range(16):
        lr=.002 if epoch<7 else .0009 if epoch<12 else .00032
        # Include every positive and a uniform sample of negatives. Restore
        # the original class proportions in the loss.
        idx=np.flatnonzero((rng.random(len(x))<.36)|(y[:,0]>0))
        rng.shuffle(idx)
        for i in range(0,len(idx),512):
            ids=idx[i:i+512];a=x[ids];b=y[ids]
            pred,h,k=predict(a,p)
            dz=(1/(1+np.exp(-pred.clip(-50,50)))-b)*(1-.64*b)/len(b)
            dk=(dz@p[4].T)*(k>0)
            dh=(dk@p[2].T)*(h>0)
            grads=(a.T@dh,dh.sum(0),h.T@dk,dk.sum(0),k.T@dz,dz.sum(0))
            step+=1
            alpha=lr*np.sqrt(1-.999**step)/(1-.9**step)
            for w,M,V,g in zip(p,m,v,grads):
                M*=.9;M+=.1*g
                V*=.999;V+=.001*g*g
                w*=1-lr*.03
                w-=np.float32(alpha)*M/(np.sqrt(V)+1e-7)
        z=predict(test,p)[0]
        print('epoch',epoch+1,round(time.monotonic()-start,2),'s',end=' ')
        loss=report(z,labels)
        if loss<best:
            best=loss;winner=[a.copy() for a in p]
    layers=[]
    for w,b in zip(winner[::2],winner[1::2]):
        scale=np.maximum(np.abs(w).max(0),1e-7)/127
        q=np.rint(w/scale).clip(-127,127).astype('int8')
        w[:]=q*scale
        layers.append([q.ravel().tolist(),scale.tolist(),b.tolist()])
    z=predict(test,winner)[0]
    print('quantized',end=' ');report(z,labels)
    for cutoff in [-4,-3,-2,-1,0,1,2,3,4,5,6]:
        print('threshold',cutoff,'true',int(((z>cutoff)&(labels>0)).sum()),'false',int(((z>cutoff)&(labels==0)).sum()))
    z.astype('<f4').tofile(path/'check.f32')
    model=dict(mean=mu.tolist(),scale=(1/std).tolist(),layers=layers)
    (path/'v71.js').write_text('const pianoV71='+json.dumps(model,allow_nan=False,separators=(',',':'))+";\nif(typeof module!=='undefined')module.exports=pianoV71;\n")

if __name__=='__main__':main(Path(sys.argv[1]))
