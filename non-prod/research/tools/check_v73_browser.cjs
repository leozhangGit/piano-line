// Optional desktop smoke test. Run with Playwright and local Chrome.
// The only microphone input is supplied via a Web Audio sample buffer.
'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--mute-audio']});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:930}}),errors=[];
    const screenshot=name=>process.argv[2]?page.screenshot({path:path.join(process.argv[2],name+'.png')}):null;
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    await page.goto('http://127.0.0.1:8765/');
    await page.locator('#settings').click();
    assert.ok(await page.locator('#verifySetting').isHidden());
    assert.ok(await page.locator('#octaveFilterSetting').isHidden());
    await page.selectOption('#engine','v73');
    assert.ok(await page.locator('#octaveFilterSetting').isVisible());
    assert.equal(await page.evaluate(()=>selectedV2Model().strongOctaves),false);
    await page.selectOption('#octaveFilter','strong');
    assert.equal(await page.evaluate(()=>selectedV2Model().strongOctaves),true);
    await page.selectOption('#octaveFilter','protect');
    assert.ok(await page.locator('#verifySetting').isHidden());
    assert.ok(await page.locator('#octaveSetting').isHidden());
    assert.ok(await page.evaluate(()=>selectedV2Model().motion===pianoV73));
    await screenshot('settings');
    await page.getByLabel('Close settings').click();
    await page.locator('#test').click();
    await page.waitForFunction(()=>labEvents.length>0);
    await page.locator('#memoryTest').click();
    await page.waitForSelector('#heldTracks .holdLane i');
    const read=()=>page.evaluate(()=>labEvents.map(e=>e.notes));
    console.log('Octave detection',await read(),await page.evaluate(()=>[$('labResult').textContent,context.sampleRate]));
    await screenshot('octaves');
    assert.deepEqual(await read(),[[43],[43,55]]);
    assert.deepEqual(await page.evaluate(()=>labEvents[0].verification.dropped),[55]);
    await page.locator('#compareModels summary').click();
    await page.waitForFunction(()=>$('modelResults').children.length===4);
    const results=await page.locator('#modelResults div').allTextContents();
    console.log('Comparison',results.slice(0,7));
    assert.equal(results.length,3);
    assert.ok(results[0].startsWith('V7.3')&&results[1].startsWith('V7.2')&&results[2].startsWith('V7.1'));
    assert.equal(await page.locator('#heldTracks .memoryLane').count(),4);
    assert.ok(await page.locator('#familyTools').isHidden());
    assert.ok(results[0].includes('G3')&&results.slice(1).every(r=>r.split('G3').length===3));
    for(const mode of ['verify','repeat','steps','partial','bass']){
      await page.selectOption('#memoryExample',mode);
      await page.locator('#memoryTest').click();
      await page.waitForSelector('#heldTracks .holdLane i');
      const keys=await read();
      console.log(mode,keys);
      if(mode==='verify')assert.deepEqual(keys,[[45],[45,73]]);
      else if(mode==='partial')assert.deepEqual(keys,[[48],[48,67]]);
      else assert.deepEqual(keys,await page.evaluate(x=>memoryPassages[x].sequence.map(a=>[a[0]]),mode));
      await page.waitForFunction(()=>$('modelResults').children.length===4);
    }
    await page.setViewportSize({width:375,height:790});
    await page.locator('#memoryTest').scrollIntoViewIfNeeded();
    await screenshot('mobile');
    assert.equal(await page.evaluate(()=>$('v2Lab').scrollWidth>$('v2Lab').clientWidth+1),false);
    await page.setViewportSize({width:1280,height:930});
    await page.locator('#compareModels summary').click();
    await page.locator('#labOriginal').click();
    await page.locator('#labSynth').click();
    await page.evaluate(()=>{
      const buffer=labBuffer;
      navigator.mediaDevices.getUserMedia=async()=>{
        const ctx=audio(),sink=ctx.createMediaStreamDestination(),src=ctx.createBufferSource();
        src.buffer=buffer;src.connect(sink);src.start(ctx.currentTime+.25);
        return sink.stream;
      };
    });
    await page.locator('#labClose').click();
    // Check loading the memory module after V6.3 on the same context.
    await page.selectOption('#engine','v63',{force:true});
    await page.evaluate(()=>prepareV2(audio()));
    await page.selectOption('#engine','v73',{force:true});
    await page.locator('#listen').click();
    await page.waitForFunction(()=>mode==='live'&&events.length>=4,null,{timeout:6500});
    assert.ok(await page.isDisabled('#engine'));
    assert.ok(await page.isDisabled('#octaveFilter'));
    await page.waitForTimeout(1100);
    await page.locator('#listen').click();
    await page.waitForFunction(()=>mode==='paused');
    const live=await page.evaluate(()=>events.map(e=>e.notes));
    console.log('Live',live);
    assert.deepEqual(live,[[48],[64],[64],[64]]);
    await screenshot('score');
    const exported=await page.evaluate(()=>{
      const xml=musicXML(scoreBars,{title:'Test',key:'C',beats:4,bpm:96,split:60});
      const groups=new Map();
      // C3 and E4 straddle the hand split. MusicXML serializes one staff
      // before the other, so compare the actual playback timeline.
      const plan=importedPlan(parseMusicXML(xml,'score.musicxml'),96);
      for(const {tick,notes} of plan.attacks){
        if(!groups.has(tick))groups.set(tick,[]);
        groups.get(tick).push(...notes);
      }
      return [...groups.values()].map(keys=>keys.sort((a,b)=>a-b));
    });
    assert.deepEqual(exported,live);
    await page.locator('#replay').click();
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(()=>running));
    await page.locator('#replay').click();
    const before=await page.evaluate(()=>JSON.stringify(events));
    await page.locator('#follow').click();
    await page.waitForFunction(()=>practice?.matcher.results.some(r=>r.heard?.length),null,{timeout:5500});
    await page.waitForTimeout(2300);
    console.log('Follow',await page.evaluate(()=>practice.matcher.results.map(e=>[e.heard,e.kind])));
    assert.deepEqual(await page.evaluate(()=>practice.matcher.results.flatMap(e=>e.heard||[])),[48,64,64,64]);
    assert.equal(await page.evaluate(()=>JSON.stringify(events)),before);
    if(await page.evaluate(()=>mode==='follow'))await page.locator('#follow').click();
    assert.deepEqual(errors,[]);
    console.log('Browser checks passed');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
