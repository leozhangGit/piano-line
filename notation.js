'use strict';

// Allocate space to written attacks, including the room to the left of a
// notehead. A shared column keeps both hands aligned even for polyrhythms.
function keyAlter(letter,key){
  const count=signatures.indexOf(key)-7;
  if(!count)return 0;
  const order=count<0?'BEADGCF':'FCGDAEB';
  return order.slice(0,Math.abs(count)).includes(letter.toUpperCase())?Math.sign(count):0;
}
const notationTime=t=>Math.round(t*1e6);
const pitchAlter=key=>key.split('/')[0].length===1?0:(key.includes('#')?1:-1)*(key.split('/')[0].length-1);
const accidentalCode=n=>['bb','b','n','#','##'][n+2];

// "Written" is the sign beside the head (0 is a natural, null is no sign).
// "Inherited" is what the note would sound like with that sign removed.
// Engraving and the editor must make the same decision, even for courtesy
// signs and automatically printed cancellations on later notes.
function accidentalContexts(bar){
  const contexts=new Map(),state=new Map(),pending=new Map();
  let time;
  for(const g of bar.groups){
    const at=notationTime(g.at);
    if(time!==at){
      // Simultaneous chord tones and voices see the same previous column.
      for(const [id,alter] of pending)state.set(id,alter);
      pending.clear();
      time=at;
    }
    for(const n of g.notes){
      const [name,octave]=writtenKey(n,g).split('/');
      const id=g.staff+'/'+name[0]+'/'+octave;
      const alter=pitchAlter(n.key);
      const source=n.stop?'tie':state.has(id)?'bar':'key';
      const inherited=n.stop?alter:state.get(id)??keyAlter(name[0],bar.key);
      const written=n.forced||alter!==inherited?alter:null;
      contexts.set(n,{written,inherited,source});
      // A tied continuation across a barline keeps its sounding pitch but
      // doesn't set the accidental for subsequent attacks in the new bar.
      if(!n.stop&&alter!==inherited)pending.set(id,alter);
    }
  }
  return contexts;
}

function barLayout(bar){
  const columns=new Map(),accidentals=new Map(),changes=[];
  const contexts=accidentalContexts(bar);
  function column(at){
    const t=notationTime(at);
    if(!columns.has(t))columns.set(t,{at,groups:[],clefs:[]});
    return columns.get(t);
  }
  for(const g of bar.groups){
    const hand=g.staff-1;
    const signs=g.notes.map(n=>{
      const {written}=contexts.get(n);
      return written===null?null:accidentalCode(written);
    });
    accidentals.set(g,signs);
    const signWidth=signs.reduce((w,s)=>w+(s?.length===2?16:s?10:0),0);
    const extra=signWidth+g.graces.length*15+(g.signs?.includes('arpeggiate')?12:0);
    column(g.at).groups.push({g,hand,extra});
  }
  for(const change of bar.clefChanges??[])column(change.at).clefs.push(change);
  const cols=[...columns.values()].sort((a,b)=>a.at-b.at),last=[null,null];
  let prev=null;
  for(const col of cols){
    // Close attacks in different hands can pass one another horizontally.
    let pos=prev?prev.pos+Math.min(13,7*Math.sqrt(col.at-prev.at)):6;
    for(const {hand,extra} of col.groups){
      const earlier=last[hand];
      const gap=earlier?Math.max(0,col.at-earlier.at):col.at;
      pos=Math.max(pos,(earlier?earlier.end:5)+extra+5*Math.sqrt(gap));
    }
    // One small clef per staff, before every voice's accidentals and grace
    // notes. A change can also occupy a column without a new note.
    for(const change of col.clefs){
      const {hand}=change;
      const extra=col.groups.reduce((n,g)=>g.hand===hand?Math.max(n,g.extra):n,0);
      const offset=extra+22;
      pos=Math.max(pos,(last[hand]?.end??5)+offset+10);
      changes.push({...change,offset});
    }
    col.pos=pos;
    for(const {hand} of col.clefs)last[hand]={at:col.at,end:pos};
    for(const {g,hand} of col.groups){
      const second=g.notes.some((p,k)=>k&&p.midi-g.notes[k-1].midi<=2);
      last[hand]={at:g.at,end:pos+14+(second?9:0)+g.dots*4};
    }
    prev=col;
  }
  const width=Math.max(128,(prev?.pos??0)+33,...last.map(l=>(l?.end??0)+16));
  return {width,accidentals,contexts,changes,position(t,space){
    const pos=columns.get(notationTime(t))?.pos??(6+(width-34)*t/bar.length);
    return pos+Math.max(0,space-width)*(.05+.92*t/bar.length);
  }};
}

