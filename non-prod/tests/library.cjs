'use strict';
// Private, disposable browser profile. The stub records a share request
// without opening a system dialog or sending any files.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--mute-audio']});
  try{
    const url='http://127.0.0.1:'+process.env.PIANO_PORT+'/';
    const p=await browser.newPage({viewport:{width:820,height:1180},hasTouch:true,isMobile:true});
    const errors=[];
    p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    p.setDefaultTimeout(6000);
    const snap=async name=>{if(process.argv[2])await p.screenshot({path:path.resolve(process.argv[2],name+'.png')})};
    const tap=id=>p.tap('#'+id),wait=fn=>p.waitForFunction(fn);
    const open=async()=>{
      await tap('libraryButton');
      await wait(()=>$('libraryNote').textContent!=='Opening library…');
    };
    const measure=async(w,h)=>{
      await p.setViewportSize({width:w,height:h});
      await p.waitForTimeout(120);
      const dims=await p.evaluate(()=>{
        const find=q=>document.querySelector(q),box=q=>find(q).getBoundingClientRect();
        const library=box('#libraryButton'),open=box('#openXML');
        if(library.right>open.left||Math.abs(library.y-open.y)>1)throw Error('Library must sit directly left of Open');
        const record=find('#listen span'),label=record.textContent;
        record.textContent='Stop recording';
        const fits=box('#settings').right<=innerWidth && box('#libraryButton').x>=0;
        record.textContent=label;
        if(!fits)throw Error('Recording controls overflow at '+innerWidth);
        return [innerWidth,document.documentElement.scrollWidth,Math.round(box('header').height),
          Math.round(box('#staff').height),Math.round(box('#keyboard').bottom),
          ['.tools','.actions','.transport','#libraryDialog[open]','#exportDialog[open]'].filter(q=>find(q)&&find(q).scrollWidth>find(q).clientWidth+2)];
      });
      console.log(w,h,dims);
      assert.ok(dims[0]===w&&dims[1]===w&&!dims[5].length,'Controls fit at '+w);
      if(w>=768)assert.ok(dims[4]<=h,'Full keyboard on tablet');
    };
    await p.addInitScript(()=>{
      navigator.canShare=({files})=>files[0].type==='application/pdf'||window.allowXML;
      navigator.share=async({files})=>{
        const f=files[0];
        window.shared=[f.name,f.type,(await f.text()).slice(0,5)];
        if(window.cancelShare)throw new DOMException('cancel','AbortError');
      };
    });
    await p.goto(url);
    const checkBlank=async()=>{
      assert.equal(await p.textContent('#status'),'Ready');
      assert.equal(await p.locator('#staff .system').count(),3);
      assert.ok(await p.evaluate(()=>!imported&&!events.length&&!plan.duration&&
        [...$('staff').children].every(row=>!row.heads.length)));
      assert.ok(await p.isDisabled('#replay'));
      assert.ok(await p.isDisabled('#follow'));
    };
    await checkBlank();
    await snap('blank-tablet');
    await open();
    assert.equal(await p.textContent('.library-empty strong'),'Your library is empty');
    await snap('empty');
    const make=title=>p.evaluate(title=>musicXML(Array.from({length:8},(_,i)=>
      [60,62,64,65].map(n=>({size:4,event:{notes:[48,n+i],mark:'p'}}))),
      {title,key:'C',beats:4,bpm:100,split:60}),title);
    const original=await make('Evening Waltz');
    const picker=p.waitForEvent('filechooser');
    await tap('libraryImport');
    await (await picker).setFiles({name:'Evening.musicxml',mimeType:'application/xml',buffer:Buffer.from(original)});
    await wait(()=>scoreLibrary.current?.title==='Evening Waltz');
    await measure(820,1180);await snap('tablet');
    await tap('tempo');await tap('slower');await p.tap('[aria-label="Close settings"]');
    await p.reload();
    await wait(()=>scoreLibrary.current?.title==='Evening Waltz');
    assert.deepEqual(await p.evaluate(()=>[imported.xml,scoreTempo()]),[original,95]);
    const first=p.locator('[data-bar="0"]');
    const checkClosed=async()=>assert.equal(await p.isVisible('#barEditor'),false);
    const doubleTap=async()=>{
      await first.tap();
      await checkClosed();
      await first.tap();
      await wait(()=>$('barEditor').open);
      assert.equal(await p.textContent('#barTitle'),'Edit bar 1');
    };
    await first.tap();await checkClosed();
    await p.tap('[data-bar="1"]');await checkClosed();
    await first.tap();await checkClosed();
    await p.waitForTimeout(480);
    await first.tap();await checkClosed();
    // A real touch drag must still scroll the score and interrupt a tap pair.
    const client=await p.context().newCDPSession(p);
    const box=await first.boundingBox();
    const touch=(type,dy=0)=>client.send('Input.dispatchTouchEvent',{type,
      touchPoints:type==='touchEnd'?[]:[{x:box.x+box.width/2,y:box.y+box.height/2-dy}]});
    await touch('touchStart');
    for(const dy of [15,35,65,95])await touch('touchMove',dy);
    await touch('touchEnd');
    await wait(()=>$('staff').scrollTop>0);
    await checkClosed();
    await p.evaluate(()=>goToRow(0,false));
    await wait(()=>$('staff').scrollTop===0);
    await doubleTap();await p.tap('[data-step="1"]');await tap('editApply');
    await wait(()=>scoreLibrary.current?.kind==='Edited');
    await doubleTap();await p.tap('[data-step="1"]');await tap('editApply');
    await wait(()=>!$('barEditor').open);
    const changed=await p.evaluate(()=>imported.xml);
    assert.notEqual(changed,original);
    await p.reload();await wait(()=>scoreLibrary.current?.kind==='Edited');
    assert.ok(await p.evaluate(()=>imported.xml)===changed,'Edited copy restored');
    await open();
    assert.equal(await p.locator('.open-score').count(),2);
    await p.tap('[data-kind="Edited"] [title="Rename"]');
    await p.fill('#libraryName','Spring study');await tap('manageConfirm');
    await wait(()=>$('currentScore').textContent.includes('Spring study'));
    await p.tap('[aria-label="Close library"]');
    const compressed=await p.evaluate(xml=>Array.from(fflate.zipSync({
      'META-INF/container.xml':fflate.strToU8('<container><rootfiles><rootfile full-path="piece.xml"/></rootfiles></container>'),
      'piece.xml':fflate.strToU8(xml)
    })),await make('Prelude for the left hand'));
    await p.setInputFiles('#fileXML',{name:'prelude.mxl',mimeType:'application/zip',buffer:Buffer.from(compressed)});
    await wait(()=>scoreLibrary.current?.title.startsWith('Prelude'));
    await measure(1180,820);await snap('landscape');
    for(const [w,h] of [[1366,1024],[1221,820],[1121,820],[1024,768],[1024,650],[991,750],[932,760],[871,1100],[834,1194],[768,1024],[744,1133],[721,1060],[640,950],[430,932],[390,844],[375,812],[320,740]]){
      await measure(w,h);
      if(w===390||w===768||w===744||w===320||w===375)await snap('screen-'+w);
    }
    await measure(820,1180);
    await open();await snap('library');
    await p.fill('#librarySearch','study');
    assert.equal(await p.locator('.open-score').count(),1);
    await p.tap('.open-score');
    await wait(()=>$('libraryDialog').open===false);
    assert.ok(await p.evaluate(()=>imported.xml)===changed,'Edited copy restored');
    await p.reload();await wait(()=>scoreLibrary.current?.title==='Spring study');
    await tap('exportButton');
    assert.ok(await p.isHidden('#shareFile'));
    const xmlDownload=p.waitForEvent('download');
    await tap('downloadFile');
    assert.equal((await xmlDownload).suggestedFilename(),'Spring-study.musicxml');
    await tap('exportButton');await tap('formatPDF');
    await wait(()=>!$('downloadFile').disabled);
    await snap('export');
    await p.evaluate(()=>window.cancelShare=true);
    await tap('shareFile');await wait(()=>window.shared);
    assert.deepEqual(await p.evaluate(()=>window.shared),['Spring-study.pdf','application/pdf','%PDF-']);
    assert.ok(await p.isVisible('#exportDialog'));
    const dl=p.waitForEvent('download');
    await tap('downloadFile');assert.equal((await dl).suggestedFilename(),'Spring-study.pdf');
    await p.evaluate(()=>{window.cancelShare=false;window.allowXML=true});
    await tap('exportButton');await tap('shareFile');
    await wait(()=>!$('exportDialog').open);
    assert.equal(await p.evaluate(()=>window.shared[0]),'Spring-study.musicxml');
    await measure(390,844);await open();await snap('library-phone');
    await p.tap('[data-kind="Edited"] [title="Delete"]');
    await tap('manageCancel');
    assert.equal(await p.locator('.open-score').count(),3);
    await p.tap('[data-kind="Edited"] [title="Delete"]');
    await tap('manageConfirm');await wait(()=>!scoreLibrary.current);
    await checkBlank();
    await p.tap('[aria-label="Open Evening Waltz · MusicXML"]');
    await wait(()=>!$('libraryDialog').open);
    assert.equal(await p.evaluate(()=>imported.xml),original);
    await p.reload();await wait(()=>scoreLibrary.current?.title==='Evening Waltz');
    await open();
    assert.equal(await p.locator('.open-score').count(),2);
    await p.setInputFiles('#fileXML',{name:'oops.txt',mimeType:'text/plain',buffer:Buffer.from('not a score')});
    await wait(()=>$('libraryNote').textContent.startsWith('Could not open'));
    assert.equal(await p.evaluate(()=>imported.xml),original);
    await p.addInitScript(()=>Object.defineProperty(window,'indexedDB',{get(){throw new Error('blocked')}}));
    await p.reload();await wait(()=>!$('libraryWarning').hidden);
    await p.setInputFiles('#fileXML',{name:'piece.xml',mimeType:'text/xml',buffer:Buffer.from(original)});
    await wait(()=>scoreLibrary.current?.title==='Evening Waltz');
    await open();
    assert.match(await p.textContent('#libraryList'),/This tab only/);
    assert.deepEqual(errors,[]);
    console.log('Library and touch integration passed');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
