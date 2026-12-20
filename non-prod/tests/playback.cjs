'use strict';
// Render the production Web Audio graph offline, without using speakers or a microphone.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--mute-audio']});
  try{
    const page=await browser.newPage();
    await page.goto('http://127.0.0.1:'+process.env.PIANO_PORT+'/');
    const report=await page.evaluate(async()=>{
      const check=(ok,message)=>{if(!ok)throw Error(message)};
      const mean=v=>v.reduce((a,b)=>a+b,0)/v.length;
      const jumps=v=>v.slice(1).map((x,i)=>Math.abs(x-v[i]));
      const fmt=n=>+n.toFixed(2);
      audio=()=>context;
      async function render(play,rate=48000){
        context=new OfflineAudioContext(1,rate/2,rate);
        const out=pianoOutput(context);
        check(pianoOutput(context)===out,'Overlapping sources must use the same master');
        play(context,out);
        const wave=(await context.startRendering()).getChannelData(0);
        let power=0,peak=0;
        for(const v of wave){
          power+=v*v;
          peak=Math.max(peak,Math.abs(v));
        }
        check(peak>0&&peak<.891,'Empty, invalid or clipped output');
        return {rms:10*Math.log10(power/wave.length),peak};
      }
      function replay(attacks){
        return render((ctx,out)=>{
          bus=ctx.createGain();
          bus.connect(out);
          plan={attacks};epoch=0;nextAttack=0;
          schedule();
        });
      }
      const single=(key,db)=>replay([{start:0,end:.5,notes:[key],db}]);
      const raw=[],balanced=[];
      for(let k=21;k<=108;k++){
        // Reference gain from the original mf playback curve.
        const old=await render((ctx,out)=>pianoVoice(ctx,out,generalPianoBase.continuous,k,0,.5,
          .16*10**(-19/32),440,-25));
        raw.push(old.rms);
        balanced.push((await single(k,-25)).rms);
      }
      const trims=raw.map((level,i)=>{
        const local=raw.slice(Math.max(0,i-4),i+5).sort((a,b)=>a-b);
        return Math.max(-2.25,Math.min(2.25,.7*(local[local.length>>1]-level)));
      });
      check(pianoTrimDB.length===88&&trims.every((v,i)=>Math.abs(v-pianoTrimDB[i])<.025),
        'Recheck pianoTrimDB against the voice renderer: '+trims.map(fmt));
      const boost=mean(balanced)-mean(raw);
      check(boost>7.5&&boost<9&&mean(jumps(balanced))<.6&&Math.max(...jumps(balanced))<3,'Balance');
      const spread=(await single(69,-14)).rms-(await single(69,-41)).rms;
      check(spread>8&&spread<10,'pp to ff range');
      const live=await render(()=>{time=6*60/demoBpm;demo()});
      openEvent.end=openEvent.writtenEnd;
      openEvent.tick=0;
      const recorded=await replay(performancePlan(quantize(events,demoBpm,4),demoBpm).attacks);
      check(Math.abs(live.rms-recorded.rms)<.01,'Live demo and replay diverged');

      const keys=[48,60,64,67],ends=Object.fromEntries(keys.map(k=>[k,.5]));
      const fromMic=trackedPlan([{notes:keys,start:0,ends,db:-25}],120);
      const fromScore=importedPlan({tempos:[{tick:0,bpm:120}],duration:4,
        attacks:keys.map(k=>({notes:[k],tick:0,until:4,db:-25}))},120);
      const chord=await replay(fromScore.attacks);
      check(Math.abs(chord.rms-(await replay(fromMic.attacks)).rms)<.01,'Chord gain mismatch');
      const peaks=[];
      for(const rate of [44100,48000]){
        // Force overlapping loud chords to engage the limiter. Also verify
        // that a normal signal below the knee passes unchanged.
        const loud=await render((ctx,out)=>{
          for(let i=0;i<6;i++)for(let k=60;k<70;k++){
            playPianoNote(ctx,out,k,i*.015,.49,{db:-6,voices:10,accent:true});
          }
        },rate);
        const constant=await render((ctx,out)=>{
          const src=ctx.createConstantSource();
          src.offset.value=-.56;
          src.connect(out);src.start();
        },rate);
        check(Math.abs(constant.peak-.56)<.0001,'Limiter changed a quiet signal');
        check(loud.peak>.85,'Limiter stress did not reach the knee');
        peaks.push(fmt(loud.peak));
      }
      return {boost:fmt(boost),oldMeanJump:fmt(mean(jumps(raw))),newMeanJump:fmt(mean(jumps(balanced))),
        spread:fmt(spread),live:fmt(live.rms),replay:fmt(recorded.rms),peaks};
    });
    assert.equal(report.peaks.length,2);
    console.log('Playback checks passed',report);
  }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
