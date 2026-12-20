// Physical single-key controls and genuine octave pairs, generated using
// identical sources and levels for both models. Scores by exact MIDI set.
'use strict';
const {take}=require('./benchmark_v22.cjs');
const {config,mix}=require('./benchmark_v4.cjs');
const {singleKeyDetector}=require('../piano-v2');
const keys=take(process.argv[2]);
const versions=process.argv.slice(3);
for(const version of versions.length?versions:['v5','v51']){
  const model=config(version);
  for(const [name,offset,gain] of [['single',0,1],['octave',12,1],['soft octave',12,.5],['twelfth',19,1]]){
    let exact=0,first=0,extra=0,missed=0,octaves=0;
    for(let i=0;i<88-offset;i++){
      const notes=offset?[21+i,21+i+offset]:[21+i];
      const x=mix(notes.map(k=>keys[k-21]),[1,gain],[0,0]);
      const detector=singleKeyDetector(model),hits=[];
      const send=e=>{if(e.note)hits.push(e.notes)};
      detector.feed(x,44100,send);
      detector.feed(new Float32Array(8820),44100,send);
      const target=hits[0]||[];
      if(target.join()===notes.join()){
        first++;
        if(hits.length===1)exact++;
      }
      missed+=notes.filter(k=>!target.includes(k)).length;
      extra+=hits.flat().length-notes.filter(k=>target.includes(k)).length;
      octaves+=target.filter(k=>!notes.includes(k)&&notes.some(n=>k===n+12)).length;
    }
    console.log({version,name,n:88-offset,exact,first,extra,missed,octaves});
  }
}