// After recording stops we can use the complete rhythm to distribute space.
// A live bar retains its fixed grid while its final duration is unknown.
function takeLayout(bar,key,split,beats){
  const groups=[],clefs=['treble','bass'];
  let at=0;
  for(const {event,size,tied} of bar){
    for(const [hand,clef] of clefs.entries()){
      const notes=(event?.notes||[]).filter(n=>hand?n<split:n>=split).map(midi=>({
        midi,key:spelling(midi,key).join('/').toLowerCase(),stop:event.continued?.includes(midi)??tied
      }));
      groups.push({staff:hand+1,clef,notes,at,graces:[],dots:[3,6,12].includes(size)?1:0});
    }
    at+=size;
  }
  return barLayout({groups,clefs,length:beats*4,key});
}

function noteCenter(note,k){
  const head=note.noteHeads[k];
  return head?head.getAbsoluteX()+head.getWidth()/2:note.getNoteHeadBeginX()+6;
}
function engraveDynamic(ctx,mark,x){
  const V=Vex.Flow;
  const glyphs=Array.from(mark||'',letter=>V.TextDynamics.GLYPHS[letter]).filter(Boolean);
  let left=x-glyphs.reduce((sum,g)=>sum+g.width,0)*.42;
  for(const glyph of glyphs){
    V.Glyph.renderGlyph(ctx,left,118,33,glyph.code,{category:'textNote'});
    left+=glyph.width*.84;
  }
}

function drawDirections(bar,ctx,hands,x,w,centerAt,text,links){
  const markings=[];
  for(const mark of bar.marks){
    const cx=centerAt(mark.at);
    engraveDynamic(ctx,mark.mark,cx);
    markings.push({cx,half:7*mark.mark.length+4});
  }
  if(!bar.words.length)return;
  const [right,left]=hands.map(hand=>hand.getBBox());
  // Slurs continuing into the next bar are drawn after these directions.
  const crossing=[...links.slurs.values()].some(s=>s.lane.startsWith('1/'));
  const top=Math.min(14,right.y-7)-(crossing?19:0),bottom=Math.max(210,left.y+left.height+18);
  const middle=Math.max(117,right.y+right.height+16);
  const lanes=new Map();
  for(const word of bar.words){
    const name=Array.from(word.text).slice(0,60).join('');
    ctx.save();
    ctx.setFont('Georgia',11,'normal','italic');
    const lines=[];
    let line='';
    for(const letter of name){
      if(line&&ctx.measureText(line+letter).width>w-10){
        const split=line.lastIndexOf(' ')+1||line.length;
        lines.push(line.slice(0,split).trim());
        line=line.slice(split);
      }
      line+=letter;
    }
    lines.push(line.trim());
    const half=Math.max(...lines.map(s=>ctx.measureText(s).width))/2;
    ctx.restore();
    let start=centerAt(word.at)-6;
    const between=word.below===(word.staff===1);
    let y=word.staff===2?bottom:top;
    if(between&&lines.length===1&&middle+5<left.y){
      // Share the space between the hands with dynamics and tuplet numbers.
      let pos=start;
      for(const mark of markings){
        if(pos<mark.cx+mark.half&&pos+half*2>mark.cx-mark.half)pos=mark.cx+mark.half;
      }
      if(pos+half*2<x+w-4&&(lanes.get(middle)??-Infinity)<pos){
        y=middle;
        start=pos;
      }
    }
    const cx=Math.max(x+half+3,Math.min(start+half,x+w-half-4));
    if(word.staff===1)lines.reverse();
    for(const part of lines){
      while((lanes.get(y)??-Infinity)>cx-half)y+=word.staff===2?19:-19;
      lanes.set(y,cx+half+6);
      text(part,cx,y,ink,11,true);
    }
  }
}

