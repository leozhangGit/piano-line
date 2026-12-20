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
    await page.selectOption('#engine','v7');
    assert.ok(await page.locator('#verifySetting').isHidden());
    assert.ok(await page.locator('#octaveSetting').isHidden());
    assert.ok(await page.evaluate(()=>selectedV2Model().family===pianoV7));
    await screenshot('settings');
    await page.getByLabel('Close settings').click();
    await page.locator('#test').click();
    await page.waitForFunction(()=>labEvents.length>0);
    await page.locator('#familyTest').click();
    await page.waitForSelector('#heldTracks .holdLane i');
    const read=()=>page.evaluate(()=>labEvents.map(e=>e.notes));
    console.log('Third harmonic',await read(),await page.evaluate(()=>[$('labResult').textContent,context.sampleRate]));
    await screenshot('harmonic');
    assert.deepEqual(await read(),[[48],[48,67]]);
    await page.locator('#compareModels summary').click();
    await page.waitForFunction(()=>$('modelResults').children.length===4);
    const results=await page.locator('#modelResults div').allTextContents();
    console.log('Comparison',results.slice(0,7));
    assert.equal(results.length,3);
    assert.ok(results[0].startsWith('V7.0')&&results[1].startsWith('V6.6')&&results[2].startsWith('V6.5-C'));
    await page.selectOption('#familyExample','57,69');
    await page.locator('#familyTest').click();
    await page.waitForFunction(()=>labEvents.length===2&&labEvents[0].notes[0]===57);
    assert.deepEqual(await read(),[[57],[57,69]]);
    await page.waitForFunction(()=>$('modelResults').children.length===4);
    console.log('Recovery',await page.locator('#modelResults div').allTextContents());
    await screenshot('recovery');
    await page.setViewportSize({width:375,height:790});
    await page.locator('#familyTest').scrollIntoViewIfNeeded();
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
    // Check loading the harmonic module after V6.3 on the same context.
    await page.selectOption('#engine','v63',{force:true});
    await page.evaluate(()=>prepareV2(audio()));
    await page.selectOption('#engine','v7',{force:true});
    await page.locator('#listen').click();
    await page.waitForFunction(()=>mode==='live'&&events.length>=2,null,{timeout:6500});
    assert.ok(await page.isDisabled('#engine'));
    await page.waitForTimeout(1100);
    await page.locator('#listen').click();
    await page.waitForFunction(()=>mode==='paused');
    const live=await page.evaluate(()=>events.map(e=>e.notes));
    console.log('Live',live);
    assert.deepEqual(live,[[57],[57,69]]);
    await screenshot('score');
    const exported=await page.evaluate(()=>{
      const xml=musicXML(scoreBars,{title:'Test',key:'C',beats:4,bpm:96,split:60});
      const groups=new Map();
      // A3 and A4 straddle the hand split. MusicXML serializes one staff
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
    assert.equal(await page.evaluate(()=>JSON.stringify(events)),before);
    if(await page.evaluate(()=>mode==='follow'))await page.locator('#follow').click();
    assert.deepEqual(errors,[]);
    console.log('Browser checks passed');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
