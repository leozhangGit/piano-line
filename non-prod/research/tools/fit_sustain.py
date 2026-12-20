"""Fit sustained middle C from D.raw (mono s16le 44100 Hz) after A and B.

D.csv lists MIDI,Start,Damping,Use. Only rows marked fit are used.
"""
import csv
import json
import sys
from pathlib import Path
import numpy as np


def main(src, raw, index, out):
    text = Path(src).read_text()
    a = text.index('const pianoV2=') + len('const pianoV2=')
    b = text.index(';', a)
    model = json.loads(text[a:b])
    x = np.fromfile(raw, '<i2')/32768.
    rate = 44100
    freqs = [f for f, _ in model['decay']['60']]
    bins = np.fft.rfftfreq(8192, 1/rate)
    curves, slopes = [], []
    with open(index) as f:
        for row in csv.DictReader(f):
            if row['Use'] != 'fit':
                continue
            start, end = float(row['Start']), float(row['Damping'])
            if row['MIDI'] != '60' or not 0 <= start < start+4.2 < end < len(x)/rate-.4:
                raise ValueError('Check C4 fit window')
            y = x[round(start*rate):round((end+.4)*rate)]
            frames = np.lib.stride_tricks.sliding_window_view(y, 4096)[::441]
            t = (np.arange(len(frames))*441+2048)/rate
            clean = abs(frames).max(axis=1)<.9999
            t = t[clean]
            m = abs(np.fft.rfft(frames[clean]*np.hanning(4096), 8192))
            if abs(bins[m[t<.25].mean(axis=0).argmax()]-262)>5:
                raise ValueError('Check C4 pitch')
            levels = np.array([m[:, abs(bins-f)<15].max(axis=1) for f in freqs])
            energy = np.linalg.norm(levels, axis=0)
            knots = np.r_[.07, .10, .14, .19, np.arange(.25, 4.2, .1)]
            curves.append(np.array([np.median(levels[:, abs(t-k)<min(k*.35,.055)], axis=1)
                                    for k in knots])/energy[t<.14].mean())
            dt = t-(end-start)
            mask = (dt>=0)&(dt<.30)
            slopes.append(np.polyfit(dt[mask], np.log(energy[mask]), 1)[0])
    if len(curves)<2 or max(slopes)>=0:
        raise ValueError('Need two clean decays')
    shape = np.mean(curves, axis=0)
    # Continue the late slope for longer holds, independently for each partial.
    modes = []
    for freq, amplitudes in zip(freqs, shape.T):
        slope = np.clip(np.polyfit(knots[-15:], np.log(amplitudes[-15:]), 1)[0], -2, -.2)
        points = [[round(float(t), 3), round(max(.000001, float(v)), 6)]
                  for t,v in zip(knots, amplitudes)]
        points.append([7, round(max(.000001, float(amplitudes[-1]*np.exp(slope*(7-knots[-1])))),6)])
        modes.append([freq,points])
    tau = round(float(-1/np.mean(slopes)), 4)
    if not .01 < tau < .5:
        raise ValueError('Check damping windows')
    model['sustain'] = {'60': {'modes': modes, 'tau': tau}}
    print('C4 release time constant',tau)
    Path(out).write_text(text[:a]+json.dumps(model,separators=(',',':'),allow_nan=False)+text[b:])


if __name__ == '__main__':
    main(*sys.argv[1:])
