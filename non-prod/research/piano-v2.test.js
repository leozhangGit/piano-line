'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {V2Detector}=require('./piano-v2');
const model=require('./models/v2');
function analyze(x,rate=44100,threshold=.008,size=128){
  const detector=new V2Detector(model,threshold);
  const hits=[];
  for(let i=0;i<x.length;i+=size)detector.feed(x.subarray(i,i+size),rate,e=>hits.push(e));
  return hits.filter(e=>e.note);
}
function sample(key){
  const data=fs.readFileSync(path.join(__dirname,'samples',key+'.wav'));
  const offset=data.indexOf('data')+8;
  assert.equal(data.readUInt32LE(24),44100);
  assert.equal(data.readUInt16LE(22),1);
  return Float32Array.from(new Int16Array(data.buffer,data.byteOffset+offset,data.readUInt32LE(offset-4)/2),x=>x/32768);
}
test('V2 has usable modes and spectral templates for every key',()=>{
  assert.equal(model.keys.length,88);
  for(const [modes,...templates] of model.keys){
    assert.ok(modes.length>0&&modes.length<=18);
    assert.ok(modes.every(([f,a,d])=>f>=25&&f<10000&&a>0&&d>0));
    assert.ok(templates.length>=3);
    for(const template of templates)assert.ok(template.every(([bin,v])=>bin>=0&&bin<800&&v>0));
  }
});
test('V2 stays silent on silence, including during resampling',()=>{
  assert.deepEqual(analyze(new Float32Array(48000),48000),[]);
});
test('V2 identifies the 26 separate Steinway clips without splitting',()=>{
  let exact=0;
  for(const file of fs.readdirSync(path.join(__dirname,'samples')).filter(f=>f.endsWith('.wav'))){
    const k=parseInt(file),x=sample(k),hits=analyze(x);
    assert.ok(hits.length<=1,file);
    if(hits.length){assert.equal(hits[0].note,k);exact++}
    assert.deepEqual(analyze(x,44100,.003).map(e=>e.note),[k],file);
  }
  assert.ok(exact>=24);
});
test('V2 separates repetitions and changing pitches on a ringing tail',()=>{
  const x=new Float32Array(44100*3);
  const keys=[60,60,64,67];
  for(const [i,k] of keys.entries()){
    const y=sample(k);
    for(let j=0;j<y.length;j++)x[i*11025+j]+=y[j]*3;
  }
  const hits=analyze(x);
  assert.deepEqual(hits.map(e=>e.note),keys);
  assert.deepEqual(analyze(x,44100,.008,137),hits);
});
test('V2 reports one strike per five-second synthetic hold, including the endpoints',()=>{
  for(const key of [21,48,60,69,84,108]){
    const rate=48000,y=new Float32Array(rate*5);
    for(const [f,a,d] of model.keys[key-21][0]){
      for(let i=0;i<y.length;i++){
        const t=i/rate;
        y[i]+=.13*Math.sin(2*Math.PI*f*t)*a*Math.exp(-d*t)*Math.min(1,t/.006);
      }
    }
    assert.deepEqual(analyze(y,rate).map(e=>e.note),[key]);
  }
});
test('A narrow, fading C4 sustains below the attack gate and ends in silence',()=>{
  const samples=new Float32Array(44100*3);
  for(let i=0;i<44100*2;i++){
    const t=i/44100;
    samples[i]=(.15*Math.exp(-6*t)+.002)*Math.sin(2*Math.PI*262*t);
  }
  const events=[];
  new V2Detector(model).feed(samples,44100,e=>events.push(e));
  assert.deepEqual(events.map(e=>e.note),[60,null]);
  assert.ok(events[1].end>=1.95&&events[1].end<2.15);
});
test('Recording A supplies strictly ordered, positive decay curves for six verified keys',()=>{
  for(const k of [36,48,60,72,84,96]){
    assert.ok(model.decay[k].length);
    for(const [freq,points] of model.decay[k]){
      assert.ok(freq>20&&freq<10000);
      let last=0;
      for(const [t,a] of points){
        assert.ok(t>last&&Number.isFinite(a)&&a>0);
        last=t;
      }
    }
  }
});
test('V2 interpolates positive attack gains only for measured keys and levels',()=>{
  const {v2Gains}=require('./piano-v2');
  assert.equal(v2Gains(model,61,-15),null);
  assert.equal(v2Gains(model,60),null);
  for(const k of [48,60,72]){
    const levels=model.dynamics[k];
    assert.equal(levels.length,5);
    assert.deepEqual(v2Gains(model,k,-80),levels[0][1]);
    assert.deepEqual(v2Gains(model,k,0),levels[4][1]);
    for(const [i,[db,gains]] of levels.entries()){
      assert.equal(gains.length,model.decay[k].length);
      assert.ok(gains.every(g=>g>0&&Number.isFinite(g)));
      if(!i)continue;
      const [last,prev]=levels[i-1];
      assert.ok(db>last);
      const mid=v2Gains(model,k,(last+db)/2);
      assert.ok(mid.every((g,j)=>Math.abs(g-Math.sqrt(prev[j]*gains[j]))<1e-6));
    }
  }
});
test('Fast repeated attacks can renew the same key above a ringing tail',()=>{
  const key=64,y=sample(key),x=new Float32Array(4*44100);
  for(let i=0;i<10;i++){
    for(let j=0;j<y.length;j++)x[i*7938+j]+=3*y[j];
  }
  const hits=analyze(x);
  assert.deepEqual(hits.map(e=>e.note),Array(10).fill(key));
  hits.forEach((e,i)=>assert.ok(Math.abs(e.start-hits[0].start-i*.18)<.065));
});
test('Long C4 damping analysis is opt-in and leaves the strike timing intact',()=>{
  const {modes,tau}=model.sustain[60];
  assert.ok(tau>.01&&tau<.5);
  assert.ok(modes.every(([,p])=>p.every(([,v])=>v>0)));
  const x=new Float32Array(44100*6);
  for(let i=0;i<44100*5;i++){
    const t=i/44100;
    x[i]=.15*(Math.sin(2*Math.PI*262*t)+.25*Math.sin(2*Math.PI*524*t));
  }
  function run(enabled){
    const d=new V2Detector(model),events=[];
    d.inspectDamping=enabled;
    d.feed(x,44100,e=>events.push(e));
    return events;
  }
  const normal=run(false),inspected=run(true);
  assert.deepEqual(inspected.map(e=>e.note),[60,null]);
  assert.equal(normal[1].damping,undefined);
  assert.deepEqual(normal[0],inspected[0]);
  assert.ok(Math.abs(inspected[1].damping-5)<.2);
});
test('Offline tails preserve ringing through a different key but stop at a restrike',()=>{
  const {v2Tails}=require('./piano-v2');
  for(const rate of [44100,48000]){
    for(const [duration,next] of [[1,64],[.23,64],[1,60]]){
      const x=new Float32Array(rate*2);
      for(let i=0;i<x.length;i++){
        const t=i/rate;
        if(t<duration)x[i]+=.2*Math.sin(2*Math.PI*261.63*t);
        if(t>.4&&t<1)x[i]+=.1*Math.sin(2*Math.PI*329.63*t);
      }
      const events=[{note:60,start:0,end:.4},{note:next,start:.4,end:1.9}];
      v2Tails(events,x,rate);
      if(next===60)assert.equal(events[0].soundEnd,undefined);
      else assert.ok(Math.abs(events[0].soundEnd-duration)<.08);
      if(next===64)assert.ok(Math.abs(events[1].soundEnd-1)<.08);
      assert.equal(events[0].end,.4);
    }
  }
});
