"""Build the V2.1 spectral decoder from the 88 indexed U1 keys only.
python3 tools/fit_v21.py /path/to/keys models/v21.js
"""
import csv
import json
import sys
from pathlib import Path
import numpy as np
from train_v2 import read_u1, spectrum, modes


def fit(x, key):
    # Model individual stretched modes, including those above the fundamental.
    partials = modes(x, key)
    t = np.arange(7200)/44100
    synth = sum(a*np.exp(-d*t)*np.sin(2*np.pi*f*t) for f,a,d in partials)
    synth *= np.minimum(1, t/.006)
    synth = np.pad(synth, (1984, 0))
    # Allow uncertainty in hammer time. Each pair shares a single fitted gain.
    pairs = []
    for end in (3900, 4800, 5700):
        def frames(y):
            padded = np.pad(y, (4096,0))
            return spectrum(np.array([padded[i:i+4096] for i in (end-1536,end)]))
        predicted, observed = frames(synth), frames(x)
        predicted *= np.linalg.norm(observed)/np.linalg.norm(predicted)
        # Retain measured attack components that the oscillator bank omits.
        mix = np.sqrt(.25*predicted**2 + .75*observed**2)
        mix[:, :2] = 0
        shape = np.sqrt(mix).ravel()
        bins = np.argsort(-shape)[:112]
        shape /= np.linalg.norm(shape[bins])
        pairs.append([[int(j),round(float(shape[j]),5)] for j in bins if shape[j]>.012])
    return pairs


def main(folder,out):
    folder = Path(folder)
    with (folder/'index.csv').open() as f:
        rows = list(csv.DictReader(f))
    if [int(r['MIDI']) for r in rows] != list(range(21,109)):
        raise ValueError('Expected the ordered 88-key calibration')
    bank = [fit(read_u1(folder/r['File']),int(r['MIDI'])) for r in rows]
    Path(out).write_text('const pianoV21='+json.dumps(bank,separators=(',',':'),allow_nan=False)+
                         ";\nif(typeof module!=='undefined')module.exports=pianoV21;\n")


if __name__ == '__main__':
    main(*sys.argv[1:])
