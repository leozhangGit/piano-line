"""Prepare development audio for the shared V4 note decision model."""
import sys
from pathlib import Path
import numpy as np
from train_v2 import read_stein,read_u1
from v3_takes import examples
root,stein,out=map(Path,sys.argv[1:])
clips=[(int(p.name[:2])+20,read_u1(p)) for p in sorted((root/'u1-recording/keys').glob('??-*.wav'))]
clips.extend((k,x) for _,k,_,use,x in examples(root) if use)
for name,bank in [('u1',clips),('stein',[(int(p.stem.split('-')[0]),read_stein(p)) for p in sorted(stein.glob('*.aiff')) if p.stem.endswith(('-pp','-ff'))])]:
    folder=out/name
    folder.mkdir(exist_ok=True,parents=True)
    for i,(k,x) in enumerate(bank):
        x[:12500].astype('<f4').tofile(folder/f'{k}-{i}.raw')
# Keep the original pre-strike room sound when combining continuous takes.
tracks={'A':'decay/A','B':'dynamics/B','C':'repeats/C','D1':'groups/D',
        'D2':'pedal/D','D3':'groups/D','D4':'groups/D','F1':'f1/F1','F2':'f2/F2'}
folder=out/'room'
folder.mkdir(exist_ok=True)
for i,(name,k,t,use,_) in enumerate(examples(root)):
    if not use:continue
    x=np.fromfile(root/(tracks[name]+'.raw'),'<i2')/32768.
    start=round(t*44100)-6500
    sample=x[start:start+13700]
    if len(sample)==13700:
        sample.astype('<f4').tofile(folder/f'{k}-{i}.raw')
