"""Package the player's own numbered keys and alternative attacks for local testing."""
import io
from pathlib import Path
import sys
import wave
import zipfile
import numpy as np
from v3_takes import examples


def pack(root,output):
    keys=sorted((Path(root)/'u1-recording/keys').glob('??-*.wav'))
    if len(keys)!=88:
        raise ValueError('Expected 88 isolated keys')
    with zipfile.ZipFile(output,'w',8) as z:
        for key in keys:
            z.write(key,key.name)
        for label,k,t,train,clip in examples(root):
            data=io.BytesIO()
            clip[-441:]*=np.linspace(1,0,441)
            with wave.open(data,'wb') as w:
                w.setparams((1,2,44100,0,'NONE',''))
                w.writeframes((clip*32768).astype('<i2').tobytes())
            z.writestr(f'alt/{k-20:02}-{label}-{t:.2f}.wav',data.getvalue())


if __name__=='__main__':
    pack(*sys.argv[1:])
