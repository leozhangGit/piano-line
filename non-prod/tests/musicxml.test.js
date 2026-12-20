const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {quantize}=require('../../rhythm');
const {identifyChord}=require('../../harmony');

// Load the same classic scripts as the browser, without rendering a staff.
const context=vm.createContext({identifyChord,document:{documentElement:{style:{setProperty(){}}}}});
for(const file of ['score.js','musicxml.js']){
  vm.runInContext(fs.readFileSync(require.resolve('../../'+file),'utf8'),context);
}
const settings={title:'Take <1> & piano',key:'Eb',beats:3,bpm:120,split:60};

test('Tall grand staff rows keep ledger lines, labels and Follow marks inside their row',()=>{
  for(const [top,bottom] of [[19,202],[-42,210],[-64,266],[12,271]]){
    for(const labels of [true,false]){
      const bounds=context.systemBounds({y:top,height:bottom-top},labels);
      for(const [width,height] of [[324,112],[936,183],[1200,252]]){
        const scale=height/244,heads=[top,bottom].map(y=>({x:width*.8,y:y*scale,scale}));
        const host={heads,anchors:[{x:width*.8}]};
        let box;
        context.fitSystem(host,{setViewBox:(...args)=>box=args},width,height,scale,bounds);
        const [,origin,,span]=box;
        assert.ok(origin<top && origin+span>bottom);
        assert.ok(bounds.labelY-origin>=20);
        if(labels)assert.ok(bounds.labelY<=top-10);
        for(const [i,y] of [top,bottom].entries()){
          assert.ok(Math.abs(heads[i].y-(y-origin)*height/span)<1e-6);
          assert.equal(heads[i].x,host.anchors[0].x);
          assert.ok(Math.abs(heads[i].scale-height/span)<1e-6);
        }
      }
    }
  }
});

test('MusicXML uses two synchronized staves, including the incomplete last bar',()=>{
  const bars=quantize([{start:0,end:2,notes:[48,63,67],db:-24}],120,3);
  const xml=context.musicXML(bars,settings);
  assert.match(xml,/Take &lt;1&gt; &amp; piano/);
  assert.match(xml,/<fifths>-3<\/fifths>/);
  assert.match(xml,/<kind>minor<\/kind>/);
  assert.match(xml,/<step>E<\/step><alter>-1<\/alter>/);
  assert.match(xml,/<measure number="2" implicit="yes">/);
  assert.equal((xml.match(/<tie type="start"/g)||[]).length,3);
  assert.equal((xml.match(/<tied type="stop"/g)||[]).length,3);
  assert.deepEqual([...xml.matchAll(/<backup><duration>(\d+)/g)].map(m=>+m[1]),[12,4]);
});
test('MusicXML emits dotted rhythms, rests and inversion bass',()=>{
  const bars=quantize([{start:0,end:.75,notes:[52,60,67],db:-26}],120,3);
  const xml=context.musicXML(bars,settings);
  assert.match(xml,/<bass><bass-step>E<\/bass-step><\/bass>/);
  assert.match(xml,/<type>quarter<\/type><dot\/>/);
  const solo=context.musicXML(quantize([{start:0,end:.5,notes:[60],db:-26}],120,3),settings);
  assert.match(solo,/<rest\/><duration>4<\/duration><voice>2<\/voice>/);
});

test('Imported playback preserves simultaneous voices and follows tempo changes',()=>{
  const scope=vm.createContext({$:()=>({})});
  vm.runInContext(fs.readFileSync(require.resolve('../../import.js'),'utf8'),scope);
  const score={
    tempos:[{tick:0,bpm:120},{tick:4,bpm:60}],
    attacks:[
      {tick:4,until:8,notes:[70],db:-25},
      {tick:0,until:12,notes:[53],db:-25},
      {tick:0,until:4,notes:[69],db:-25}
    ],duration:12
  };
  const plan=scope.importedPlan(score,120);
  assert.equal(plan.duration,2.5);
  assert.equal(plan.attacks[0].end,2.5);
  assert.equal(plan.attacks[2].start,.5);
  assert.equal(plan.tickAt(1.5),8);
  const slower=scope.importedPlan(score,60);
  assert.equal(slower.duration,5);
  assert.equal(slower.tickAt(3),8);
});
test('V6 MusicXML ties only the continuing key when a chord changes',()=>{
  const bars=quantize([
    {notes:[48,64],start:0,end:1,ends:{48:1,64:.5},db:-16},
    {notes:[64],start:.5,end:1,ends:{64:1},db:-16}
  ],120,4);
  const xml=context.musicXML(bars,{...settings,beats:4});
  const notes=xml.split('<note>').slice(1).map(s=>s.split('</note>')[0]);
  assert.equal(notes.length,4);
  assert.ok(notes.slice(0,2).every(n=>!n.includes('<tie ')));
  assert.match(notes[2],/<tie type="start"/);
  assert.match(notes[3],/<tie type="stop"/);
});
