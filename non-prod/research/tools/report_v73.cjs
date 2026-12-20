// Evaluation only. Summarize compare_v4.cjs and re-run each Medium stream
// for timing. References are never passed into the detector.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {config}=require('./benchmark_v4.cjs');
const {singleKeyDetector}=require('../piano-v2');
const {TrackedTake}=require('../rhythm');
const [root,out]=process.argv.slice(2);
const versions=['v71','v72','v73','v73strong'];
const stats=['references','exact','missingAttacks','extraAttacks','keys','found','missing','extra',
  'extraUpperOctaves','extraTwelfths','realOctavePairs','bothFound','realTwelfthPairs'];
const summary=[['take','sensitivity','engine',...stats]];
const detail=[['take','sensitivity','engine','referenceSeconds','referencePitches','estimatedSeconds','detectedPitches','exact']];
const changes=[['take','referenceSeconds','referencePitches','V7.1','V7.2','V7.3 protect','V7.3 strong','filteredByVerification','stage','support','evidence','lowerPitch','gap']];
const timings=versions.map(()=>({times:[],elapsed:0,seconds:0,changes:0})),info={};
const label=keys=>keys.map(k=>'C C# D D# E F F# G G# A A# B'.split(' ')[k%12]+(Math.floor(k/12)-1)).join(' + ');
for(const name of 'EGHI'){
  const rows=JSON.parse(fs.readFileSync(path.join(out,name+'.json')));
  const input=fs.readFileSync(path.join(root,name==='H'?'pairvalidation':'validation'+name,name+'.raw'));
  const samples=Float32Array.from(new Int16Array(input.buffer,input.byteOffset,input.length/2),v=>v/32768);
  assert.equal(rows.length,versions.length*3);
  for(const [i,r] of rows.entries()){
    const j=Math.floor(i/3),id=versions[j];
    assert.equal(r.version,id);
    assert.equal(r.threshold,[.008,.003,.018][i%3]);
    if(j>=2){
      const baseline=rows[3+i%3];
      assert.equal(r.rows.length,baseline.rows.length);
      assert.equal(r.extras.length,baseline.extras.length);
      for(const [k,h] of r.rows.entries()){
        const b=baseline.rows[k];
        assert.equal(h.at,b.at);
        assert.ok(h.heard.every(n=>b.heard.includes(n)));
        assert.ok(b.heard.length-h.heard.length<=1);
      }
      for(const [k,h] of r.extras.entries()){
        assert.equal(h.start,baseline.extras[k].start);
        assert.ok(h.notes.every(n=>baseline.extras[k].notes.includes(n)));
      }
    }
    const key=[name,['Medium','High','Low'][i%3],['V7.1','V7.2','V7.3 protect','V7.3 strong'][j]];
    const s=Object.fromEntries(stats.map(k=>[k,0]));
    for(const h of r.rows){
      s.references++;s.exact+=+h.exact;s.missingAttacks+=+(h.at==null);
      s.keys+=h.keys.length;s.found+=h.correct;s.missing+=h.keys.length-h.correct;
      s.extra+=h.heard.length-h.correct;
      s.extraUpperOctaves+=h.heard.filter(k=>!h.keys.includes(k)&&h.keys.includes(k-12)).length;
      s.extraTwelfths+=h.heard.filter(k=>!h.keys.includes(k)&&h.keys.includes(k-19)).length;
      s.realTwelfthPairs+=h.keys.filter(k=>h.keys.includes(k+19)).length;
      for(const n of h.keys)if(h.keys.includes(n+12)){
        s.realOctavePairs++;
        if(h.heard.includes(n)&&h.heard.includes(n+12))s.bothFound++;
      }
      detail.push([...key,h.t,label(h.keys),h.at,label(h.heard),+h.exact]);
    }
    for(const e of r.extras){
      s.extraAttacks++;s.extra+=e.notes.length;
      detail.push([...key,'','Extra strike',e.start,label(e.notes),0]);
    }
    summary.push([...key,...stats.map(k=>s[k])]);
    if(i%3)continue;
    const detector=singleKeyDetector(config(id),r.threshold);
    const hits=new Map(),take=new TrackedTake([]),time=timings[j];
    const send=e=>{
      for(const r of e.releases)assert.equal(take.open.get(r.note)?.start,r.start);
      take.receive(e);
      assert.deepEqual(e.sounding,[...take.open.keys()].sort((a,b)=>a-b));
      if(e.note)hits.set(e.start,e);
      if(j>=2?e.verification?.motion:id==='v72'?e.verification:e.memory)time.changes++;
    };
    const start=performance.now();
    for(let b=0;b<samples.length;b+=128)detector.feed(samples.subarray(b,b+128),44100,send);
    detector.finish(send);
    time.elapsed+=performance.now()-start;
    time.seconds+=samples.length/44100;
    for(const [hitsIndex,h] of r.rows.entries())if(h.at!=null){
      const e=hits.get(h.at);
      assert.deepEqual(e.notes,h.heard);
      if(id==='v73strong'){
        const b=rows[0].rows[hitsIndex],c=rows[3].rows[hitsIndex];
        assert.equal(h.t,b.t);
        assert.equal(h.t,c.t);
        const v=e.verification;
        if(v||b.heard.join()!==h.heard.join()||c.heard.join()!==h.heard.join())
          changes.push([name,h.t,label(h.keys),label(b.heard),label(c.heard),label(rows[6].rows[hitsIndex].heard),label(h.heard),
            label(v?.dropped||[]),v?(v.motion?'V7.3':'V7.2'):'',v?.support,v?.score,v?.motion?label([v.low]):'',v?.motion?v.dropped[0]-v.low:'']);
      }
      time.times.push((e.at-h.t)*1000);
      hits.delete(h.at);
    }
    assert.deepEqual([...hits.values()].map(e=>[e.start,e.notes]),r.extras.map(e=>[e.start,e.notes]));
    console.log(summary.at(-1).join(','));
  }
}
for(const [j,id] of versions.entries()){
  const {times,elapsed,seconds,changes}=timings[j],d=times.sort((a,b)=>a-b);
  info[id]={matched:d.length,medianMs:d[Math.floor(.5*d.length)],p95Ms:d[Math.floor(.95*d.length)],
    changes,seconds,processingMsPerSecond:elapsed/seconds};
  console.log(id,info[id]);
}
for(const [name,data] of [['validation',summary],['events',detail],['changes',changes]]){
  fs.writeFileSync(path.join(out,'V73-'+name+'.csv'),data.map(r=>r.join(',')).join('\n')+'\n');
}
fs.writeFileSync(path.join(out,'V73-timing.json'),JSON.stringify(info,null,2)+'\n');