const articulationGlyphs={staccato:'a.',staccatissimo:'av',accent:'a>',tenuto:'a-','strong-accent':'a^',fermata:'a@'};
function writtenKey(pitch,g){
  if(!g.octave)return pitch.key;
  const [name,oct]=pitch.key.split('/');
  return name+'/'+(+oct+g.octave);
}
function styledNote(g,vi,voices,layout){
  const V=Vex.Flow,rest=!g.notes.length;
  const keys=rest?[g.clef==='treble'?'b/4':'d/3']:g.notes.map(p=>writtenKey(p,g));
  const type=({whole:'w',half:'h',quarter:'q',eighth:'8','16th':'16','32nd':'32','64th':'64','128th':'128'})[g.type]||lengths[g.size]||'q';
  const dots=Math.min(2,g.dots);
  const direction=g.stem==='up'?1:g.stem==='down'?-1:0;
  const note=new V.StaveNote({clef:g.clef,keys,duration:type+'d'.repeat(dots)+(rest?'r':''),
    auto_stem:!direction&&voices===1,stem_direction:direction||(vi%2?-1:1)});
  for(let i=0;i<dots;i++)V.Dot.buildAndAttach([note],{all:true});
  if(rest)return note;
  layout.accidentals.get(g).forEach((code,i)=>{
    if(code)note.addModifier(new V.Accidental(code),i);
  });
  for(const sign of g.signs){
    if(articulationGlyphs[sign]){
      const above=g.staff===1||sign==='fermata';
      note.addModifier(new V.Articulation(articulationGlyphs[sign]).setPosition(
        above?V.Modifier.Position.ABOVE:V.Modifier.Position.BELOW),above?keys.length-1:0);
    }else if(sign==='trill-mark')note.addModifier(new V.Ornament('tr'),keys.length-1);
    else if(sign==='arpeggiate')note.addModifier(new V.Stroke(V.Stroke.Type.ARPEGGIO_DIRECTIONLESS));
  }
  if(g.graces.length){
    const small=g.graces.map(p=>{
      const n=new V.GraceNote({keys:[writtenKey(p,g)],clef:g.clef,duration:'8',slash:true});
      if(p.forced)n.addModifier(new V.Accidental(accidentalCode(pitchAlter(p.key))));
      return n;
    });
    note.addModifier(new V.GraceNoteGroup(small,true).beamNotes());
  }
  return note;
}

function writtenBeams(items,notes){
  const V=Vex.Flow;
  if(!items.some(g=>g.beam))return V.Beam.generateBeams(notes,{groups:[new V.Fraction(1,4)]});
  const beams=[];
  let group=[];
  for(const [i,g] of items.entries()){
    if(g.beam==='begin'||!g.beam)group=[];
    if(!g.beam||notes[i].getIntrinsicTicks()>=V.RESOLUTION/4){group=[];continue}
    group.push(notes[i]);
    if(g.beam==='end'){
      if(group.length>1)beams.push(new V.Beam(group,!g.stem));
      group=[];
    }
  }
  return beams;
}

