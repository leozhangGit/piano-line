"""Fit Recording B after fit_decay.py. Input is mono 44100 Hz s16le.
CSV columns MIDI,Start give independently checked keys and attack seconds.
"""
import csv
import json
import sys
from pathlib import Path
import numpy as np

RATE = 44100


def clean_frames(x, size):
    frames = np.lib.stride_tricks.sliding_window_view(x, size)[::128]
    valid = np.max(abs(frames), axis=1) < .9999
    if not valid.any():
        raise ValueError("No clean frames")
    return frames[valid], (np.flatnonzero(valid)*128 + size/2)/RATE


def measure(x, key, modes):
    frames, _ = clean_frames(x[:round(.15*RATE)], 2048)
    db = 10*np.log10(np.mean(frames**2, axis=1).max())
    frames, times = clean_frames(x, 4096)
    spectrum = abs(np.fft.rfft(frames*np.hanning(4096), 16384))
    bins = np.fft.rfftfreq(16384, 1/RATE)
    peak = bins[np.argmax(spectrum.mean(axis=0))]
    if abs(peak/(440*2**((key-69)/12))-1) > .025:
        raise ValueError(f"Check MIDI {key}, strongest frequency {peak:.1f} Hz")
    # Compare precisely the same clean time windows with the long-hold fit.
    measured, baseline = [], []
    for freq, points in modes:
        measured.append(spectrum[:, abs(bins-freq)<15].max(axis=1).mean())
        baseline.append(np.interp(times, *zip(*points)).mean())
    baseline = np.array(baseline)
    target = measured / np.linalg.norm(measured) * np.linalg.norm(baseline)
    gains = np.clip(target/baseline, .25, 4)
    gains *= np.linalg.norm(baseline)/np.linalg.norm(baseline*gains)
    return [round(float(db), 2), gains.round(5).tolist()]


def main(src, raw, index, out):
    text = Path(src).read_text()
    a = text.index('const pianoV2=') + len('const pianoV2=')
    b = text.index(';', a)
    model = json.loads(text[a:b])
    x = np.fromfile(raw, '<i2')/32768.
    levels = {}
    with open(index) as f:
        for row in csv.DictReader(f):
            key = row['MIDI']
            i = round(float(row['Start'])*RATE)
            if i < 0 or i + round(.30*RATE) > len(x):
                raise ValueError("Attack outside recording")
            result = measure(x[i:i+round(.30*RATE)], int(key), model['decay'][key])
            levels.setdefault(key, []).append(result)
    if set(levels) != {'48', '60', '72'}:
        raise ValueError("Expected C3, C4 and C5")
    for key, rows in levels.items():
        db = [row[0] for row in rows]
        print(key, db)
        if len(db) != 5 or not np.all(np.diff(db) > 0):
            raise ValueError("Check strike order and levels")
    model['dynamics'] = levels
    Path(out).write_text(text[:a]+json.dumps(model, separators=(',', ':'), allow_nan=False)+text[b:])


if __name__ == '__main__':
    main(*sys.argv[1:])
