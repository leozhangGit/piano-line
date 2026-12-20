"""Contrastive octave verification, class-conditional acoustics and a learned gate.
Training consumes only binary feature tables created by train_v64 and train_v65.
"""
from pathlib import Path
import sys,json
import numpy as np

def load(folder,name,width):
    data=np.fromfile(folder/(name+'.features'),'<f4').reshape(-1,width)
    if not np.isfinite(data).all():raise ValueError('Non-finite features')
    return data

def matched(folder,name):
    table=load(folder,name,236)
    lo=np.flatnonzero(table[:,0]==1)
    assert np.all(table[lo+1,0]==2) and np.all(table[lo+2,0]==3)
    assert np.array_equal(table[lo,1:3],table[lo+2,1:3])
    return np.stack([table[lo,1:],table[lo+2,1:]],axis=1)

def sigmoid(x):
    return 1/(1+np.exp(-np.clip(x,-35,35)))

def contrast(pairs):
    # The positive has the same root and physical state, in another
    # acoustic scene. The negative shares the scene and changes only
    # the upper hammer. Train a 12-dimensional embedding and binary head.
    rng=np.random.default_rng(650)
    root=np.rint(pairs[:,0,0]*76).astype(int)
    groups=[np.flatnonzero(root==k) for k in range(76)]
    mu=pairs.mean((0,1),dtype='d').astype('f')
    sd=np.maximum(.001,pairs.std((0,1),dtype='d')).astype('f')
    inputs=(pairs-mu)/sd
    size=64
    W=rng.normal(0,.08,(235,size)).astype('f')
    V=rng.normal(0,.12,(size,12)).astype('f')
    u=rng.normal(0,.18,12).astype('f')
    bias=np.zeros(size,'f');offset=np.zeros(12,'f');c=np.zeros(1,'f')
    params=[W,bias,V,offset,u,c]
    m=[np.zeros_like(a) for a in params]
    v=[a.copy() for a in m]
    batch=160
    y=np.tile(np.array([0,1],'f'),batch)
    steps=3200
    for t in range(steps):
        if t%60==0:
            other=np.arange(len(pairs))
            for group in groups:other[group]=np.roll(group,rng.integers(1,len(group)))
        i=rng.integers(0,len(pairs),batch)
        x=inputs[np.r_[i,other[i]]].reshape(-1,235)
        h=np.maximum(0,x@W+bias)
        z=np.tanh(h@V+offset)
        logit=z@u+c[0]
        err=(sigmoid(logit)-np.tile(y,2))/len(x)
        # Paired logistic ranking and a triplet margin in latent space.
        rank=.38*sigmoid(logit[::2]-logit[1::2])/(2*batch)
        err[::2]+=rank
        err[1::2]-=rank
        dz=err[:,None]*u
        n=len(y)
        flip=np.arange(n)^1
        same=z[:n]-z[n:]
        diff=z[:n]-z[flip]
        active=((same*same-diff*diff).mean(1)>-.32)
        mult=(.65*2/(12*n))*active[:,None].astype('f')
        dz[:n]+=mult*(same-diff)
        dz[n:]-=mult*same
        dz[flip]+=mult*diff
        raw=dz*(1-z*z)
        dh=(raw@V.T)*(h>0)
        grads=[x.T@dh,dh.sum(0),h.T@raw,raw.sum(0),z.T@err,err.sum()]
        for j,(p,g) in enumerate(zip(params,grads)):
            g=g+.00008*p
            m[j]=.9*m[j]+.1*g
            v[j]=.99*v[j]+.01*g*g
            p-=.0027*(1-.95*t/steps)*m[j]/(np.sqrt(v[j])+1e-7)
    w=W/sd[:,None]
    return [w.T,bias-mu@w,V.T,offset,u,c]

def embedding(x,p):
    w,b,v,o,u,c=p
    return np.tanh(np.maximum(0,x@w.T+b)@v.T+o)@u+c[0]

def observations(x):
    # Shared centers, energy outside the strongest mode, relative gain,
    # pre-existing ringing and support for an independent onset.
    scale=.05+x[:,23:24]
    return np.column_stack([x[:,150:180:5]/scale,x[:,26:27]/scale,
        x[:,13:14]/(.05+x[:,11:12]),x[:,[3,108,118,128,143,183]]])

def regions(x):
    return np.rint(x[:,0]*76).astype(int)*2+(x[:,1]>0)

