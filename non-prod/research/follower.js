'use strict';
// Work in seconds on the original playback timeline, including written tempo
// changes. A single clock maps that timeline to microphone onset times.
function followTargets(plan){
  const targets=[];
  for(const a of plan.attacks){
    const tick=a.tick??Math.round(a.start/plan.seconds);
    let target=targets.at(-1);
    if(!target||Math.abs(target.tick-tick)>1e-6){
      target={tick,start:a.start,notes:[]};
      targets.push(target);
    }
    for(const n of a.notes)if(!target.notes.includes(n))target.notes.push(n);
  }
  return targets;
}
function matchesTarget(target,notes,requireAll){
  // Single-note practice accepts one written chord tone. A detected chord must match in full.
  return ((!requireAll&&notes.length===1)||notes.length===target.notes.length)&&notes.every(n=>target.notes.includes(n));
}
class ScoreFollower{
  constructor(plan,adaptive=true,startTick=0){
    this.targets=followTargets(plan).filter(t=>t.tick>=startTick-1e-6);
    this.adaptive=adaptive;
    this.index=0;
    this.anchor=null;
    this.speed=1;
    this.base=1;
    this.results=[];
  }
  get next(){return this.targets[this.index]}
  due(target){
    return this.anchor.time+(target.start-this.anchor.start)/this.speed;
  }
  setSpeed(speed,now){
    if(this.anchor){
      this.anchor={start:this.anchor.start+(now-this.anchor.time)*this.speed,time:now};
    }
    this.speed=this.base=speed;
    this.previous=null;
  }
  gap(){
    const t=this.next;
    const after=this.targets[this.index+1];
    return ((after?after.start-t.start:t.start-(this.targets[this.index-1]?.start??0))||.5)/this.speed;
  }
  finish(kind,heard=[],delta=0){
    this.results.push({target:this.next,kind,heard,delta});
    this.index++;
  }
  expire(now){
    if(!this.anchor)return;
    while(this.next){
      const previous=this.targets[this.index-1];
      const interval=previous?(this.next.start-previous.start)/this.speed:0;
      const grace=this.adaptive
        ? Math.min(.65,Math.max(.14,this.gap()*.8,interval*.65))
        : Math.min(.32,Math.max(.12,this.gap()*.55));
      if(now<=this.due(this.next)+grace)break;
      this.finish('missed');
    }
  }
  hear(notes,time,requireAll=false){
    this.expire(time);
    if(!this.next)return;
    if(!this.anchor)this.anchor={start:this.next.start,time};
    // Recover one skipped attack if the next pitch fits the clock better.
    const after=this.targets[this.index+1];
    if(after&&!matchesTarget(this.next,notes,requireAll)&&matchesTarget(after,notes,requireAll)&&
       Math.abs(this.due(after)-time)<Math.abs(this.due(this.next)-time))this.finish('missed');
    const target=this.next;
    const delta=time-this.due(target);
    const gap=this.gap();
    // Ignore extra sounds in the middle of a sustained note or a long rest.
    const preceding=(target.start-(this.targets[this.index-1]?.start??0))/this.speed;
    if(delta < -Math.max(.16,Math.min(.55,preceding*.55)))return;
    const correct=matchesTarget(target,notes,requireAll);
    const lateOrEarly=Math.abs(delta)>Math.max(.075,Math.min(.15,gap*.24));
    if(correct&&this.adaptive){
      const prev=this.previous;
      if(prev&&time-prev.time>.09){
        const rate=(target.start-prev.start)/(time-prev.time);
        if(rate>this.base*.45&&rate<this.base*2.2){
          this.speed=.6*this.speed+.4*rate;
        }
      }
      this.previous=this.anchor={time,start:target.start};
    }
    this.finish(!correct?'wrong':lateOrEarly?'timing':'correct',notes,delta);
  }
}
if(typeof module!=='undefined')module.exports={ScoreFollower,followTargets};
