"""Train a pitch-shared encoder and a joint 11-output neural classifier.
Only the numbered tables produced by prepare_v7 and extract_v7 are read.
"""
import base64,json,sys,time
from pathlib import Path
import numpy as np

def load(root,shards):
    data=np.concatenate([np.fromfile(root/f'{i}.features','<f4').reshape(-1,1426) for i in shards])
    assert np.isfinite(data).all()
    assert np.all(data[::2,5]==0) and np.all(data[1::2,5]==1)
    assert np.array_equal(data[::2,:5],data[1::2,:5])
    return data

def init(rng):
    def layer(n,m,scale):
        return [rng.normal(0,scale/np.sqrt(n),(n,m)).astype('f'),np.zeros(m,'f')]
    return layer(128,96,1.16)+layer(96,64,1.22)+layer(64,1,.6)+layer(1056,768,1.15)+layer(768,256,1.15)+layer(256,11,.30)

def relu(x):return np.maximum(x,0)
def sigmoid(x):return 1/(1+np.exp(-np.clip(x,-30,30)))

def forward(x,p,mask,rng=None):
    w,b,u,c,v,d,m,e,n,f,t,g=p
    h=relu(x.reshape(-1,128)@w+b)*mask.reshape(-1,1)
    gate=1 if rng is None else (rng.random(h.shape,dtype='f')>.2).astype('f')/.8
    h*=gate
    a=relu(h@u+c)
    local=(a@v+d).reshape(-1,11)
    j=relu(h.reshape(-1,1056)@m+e)
    keep=1 if rng is None else (rng.random(j.shape,dtype='f')>.27).astype('f')/(1-.27)
    jk=j*keep
    q=relu(jk@n+f)
    return local+q@t+g,(local,h,a,j,keep,jk,q,gate)

def gradient(x,y,weights,valid,p,rng):
    w,b,u,c,v,d,m,e,n,f,t,g=p
    z,(local,h,a,j,keep,jk,q,gate)=forward(x,p,valid,rng)
    dz=(sigmoid(z)-y)*weights
    dl=(dz+.18*(sigmoid(local)-y)*weights).reshape(-1,1)
    dq=(dz@t.T)*(q>0)
    dj=(dq@n.T)*keep*(j>0)
    da=(dl@v.T)*(a>0)
    dh=(da@u.T+(dj@m.T).reshape(-1,96))*(h>0)*gate
    return [x.reshape(-1,128).T@dh,dh.sum(0),h.T@da,da.sum(0),a.T@dl,dl.sum(0),
        h.reshape(-1,1056).T@dj,dj.sum(0),jk.T@dq,dq.sum(0),q.T@dz,dz.sum(0)]

def prep(data,mu,std):
    x=data[:,18:].reshape(-1,11,128)
    valid=(x[:,:,0]>0).astype('f')
    y=data[:,7:18].copy()
    assert (valid>=y).all()
    weights=valid*(.28+.40*y)
    weights[np.arange(len(y)),data[:,4].astype(int)]+=1.5
    return np.clip((x-mu)/std,-6,6),y,valid,weights

def metrics(check,p):
    x,y,valid,wt=check
    outputs=[forward(x[i:i+256],p,valid[i:i+256])[0] for i in range(0,len(y),256)]
    z=np.concatenate(outputs)
    loss=np.sum(wt*(np.logaddexp(0,z)-z*y))/wt.sum()
    print('check loss %.5f'%loss,'exact families',int((((z>=0)==y)|(valid==0)).all(1).sum()),'/',len(y),flush=True)
    return loss,z

def pack(root,p,mu,std):
    obj={'mean':mu.tolist(),'scale':(1/std).tolist(),'layers':[]}
    q=[]
    for w,b in zip(p[::2],p[1::2]):
        scale=np.maximum(abs(w).max(0),1e-8)/127
        ints=np.rint(w/scale).clip(-127,127).astype('int8')
        q.extend([ints.astype('f')*scale,b])
        obj['layers'].append({'data':base64.b64encode(ints.T.copy().tobytes()).decode('ascii'),
            'scale':scale.tolist(),'bias':b.tolist()})
    payload=json.dumps(obj,allow_nan=False,separators=(',',':'))
    (root/'v7.js').write_text("const pianoV7="+payload+";\nif(typeof module!=='undefined')module.exports=pianoV7;\n")
    return q

def main(root):
    rng=np.random.default_rng(702)
    data=load(root,[i for i in range(17) if i!=8])
    held=load(root,[8])
    assert len(data)==102400 and len(held)==4800 and not data[:,6].any()
    active=data[:,18:].reshape(-1,128)
    active=active[active[:,0]>0]
    mu=active.mean(0,dtype='d').astype('f')
    std=np.maximum(active.std(0,dtype='d').astype('f'),.002)
    del active
    x,y,valid,wt=prep(data,mu,std)
    check=prep(held,mu,std)
    p=init(rng)
    m=[np.zeros_like(z) for z in p]
    v=[z.copy() for z in m]
    print('parameters',sum(z.size for z in p),'valid targets',int(valid.sum()),'true',int(y.sum()),flush=True)
    best=100
    start=time.monotonic()
    step=0
    for epoch in range(20):
        lr=.0012 if epoch<9 else .00054 if epoch<15 else .00019
        # Pairs stay together in each minibatch.
        ids=(2*rng.permutation(len(x)//2)[:,None]+[0,1]).reshape(-1,256)
        for idx in ids:
            step+=1
            w=wt[idx];w/=w.sum()
            grads=gradient(x[idx],y[idx],w,valid[idx],p,rng)
            alpha=lr*np.sqrt(1-.999**step)/(1-.9**step)
            for u,a,b,g in zip(p,m,v,grads):
                a*=.9;a+=.1*g
                b*=.999;b+=.001*g*g
                u*=1-lr*.025
                u-=np.float32(alpha)*a/(np.sqrt(b)+1e-7)
        print(epoch+1,round(time.monotonic()-start,1),'s',end=' ')
        loss,_=metrics(check,p)
        if loss<best:
            best=loss
            winner=[z.copy() for z in p]
            np.savez(root/'best.npz',*winner)
    print('selected loss',best,'8-bit weights',flush=True)
    q=pack(root,winner,mu,std)
    loss,z=metrics(check,q)
    z.astype('<f4').tofile(root/'prediction.f32')
    for k in range(11):
        select=held[:,4]==k
        print(k+2,'paired false/true',int(((z[:,k]>=0)&select&(held[:,5]==0)).sum()),int(((z[:,k]>=0)&select&(held[:,5]==1)).sum()),'of',int(select.sum()/2))
if __name__=='__main__':main(Path(sys.argv[1]))
