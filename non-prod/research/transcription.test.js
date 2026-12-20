const test=require('node:test');
const assert=require('node:assert/strict');
const {identifyChord,detectHarmony}=require('./harmony');
const {estimateTempo,quantize}=require('./rhythm');

// Generate samples and compute a Blackman-windowed DFT directly, independent
// of the browser analyser. Only the bins used by detectHarmony are needed.
function analyse(midis, rate=48000, reference=440, harmonics=false){
  const N=rate>48000?32768:16384, binHz=rate/N;
  const phases=midis.map(n=>2*Math.PI*reference*2**((n-69)/12)/rate);
  const wave=Float64Array.from({length:N},(_,i)=>{
    const u=2*Math.PI*i/N;
    const w=.42-.5*Math.cos(u)+.08*Math.cos(2*u);
    return w*phases.reduce((s,v,j)=>{
      const a=v*i;
      const tone=harmonics?Math.sin(a)+.32*Math.sin(2*a)+.19*Math.sin(3*a)+.11*Math.sin(4*a)+.05*Math.sin(5*a)
        :Math.sin(a)+.11*Math.sin(a*3);
      return s+.08*tone*(harmonics ? .7+.1*(j%4):1);
    },0);
  });
  const bins=Float32Array.from({length:Math.ceil(4500/binHz)+1},(_,k)=>{
    // Goertzel recurrence evaluates each DFT bin without per-sample trig.
    const v=2*Math.PI*k/N, coeff=2*Math.cos(v);
    let prev=0,older=0;
    for(let i=0;i<N;i++){
      const next=wave[i]+coeff*prev-older;
      older=prev;
      prev=next;
    }
    return 20*Math.log10(Math.hypot(prev-older*Math.cos(v),older*Math.sin(v))/N);
  });
  return detectHarmony(bins,binHz,reference);
}
for(const [notes,root,suffix] of [
  [[48,64,67],0,''],[[45,60,64],9,'m'],[[43,59,62],7,''],[[50,65,69],2,'m'],
  [[53,60,69],5,''],[[48,64,67,71],0,'maj7'],[[43,59,62,65],7,'7'],
  [[45,60,64,67],9,'m7'],[[47,62,65],11,'dim'],[[50,67,69],2,'sus4'],
  [[52,60,67],0,''],[[60,64,67],0,''],[[60,63,67],0,'m']
]){
  test('Recognize concurrent MIDI pitches '+notes.join(', '),()=>{
    const result=analyse(notes);
    assert.deepEqual(result?.notes,notes);
    assert.equal(result.chord.root,root);
    assert.equal(result.chord.suffix,suffix);
    assert.equal(result.chord.bass,notes[0]%12);
  });
}
test('Alternate reference and sample rate',()=>{
  assert.deepEqual(analyse([60,64,67],44100,432).notes,[60,64,67]);
});
test('Do not name a solo, a dyad or an unknown cluster as a chord',()=>{
  assert.equal(analyse([48]),null);
  assert.deepEqual(analyse([60,67]).notes,[60,67]);
  assert.equal(analyse([60,67]).chord,null);
  assert.equal(identifyChord([60,61,62]),null);
});
test('Infer a pulse from attacks despite small timing errors',()=>{
  assert.equal(estimateTempo([{start:0},{start:.5}]),null);
  const bpm=estimateTempo([0,.5,.99,1.51,2,2.5].map(start=>({start})));
  assert.ok(Math.abs(bpm-120)<=2);
});
test('Tie a held pitch across a bar and insert rests',()=>{
  const bars=quantize([{start:1,end:3.5,notes:[60],db:-24},{start:4,end:5,notes:[62],db:-34}],120,4);
  assert.deepEqual(bars.map(bar=>bar.map(n=>n.size)),[[16],[4,4,8]]);
  assert.equal(bars[1][0].tied,true);
  assert.equal(bars[1][1].event,null);
  assert.equal(bars[1][2].event.mark,'mp');
});
test('Mark detached, accented and connected notes',()=>{
  const [bar]=quantize([{start:0,end:.15,db:-34},{start:.5,end:.98,db:-19},{start:1,end:1.5,db:-23}],120,3);
  assert.equal(bar[0].event.short,true);
  assert.equal(bar[1].event.accent,true);
  assert.equal(bar[1].event.connected,true);
});

