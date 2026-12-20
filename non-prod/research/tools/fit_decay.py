"""Fit optional long-note synthesis curves to verified U1 strikes.
python tools/fit_decay.py models/v2.js A.raw A.csv output.js
PCM is 44.1 kHz mono s16le. CSV columns are MIDI,Start,End in seconds.
End should precede any damper noise or unrelated sounds.
"""
import csv,json,sys
from pathlib import Path
import numpy as np

RATE=44100
def fit(segment,key):
    f0=440*2**((key-69)/12)
    # Retain clean early and late frames, dropping every window touching clipping.
    n=6144
    frames=np.lib.stride_tricks.sliding_window_view(segment,n)[::1102]
    times=(np.arange(len(frames))*1102+n/2)/RATE
    ok=np.max(np.abs(frames),axis=1)<.9999
    times=times[ok]
    spec=abs(np.fft.rfft(frames[ok]*np.hanning(n),16384))/n
    if len(times)<10 or times[0]>.15:raise ValueError('Insufficient clean attack')
    freqs=np.fft.rfftfreq(16384,1/RATE)
    early=spec[times<.5].max(axis=0)
    curves=[]
    for h in range(1,33):
        if f0*h>8300:break
        center=f0*h
        width=min(f0*.38,max(6,center*.035))
        bins=np.where(abs(freqs-center)<width)[0]
        k=bins[early[bins].argmax()]
        if early[k]<early.max()*.012:continue
        # Estimate the peak between bins. Nearby detuned strings share one envelope.
        a,b,c=np.log(early[k-1:k+2]+1e-14)
        if b<max(a,c):continue
        freq=freqs[k]+.5*(a-c)/(a-2*b+c)*RATE/16384
        mag=np.max(spec[:,k-2:k+3],axis=1)
        curves.append((freq,mag))
    if not curves:raise ValueError('No partials for '+str(key))
    scale=np.linalg.norm([mag[:4].mean() for _,mag in curves])
    result=[]
    for f,mag in curves:
        # Sample more densely near the hammer, then use 100 ms intervals.
        knots=np.r_[.07,.10,.14,.19,np.arange(.25,times[-1]+.01,.1)]
        level=np.interp(knots,times,mag)
        level[4:]=[np.median(mag[abs(times-t)<.055]) if np.any(abs(times-t)<.055) else v
                   for t,v in zip(knots[4:],level[4:])]
        # End the partial once it falls into the recording noise for a sustained period.
        valid=level>max(.00006,.0006*scale)
        last=np.flatnonzero(valid)
        if not len(last):continue
        end=last[-1]+1
        for i in range(4,end-4):
            if not valid[i:i+5].any():
                end=i;break
        points=[[round(float(t),3),round(max(float(v/scale),.00001),6)]
                for t,v in zip(knots[:end],level[:end])]
        result.append([round(float(f),2),points])
    return result

def main(src,raw,index,out):
    text=Path(src).read_text()
    a=text.index('const pianoV2=')+len('const pianoV2=')
    b=text.index(';',a)
    model=json.loads(text[a:b])
    x=np.fromfile(raw,'<i2')/32768.
    for row in csv.DictReader(open(index)):
        k=int(row['MIDI'])
        start,end=round(float(row['Start'])*RATE),round(float(row['End'])*RATE)
        assert 21<=k<=108 and 0<=start<end<=len(x)
        modes=fit(x[start:end],k)
        model.setdefault('decay',{})[str(k)]=modes
        print(k,len(modes),'partials',max(p[-1][0] for f,p in modes),'s')
    Path(out).write_text(text[:a]+json.dumps(model,separators=(',',':'),allow_nan=False)+text[b:])
if __name__=='__main__':main(*sys.argv[1:])
