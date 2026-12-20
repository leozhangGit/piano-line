"""Fit one shared note decision rule from V4 waveform features."""
import numpy as np
import sys,json
from pathlib import Path
rng=np.random.default_rng(401)
data=np.fromfile(sys.argv[1],'<f4').reshape(-1,17)
x=data[:,1:]
mean=x.mean(0)
std=x.std(0)
x=(x-mean)/std
x=np.column_stack((x,np.ones(len(x),'f')))
n=32
params=rng.normal(0,.2,17*n+n+1).astype('f')
a=params[:17*n].reshape(17,n)
b=params[17*n:-1]
variant=sys.argv[3] if len(sys.argv)>3 else 'v4'
assert variant in ('v4','v41','v42')
specialize=variant=='v42'
if specialize:
    # V4 stores weights in raw feature units. Transform to this dataset's
    # standardized coordinates without changing any initial predictions.
    src=Path(__file__).resolve().parents[1]/'models/v4-decision.js'
    bias,weight,output,constant=json.loads(src.read_text().split('=',1)[1].split(';',1)[0])
    raw=np.array(weight).reshape(n,16).T
    a[:-1]=raw*std[:,None]
    a[-1]=bias+mean@raw
    b[:]=output
    params[-1]=constant
m=np.zeros_like(params)
v=m.copy()
steps=1100 if specialize else 3200
lr=.002 if specialize else .012
for t in range(steps):
    rows=rng.integers(0,len(x),512)
    z=x[rows]
    h=np.maximum(0,z@a)
    y=h@b+params[-1]
    err=(1/(1+np.exp(-np.clip(y,-40,40)))-data[rows,0])/len(rows)
    g=np.concatenate(((z.T@((h>0)*(err[:,None]*b))).ravel(),h.T@err,[err.sum()]))
    m=.9*m+.1*g
    v=.99*v+.01*g*g
    params-=lr*(1-.9*t/steps)*m/(np.sqrt(v)+1e-7)
w=a[:-1]/std[:,None]
result=[(a[-1]-mean@w).tolist(),w.T.ravel().tolist(),b.tolist(),float(params[-1])]
if variant=='v4':
    name='pianoDecision'
else:
    name='piano'+variant.upper()
    folder=Path(sys.argv[1]).parent
    source=json.loads((folder/'yamaha.json').read_text()) if variant=='v41' else {}
    result=dict(**source,verifier=json.loads((folder/(variant+'.json')).read_text()),decision=result)
Path(sys.argv[2]).write_text('const '+name+'='+json.dumps(result,allow_nan=False,separators=(',',':'))+
    ";\nif(typeof module!=='undefined')module.exports="+name+";\n")
