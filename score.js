'use strict';
const signatures=['Cb','Gb','Db','Ab','Eb','Bb','F','C','G','D','A','E','B','F#','C#'];
const minors=['Ab','Eb','Bb','F','C','G','D','A','E','B','F#','C#','G#','D#','A#'];
const symbols=s=>s.replaceAll('#','♯').replaceAll('b','♭');
function spelling(n,key){
  const fifths=signatures.indexOf(key)-7;
  const flat=['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'];
  const sharp=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
  let letter=(fifths<0?flat:sharp)[n%12], oct=Math.floor(n/12)-1;
  if(fifths<=-6 && letter==='B'){letter='Cb';oct++}
  if(fifths===-7 && letter==='E')letter='Fb';
  if(fifths>=6 && letter==='F')letter='E#';
  if(fifths===7 && letter==='C'){letter='B#';oct--}
  return [letter,oct];
}
const scoreName=(n,key)=>symbols(spelling(n,key).join(''));
function chordName(chord,key){
  const pc=n=>symbols(spelling(n+60,key)[0]);
  return pc(chord.root)+chord.suffix+(chord.bass===chord.root?'':'/'+pc(chord.bass));
}
function noteLabel(notes,key,chord=identifyChord(notes)){
  if(!notes.length)return '';
  if(notes.length===1)return scoreName(notes[0],key);
  return chord?chordName(chord,key):notes.length+' keys';
}
const lengths={16:'w',12:'h',8:'h',6:'q',4:'q',3:'8',2:'8',1:'16'};
const visibleRows=3;
document.documentElement.style.setProperty('--visible-rows',visibleRows);
let imported=null;
let firstRow=0, lastScore='', layout='', scoreBars=[], perRow=4;
// Read only committed values. A partially typed BPM must never affect timing.
let tempoBpm=96;
function setTempoValue(bpm){
  tempoBpm=Number(bpm);
  $('bpm').value=tempoBpm;
}
function automaticTempo(){
  return mode==='live' && $('auto').checked;
}
function scoreTempo(){
  return (automaticTempo() && estimateTempo(events)) || tempoBpm;
}

