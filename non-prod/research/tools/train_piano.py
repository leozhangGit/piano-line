"""Train the shared per-key piano network with NumPy. No test samples are read."""
from pathlib import Path
import json,sys,wave
import numpy as np

rng=np.random.default_rng(8305)
N=16384
keys=np.arange(21,109)
offsets=np.arange(-36,49)
grid=np.arange(20,134)
window=np.blackman(N+1)[:-1].astype('f')
bank={}
clipped=set()
for path in sorted(Path(sys.argv[1]).glob('*.aiff')):
    key,dyn=path.stem.split('-')
    if dyn not in ('pp','ff'):continue
    raw=path.read_bytes()
    if raw[:4]!=b'FORM' or raw[20:22]!=b'\x00\x02' or raw[26:32]!=bytes.fromhex('0010400eac44'):continue
    start=raw.index(b'SSND')+16
    audio=np.frombuffer(raw[start:start+560000],'>i2').reshape(-1,2).mean(1).astype('f')
    onset=np.argmax(abs(audio)>.08*max(abs(audio)))
    audio=audio[onset:]
    if len(audio)>N+3000:bank[int(key),dyn]=audio/max(1,np.std(audio[:N]))
# Optional third argument: fine-tune a base model on an ordered 88-key WAV bank.
personal=len(sys.argv)>3
if personal:
    bank={}
    for path in sorted(Path(sys.argv[1]).glob('??-*.wav')):
        key=int(path.name[:2])+20
        with wave.open(str(path)) as f:
            assert (f.getnchannels(),f.getframerate(),f.getsampwidth())==(1,44100,2)
            audio=np.frombuffer(f.readframes(f.getnframes()),'<i2').astype('f')[1984:]
        if np.max(abs(audio[:4400]))>=32765:clipped.add(key)
        assert len(audio)>N+3000
        bank[key,'u1']=audio/max(1,np.std(audio[:N]))
    assert set(k for k,dyn in bank)==set(keys)
else:assert len(bank)>150
print('Training takes:',len(bank),flush=True)

