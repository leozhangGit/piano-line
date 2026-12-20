"""Fetch ONLY the quiet and loud training takes. Test chord uses mezzo-forte."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import subprocess,sys
def get_take(pair):
    key,dynamic=pair
    pitch='C Db D Eb E F Gb G Ab A Bb B'.split()[key%12]+str(key//12-1)
    path=directory/f'{key}-{dynamic}.aiff'
    if path.exists() and b'SSND' in path.read_bytes():return
    url='https://theremin.music.uiowa.edu/sound%20files/MIS/Piano_Other/piano/Piano.'+dynamic+'.'+pitch+'.aiff'
    result=subprocess.run(['curl','-fsSL','--retry','1','--max-time','30','-r','0-599999',url,'-o',str(path)])
    if result.returncode:print('unavailable',key,dynamic,flush=True)
if __name__=='__main__':
    directory=Path(sys.argv[1])
    directory.mkdir(parents=True,exist_ok=True)
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(get_take,[(n,d) for d in ['ff','pp'] for n in range(21,109) if (n,d)!=(21,'pp')]))
