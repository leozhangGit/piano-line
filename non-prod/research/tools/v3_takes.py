"""Prepare labelled attacks from the reviewed Yamaha development takes.
Only the allowlisted files below are read. No directory-wide audio scan.
"""
import csv
from pathlib import Path
import numpy as np

def midi(note):
    return 12*(int(note[-1])+1)+'C C# D D# E F F# G G# A A# B'.split().index(note[:-1])

def examples(root):
    for name,path,index in [
            ('A','decay/A','A'),('B','dynamics/B','B'),('C','repeats/C','C'),
            ('D2','pedal/D','D'),('groups','groups/D','strikes'),
            ('F1','f1/F1','F1'),('F2','f2/F2','F2')]:
        p=Path(root)/path
        x=np.fromfile(p.with_suffix('.raw'),'<i2')/32768.
        with open(p.parent/(index+'.csv')) as f:
            rows=list(csv.DictReader(f))
        for i,row in enumerate(rows):
            label=name
            if name=='groups':
                label=row['Group'].split('-')[0]
                key,t=midi(row['Note']),float(row['Audio onset s'])
                # Pedaled sequences and different-key runs are continuous tests.
                if label!='D1' and i and rows[i-1]['Group']==row['Group']:
                    continue
                train=row['Group'].endswith('-1')
            elif name=='F2':
                # Only use the first attack of each octave group for mixing.
                if i%3:continue
                key,t=midi(row['Audio estimate']),float(row['Onset seconds'])
                train=i%6==0
            else:
                key,t=int(row['MIDI']),float(row['Start'])
                train={'A':True,'B':i%5 in (1,3),'C':i<5,
                       'D2':i<2,'F1':row.get('Pass')=='1'}[name]
                if name=='C' and row['Group']=='4':continue
            start=round(t*44100)-1984
            clip=x[start:start+15435].copy()
            if len(clip)!=15435 or np.max(abs(clip[:8200]))>=.9999:continue
            # Taper repeated-note excerpts before the next strike.
            if i+1<len(rows) and label in ('C','D1'):
                nxt=float(rows[i+1].get('Start') or rows[i+1]['Audio onset s'])
                n=min(len(clip),round((nxt-.02)*44100)-start)
                clip[n-441:n]*=np.linspace(1,0,441)
                clip[n:]=0
            yield label,key,t,train,clip

if __name__=='__main__':
    import sys
    root,out=sys.argv[1:]
    out=Path(out)
    out.mkdir(exist_ok=True)
    with (out/'additional.csv').open('w') as f:
        for i,(label,key,t,train,clip) in enumerate(examples(root)):
            if train:continue
            (clip*32768).astype('<i2').tofile(out/f'{i}.raw')
            print(i,label,key,t,sep=',',file=f)
