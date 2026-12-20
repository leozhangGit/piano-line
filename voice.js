'use strict';
// Per-key trims in dB, A0 to C8. At mf, move the first 500 ms of each
// note 70% toward the median RMS of its neighbors (±4 semitones, including
// the note itself). Limit the correction to preserve differences in timbre.
// non-prod/tests/playback.cjs checks these against the synthesized voices.
const pianoTrimDB=[
  -.03, .25, .03,
  -.15, .17,-.16,-.22, .09,-.05, .07, .42,-.64, .34, .88, .52,
 -2.25, .14,-.55, .15,   0,   0, .36,-.64,-.38, .62, .27,-.36,
 -2.25, .15,   0,1.60, .22,-.56, .32, .15, .17, .25,-.38,-.90,
  -.99,-.02, .52,2.25, .79,-.91,-.02,-.79, .43,   0, .04,1.83,
 -1.55,1.10,-.99, .39, .32,-2.25,-.47,-.15, .59, .57,1.66,-.48,
 -2.25,-1.62,1.32,  0,1.36,-2.25, .17,-1.39,1.36,-.39, .50, .59,
 -2.18,-.93,-.16, .30,-.30, .72, .71,-.72,-.71, .07, .12, .39,
   .27
];

// One soft peak limiter after all the piano voices, including overlapping
// previews. The input pad lets the curve handle peaks up to 4x full scale.
// Unity through 0.65, smooth approach to 0.89 above it, with no added delay.
const pianoOutputs=new WeakMap();
function pianoOutput(ctx){
  if(pianoOutputs.has(ctx))return pianoOutputs.get(ctx);
  const input=ctx.createGain(),limiter=ctx.createWaveShaper();
  input.gain.value=.25;
  limiter.curve=Float32Array.from({length:8193},(_,i)=>{
    const x=(i-4096)/1024,a=Math.abs(x);
    return a<=.65?x:Math.sign(x)*(.65+.24*Math.tanh((a-.65)/.24));
  });
  input.connect(limiter).connect(ctx.destination);
  pianoOutputs.set(ctx,input);
  return input;
}

function playPianoNote(ctx,output,key,start,end,strike={}){
  // Compress the range between strikes, leaving the attack, decay and
  // velocity-dependent harmonics of each piano note intact.
  const db=Number.isFinite(strike.db)?Math.max(-50,Math.min(-6,strike.db)):-25;
  const count=strike.voices||strike.notes?.length||1;
  const level=-19.4+.34*(db+25)+(pianoTrimDB[key-21]??0);
  const gain=10**(level/20)*(strike.accent?1.15:1)/count**.4;
  return pianoVoice(ctx,output,generalPianoBase.continuous,key,start,end,gain,+$('reference').value,db);
}

function voiceGains(model,key,db){
  const rows=model.dynamics?.[key];
  if(!rows||!Number.isFinite(db))return null;
  const i=rows.findIndex(([level])=>level>=db);
  if(i<=0)return rows[i===0?0:rows.length-1][1];
  const [lo,a]=rows[i-1],[hi,b]=rows[i],w=(db-lo)/(hi-lo);
  return a.map((gain,j)=>gain*(b[j]/gain)**w);
}

// The decoder renders the key's measured partials with independent decay
// constants. Key release adds damping, even if a partial would still ring.
function pianoVoice(ctx,output,model,key,start,end,volume,reference=440,db,sustained=false){
  const profile=sustained&&model.sustain?.[key];
  const gains=profile?null:voiceGains(model,key,db);
  const curves=profile?.modes||model.decay?.[key];
  const modes=curves||model.keys[key-21]?.[0];
  if(!modes)return;
  const damper=ctx.createGain();
  damper.connect(output);
  const attack=Math.min(.006,(end-start)/2);
  damper.gain.setValueAtTime(0,start);
  damper.gain.linearRampToValueAtTime(volume,start+attack);
  const voices=[];
  for(const [i,[frequency,level,decay]] of modes.entries()){
    const f=frequency*reference/440;
    if(f>=ctx.sampleRate*.48)continue;
    const osc=ctx.createOscillator(),gain=ctx.createGain();
    osc.frequency.value=f;
    if(curves){
      // Log-linear interpolation preserves beats and multi-stage decay.
      const mix=gains?.[i]??1;
      gain.gain.setValueAtTime(level[0][1]*mix,start);
      for(const [t,a] of level){
        // Fade the measured attack mix into the long-hold envelope.
        const weight=Math.min(1,Math.max(0,(1-t)/.7));
        gain.gain.exponentialRampToValueAtTime(a*mix**weight,start+t);
        if(start+t>=end+.15)break;
      }
      const tail=start+level.at(-1)[0];
      if(tail<end+.15)gain.gain.setTargetAtTime(0,tail,.16);
    }else{
      gain.gain.setValueAtTime(level,start);
      gain.gain.setTargetAtTime(0,start,1/decay);
    }
    osc.connect(gain).connect(damper);
    osc.start(start);
    voices.push(osc);
  }
  function release(t){
    const tau=profile?.tau??(key>=90?.13:.028);
    damper.gain.setTargetAtTime(0,t,tau);
    for(const osc of voices)osc.stop(t+tau*7);
  }
  release(end);
  return {stop(){release(ctx.currentTime)}};
}

