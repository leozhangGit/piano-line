"""Train the decision head on complete V7.1 outputs from synthetic passages."""
from pathlib import Path
import json,sys
import numpy as np
from fit_v72 import forward

def features(folder,idx,model,kind):
    a=np.fromfile(folder/f'{idx}.{kind}','<f4').reshape(-1,203)
    x=a[:,8:]
    weights=[]
    for q,s,b in model['layers']:
        weights.extend([np.array(q,'f').reshape(-1,len(s))*np.array(s,'f'),np.array(b,'f')])
    z=forward(((x[:,:155]-np.array(model['mean'],'f'))*np.array(model['scale'],'f')).clip(-6,6),weights)[0][:,0]
    other=np.zeros_like(z)
    for group in np.split(np.arange(len(a)),np.where(np.diff(a[:,0]))[0]+1):
        assert len(group)==a[group[0],7]
        for i in group:other[i]=max(z[group[group!=i]])
    return np.column_stack([x,z,other,a[:,3:7],a[:,1]])

def main(folder):
    path=folder/'v72.js'
    model=json.loads(path.read_text().split('=',1)[1].split(';')[0])
    training=np.concatenate([features(folder,i,model,kind) for i in range(8) for kind in ['temporal','harmonic']])
    development=np.concatenate([features(folder,8,model,kind) for kind in ['temporal','harmonic']])
    x,y=training[:,:-1].copy(),training[:,-1:]
    test,labels=development[:,:-1].copy(),development[:,-1:]
    assert np.isfinite(training).all() and np.isfinite(development).all()
    mu=x.mean(0,dtype='d').astype('f');std=x.std(0,dtype='d').astype('f').clip(.0005)
    for a in [x,test]:
        a-=mu;a/=std;np.clip(a,-6,6,out=a)
    rng=np.random.default_rng(72156)
    p=[]
    for n,k in [(x.shape[1],48),(48,24),(24,1)]:
        p.extend([rng.normal(0,np.sqrt(1.5/n),(n,k)).astype('f'),np.zeros(k,'f')])
    print('parameters',sum(w.size for w in p),'cases',len(x),'dev',len(test))
    m=[np.zeros_like(w) for w in p];v=[a.copy() for a in m]
    best=np.inf;step=0
    for epoch in range(32):
        lr=.0017 if epoch<15 else .00065 if epoch<24 else .00022
        ids=rng.permutation(len(x))
        for offset in range(0,len(x),256):
            idx=ids[offset:offset+256]
            a=x[idx];b=y[idx]
            z,h,j=forward(a,p)
            dz=1/(1+np.exp(-z.clip(-50,50)))-b
            dz*=8-7*b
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
        loss=np.mean((8-7*labels)*(np.logaddexp(0,z)-z*labels))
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
    for cutoff in [-6,-5,-4,-3,-2.5,-2,-1.5,-1,-.5,0,.5,1]:
        drop=z<cutoff
        print('below',cutoff,'correct removals',int((drop*(1-labels)).sum()),'false removals',int((drop*labels).sum()))
    z.astype('<f4').tofile(folder/'gate.f32')
    model['gate']=dict(mean=mu.tolist(),scale=(1/std).tolist(),layers=layers)
    path.write_text('const pianoV72='+json.dumps(model,allow_nan=False,separators=(',',':'))+";\nif(typeof module!=='undefined')module.exports=pianoV72;\n")

if __name__=='__main__':main(Path(sys.argv[1]))
