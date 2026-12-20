"""Generate matched octave hypotheses and train the three Piano Line V6.4 heads.
Only the isolated development sources listed by fit_v62.sources are eligible.
"""
import json
from pathlib import Path
import sys
import numpy as np
from fit_v62 import sources
from fit_v63 import LENGTH, STRIKE, RATE, FINE, HANN

# Layout shared with train_v64.cjs. Phase increments use the same Hann
# windows and hop size as the streaming detector. No future audio is used.
ENDS=LENGTH-np.array([15,8,6,4,2,0])*512
WINDOWS=ENDS[:,None]-4096+np.arange(4096)
TIME=np.arange(LENGTH)/RATE

def prepare(root,folder):
    folder.mkdir(parents=True,exist_ok=True)
    pools=[]
    for clips in sources(root):
        pool={}
        for k,x in clips:
            rms=np.sqrt(np.mean(x[1984:9000]**2))
            if rms<1e-5:continue
            y=np.pad(x[:20000]/rms,(STRIKE-1984+1800,3500))
            pool.setdefault(k,[]).append(y)
        pools.append(pool)
        print('Development sources',sum(map(len,pool.values())),len(pool),'keys',flush=True)
    for name,seed,groups in [('train',640,13500),('check',641,1200),('hard',643,5400)]:
        rng=np.random.default_rng(seed)
        def pick(seq):return seq[rng.integers(len(seq))]
        counts=np.zeros(4,int)
        with (folder/(name+'.bin')).open('wb') as f:
            for i in range(groups):
                pool=pools[int(rng.random()<.24)]
                keys=list(pool)
                low=pick([k for k in keys if k+12 in pool])
                pair=(low,low+12)
                # Add zero to three other simultaneous keys. Occasionally
                # withhold a source or include a spurious context key.
                rest=[]
                for j in range(pick([0,0,0,1,1,2,3])):
                    k=low+pick([-24,-19,-12,-7,-5,4,7,11,13,19,24,31])
                    if rng.random()<.64 or k not in pool or k in pair or k in rest:
                        k=pick([n for n in keys if n not in pair and n not in rest])
                    rest.append(k)
                context=rest.copy()
                if rest and rng.random()<.13:context.pop()
                if len(context)<3 and rng.random()<.09:
                    context.append(pick([n for n in keys if n not in pair and n not in rest]))
                shift=int(rng.integers(-650,751))
                def voice(k):
                    a=1800+shift-int(rng.integers(0,830))
                    return pick(pool[k])[a:a+LENGTH]
                x=rng.normal(0,rng.uniform(.0002,.012),LENGTH)
                for k in rest:x+=voice(k)*rng.uniform(.36,1.25)
                # Decaying previously struck notes, sometimes in the pair.
                if rng.random()<.4:
                    k=pick(pair if rng.random()<.52 else keys)
                    y=pick(pool[k])[STRIKE+1800+int(rng.integers(600,3100)):]
                    n=min(len(y),LENGTH)
                    x[:n]+=y[:n]*rng.uniform(.08,.86)*np.exp(-TIME[:n]*rng.uniform(.6,5))
                # Gradual resonance without an independent hammer strike.
                if rng.random()<.47:
                    t=np.maximum(0,TIME-(STRIKE-shift)/RATE-rng.uniform(0,.032))
                    p=2*np.pi*440*2**((low+12-69)/12)*rng.uniform(.996,1.006)*t
                    env=(1-np.exp(-t/rng.uniform(.022,.11)))*np.exp(-rng.uniform(.5,4)*t)
                    x+=rng.uniform(.045,.78)*env*(np.sin(p+rng.uniform(-3,3))+
                        rng.uniform(0,.35)*np.sin(p*2.002))
                a,b=[voice(k) for k in pair]
                if rng.random()<.5:b=b*rng.uniform(.19,1.05)
                else:a=a*rng.uniform(.22,1.05)
                # Hard negatives vary the *lower string itself*. Emphasize
                # its second partial independently of the true upper key.
                # Smooth frequency response, zero padding to avoid wraparound.
                if name=='hard':
                    center=440*2**((low+12-69)/12)*rng.uniform(.993,1.009)
                    hz=np.fft.rfftfreq(32768,1/RATE)
                    width=max(6,center*rng.uniform(.025,.09))
                    gain=rng.uniform(1.6,5.6)
                    response=1+(gain-1)/(1+((hz-center)/width)**2)
                    if rng.random()<.4:
                        response+=(gain-1)*rng.uniform(.1,.6)/(1+((hz-2*center)/(2*width))**2)
                    a=np.fft.irfft(np.fft.rfft(a,n=32768)*response)[:LENGTH]
                level=rng.uniform(.032,.21)
                # Vary spectral balance, tuning and room reflection within
                # the same counterfactual group, identically for all states.
                eq=np.exp(np.interp(np.arange(1600),np.arange(81)*20,rng.normal(0,.25,81)))
                rate=1+rng.normal(0,.0016)
                axis=(np.arange(LENGTH)-STRIKE)*rate+STRIKE
                delay=int(rng.integers(35,850))
                echo=rng.uniform(-.28,.28)
                for state in range(0 if rest or i%3==0 else 1,4):
                    y=x.copy()
                    if state&1:y+=a
                    if state&2:y+=b
                    if i%3:y=np.interp(axis,np.arange(LENGTH),y,left=0,right=0)
                    y[delay:]+=echo*y[:-delay]
                    y=np.tanh(y*level*1.5) if i%4==0 else np.clip(y*level,-1,1)
                    z=np.fft.rfft(y[WINDOWS]*HANN)[:,:800]/4096*eq[::2]
                    fine=abs(np.fft.rfft(y[-8192:]*FINE)[:1600])/8192*eq
                    # Five complex frames after onset, and the pre-attack magnitude.
                    head=[state,low,*context,*([0]*(3-len(context)))]
                    f.write(np.concatenate([head,abs(z[0]),fine,z[1:].real.ravel(),
                                            z[1:].imag.ravel()]).astype('<f4').tobytes())
                    counts[state]+=1
                if i%3000==2999:print(name,i+1,flush=True)
        print(name,counts,flush=True)


