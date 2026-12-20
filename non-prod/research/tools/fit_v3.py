"""Build V3.0's two-source decoder. Inputs are the original indexed U1 WAVs
and the same separate pp/ff Steinway folder used for the V2 onset head."""
import json
from pathlib import Path
import sys
import numpy as np
from train_v2 import read_u1, read_stein, spectrum


def features(x):
    # The calibration clip has 45 ms of pre-roll. Average across the attack.
    y = spectrum(np.array([x[i:i+4096] for i in range(1350,4151,350)]))
    y[:, :2] = 0
    a = y.mean(axis=0)**.65
    return a/np.linalg.norm(a)


def bank(templates):
    sparse = []
    vectors = np.zeros((88,800))
    for i, shape in enumerate(templates):
        top = np.argsort(-shape)[:72]
        vectors[i,top] = shape[top]/np.linalg.norm(shape[top])
        sparse.append([[int(k),round(float(vectors[i,k]),6)] for k in top])
    # Upper triangle in the same order as the pair search.
    gram = (vectors@vectors.T)[np.triu_indices(88,1)]
    return [sparse,gram.round(6).tolist()]


def main(folder,stein,root,out):
    u1 = {int(p.name[:2])+20:features(read_u1(p)) for p in Path(folder).glob('??-*.wav')}
    other = {k:[] for k in range(21,109)}
    for p in Path(stein).glob('*.aiff'):
        key,dynamic = p.stem.split('-')
        if dynamic in ('ff','pp'):
            other[int(key)].append(features(read_stein(p)))
    if len(u1)!=88 or sum(map(len,other.values()))!=175:
        raise ValueError('Expected 88 U1 clips and 175 pp/ff samples')
    keys = range(21,109)
    from v3_takes import examples
    from collections import defaultdict,Counter
    extras=defaultdict(list)
    used=Counter()
    for label,k,t,train,clip in examples(root):
        if train:
            extras[k].append(features(clip))
            used[label]+=1
    print('Additional U1 training attacks',dict(used))
    # Each key has equal weight regardless of how often it was repeated.
    combined=[.65*u1[k]+.35*np.mean(extras[k],axis=0) if extras[k] else u1[k] for k in keys]
    banks = [bank(combined),bank([np.mean(other[k],axis=0) if other[k] else u1[k] for k in keys])]
    Path(out).write_text('const pianoV3='+json.dumps(banks,separators=(',',':'),allow_nan=False)+
                         ";\nif(typeof module!=='undefined')module.exports=pianoV3;\n")


if __name__=='__main__':
    main(*sys.argv[1:])