def distributions(pairs):
    # Separate distributions for each root, with/without context and
    # with/without a real octave. Shrink covariance toward a pooled prior.
    x=pairs.reshape(-1,235)
    a=observations(x).astype('d')
    r=regions(x)
    common=np.cov(a.T)
    params=[]
    for region in range(152):
        for state in (0,1):
            samples=a[state::2][r[state::2]==region]
            assert len(samples)>12
            cov=np.cov(samples.T)
            cov=.79*cov+.12*np.diag(np.diag(cov))+.09*common+np.eye(a.shape[1])*1e-6
            chol=np.linalg.cholesky(cov)
            inv=np.linalg.inv(chol)
            params.append([samples.mean(0),inv,np.log(np.diag(chol)).sum()])
    return params

def likelihoods(x,params):
    a=observations(x)
    r=regions(x)
    result=np.empty((len(x),2))
    for i,(mu,inv,d) in enumerate(params):
        rows=r==i//2
        dist=np.sum(((a[rows]-mu)@inv.T)**2,axis=1)
        # Student t with six degrees of freedom tolerates outlying peaks.
        result[rows,i%2]=-d-.5*(6+a.shape[1])*np.log1p(dist/6)
    return result[:,1]-result[:,0]

def joint(x,net,dens):
    a=embedding(x,net)
    b=likelihoods(x,dens)
    return np.column_stack([a,b,np.minimum(a,b),np.maximum(a,b),
        x[:,[1,3,9,20,21,23,25,26,27,108,118,128,143,148,182,183,184]]])

def fit_gate(x,y):
    # L2-regularized logistic regression fit only to pairs actually
    # proposed in independent V6.3 microphone simulations.
    mu=x.mean(0);sd=np.maximum(x.std(0),.001)
    z=np.column_stack([np.ones(len(x)),(x-mu)/sd])
    w=np.zeros(z.shape[1]);reg=np.diag([0]+[12]*len(mu))
    for _ in range(18):
        p=sigmoid(z@w)
        grad=z.T@(p-y)+reg@w
        hess=(z.T*(p*(1-p)))@z+reg
        w-=np.linalg.solve(hess,grad)
    return np.r_[w[0]-mu@(w[1:]/sd),w[1:]/sd]

def metrics(name,logits,y,limit):
    print(name,'limit',limit,'false octaves rejected',int(((logits<limit)&(y==0)).sum()),'/',int((y==0).sum()),
          'true octaves kept',int(((logits>=limit)&(y==1)).sum()),'/',int(y.sum()),flush=True)
    print('real upper, logit percentiles',np.quantile(logits[y==1],[.005,.01,.02,.05,.1]).round(3))

def pack(a):
    return np.round(np.asarray(a,dtype=float).ravel(),7).tolist()

def fit(source,dest):
    pairs=np.concatenate([matched(source,name) for name in ['train','hard']])
    assert pairs.shape==(18900,2,235)
    net=contrast(pairs)
    densities=distributions(pairs)
    print(len(pairs),'training pairs,',len(densities),'distributions',flush=True)
    gate=load(dest,'gate',237)
    weights=fit_gate(joint(gate[:,2:],net,densities),gate[:,1])
    print('Decision training',len(gate),'proposals',flush=True)
    for name in ['probe','check']:
        data=load(dest,name,237) if name=='probe' else None
        if data is None:
            x=matched(source,name).reshape(-1,235)
            y=np.tile([0,1],len(x)//2)
        else:x,y=data[:,2:],data[:,1]
        z=joint(x,net,densities)
        for key,logits in zip('abc',[z[:,0],z[:,1],z@weights[1:]+weights[0]]):
            metrics(name+' '+key,logits,y,dict(a=-1.5,b=-2.5,c=-.5)[key])
    packed=[]
    for mu,inv,logdet in densities:
        packed.append(pack(np.r_[logdet,mu,inv[np.tril_indices(len(mu))]]))
    model={'projection':[pack(v) for v in net],'densities':packed,'gate':pack(weights)}
    payload=json.dumps(model,separators=(',',':'),allow_nan=False)
    (dest/'v65.js').write_text('const pianoV65='+payload+";\nif(typeof module!=='undefined')module.exports=pianoV65;\n")

if __name__=='__main__':fit(*map(Path,sys.argv[1:]))
