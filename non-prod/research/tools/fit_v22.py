"""Fit U1 bass attack spectra from F1 44.1 kHz mono s16le PCM and a reviewed CSV.
Default to the soft pass. Use --both only after the separate-pass check.
"""
import argparse
import csv
import json
from pathlib import Path
import numpy as np

RATE = 44100


def shape(segment):
    # Keep the relative levels of the upper partials even if the fundamental is weak.
    frames = np.lib.stride_tricks.sliding_window_view(segment,4096)[::256]
    spec = abs(np.fft.rfft(frames*np.hanning(4096)))[:,2:320]**.6
    if np.any(np.linalg.norm(spec,axis=1)==0):
        raise ValueError('Empty attack')
    unit = spec/np.linalg.norm(spec,axis=1)[:,None]
    mean = unit.mean(axis=0)
    bins = np.argsort(-mean)[:64]
    mean /= np.linalg.norm(mean[bins])
    return [[int(i)+2,round(float(mean[i]),6)] for i in bins]


def fit(raw,index,both=False):
    x = np.fromfile(raw,'<i2')/32768.
    with open(index) as f:
        rows = list(csv.DictReader(f))
    bank = [[] for _ in range(40)]
    for take in ([1,2] if both else [1]):
        selected = [r for r in rows if int(r['Pass'])==take]
        if [int(r['MIDI']) for r in selected]!=list(range(21,61)):
            raise ValueError('Expected a complete pass from A0 through C4')
        for i,row in enumerate(selected):
            start = round(float(row['Start'])*RATE)
            a = x[start-512:start+5120]
            if len(a)!=5632 or abs(a).max()>=.9999:
                raise ValueError('Check strike at '+row['Start'])
            bank[i].append(shape(a))
    return bank


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ['raw','index','out']:
        parser.add_argument(name)
    parser.add_argument('--both',action='store_true')
    args=parser.parse_args()
    text=json.dumps(fit(args.raw,args.index,args.both),separators=(',',':'))
    Path(args.out).write_text(text+'\n')
    if args.both:
        Path(args.out).with_name('v22.js').write_text('const pianoV22='+text+';\n')
