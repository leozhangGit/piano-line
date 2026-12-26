'use strict';
// Runs only against a local static copy. Microphone input is simulated from
// the bundled Steinway notes and never uses an actual recording device.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--mute-audio']});
  try{
    const p=await browser.newPage({viewport:{width:1280,height:900}});
    const errors=[],requests=[];
    p.on('pageerror',error=>{console.error(error);errors.push(error.message)});
    p.on('response',r=>{if(r.status()>=400)errors.push(r.url());requests.push(new URL(r.url()).pathname)});
    p.setDefaultTimeout(6500);
    const snap=async name=>{if(process.argv[2])await p.screenshot({path:path.resolve(process.argv[2],name+'.png')})};
    const click=id=>p.click('#'+id);
    const wait=fn=>p.waitForFunction(fn);
    const esc=()=>p.keyboard.press('Escape');
    await p.addInitScript(()=>{
      navigator.mediaDevices.getUserMedia=async()=>{
        const ctx=audio();
        const sink=window.fakeMic=ctx.createMediaStreamDestination();
        if(window.testAudio){
          const src=ctx.createBufferSource();
          src.buffer=window.testAudio;src.connect(sink);src.start(ctx.currentTime+.4);
        }
        return sink.stream;
      };
    });
    await p.goto('http://127.0.0.1:'+(process.env.PIANO_PORT||8765)+'/');
    assert.deepEqual(await p.locator('#engine option').allTextContents(),['General Piano Model 1','General Piano Model 2']);
    assert.equal(await p.inputValue('#engine'),'general-1');
    assert.deepEqual(await p.evaluate(()=>[
      $('sensitivity').selectedOptions[0].textContent,
      recognitionSettings().threshold===createPianoDetector(selectedModel()).threshold,
      [...$('sensitivity').options].map(o=>+o.value)
    ]),['Medium',true,[.018,.0055,.003]]);
    assert.equal(await p.locator('#keyboard button').count(),88);
    const checkKeyboardClear=async()=>{
      assert.equal(await p.locator('#keyboard .active, #keyboard .held').count(),0);
      assert.equal(await p.evaluate(()=>!sounding.length&&current===null&&pitch===null),true);
    };
    await checkKeyboardClear();
    assert.equal(await p.textContent('#listen span'),'Record');
    assert.equal(await p.textContent('#follow span'),'Practice');
    assert.equal(await p.textContent('#status'),'Ready');
    assert.equal(await p.locator('#staff .system').count(),3);
    assert.equal(await p.locator('#staff .bar-hit').count(),0);
    assert.equal(await p.isVisible('.edit-hint'),false);
    assert.deepEqual(await p.evaluate(()=>[events.length,scoreBars.length,plan.attacks.length,plan.duration]),[0,0,0,0]);
    for(const id of ['replay','seek','print','save','saveXML','exportButton','follow'])assert.ok(await p.isDisabled('#'+id));
    for(const id of ['libraryButton','openXML','demo','listen'])assert.ok(await p.isEnabled('#'+id));
    await snap('home');
    const mockKey=k=>p.evaluate(async key=>{
      const ctx=audio(),src=ctx.createBufferSource(),gain=ctx.createGain();
      src.buffer=await ctx.decodeAudioData(await (await fetch('samples/'+key+'.wav')).arrayBuffer());
      const x=src.buffer.getChannelData(0);
      let peak=0;for(const n of x)peak=Math.max(peak,Math.abs(n));
      gain.gain.value=.6/peak;
      src.connect(gain).connect(window.fakeMic);src.start(ctx.currentTime+.09,0,.62);
    },k);
    const ready=()=>wait(()=>calSession?.ready&&$('calMessage').textContent.startsWith('Play '));
    const learn=async(key,index)=>{
      await ready();
      await mockKey(key);
      await p.waitForFunction(i=>!calSession||calSession.index===i,index);
    };
    await click('settings');await p.selectOption('#engine','general-2');
    await click('pianoSetup');
    await p.fill('#pianoName','Practice piano');
    await click('calLearn');
    await ready();
    await mockKey(62);
    await wait(()=>$('calMessage').textContent.startsWith('Could not confirm'));
    await learn(60,1);
    await click('calStop');
    assert.equal(await p.textContent('#calLearn span'),'Continue calibration');
    assert.equal(await p.evaluate(()=>fakeMic.stream.getTracks()[0].readyState),'ended');
    await click('calLearn');
    await learn(64,1);await learn(67,2);
    await snap('learned');
    const profile=await p.evaluate(()=>recognitionSettings());
    assert.deepEqual(Object.keys(profile.profile),['60','64','67']);
    assert.ok(Math.abs(profile.reference-441)<1);
    console.log('Measured reference',profile.reference);
    await click('calTest');
    await p.setInputFiles('#labFile',path.join(__dirname,'../../samples/60.wav'));
    await wait(()=>$('modelResults').children.length===3);
    console.log(await p.textContent('#modelResults'));
    assert.match(await p.textContent('#modelResults'),/C4/);
    await click('labClose');
    await p.reload();
    assert.deepEqual(await p.evaluate(()=>recognitionSettings()),profile);
    assert.equal(await p.inputValue('#engine'),'general-2');
    await click('settings');await click('pianoSetup');await click('newProfile');
    await p.fill('#pianoName','Another instrument');
    await p.selectOption('#calRange','full');
    assert.match(await p.textContent('#calHint'),/A0/);
    await p.selectOption('#calRange','middle');
    assert.match(await p.textContent('#calHint'),/G2/);
    await p.selectOption('#calRange','quick');await click('calLearn');
    await click('calSkip');await learn(64,2);await click('calStop');
    await click('calClose');
    assert.equal(await p.locator('#profileSource option').count(),3);
    await p.selectOption('#profileSource',{label:'Practice piano'});
    await p.selectOption('#reference','432');
    assert.equal(await p.evaluate(()=>activeProfile()===undefined),true);
    await p.selectOption('#reference','440');
    await p.selectOption('#profileSource','');
    assert.equal(await p.evaluate(()=>recognitionSettings().profile),null);
    await p.selectOption('#profileSource',{label:'Another instrument'});
    await click('pianoSetup');
    p.once('dialog',d=>d.accept());await click('calReset');await click('calClose');
    assert.equal(await p.locator('#profileSource option').count(),2);
    await p.selectOption('#profileSource',{label:'Practice piano'});
    await esc();
    const results=await p.evaluate(async()=>{
      const out=[];
      for(const rate of [44100,48000])for(const id of ['general-1','general-2']){
        const ctx=new OfflineAudioContext(1,Math.ceil(rate*4.8),rate);
        await prepareProcessor(ctx);
        const processor=new AudioWorkletNode(ctx,'piano-line',{processorOptions:{model:selectedModel(id),...recognitionSettings(false)}});
        const events=[];
        processor.port.onmessage=({data:e})=>{if(e.note)events.push(e.notes)};
        const [a,b,c]=await Promise.all([43,55,60].map(async k=>(await ctx.decodeAudioData(await (await fetch('samples/'+k+'.wav')).arrayBuffer())).getChannelData(0)));
        const x=octaveExercise(a,b,rate,440*2**(-2/12),18),src=ctx.createBufferSource();
        src.buffer=ctx.createBuffer(1,rate*4.5,rate);
        src.buffer.copyToChannel(x,0);
        // A soft middle C after the octave exercise must register exactly once.
        src.buffer.copyToChannel(normalizeSample(c,rate).map(v=>.11*v),0,rate*3.4);
        src.connect(processor).connect(ctx.destination);src.start();
        await ctx.startRendering();
        await new Promise(resolve=>setTimeout(resolve,80));
        out.push({id,rate,events});
      }
      return out;
    });
    console.log('Octave checks',JSON.stringify(results));
    for(const r of results)assert.deepEqual(r.events,r.id==='general-2'?[[43],[43,55],[60]]:[[43,55],[43,55],[60]]);
    const checkAll=async()=>{
      const y=await p.evaluate(()=>$('keyboard').getBoundingClientRect().top);
      const score=await p.evaluate(()=>JSON.stringify(events));
      assert.equal(await p.locator('.piano :is(#test,#result)').count(),0);
      assert.equal(await p.locator('#prefs button[type=button]:is(#test,#result)').count(),2);
      await click('settings');
      await click('test');
      await p.waitForFunction(()=>$('result').textContent.includes('exact matches'),null,{timeout:25000});
      assert.equal(await p.evaluate(()=>$('keyboard').getBoundingClientRect().top),y);
      assert.equal(await p.evaluate(()=>JSON.stringify(events)),score);
      assert.equal(await p.locator('#prefs[open]').count(),1);
      assert.equal(await p.evaluate(()=>$('result').offsetTop===$('test').offsetTop),true);
      await click('result');
      assert.equal(await p.locator('#soundTest button').count(),1);
      assert.equal(await p.locator('#chordRows tr').count(),21);
      assert.match(await p.textContent('#chordSource'),/No calibration/);
      assert.match(await p.textContent('#modelOne'),/19 \/ 21 exact/);
      assert.match(await p.textContent('#modelTwo'),/20 \/ 21 exact/);
      assert.equal(await p.locator('#chordRows .testMiss').count(),3);
    };
    await checkAll();
    assert.match(await p.textContent('#result'),/20 \/ 21/);
    await click('chordClose');
    await esc();
    await p.evaluate(async()=>{
      const ctx=audio(),rate=ctx.sampleRate,clips=new Map();
      for(const key of [48,64]){
        const b=await ctx.decodeAudioData(await (await fetch('samples/'+key+'.wav')).arrayBuffer());
        clips.set(key,b.getChannelData(0));
      }
      const x=memoryExercise(clips,memoryPassages.bass.sequence,rate);
      window.testAudio=ctx.createBuffer(1,x.length,rate);
      window.testAudio.copyToChannel(x,0);
    });
    for(const id of ['general-1','general-2']){
      await click('settings');await p.selectOption('#engine',id);await esc();
      await click('listen');
      await wait(()=>mode==='live'&&events.length>=4);
      assert.equal(await p.isDisabled('#engine'),true);
      await p.waitForTimeout(650);await click('listen');
      await wait(()=>mode==='paused');
      await wait(()=>imported?.interpreted);
      await checkKeyboardClear();
      assert.deepEqual(await p.evaluate(()=>plan.attacks.map(a=>a.notes)),[[48],[64],[64],[64]]);
      const copy=await p.evaluate(()=>scoreLibrary.current.title);
      await snap('recording');
      await click('libraryButton');
      await p.getByRole('button',{name:'Open '+copy+' · Original',exact:true}).click();
      await wait(()=>!imported&&events.length>0);
      const live=await p.evaluate(()=>events.map(e=>e.notes));
      console.log(id,'Live',live);
      assert.deepEqual(live,[[48],[64],[64],[64]]);
      const exported=await p.evaluate(()=>{
        const xml=musicXML(scoreBars,{title:'Test',key:'C',beats:4,bpm:96,split:60});
        return importedPlan(parseMusicXML(xml,'score.musicxml'),96).attacks.flatMap(a=>a.notes);
      });
      assert.deepEqual(exported.sort(),live.flat().sort());
      await click('replay');
      await wait(()=>document.querySelector('#keyboard .active'));
      await click('replay');
      await checkKeyboardClear();
      await p.evaluate(()=>{ $('seek').value=.1; $('seek').dispatchEvent(new Event('input')) });
      await checkKeyboardClear();
      await click('replay');
      await wait(()=>document.querySelector('#keyboard .active'));
      await wait(()=>!running);
      await checkKeyboardClear();
      const before=await p.evaluate(()=>JSON.stringify(events));
      await click('follow');await wait(()=>practice?.matcher.results.some(r=>r.heard?.length));
      await p.waitForTimeout(1800);
      assert.deepEqual(await p.evaluate(()=>practice.matcher.results.flatMap(e=>e.heard||[])),[48,64,64,64]);
      assert.ok(await p.evaluate(()=>practice.matcher.results.every(r=>r.info?.measured)));
      if(await p.evaluate(()=>mode==='follow'))await click('follow');
      await wait(()=>mode==='paused');
      await checkKeyboardClear();
      assert.equal(await p.evaluate(()=>JSON.stringify(events)),before);
    }
    const latest=await p.evaluate(()=>JSON.stringify(events));
    await p.reload();
    await wait(()=>scoreLibrary.current?.kind==='Original');
    assert.equal(await p.evaluate(()=>JSON.stringify(events)),latest);
    await click('libraryButton');
    await wait(()=>document.querySelectorAll('.open-score').length===4);
    await snap('takes');
    const selected=await p.evaluate(()=>scoreLibrary.current.title);
    await p.getByRole('button',{name:'Open '+selected+' · Interpreted',exact:true}).click();
    await wait(()=>imported?.interpreted);
    assert.deepEqual(await p.evaluate(()=>plan.attacks.map(a=>a.notes)),[[48],[64],[64],[64]]);
    await click('libraryButton');
    await p.getByRole('button',{name:'Open '+selected+' · Original',exact:true}).click();
    await wait(()=>!imported&&events.length>0);
    // Empty synthetic input gives Wait no clock. The microphone still
    // runs the real worklet. Test partial chords, explicit skip and review.
    await p.evaluate(()=>{window.testAudio=null});
    await p.selectOption('#followMode','wait');
    await p.selectOption('#practiceHand','1');
    await click('follow');await wait(()=>mode==='follow');
    assert.ok(await p.isVisible('#skipPractice'));
    assert.ok(await p.isDisabled('#practiceHand'));
    assert.deepEqual(await p.evaluate(()=>practice.matcher.targets.map(t=>t.notes)),[[64],[64],[64]]);
    await mockKey(64);await wait(()=>practice.matcher.index===1);
    await p.waitForTimeout(650);
    await click('skipPractice');
    await wait(()=>practice.matcher.index===2);
    await snap('wait');
    await click('showLegend');await snap('legend');await esc();
    await click('follow');
    await wait(()=>mode==='paused');
    await checkKeyboardClear();
    assert.equal(await p.locator('.practice-mark.skipped').count(),1);
    assert.equal(await p.locator('.practice-mark.wrong').count(),0);
    assert.equal(await p.isVisible('#skipPractice'),false);
    assert.equal(await p.textContent('#practiceInfo'),'Practice stopped');
    await click('clearPractice');
    await p.selectOption('#followMode','fixed');
    await p.selectOption('#practiceHand','2');
    await click('follow');await wait(()=>mode==='follow');
    assert.deepEqual(await p.evaluate(()=>practice.matcher.targets.map(t=>t.notes)),[[48]]);
    await mockKey(48);await wait(()=>mode==='paused');
    assert.ok(await p.locator('.practice-mark').count()===1);
    await p.selectOption('#practiceHand','0');
    await p.selectOption('#followMode','adaptive');
    // Test the actual worklet clock and delayed recognition against an
    // independent six-note score. Keep silence after the first note on
    // one pass and inject two isolated timing changes on subsequent passes.
    const pulseXML=await p.evaluate(()=>{
      const bar=[60,62,64,65,67,69].map(n=>({size:4,event:{notes:[n],mark:'mf'}}));
      return musicXML([bar.slice(0,4),bar.slice(4)],{title:'Pulse',bpm:120,beats:4,split:60,key:'C'});
    });
    await p.setInputFiles('#fileXML',{name:'pulse.musicxml',mimeType:'application/xml',buffer:Buffer.from(pulseXML)});
    await wait(()=>imported?.title==='Pulse');
    // Step through a confirmed short skip synchronously. The visual catch-up
    // must not block the matcher or restart on a repaint of the same note.
    for(const reducedMotion of ['reduce','no-preference']){
      await p.emulateMedia({reducedMotion});
      const cue=await p.evaluate(()=>{
        startPractice(practiceStart());
        const m=practice.matcher;
        m.hear([60],0);
        paintPractice();
        m.hear([65],.5);
        m.hear([67],1);
        practice.clock=1;
        paintPractice();
        const mark=practice.expected[0];
        const animating=mark.getAnimations().length;
        paintPractice();
        const result=[m.index,practice.cue,animating,mark===practice.expected[0]];
        stop();
        return result;
      });
      assert.deepEqual(cue,[5,5,reducedMotion==='reduce'?0:1,true]);
    }
    const pair=await p.evaluate(()=>{
      startPractice(practiceStart());
      const labels=()=>[...document.querySelectorAll('.rhythm-arrow')].map(el=>el.title);
      for(const time of [0,.5,1.1,1.4,2]){
        const m=practice.matcher,notes=m.next.notes;
        m.observe({notes,start:time,evidence:{attack:true,verified:notes,disputed:[]}});
        practice.clock=time+.25;
        updatePractice();
      }
      const live=labels();
      stop();
      return [live,labels()];
    });
    for(const arrows of pair)assert.deepEqual(arrows,['Late → · 100 ms','← Early · 100 ms']);
    for(const modeName of ['fixed','adaptive']){
      await p.selectOption('#followMode',modeName);
      await click('follow');await wait(()=>mode==='follow');
      await mockKey(60);
      await wait(()=>practice.matcher.index===1);
      await wait(()=>practice.clock>=2.4);
      assert.ok(await p.evaluate(()=>{
        const m=practice.matcher,blue=practice.expected[0];
        const head=practice.heads.get(tickKey(m.targets[1].tick))[0];
        return m.index===1&&m.results.length===1&&practice.cue===1&&practice.expected.length===1&&
          blue.matches('.practice-mark.expected')&&blue.parentElement===head.row&&
          Math.abs(parseFloat(blue.style.left)-head.x)<.01;
      }));
      await click('follow');await wait(()=>mode==='paused');
      assert.equal(await p.locator('.practice-mark.expected').count(),0);
    }
    await p.evaluate(async()=>{
      const ctx=audio(),rate=ctx.sampleRate,clips=new Map();
      const keys=[60,62,64,65,67,69];
      for(const k of keys){
        const b=await ctx.decodeAudioData(await (await fetch('samples/'+k+'.wav')).arrayBuffer());
        clips.set(k,b.getChannelData(0));
      }
      const seq=keys.map((n,i)=>[n,.20+.50*i+(i===2?.115:i===4?-.115:0),.24,1]);
      const x=memoryExercise(clips,seq,rate);
      window.testAudio=ctx.createBuffer(1,x.length,rate);
      window.testAudio.copyToChannel(x,0);
    });
    for(const modeName of ['adaptive','fixed']){
      await p.selectOption('#followMode',modeName);
      await click('follow');await wait(()=>mode==='follow');
      await wait(()=>mode==='paused');
      const timing=await p.evaluate(()=>practice.matcher.results.map(r=>r.timing||'-'));
      console.log(modeName,'timing',timing);
      assert.deepEqual(timing,['-','-','late','-','early','-']);
      assert.deepEqual(await p.locator('.rhythm-arrow span').allTextContents(),['→','←']);
      const amounts=await p.locator('.rhythm-arrow small:visible').allTextContents();
      assert.equal(amounts.length,2);
      assert.deepEqual(amounts,await p.locator('.rhythm-arrow').evaluateAll(
        arrows=>arrows.map(a=>a.title.split(' · ').at(-1))));
      await p.locator('.rhythm-arrow').first().click();
      assert.match(await p.textContent('#practiceTiming'),/Late → · \d+ ms/);
      await p.locator('.rhythm-arrow').last().click();
      assert.match(await p.textContent('#practiceTiming'),/← Early · \d+ ms/);
      await snap('timing');
      await checkKeyboardClear();
    }
    await p.selectOption('#followMode','adaptive');
    const rhythm=await p.evaluate(()=>{
      const g=[0,.165,.335,.5,1,1.75,2].map((start,i)=>({start,end:start+.14,db:-24,notes:[60+i]}));
      g[0].notes.unshift(48);g[0].ends={48:1,60:.14};
      return musicXML(interpretedBars(g,120,4,60),{title:'Practice rhythm',bpm:120,beats:4,key:'C',split:60});
    });
    await p.setInputFiles('#fileXML',{name:'rhythm.musicxml',mimeType:'application/xml',buffer:Buffer.from(rhythm)});
    await wait(()=>imported?.title==='Practice rhythm');
    assert.equal(await p.evaluate(()=>plan.attacks.length),8);
    await snap('triplets');
    const bar=p.locator('[data-bar="0"]');
    await bar.click();
    assert.equal(await p.isVisible('#barEditor'),false);
    for(const key of ['Enter','Space']){
      await bar.press(key);
      await wait(()=>$('barEditor').open);
      await click('editCancel');
    }
    await bar.dblclick();
    await wait(()=>$('barEditor').open);
    await click('editSplit');await click('editMerge');
    assert.ok(await p.isDisabled('#editApply'));
    await click('editCancel');
    await click('demo');
    await wait(()=>document.querySelectorAll('#keyboard .active').length===3);
    await p.click('#keyboard [aria-label="A0"]');
    assert.equal(await p.locator('#keyboard .held').count(),1);
    await click('demo');
    await checkKeyboardClear();
    // Exercise bar 12 with an upper-register run and a low bass part.
    // Use synthetic notation so this check needs no private MusicXML files.
    const xml=await p.evaluate(()=>{
      const bars=Array.from({length:12},(_,i)=>[101,100,98,96,94,92,89,88].map(n=>({
        size:2,event:{notes:i===11?[21,n]:[48,64],mark:'p'}
      })));
      return musicXML(bars,{title:'Ledger lines',key:'Db',beats:4,bpm:116,split:60});
    });
    await p.setInputFiles('#fileXML',{name:'ledger.musicxml',mimeType:'application/xml',buffer:Buffer.from(xml)});
    await wait(()=>imported?.bars.length===12);
    const checkSpacing=async()=>{
      const fits=await p.evaluate(()=>{
        const visible=$('staff').clientHeight/3;
        paperScore();
        const systems=[...document.querySelectorAll('.system svg,#paper svg')];
        const ok=systems.every(svg=>{
          const r=svg.getBoundingClientRect(),v=svg.viewBox.baseVal,b=svg.getBBox();
          return (!svg.closest('.system')||Math.abs(r.height-visible)<1)
            && b.height>0&&b.y>v.y&&b.y+b.height<v.y+v.height;
        });
        $('paper').replaceChildren();
        return ok;
      });
      assert.ok(fits,'Grand staff and print rows must include all notation');
    };
    await checkSpacing();
    // The same lower-staff change should work inside a row and at a break.
    // Use rests so the test does not require a copy of the user's score.
    const clefRows=await p.evaluate(()=>{
      const rest='<note><rest/><duration>1</duration><type>quarter</type><staff>2</staff></note>';
      const change=sign=>'<attributes><clef number="2"><sign>'+sign+'</sign></clef></attributes>';
      const measures=[rest.repeat(4),change('G')+rest.repeat(3)+change('F')+rest,rest.repeat(4)];
      const xml='<score-partwise><part id="P">'+measures.map(m=>'<measure>'+m+'</measure>').join('')+
        '</part></score-partwise>';
      const {bars}=parseMusicXML(xml,'Clef changes');
      const host=document.createElement('div');
      $('paper').append(host);
      function row(first,count){
        engrave(host,bars.slice(first,first+count),{width:1100,height:244,first,key:'C',beats:4,split:60,
          nextClefs:bars[first+count]?.clefs});
        // Bravura glyph heights in unscaled staff coordinates.
        return Array.from(host.querySelectorAll('.vf-clef'),g=>{
          const h=g.getBBox().height;
          return h>60?'treble':h>43?'small treble':h>30?'bass':'small bass';
        });
      }
      try{return [row(0,1),row(1,1),row(2,1),row(0,3)]}finally{host.remove()}
    });
    assert.deepEqual(clefRows,[['treble','bass','small treble'],['treble','treble','small bass'],
      ['treble','bass'],['treble','bass','small treble','small bass']]);
    await p.setViewportSize({width:375,height:790});
    await wait(()=>document.querySelectorAll('.system').length===12);
    await checkSpacing();
    await snap('phone');
    for(const width of [320,375,568,768,1024,1121,1366]){
      await p.setViewportSize({width,height:790});
      assert.ok(await p.evaluate(()=>document.querySelector('header').scrollWidth<=innerWidth), 'Header fits at '+width);
    }
    await p.setViewportSize({width:375,height:790});
    await click('settings');await snap('settings-phone');
    await click('pianoSetup');await snap('setup-phone');
    await click('calClose');await esc();
    await checkAll();await snap('test-phone');
    for(const dialog of ['soundTest','prefs','calibrate']){
      if(dialog==='prefs')await click('chordClose');
      if(dialog==='calibrate')await click('pianoSetup');
      assert.equal(await p.evaluate(id=>$(id).scrollWidth>$(id).clientWidth+1,dialog),false,dialog);
    }
    await click('calClose');await esc();
    // Explicit tempo choices survive Practice and refresh. Starting a new
    // take uses the displayed BPM with the saved microphone preferences.
    await p.setInputFiles('#fileXML',{name:'pulse.musicxml',mimeType:'application/xml',buffer:Buffer.from(pulseXML)});
    await wait(()=>imported?.title==='Pulse');
    await p.evaluate(()=>{window.testAudio=null});
    await p.selectOption('#followMode','fixed');
    await click('follow');await wait(()=>mode==='follow');
    await click('tempo');await p.fill('#bpm','84');await p.press('#bpm','Enter');
    assert.equal(await p.evaluate(()=>practice.matcher.speed),.7);
    await click('follow');await wait(()=>mode==='paused');
    await p.reload();await wait(()=>scoreLibrary.current?.title==='Pulse');
    assert.deepEqual(await p.evaluate(()=>[scoreTempo(),plan.attacks[1].start,imported.tempos[0].bpm]),[84,60/84,120]);
    await click('settings');await p.selectOption('#sensitivity','.003');await p.uncheck('#auto');await esc();
    await p.reload();await wait(()=>scoreLibrary.current?.title==='Pulse');
    await click('listen');await wait(()=>mode==='live');
    assert.deepEqual(await p.evaluate(()=>[scoreTempo(),recognitionSettings().threshold,$('auto').checked]),[84,.003,false]);
    await click('listen');await wait(()=>mode==='idle');
    assert.equal(requests.some(path=>/non-prod|\/models\/(?!general-)|piano-v\d/.test(path)),false);
    assert.deepEqual(errors,[]);
    console.log('Browser integration passed');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
