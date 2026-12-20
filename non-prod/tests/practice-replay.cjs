// Optional replay against provisional, audio-derived reference events.
// This checks how the follower behaves near those timestamps. It is not
// an independent accuracy test. Never fit weights or thresholds here.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..')+'/';
const [audio,estimates]=process.argv.slice(2);
if(!audio||!estimates)throw Error('Supply validation directory and the E estimates CSV.');
const create=require(root+'recognizer'),base=require(root+'models/general-1'),motion=require(root+'models/general-2');
const {ScoreFollower,pitchMark}=require(root+'follower');
for(const take of ['E','G','H','I']){
  const folder=path.resolve(audio)+'/'+(take==='H'?'pairvalidation':'validation'+take)+'/';
  const b=fs.readFileSync(folder+take+'.raw');
  const x=Float32Array.from(new Int16Array(b.buffer,b.byteOffset,b.length/2),v=>v/32768);
  const source=take==='E'?fs.readFileSync(estimates,'utf8').trim().split(/\r?\n/).slice(1).map(row=>{
    const [t,n]=row.split(',');
    return [Number(t),12*(+n.at(-1)+1)+['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'].indexOf(n.slice(0,-1))];
  }):fs.readFileSync(folder+(take==='G'?'ref':'reference.tsv'),'utf8').trim().split(/\r?\n/).map(l=>l.trim().split(/\s+/).map(Number));
  const attacks=source.map(([start,...notes],tick)=>({start,notes,tick}));
  if(attacks.some(a=>!a.notes.length||a.notes.some(n=>!n)))throw Error(take);
  for(const [id,model] of [[1,base],[2,{...base,motion}]]){
    const detector=create(model);detector.practice=true;
    const hits=[],send=hit=>{if(hit.note)hits.push(hit)};
    detector.feed(x,44100,send);detector.finish(send);
    for(const mode of ['adaptive','fixed']){
      const m=new ScoreFollower({attacks},mode);
      for(const e of hits)m.observe(e);
      m.expire(x.length/44100);m.close();
      const counts={};
      let warning=0;
      for(const r of m.results){
        if(r.kind==='wrong'||r.timing){
          warning++;
          console.log(take,id,mode,r.kind,r.target.start,r.timing||'',Math.round((r.offset??r.delta)*1000),'ms',r.target.notes,r.heard);
        }
        for(const n of r.target.notes){
          const k=pitchMark(r,n);
          counts[k]=(counts[k]||0)+1;
        }
      }
      console.log(take,id,mode,m.index+'/'+attacks.length,counts,'warnings',warning);
    }
  }
}