test('New attacks and changing tempo estimates preserve earlier beat positions',()=>{
  const {pinAttack}=require('./rhythm');
  const events=[];
  const starts=[0,.625,1.25,1.875,2.375,2.875,3.375,3.875];
  for(const start of starts){
    const bpm=start>=1.875?120:96;
    events.push({start,end:start+.25,notes:[64],db:-28});
    pinAttack(events,bpm);
    const bars=quantize(events,bpm,4);
    const attacks=[];
    bars.forEach((bar,i)=>{
      let t=i*16;
      for(const item of bar){
        if(item.event&&!item.tied)attacks.push(t);
        t+=item.size;
      }
    });
    assert.deepEqual(attacks,events.map((_,i)=>4*i));
  }
});

test('Playback merges ties across measures and keeps rests silent',()=>{
  const {performancePlan}=require('./rhythm');
  const events=[{start:0,end:2.5,notes:[48,64,67],db:-24},{start:3,end:3.5,notes:[69],db:-22}];
  const plan=performancePlan(quantize(events,120,4),120);
  assert.equal(plan.duration,3.5);
  assert.deepEqual(plan.attacks.map(e=>[e.start,e.end,e.notes]),[[0,2.5,[48,64,67]],[3,3.5,[69]]]);
});

test('Changing playback speed preserves the written rhythm of four captured bars',()=>{
  const {pinAttack,performancePlan}=require('./rhythm');
  const events=[];
  for(let i=0;i<16;i++){
    events.push({start:i*.625,end:(i+1)*.625,notes:[60+i%5],db:-24});
    pinAttack(events,96);
  }
  const written=quantize(events,96,4);
  assert.equal(written.length,4);
  for(const bpm of [60,120,96]){
    const bars=quantize(events,bpm,4);
    assert.deepEqual(bars,written);
    const plan=performancePlan(bars,bpm);
    assert.equal(plan.duration,16*60/bpm);
    assert.deepEqual(plan.attacks.map(a=>a.start),events.map((_,i)=>i*60/bpm));
  }
});

test('Only live microphone input can override the committed tempo',()=>{
  const vm=require('node:vm');
  const controls={auto:{checked:true},bpm:{}};
  const context=vm.createContext({
    document:{documentElement:{style:{setProperty(){}}}},
    $:id=>controls[id],estimateTempo,events:[0,.5,1,1.5].map(start=>({start}))
  });
  vm.runInContext(require('node:fs').readFileSync(require.resolve('./score'),'utf8'),context);
  context.setTempoValue(75);
  controls.bpm.value='1'; // A partially typed edit has not been committed.
  for(const mode of ['preview','demo','test','paused']){
    context.mode=mode;
    assert.equal(context.scoreTempo(),75);
  }
  context.mode='live';
  assert.equal(context.scoreTempo(),120);
  controls.auto.checked=false;
  assert.equal(context.scoreTempo(),75);
});

test('Two hands, octave doubles, close clusters and unnamed combinations',()=>{
  for(const keys of [
    [48,60],[60,61,62],[43,50,58,64,73],[41,48,52,57,62,67,71,76],
    [43,47,50,53,57,62,65,69,72,76],[48,50,52,53,55,60,61,63,66,68],
    [36,40,43,47,50,60,64,67,71,74],[60,63,68,69,71,72,76,78,79,81]
  ]){
    const result=analyse(keys,48000,440,true);
    assert.deepEqual(result?.notes,keys);
    assert.equal(result.chord,null);
  }
});
test('Detect high and low keys and keep at most ten strongest pitches',()=>{
  assert.deepEqual(analyse([21,48,69,90,108],44100,432).notes,[21,48,69,90,108]);
  assert.equal(analyse([43,47,50,53,57,62,65,69,72,76,81]).notes.length,10);
});
test('Reject quiet upper partials and residual notes from a previous frame',()=>{
  assert.equal(analyse([48],48000,440,true),null);
  assert.deepEqual(analyse([48,52,55],48000,440,true).notes,[48,52,55]);
  const bins=new Float32Array(500).fill(-Infinity);
  bins[220]=bins[440]=-20;
  const recent=new Float32Array(250).fill(-Infinity);
  recent[220]=-20;
  assert.equal(detectHarmony(bins,1,440,recent),null);
});