def example():
    # Random key sets, durations and touch. No preset definitions.
    size=int(rng.choice([1,1,1,2,3,4,5,6,7,8,9,10,10]))
    low=rng.integers(21,66)
    notes=rng.choice(keys if rng.random()<.3 else np.arange(low,min(109,low+rng.integers(18,46))),size,replace=False)
    # Hands often double notes one or two octaves apart.
    if size>=3 and rng.random()<.45:
        for key in notes[:size//2]:
            other=key+rng.choice([12,19,24])
            if other<=108 and other not in notes and rng.random()<.65:
                notes[rng.integers(size//2,size)]=other
    dynamic=rng.choice(['ff','pp'])
    natural=rng.random()<.8
    synthetic=rng.random()<.08
    shift=rng.choice([-1,0,0,0,1])
    if not all(21<=n+shift<=108 for n in notes):shift=0
    t=int(rng.uniform(-.19,1.35)*44100)
    if rng.random()<.25:t=int(rng.uniform(-.23,0)*44100)
    if personal:
        dynamic='u1'
        shift=0
        synthetic=False
        t=int(rng.uniform(-.15,.37)*44100)
    mix=np.zeros(N,'f')
    for key in notes:
        src=key+shift

        a=bank.get((src,dynamic),bank.get((src,'ff'),bank.get((src,'pp'))))
        if a is None:raise ValueError(src)
        i=min(len(a)-N,max(-N+4800,t+rng.integers(-600,600)))
        if personal and src in clipped:i=max(i,4400)
        segment=a[max(i,0):i+N]
        if synthetic:
            phase=np.arange(len(segment))*440*2**((src-69)/12)*(2*np.pi/44100)
            segment=np.sin(phase)+rng.uniform(0,.12)*np.sin(phase*3)
        gain=10**rng.uniform(-.21,.21)
        if not natural:gain/=max(.01,np.std(segment))
        mix[max(0,-i):]+=segment*gain
    mag=np.abs(np.fft.rfft(mix*window))
    # Vary bin alignment and tuning. Translate mixed notes as a group.
    freqs=440*2**((grid-69+shift+rng.uniform(-.12,.12))/12)
    centers=freqs*N/44100
    lo=np.minimum(np.ceil(centers*2**(-.5/12)),np.round(centers)).astype(int)
    hi=np.maximum(np.floor(centers*2**(.5/12)),np.round(centers)).astype(int)
    # Pool overlapping bass bins and disjoint higher-frequency bands.
    values=np.maximum.reduceat(mag,np.column_stack((lo,hi+1)).ravel())[::2]
    db=20*np.log10(values+1e-7)
    db+=rng.normal(0,1.2,len(grid))+rng.uniform(-.10,.10)*(grid-60)
    db=np.maximum(db-db.max(),rng.uniform(-70,-43)+rng.normal(0,2,len(grid)))
    return np.maximum(0,1+db/48),np.isin(keys,notes)

def dataset(n):
    spectra,labels=zip(*(example() for _ in range(n)))
    return np.asarray(spectra,'f'),np.asarray(labels,'f')

# Shared network sees the same relative frequency bands around every key.
positions=keys[:,None]+offsets-grid[0]
indices=np.where((positions>=0)&(positions<len(grid)),positions,len(grid))
def batch(spec,y,rows,k):
    x=np.empty((len(k),len(offsets)+1),'f')
    x[:,:-1]=spec[rows[:,None],indices[k]]
    x[:,-1]=(k-44)/44
    return x,y[rows,k,None]

dims=[len(offsets)+1,64,32,1]
params=[]
for a,b in zip(dims,dims[1:]):
    params.extend([rng.normal(0,(2/a)**.5,(a,b)).astype('f'),np.zeros(b,'f')])
if personal:
    base=json.loads(Path(sys.argv[3]).read_text())
    assert base['offsets']==offsets.tolist()
    for j,layer in enumerate(base['layers']):
        w,b=params[2*j:2*j+2]
        w[:]=np.array(layer['weights']).reshape(w.T.shape).T
        b[:]=layer['bias']

def forward(x):
    w,b,v,c,u,d=params
    h=np.maximum(x@w+b,0)
    z=np.maximum(h@v+c,0)
    p=1/(1+np.exp(np.clip(-(z@u+d),-50,50)))
    return h,z,p

def save():
    data={'offsets':offsets.tolist(),'layers':[]}
    for w,b in zip(params[::2],params[1::2]):
        data['layers'].append({'weights':w.T.ravel().tolist(),'bias':b.tolist()})
    Path(sys.argv[2]).write_text(json.dumps(data,separators=(',',':'),default=float))
m=[np.zeros_like(a) for a in params]
v=[np.zeros_like(a) for a in params]
step=0
best=0
spec,y=dataset(800)
vx,vy=batch(np.pad(spec,((0,0),(0,1))),y,*np.indices(y.shape).reshape(2,-1))
for epoch in range(30 if personal else 60):
    spec,y=dataset(2400)
    spec=np.pad(spec,((0,0),(0,1)))
    rows,k=np.nonzero((y>0)|(rng.random(y.shape)<.5))
    for group in np.array_split(rng.permutation(len(k)),60):
        x,t=batch(spec,y,rows[group],k[group])
        h,z,p=forward(x)
        g=(p-t)/len(t)
        dz=(g@params[4].T)*(z>0)
        dh=(dz@params[2].T)*(h>0)
        grads=[x.T@dh,dh.sum(0),h.T@dz,dz.sum(0),z.T@g,g.sum(0)]
        step+=1
        lr=.002 if epoch<40 else .00065
        if personal:lr=.001 if epoch<20 else .00035
        for a,b,c,grad in zip(params,m,v,grads):
            b*=.9
            b+=.1*grad
            c*=.999
            c+=.001*grad**2
            a-=lr*np.sqrt(1-.999**step)/(1-.9**step)*b/(np.sqrt(c)+1e-8)
    pred=forward(vx)[2]>.62
    f1=2*(pred*vy).sum()/(pred.sum()+vy.sum())
    print(epoch,round(float(f1),4),flush=True)
    if f1>best:save();best=f1
