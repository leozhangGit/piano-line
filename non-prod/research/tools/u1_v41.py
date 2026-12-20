"""Build a Yamaha-only onset network and early/normal attack dictionaries."""
import json,sys
from pathlib import Path
import numpy as np
from train_v2 import train,read_u1
from fit_v3 import bank,features
from v3_takes import examples

root,out=map(Path,sys.argv[1:])
keys={int(p.name[:2])+20:[read_u1(p)] for p in sorted((root/'u1-recording/keys').glob('??-*.wav'))}
assert list(keys)==list(range(21,109))
for _,k,_,use,x in examples(root):
    if use:
        keys[k].append(x)
assert sum(map(len,keys.values()))==164
def shape(clips,lead):
    vectors=[features(np.pad(c,(lead,0))) for c in clips]
    return vectors[0] if len(clips)==1 else .65*vectors[0]+.35*np.mean(vectors[1:],axis=0)
data=dict(onset=train(keys),pairs=[bank([shape(c,lead) for c in keys.values()]) for lead in (0,1100)])
out.write_text(json.dumps(data,allow_nan=False,separators=(',',':')))
