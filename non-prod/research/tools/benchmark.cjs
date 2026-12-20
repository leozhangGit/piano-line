// Optional developer benchmark. Requires Playwright and a local Chrome installation.
// Start the static site, then run node tools/benchmark.cjs [site URL].
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--mute-audio']});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(10000);
    await page.goto(process.argv[2]||'http://127.0.0.1:8765/');
    async function run(label){
      await page.selectOption('#preset',{label});
      await page.click('#test');
      await page.waitForFunction(()=>mode==='paused');
      await page.click('#result');
      const data=await page.evaluate(()=>Object.fromEntries(Object.entries(comparison).map(([name,s])=>{
        const summary=scoreTrial(trial,s.frames);
        return [name,{...summary,ms:s.ms,calls:s.calls,first:s.first}];
      })));
      await page.keyboard.press('Escape');
      assert.ok(data.dsp.total>0);
      assert.equal(data.dsp.total,data.ai.total);
      return data;
    }
    const names=['10 keys · two hands','10 keys · cluster'];
    await run('C major');
    const report={chrome:browser.version(),rate:await page.evaluate(()=>context.sampleRate),trials:{}};
    for(const name of names)report.trials[name]=[];
    for(let i=0;i<5;i++)for(const name of names){
      report.trials[name].push(await run(name));
    }
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify(report,null,2));
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