// A slur's two endpoints don't describe the contour of the phrase. Find
// the lowest arch clearing each intervening head, accidental and stem.
function slurShape(points,direction){
  const first=points[0],last=points.at(-1);
  const start=first.x+3,end=last.x-3,span=end-start;
  const height=p=>direction<0?-p.top:p.bottom;
  const rise=(p,q)=>points.length<3?0:Math.min(14,Math.max(0,(height(q)-height(p)-10)*.55));
  const a=height(first)+8+rise(first,points[1]),b=height(last)+8+rise(last,points.at(-2));
  const arch=Math.min(17,7+span/22);
  let crown=Math.max(a,b)+arch;
  const samples=[];
  for(const p of points.slice(1,-1)){
    // Invert the x component of a cubic with control points at 4% and 96%.
    const x=(p.x-start)/span;
    let lo=0,hi=1;
    for(let i=0;i<10;i++){
      const t=(lo+hi)/2;
      if(t*(.12+t*(2.64-1.76*t))<x)lo=t;
      else hi=t;
    }
    const t=(lo+hi)/2,base=(1-t)**3*a+t**3*b,weight=3*t*(1-t);
    const need=height(p)+(p.accidental?15:10);
    crown=Math.max(crown,Math.min(need+36,(need-base)/weight));
    samples.push({p,base,weight});
  }
  for(const {p,base,weight} of samples){
    const y=direction*(base+crown*weight);
    p.top=Math.min(p.top,y);
    p.bottom=Math.max(p.bottom,y);
  }
  return {start,end,a,b,crown};
}
function drawPhrasing(items,notes,ctx,links,layout,text){
  const V=Vex.Flow;
  const points=notes.map((note,i)=>{
    const g=items[i],ys=note.getYs(),stem=note.hasStem()?note.getStemExtents().topY:ys[0];
    const extra=g.signs?.length?16:0;
    return {note,x:note.getNoteHeadBeginX()+6,top:Math.min(...ys,stem)-(g.staff===1?extra:0),
      bottom:Math.max(...ys,stem)+(g.staff===2?extra:0),accidental:layout.accidentals.get(g)?.some(Boolean)};
  });
  for(const [i,g] of items.entries()){
    const lane=g.staff+'/'+g.voice,point=points[i];
    for(const run of links.slurs.values())if(run.lane===lane)run.points.push(point);
    for(const slur of g.slurs){
      const id=lane+'/'+slur.number;
      if(slur.type==='start'){
        links.slurs.set(id,{lane,points:[point],placement:slur.placement});
        continue;
      }
      const run=links.slurs.get(id);
      if(!run||slur.type!=='stop')continue;
      links.slurs.delete(id);
      const first=run.points[0],last=point;
      if(last.x-first.x<=8)continue;
      const stems=run.points.reduce((s,p)=>s+p.note.getStemDirection(),0);
      const dir=run.placement==='above'?-1:run.placement==='below'?1:Math.sign(stems)||last.note.getStemDirection();
      const {start,end,a,b,crown}=slurShape(run.points,dir);
      const dx=(end-start)*.21;
      const cps=[{x:-dx,y:crown-a},{x:dx,y:crown-b}];
      const curve=new V.Curve(first.note,last.note,{y_shift:0,cps,thickness:1.7});
      curve.setContext(ctx).renderCurve({first_x:start,last_x:end,first_y:dir*a,last_y:dir*b,direction:dir});
      first.top=Math.min(first.top,a*dir);
      first.bottom=Math.max(first.bottom,a*dir);
      last.top=Math.min(last.top,b*dir);
      last.bottom=Math.max(last.bottom,b*dir);
    }
  }
  for(const [i,g] of items.entries()){
    const fingers=g.notes.map(n=>n.finger).filter(Boolean);
    if(!fingers.length)continue;
    const p=points[i];
    const y=g.staff===1?Math.min(29,p.top-10):Math.max(206,p.bottom+19);
    text(fingers.join(' '),p.x,y,ink,10);
    p.top=Math.min(p.top,y-10);
    p.bottom=Math.max(p.bottom,y+3);
  }
  return points;
}

function drawRuns(items,notes,ctx,points){
  const V=Vex.Flow;
  let tuple=-1,shift=0;
  for(const [i,g] of items.entries()){
    if(g.tuple==='start')tuple=i;
    if(g.tuple==='stop'&&tuple>=0){
      const count=items[tuple].actual||i-tuple+1;
      if(count>=2&&count<=128){
        const run=notes.slice(tuple,i+1);
        const group=new V.Tuplet(run,{num_notes:count,notes_occupied:items[tuple].normal||2,
          ratioed:false,bracketed:run.some(n=>!n.hasBeam()),location:run[0].getStemDirection()>0?1:-1});
        group.setContext(ctx).draw();
        group.detach();
      }
      tuple=-1;
    }
    if(g.octave!==items[i-1]?.octave)shift=i;
    if(g.octave&&g.octave!==items[i+1]?.octave){
      const high=g.octave<0;
      const bracket=new V.TextBracket({start:notes[shift],stop:notes[i],text:Math.abs(g.octave)===2?'15':'8',
        superscript:high?'va':'vb',position:high?1:-1});
      const run=points.slice(shift,i+1),stave=notes[i].getStave();
      const over=high?stave.getYForLine(0)-Math.min(...run.map(p=>p.top)):
        Math.max(...run.map(p=>p.bottom))-stave.getYForLine(4);
      bracket.setLine(Math.max(1,over/10)).setContext(ctx).draw();
    }
  }
}
