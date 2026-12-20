"""Learn compact restore and retain scores on generated development scenes."""
from pathlib import Path
import json,sys
import numpy as np

def read(folder,name):
    t=np.fromfile(folder/(name+'.scores'),'<f4').astype(float).reshape(-1,41)
    assert np.isfinite(t).all() and (name!='fit' or not t[:,1].any())
    return t

def fit(rows,present):
    r=rows[rows[:,6]==int(present)]
    x=r[:,8:]
    y=r[:,4] if present else r[:,3]*r[:,4]
    # Give disagreements more weight. Keep weak candidates nearby in the
    # training distribution to avoid fitting only obvious survivors.
    if present:
        dispute=(x[:,0]>0)&(x[:,1]<-.5)|(x[:,2]>0)&(x[:,1]>=-.5)
        weight=1+2*dispute
    else:
        dispute=x[:,0]>0
        weight=.15+.85*(x[:,0]>-3)+2*dispute
    mean=x.mean(0)
    scale=np.maximum(x.std(0),.001)
    z=np.column_stack([np.ones(len(x)),(x-mean)/scale])
    # Additional paired ranking loss when both members reached this stage.
    # Compare the same target key in the same scene, with and without it.
    paired={int(row[0]):i for i,row in enumerate(r) if row[2]}
    pairs=[(i,paired[j-1]) for j,i in paired.items() if j%2 and j-1 in paired]
    print('keep' if present else 'add',len(y),'examples',int(y.sum()),'positive',
          int(dispute.sum()),'disagreements,',len(pairs),'matched ranking pairs')
    if pairs:
        on,off=np.asarray(pairs).T
        z=np.vstack([z,z[on]-z[off]])
        y=np.r_[y,np.ones(len(on))]
        weight=np.r_[weight,np.full(len(on),.5)]
    reg=np.diag([0]+[28]*x.shape[1])
    w=np.zeros(z.shape[1])
    for _ in range(22):
        p=1/(1+np.exp(-np.clip(z@w,-35,35)))
        grad=z.T@(weight*(p-y))+reg@w
        hess=(z.T*(weight*p*(1-p)))@z+reg
        w-=np.linalg.solve(hess,grad)
    return np.round(np.r_[w[0]-mean@(w[1:]/scale),w[1:]/scale],9).tolist()

def assess(t,params):
    for key in ('add','keep'):
        r=t[t[:,6]==int(key=='keep')]
        x=r[:,8:]
        y=r[:,4] if key=='keep' else r[:,3]*r[:,4]
        coef=params[key]
        pred=x@coef[1:]+coef[0]
        def counts(sel):
            return (int(y[sel].sum()),int((1-y[sel]).sum()))
        print(key,'check (true upper, false upper)',counts(y>=0))
        if key=='add':
            for margin in (0,1,2.65):
                print('B margin >',margin,'by score',[(p,counts((x[:,0]>margin)&(pred>p))) for p in (-10,0,1,2,3,4,5,6)])
        else:
            print('C rejects',counts(x[:,1]<-.5))
            print('rescue',[(p,counts((x[:,0]>0)&(x[:,1]<-.5)&(pred>p))) for p in (-5,0,1,2,3)])
            print('extra filter',[(p,counts((x[:,2]>0)&(x[:,1]>=-.5)&(pred<p))) for p in (0,-.5,-1,-1.5,-2,-3)])
        np.testing.assert_array_less(np.abs(pred),1e6)

def main(folder):
    data=read(folder,'fit')
    m={'add':fit(data,False),'keep':fit(data,True),
       'limits':dict(margin=0,add=2,rescue=1,reject=-1)}
    assess(read(folder,'check'),m)
    payload=json.dumps(m,allow_nan=False,separators=(',',':'))
    (folder/'v66.js').write_text("const pianoV66="+payload+";\nif(typeof module!=='undefined')module.exports=pianoV66;\n")

if __name__=='__main__':main(Path(sys.argv[1]))