def train(data,test,width):
    # Shared hidden layer, four mutually exclusive classes. Absorb input
    # standardization into the first layer for the browser.
    rng=np.random.default_rng(642)
    inputs=data[:,1:width+1]
    mean=inputs.mean(axis=0,dtype='d').astype('f')
    std=np.maximum(.001,inputs.std(axis=0,dtype='d')).astype('f')
    x=(inputs-mean)/std
    y=np.eye(4,dtype='f')[data[:,0].astype(int)]
    n=48
    params=rng.normal(0,.085,(width+1)*n+n*4+4).astype('f')
    m=np.zeros_like(params)
    v=m.copy()
    w=params[:width*n].reshape(width,n)
    bias=params[width*n:(width+1)*n]
    out=params[-4*n-4:-4].reshape(n,4)
    offset=params[-4:]
    steps=3300
    for t in range(steps):
        idx=rng.integers(0,len(x),384)
        z=x[idx]
        h=np.maximum(0,z@w+bias)
        logits=h@out+offset
        e=np.exp(logits-logits.max(1,keepdims=True))
        err=(e/e.sum(1,keepdims=True)-y[idx])/len(idx)
        dh=(err@out.T)*(h>0)
        g=np.concatenate([(z.T@dh).ravel(),dh.sum(0),(h.T@err).ravel(),err.sum(0)])
        g+=.00006*params
        m=.9*m+.1*g
        v=.99*v+.01*g*g
        params-=.004*(1-.94*t/steps)*m/(np.sqrt(v)+1e-7)
    weights=w/std[:,None]
    d=bias-mean@weights
    pred=np.argmax(np.maximum(0,test[:,1:width+1]@weights+d)@out+offset,axis=1)
    matrix=np.zeros((4,4),int)
    np.add.at(matrix,(test[:,0].astype(int),pred),1)
    print(width,'inputs, check set',int(np.trace(matrix)),'/',len(test),'\n',matrix,flush=True)
    return {k:np.round(a.astype(float),6).ravel().tolist() for k,a in
            [('w',weights.T),('bias',d),('out',out),('offset',offset)]}

def fit(folder,target):
    widths=json.loads((folder/'widths.json').read_text())
    def load(name):
        x=np.fromfile(folder/(name+'.features'),'<f4').reshape(-1,widths['c']+1)
        assert np.isfinite(x).all()
        return x
    data,test=np.vstack([load('train'),load('hard')]),load('check')
    for key,width in widths.items():
        model=train(data,test,width)
        name='pianoV64'+key.upper()
        payload=json.dumps(model,separators=(',',':'),allow_nan=False)
        (target/('v64'+key+'.js')).write_text('const '+name+'='+payload+
            ";\nif(typeof module!=='undefined')module.exports="+name+";\n")

if __name__=='__main__':
    op,a,b=sys.argv[1:]
    {'prepare':prepare,'fit':fit}[op](Path(a),Path(b))