function recording(){
  return ['live','demo','pending','follow','connecting'].includes(mode);
}
function rowPosition(){
  const host=$('staff');
  firstRow=Math.round(host.scrollTop/(host.clientHeight/visibleRows));
  $('back').disabled=firstRow===0;
  $('forward').disabled=firstRow+visibleRows>=host.childElementCount;
  $('measure').textContent=(firstRow*perRow+1)+'–'+(firstRow+visibleRows)*perRow;
}
function outgoingTies(bar){
  const next=bar?.[0];
  return next?.event?.continued??next?.tied;
}
// A change at a barline is printed just before it. At the end of a row
// this is the courtesy clef, repeated full size on the new row.
function outgoingClefs(bar,nextClefs){
  if(!bar.clefs||!nextClefs)return null;
  const end=bar.clefs.slice();
  for(const {hand,clef} of bar.clefChanges??[])end[hand]=clef;
  const changes=nextClefs.map((clef,hand)=>clef===end[hand]?null:clef);
  return changes.some(Boolean)?changes:null;
}
function goToRow(number,animate=true){
  const host=$('staff');
  host.scrollTo({top:number*host.clientHeight/visibleRows,
    behavior:animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches?'smooth':'instant'});
  rowPosition();
}
function centerScoreRow(index,animate,firstTop=0){
  // A completed recording can have an empty row ready for new notes.
  // Keep the last row of actual music at the bottom of the viewport.
  const lastTop=Math.ceil(scoreBars.length/perRow)-visibleRows;
  const top=index-Math.floor(visibleRows/2);
  goToRow(Math.max(firstTop,Math.min(top,lastTop)),animate);
}
function drawStaff(){
  const key=$('key').value, beats=parseInt($('meter').value), split=+$('split').value;
  const bpm=scoreTempo();
  $('tempo').textContent='♩ = '+bpm+(automaticTempo()?' auto':'');
  // Reserve a strip for timing before practice starts, so a new warning
  // cannot cover fingering, slurs or text, or move an already drawn note.
  const strip=typeof redrawPractice==='function'&&practice&&!practice.matcher.wait?16:0;
  const host=$('staff'), width=host.clientWidth, height=host.clientHeight/visibleRows-strip;
  if(!width||height<=0)return;
  const latest=events.at(-1);
  const ringingTick=mode==='live'&&latest?.ends&&sounding.length?Math.round(time*bpm/15):0;
  const live=mode==='live';
  const fixedGrid=live||mode==='demo';
  const format=[width,height,strip,key,beats,split,$('density').value,$('labels').checked,live,fixedGrid].join('|');
  const token=[format,bpm,events.length,latest&&Math.round((latest.end-latest.start)*(latest.tempo??bpm)/15),
    current,mode,dynamic(latest?.db),ringingTick,latest?.ends&&sounding.join()].join('|');
  if(token===lastScore)return;
  const reset=layout!==format || !lastScore;
  const previousBar=firstRow*perRow;
  const oldLength=scoreBars.length;
  scoreBars=imported?.bars??quantize(events,bpm,beats);
  perRow=+$('density').value;
  const lastBar=scoreBars.at(-1);
  const full=!imported&&lastBar?.reduce((sum,n)=>sum+n.size,0)===beats*4;
  const completed=scoreBars.length-(lastBar&&!full?1:0);
  const rows=Math.max(visibleRows,Math.floor(completed/perRow)+1);
  const previousRows=host.childElementCount;
  while(host.childElementCount>rows)host.lastElementChild.remove();
  // Earlier rows stay in the scroll area. Only the tail changes as a
  // note grows or the following attack establishes its duration.
  const from=reset?0:Math.max(0,Math.floor((Math.min(oldLength,scoreBars.length)-2)/perRow));
  for(let number=from;number<rows;number++){
    let row=host.children[number];
    if(!row){
      row=document.createElement('div');
      row.className='system';
      row.dataset.row=number;
      host.append(row);
    }
    const first=number*perRow;
    const shown=Array.from({length:perRow},(_,i)=>scoreBars[first+i]||[]);
    const active=imported||$('staff').classList.contains('playing')||current===null||mode==='paused'?-1:scoreBars.length-1-first;
    const next=scoreBars[first+perRow];
    const tieOut=outgoingTies(next),nextClefs=next?.clefs;
    const signature=JSON.stringify([format,active,tieOut,nextClefs,shown]);
    if(row.signature!==signature){
      engrave(row,shown,{width,height,key,beats,split,active,first,tieOut,nextClefs,live,fixedGrid});
      if(strip){
        const svg=row.querySelector('svg');
        svg.style.height=height+'px';
        svg.style.transform='translateY('+strip+'px)';
        for(const head of row.heads)head.y+=strip;
      }
      row.signature=signature;
    }
  }
  if(['live','demo','test'].includes(mode)&&(reset||rows!==previousRows))goToRow(rows-visibleRows,!reset);
  else if(reset)goToRow(Math.floor(previousBar/perRow),false);
  rowPosition();
  host.setAttribute('aria-label','Grand staff, '+scoreBars.length+' measures, '+bpm+' beats per minute');
  layout=format;
  lastScore=token;
  if(typeof redrawPractice==='function')redrawPractice();
}
// All distances here are in VexFlow units, before scaling to CSS pixels.
// Keep a separate line for names above the highest piece of notation.
function systemBounds(box,labels){
  const top=Math.min(20,box.y),bottom=Math.max(202,box.y+box.height);
  const labelY=labels?top-10:10;
  const minY=Math.min(top-10,labelY-21),maxY=bottom+10;
  return {labelY,minY,maxY,extent:maxY-minY};
}
function fitSystem(host,ctx,width,height,scale,{minY,maxY,extent}){
  // Prefer aligned clefs. Move the music inside the row only when needed.
  const viewHeight=Math.max(height/scale,extent);
  const viewY=Math.max(maxY-viewHeight,Math.min(minY,110-viewHeight/2));
  ctx.setViewBox(0,viewY,width/scale,viewHeight);
  // A beam or curve can change height after re-spacing. Account for the
  // SVG's centered aspect fit in both playback and Follow coordinates.
  const ratio=height/(viewHeight*scale),offset=width*(1-ratio)/2;
  for(const anchor of host.anchors)anchor.x=offset+anchor.x*ratio;
  for(const head of [...host.heads,...(host.targets||[])]){
    head.x=offset+head.x*ratio;
    head.y=(head.y-viewY*scale)*ratio;
    head.scale=scale*ratio;
  }
  return {offset,unit:scale*ratio};
}
function engrave(host,shown,options,required=0){
  const {width,height,key,beats,split,active=-1,first=0,tieOut=false,live=false}=options;
  const V=Vex.Flow;
  // Reserve the keyboard's full pitch range during a live take so new
  // attacks cannot move earlier notes. Refit the finished take on stop.
  const liveBox={y:-64,height:330};
  const names=!options.editor&&$('labels').checked;
  const rowHeight=live?systemBounds(liveBox,names).extent:Math.max(244,required);
  const header=92+Math.abs(signatures.indexOf(shown[0].key||key)-7)*11;
  const handGap=shown.some(bar=>bar.groups?.some(g=>g.staff===1&&g.tuple))?125:105;
  const layouts=shown.map(bar=>bar.groups?options.editorLayout??barLayout(bar):
    options.fixedGrid||!bar.length?null:takeLayout(bar,key,split,beats));
  const endings=shown.map((bar,i)=>outgoingClefs(bar,
    i+1<shown.length?shown[i+1].clefs:options.nextClefs));
  const widths=layouts.map((l,i)=>(l?.width??(options.fixedGrid?215:145))+(endings[i]?30:0));
  const minimum=widths.reduce((a,b)=>a+b,0);
  const scale=Math.min(height/rowHeight,width/(58+header+minimum));
  const stretch=(width/scale-50-header)/minimum;
  const regions=[];
  host.replaceChildren();
  host.anchors=[];
  host.heads=[];
  host.targets=[];
  const renderer=new V.Renderer(host,V.Renderer.Backends.SVG);
  renderer.resize(width,height);
  const ctx=renderer.getContext();
  ctx.scale(scale,scale);
  ctx.setFillStyle(ink).setStrokeStyle(ink);
  let x=46, previous=[null,null], lastMark='';
  const text=(value,cx,y,color,size=13,italic=false)=>{
    ctx.save();
    ctx.setFont(italic?'Georgia':'Arial',size,'normal',italic?'italic':'normal');
    ctx.setFillStyle(color);
    ctx.fillText(value,cx-ctx.measureText(value).width/2,y);
    ctx.restore();
  };
  const links={ties:new Map(),slurs:new Map()};
  const labels=[];
  const label=(value,cx,color=gray)=>labels.push({value,cx,color});
  shown.forEach((bar,index)=>{
    const xml=!!bar.groups;
    const barKey=bar.key||imported?.bars.at(-1).key||key,barMeter=bar.meter||imported?.bars.at(-1).meter||beats+'/4';
    const w=widths[index]*stretch+(index?0:header);
    if(xml||bar.length)regions.push({x,w,number:first+index});
    const staves=(bar.clefs||['treble','bass']).map((clef,hand)=>{
      const stave=new V.Stave(x,hand*handGap,w).setClefLines(clef);
      if(!index)stave.addClef(clef);
      if(endings[index]?.[hand])stave.addEndClef(endings[index][hand],'small');
      if(!index||xml&&shown[index-1].key!==barKey)stave.addKeySignature(barKey);
      const prior=index?shown[index-1]:scoreBars[first-1];
      if(!first&&!index||options.editor||xml&&prior?.meter!==barMeter)stave.addTimeSignature(barMeter);
      if(bar.final)stave.setEndBarType(V.Barline.type.END);
      return stave;
    });
    const startX=Math.max(...staves.map(s=>s.getNoteStartX()));
    staves.forEach((stave,hand)=>{
      stave.setNoteStartX(startX).setContext(ctx).draw();
      if(!index)text(hand?'LH':'RH',11,64+handGap*hand,gray,9);
    });
    const connect=type=>new V.StaveConnector(...staves).setType(type).setContext(ctx).draw();
    if(!index){connect('brace');connect('singleLeft')}
    connect('singleRight');
    if(xml){
      // Keep both hands aligned and clear of the widest end modifier.
      const musicWidth=endings[index]?Math.min(...staves.map(s=>s.getNoteEndX()))-x-6:w;
      drawImportedMeasure({bar,staves,ctx,x,w:musicWidth,startX,host,scale,text,label,links,layout:layouts[index],names});
      x+=w;
      return;
    }
    if(!bar.length){x+=w;return}
    const voices=[],beams=[],parts=[];
    staves.forEach((stave,hand)=>{
      const clef=hand?'bass':'treble';
      const part=bar.map(({size,event:e,tied},j)=>{
        const ns=(e?.notes||[]).filter(n=>hand?n<split:n>=split);
        const rest=!ns.length;
        const keys=rest?[hand?'d/3':'b/4']:ns.map(n=>spelling(n,key).join('/').toLowerCase());
        const dotted=[3,6,12].includes(size);
        const note=new V.StaveNote({clef,keys,duration:lengths[size]+(dotted?'d':'')+(rest?'r':''),auto_stem:true});
        if(dotted)V.Dot.buildAndAttach([note],{all:true});
        if(!rest&&!tied&&(e.short||e.accent)&&(!hand||e.notes.at(-1)<split)){
          const art=new V.Articulation(e.short?'a.':'a>').setPosition(hand?V.Modifier.Position.BELOW:V.Modifier.Position.ABOVE);
          note.addModifier(art);
        }
        if(!rest&&index===active&&j===bar.length-1)
          note.setStyle({fillStyle:coral,strokeStyle:coral});
        return {note,ns,e,tied};
      });
      parts.push(part);
      const notes=part.map(p=>p.note);
      const voice=new V.Voice({num_beats:beats,beat_value:4}).setStrict(false).addTickables(notes);
      V.Accidental.applyAccidentals([voice],key);
      beams.push(...V.Beam.generateBeams(notes,{groups:[new V.Fraction(1,4)]}));
      voices.push(voice);
    });
    const formatter=new V.Formatter();
    voices.forEach(v=>formatter.joinVoices([v]));
    formatter.format(voices,x+w-startX-22);
    // Both hands use the same horizontal anchor at each attack.
    let tick=0;
    bar.forEach(({size},j)=>{
      const offset=layouts[index]?.position(tick,x+w-startX)??(18+(x+w-startX-36)*tick/(beats*4));
      for(const part of parts)part[j].note.getTickContext().setX(offset);
      tick+=size;
    });
    voices.forEach((v,i)=>v.draw(ctx,staves[i]));
    beams.forEach(b=>b.setContext(ctx).draw());
    parts.forEach((part,hand)=>part.forEach(p=>{
      const prev=previous[hand];
      if(p.e?.continued){
        // Pitch indices can change when one hand adds or drops a key.
        const ns=p.ns.filter(n=>p.e.continued.includes(n)&&(!prev||prev.ns.includes(n)));
        if(ns.length){
          const last_indices=ns.map(n=>p.ns.indexOf(n));
          const first_indices=prev?ns.map(n=>prev.ns.indexOf(n)):last_indices;
          new V.StaveTie({first_note:prev?.note,last_note:p.note,first_indices,last_indices}).setContext(ctx).draw();
        }
      }else if(prev?.ns.length&&p.ns.length){
        if(p.tied){
          const ids=p.ns.map((_,i)=>i);
          new V.StaveTie({first_note:prev.note,last_note:p.note,first_indices:ids,last_indices:ids}).setContext(ctx).draw();
        }else if(prev.e.connected&&prev.ns.length===1&&p.ns.length===1&&!p.e.short&&!p.e.accent&&prev.ns.join()!==p.ns.join()){
          new V.Curve(prev.note,p.note,{y_shift:7,cps:[{x:0,y:9},{x:0,y:9}]}).setContext(ctx).draw();
        }
      }
      if(p.tied&&!prev&&p.ns.length&&!p.e?.continued){
        const ids=p.ns.map((_,i)=>i);
        new V.StaveTie({last_note:p.note,last_indices:ids,first_indices:ids}).setContext(ctx).draw();
      }
      previous[hand]=p;
    }));
    let beatTick=0;
    bar.forEach(({event:e,tied,size},j)=>{
      const cx=parts[0][j].note.getAbsoluteX()+6;
      host.anchors.push({tick:(first+index)*beats*4+beatTick,x:cx*scale});
      if(e&&!tied)for(const part of parts){
        const {note,ns}=part[j];
        ns.forEach((n,k)=>{
          if(!e.continued?.includes(n))placeHead(host,host.anchors.at(-1).tick,n,note,k,scale,n>=split?1:2);
        });
      }
      beatTick+=size;
      if(!e)return;
      if(!tied&&lastMark!==e.mark){engraveDynamic(ctx,e.mark,cx);lastMark=e.mark}
      if(names&&!tied){
        const name=noteLabel(e.struck??e.notes,key);
        label(name,cx,index===active&&j===bar.length-1?coral:gray);
      }
    });
    x+=w;
  });
  for(const {note,index} of links.ties.values()){
    new V.StaveTie({first_note:note,first_indices:[index],last_indices:[index]}).setContext(ctx).draw();
  }
  if(tieOut)for(const p of previous){
    if(!p?.ns.length)continue;
    const ids=p.ns.map((_,i)=>i).filter(i=>!Array.isArray(tieOut)||tieOut.includes(p.ns[i]));
    if(!ids.length)continue;
    new V.StaveTie({first_note:p.note,first_indices:ids,last_indices:ids}).setContext(ctx).draw();
  }

  // Measure after beams, slurs and ties are drawn.
  if(!host.isConnected||options.preflight)return;
  const svg=host.querySelector('svg');
  const bounds=systemBounds(live?liveBox:svg.getBBox(),names);
  if(!required&&!live&&bounds.extent>height/scale+.01){
    // Re-space a tall system at the smaller scale so it still fills the width.
    return engrave(host,shown,options,Math.ceil(bounds.extent)+2);
  }
  const {offset,unit}=fitSystem(host,ctx,width,height,scale,bounds);
  if(host.classList.contains('system')&&!live){
    for(const {x,w,number} of regions){
      const hit=document.createElement('button');
      hit.className='bar-hit';
      hit.dataset.bar=number;
      hit.setAttribute('aria-label','Edit bar '+(number+1));
      hit.title='Double-click or double-tap to edit bar '+(number+1);
      hit.setAttribute('aria-haspopup','dialog');
      hit.style.left=(offset+x*unit)+'px';
      hit.style.width=w*unit+'px';
      host.append(hit);
    }
  }
  const {labelY}=bounds;
  if(!options.editor)text(String(first+1),46,labelY,gray,10);
  // Allow for the actual width of each chord name, even across bar lines.
  ctx.setFont('Arial',10,'normal','normal');
  let previousRight=0;
  for(const {value,cx,color} of labels){
    const half=ctx.measureText(value).width/2;
    const center=Math.min(cx,width/scale-half-3);
    if(center-half<previousRight+6)continue;
    text(value,center,labelY,color,10);
    previousRight=center+half;
  }
}

// Keep overlay geometry separate from the notation and the exported score.
function placeHead(host,tick,midi,note,index,scale,staff){
  const x=noteCenter(note,index);
  host.heads.push({tick,midi,staff,x:x*scale,y:note.getYs()[index]*scale,scale});
}
