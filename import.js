'use strict';

const xmlLimit=16*1024*1024;
function readXML(text){
  if(/<!ENTITY/i.test(text))throw new Error('Custom XML entities are not supported.');
  const doc=new DOMParser().parseFromString(text,'application/xml');
  if(doc.getElementsByTagNameNS('*','parsererror').length)throw new Error('The XML is malformed. Try exporting the score again.');
  return doc.documentElement;
}
async function readMusicFile(file){
  if(file.size>xmlLimit)throw new Error('Choose a MusicXML file smaller than 16 MB.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  const decode=data=>new TextDecoder(data[0]===255?'utf-16le':data[0]===254?'utf-16be':'utf-8').decode(data);
  if(bytes[0]!==80||bytes[1]!==75)return decode(bytes);
  // Read only the manifest and its score. Never extract archive paths to disk.
  function entry(path){
    const files=fflate.unzipSync(bytes,{filter:f=>f.name===path&&f.originalSize<=xmlLimit});
    if(!Object.hasOwn(files,path))throw new Error('Missing score entry.');
    return decode(files[path]);
  }
  try{
    const manifest=readXML(entry('META-INF/container.xml'));
    const path=manifest.getElementsByTagNameNS('*','rootfile')[0].getAttribute('full-path');
    return entry(path);
  }catch{
    throw new Error('Could not read this MXL archive. Try exporting an uncompressed MusicXML file.');
  }
}

const xmlChildren=(el,name)=>Array.from(el?.children??[]).filter(child=>child.localName===name);
const child=(el,name)=>xmlChildren(el,name)[0];
const value=(el,name)=>child(el,name)?.textContent.trim()||'';
const articulationDB={ppp:-46,pp:-41,p:-36,mp:-30,mf:-25,f:-19,ff:-14,fff:-11,fz:-16,sfz:-16};
const unitTicks={whole:16,half:8,quarter:4,eighth:2,'16th':1,'32nd':.5,'64th':.25,'128th':.125};

// Read directions in musical time. Backups can put the bass notes after
// all the treble directions in the XML, even when played simultaneously.
function applyDynamics(attacks,directions){
  const open=new Map(),points=[];
  // Adjacent hairpins may reuse the same number on the same beat.
  directions.sort((a,b)=>a.tick-b.tick||Number(b.type==='stop')-Number(a.type==='stop'));
  for(const d of directions){
    if(d.type==='stop'){
      const start=open.get(d.number);
      if(start&&d.tick>start.tick){
        start.end=d.tick;
        open.delete(d.number);
      }
      continue;
    }
    let point=points.at(-1);
    if(point?.tick!==d.tick)points.push(point={tick:d.tick});
    if(d.db!==undefined)point.db=d.db;
    else{
      point.sign=d.type==='crescendo'?1:-1;
      if(d.number)open.set(d.number,point);
    }
  }

  // Interpolate the strength of successive hammer strikes. A note already
  // ringing (including a tie) keeps its original attack and natural decay.
  let level=articulationDB.mf,ramp;
  for(let i=0;i<points.length;i++){
    const p=points[i],next=points[i+1];
    level=p.db??level;
    if(p.sign)ramp=p;
    p.from=level;
    if(ramp){
      // A printed hairpin often ends just before its destination marking.
      // With no target, move about one dynamic step and hold it.
      const end=ramp.end??next?.tick??p.tick+16;
      p.until=Math.min(end,next?.tick??Infinity);
      const target=next&&next.tick<=end+4?next.db:undefined;
      if(target!==undefined&&(target-level)*ramp.sign>0)level=target;
      else level=Math.max(articulationDB.ppp,Math.min(articulationDB.fff,level+8*ramp.sign));
      if(p.until===end)ramp=null;
    }
    p.to=level;
  }
  let i=0;
  for(const a of attacks.sort((a,b)=>a.tick-b.tick)){
    while(i<points.length&&points[i].tick<=a.tick+1e-7)i++;
    const p=points[i-1];
    if(!p)a.db=articulationDB.mf;
    else if(a.tick<p.until)a.db=p.from+(p.to-p.from)*Math.max(0,a.tick-p.tick)/(p.until-p.tick);
    else a.db=p.to;
  }
}

function musicPitch(note){
  const p=child(note,'pitch'),letter=value(p,'step'),octave=Number(value(p,'octave'));
  const alter=Number(value(p,'alter'));
  const semitone={C:0,D:2,E:4,F:5,G:7,A:9,B:11}[letter];
  const midi=12*(octave+1)+semitone+alter;
  if(!/^[A-G]$/.test(letter)||!value(p,'octave')||!Number.isInteger(octave)||!Number.isInteger(alter)||
    Math.abs(alter)>2||midi<0||midi>127)throw new Error('This score contains an unsupported pitch.');
  const ties=[...note.querySelectorAll('tie,tied')].map(t=>t.getAttribute('type'));
  return {midi,key:letter.toLowerCase()+['bb','b','','#','##'][alter+2]+'/'+octave,
    forced:!!child(note,'accidental'),finger:value(child(child(note,'notations'),'technical'),'fingering'),
    start:ties.includes('start')||ties.includes('continue'),stop:ties.includes('stop')||ties.includes('continue')};
}

// A backup can put a clef declaration after notes it already affects in
// another voice. Resolve it once per staff in time order, before engraving.
function measureClefs(groups,events,active,length){
  const clefs=active.slice(),clefChanges=[];
  let i=0;
  function assignBefore(time){
    while(i<groups.length&&notationTime(groups[i].at)<time){
      const g=groups[i++];
      g.clef=active[g.staff-1];
    }
  }
  for(const event of [...events.values()].sort((a,b)=>a.at-b.at)){
    const {at,hand,clef}=event,time=notationTime(at);
    if(active[hand]===clef)continue;
    assignBefore(time);
    active[hand]=clef;
    if(!time)clefs[hand]=clef;
    // A change exactly at the barline belongs to the following measure.
    else if(time<notationTime(length))clefChanges.push(event);
  }
  assignBefore(Infinity);
  return {clefs,clefChanges};
}

// Resolve ties at the written boundary, before creating playback attacks.
// A backup can put the end before the start in the document. Prefer the
// same staff, then accept only a unique continuation across the two staves
// of the same part and voice. Keep IDs serializable for the row cache.
function resolveTies(written,source){
  const boundaries=new Map();
  if(source)source.ties=new Map();
  function boundary(p,tick){
    const key=JSON.stringify([p.part,p.group.voice,p.note.midi,notationTime(tick)]);
    if(!boundaries.has(key))boundaries.set(key,{starts:[],stops:[]});
    return boundaries.get(key);
  }
  let id=0;
  for(const p of written){
    if(p.note.start){
      p.note.tieOut=++id;
      boundary(p,p.tick+p.ticks).starts.push(p);
    }
    if(p.note.stop)boundary(p,p.tick).stops.push(p);
  }
  function join(from,to){
    to.note.tieIn=from.note.tieOut;
    to.previous=from;
    if(source)source.ties.set(to.note.tieIn,{from,to});
  }
  for(const {starts,stops} of boundaries.values()){
    for(const to of stops){
      const i=starts.findIndex(from=>from.group.staff===to.group.staff);
      if(i>=0)join(starts.splice(i,1)[0],to);
    }
    const remaining=stops.filter(p=>!p.previous);
    if(starts.length===1&&remaining.length===1)join(starts[0],remaining[0]);
    // An unmatched stop is a playable attack. Give it a visible cue too.
    for(const p of remaining)if(!p.previous)p.note.stop=false;
  }
}

// During an edit, keep a map back to the exact MusicXML nodes. Other parts,
// voice offsets, tuplets and directions never need to be reconstructed.
function parseMusicXML(xml,filename,source){
  const root=source?.root??readXML(xml);
  const remember=(object,node)=>source?.nodes.set(object,node);
  if(root.localName!=='score-partwise')throw new Error('Choose a partwise MusicXML piano score (.musicxml, .xml or .mxl).');
  const parts=xmlChildren(root,'part');
  if(!parts.length)throw new Error('This file has no musical parts.');
  const piano=parts.find(p=>+p.querySelector('staves')?.textContent===2);
  if(!piano && parts.length>2)throw new Error('Export the piano part separately to open it on the grand staff.');
  const selected=piano?[piano]:parts;
  const measures=selected.map(p=>xmlChildren(p,'measure'));
  const count=Math.max(...measures.map(m=>m.length));
  if(count>2000||root.querySelectorAll('note').length>50000)throw new Error('This score is too large. Open a shorter excerpt.');
  const bars=[],tempos=[],written=[],attacks=[],staffState=selected.map(()=>({divisions:1,directions:[],strikes:[]}));
  const clefs=['treble','bass'],octaves=[0,0];
  let key='C',meter='4/4',start=0;
  for(let i=0;i<count;i++){
    const groups=[],marks=[],words=[],clefEvents=new Map(),graces=new Map();
    let length=0;
    measures.forEach((part,p)=>{
      const measure=part[i],state=staffState[p];
      let at=0,last=null;
      for(const el of measure?.children??[]){
        const kind=el.localName;
        if(kind==='attributes'){
          if(child(el,'divisions'))state.divisions=+value(el,'divisions');
          if(!(state.divisions>0&&Number.isFinite(state.divisions)))throw new Error('Invalid MusicXML timing divisions.');
          if(+value(el,'staves')>2)throw new Error('This part has more than two staves.');
          const time=child(el,'time'),sig=child(el,'key');
          if(time&&value(time,'beats')){
            meter=value(time,'beats')+'/'+value(time,'beat-type');
            if(!/^([1-9]|[12]\d|3[0-2])\/(1|2|4|8|16|32)$/.test(meter))throw new Error('Unsupported time signature.');
          }
          if(sig)key=signatures[7+Number(value(sig,'fifths'))]||'C';
          for(const c of xmlChildren(el,'clef')){
            const hand=selected.length===2?p:Number(c.getAttribute('number')||1)-1;
            if(hand!==0&&hand!==1)continue;
            const clef=value(c,'sign')==='F'?'bass':'treble';
            clefEvents.set(hand+'/'+notationTime(at),{at,hand,clef});
          }
          continue;
        }
        const ticks=4*Number(value(el,'duration'))/state.divisions;
        if(kind==='backup'||kind==='forward'){
          if(!(ticks>0&&Number.isFinite(ticks)))throw new Error('Invalid MusicXML voice timing.');
          at=Math.max(0,at+(kind==='backup'?-ticks:ticks));
          length=Math.max(length,at);
          last=null;
          continue;
        }
        if(kind==='direction'||kind==='sound'){
          const met=el.querySelector('metronome');
          const tempo=Number((kind==='sound'?el:el.querySelector('sound'))?.getAttribute('tempo'))||
            Number(value(met,'per-minute'))*(unitTicks[value(met,'beat-unit')]||4)/4*(child(met,'beat-unit-dot')?1.5:1);
          const offset=4*Number(value(el,'offset'))/state.divisions||0;
          if(tempo>0&&tempo<=1000)tempos.push({tick:start+Math.max(0,at+offset),bpm:tempo});
          const staff=selected.length===2?p+1:Number(value(el,'staff')||1);
          const shift=el.querySelector('octave-shift');
          if(shift){
            const type=shift.getAttribute('type'),count=shift.getAttribute('size')==='15'?2:1;
            if(type!=='continue')octaves[staff-1]=type==='down'?-count:type==='up'?count:0;
          }
          const tick=Math.max(0,start+at+offset);
          for(const node of el.querySelectorAll('direction-type > words')){
            const word={at:at+offset,staff,text:node.textContent.trim(),below:el.getAttribute('placement')==='below'};
            words.push(word);
            remember(word,node);
            if(/^(?:cresc(?:endo)?|decresc(?:endo)?|dim(?:inuendo)?)\.?$/i.test(word.text)){
              state.directions.push({tick,staff,type:/^c/i.test(word.text)?'crescendo':'diminuendo'});
            }
          }
          for(const node of el.querySelectorAll('direction-type > wedge')){
            const type=node.getAttribute('type');
            if(['crescendo','diminuendo','stop'].includes(type)){
              state.directions.push({tick,staff,type,number:node.getAttribute('number')||'1'});
            }
          }
          const dynamics=el.querySelector('dynamics'),mark=dynamics?.firstElementChild?.localName;
          if(Object.hasOwn(articulationDB,mark)){
            state.directions.push({tick,staff,db:articulationDB[mark]});
            const item={at:at+offset,mark,staff};
            marks.push(item);
            remember(item,dynamics);
          }
          continue;
        }
        if(kind!=='note')continue;
        const chord=!!child(el,'chord');
        const staff=selected.length===2?p+1:Number(value(el,'staff')||1);
        const voice=value(el,'voice')||'1';
        if(staff!==1&&staff!==2)throw new Error('Invalid staff number.');
        const lane=staff+'/'+voice;
        if(child(el,'grace')){
          if(child(el,'pitch')){
            if(!graces.has(lane))graces.set(lane,[]);
            graces.get(lane).push(musicPitch(el));
          }
          continue;
        }
        if(!(ticks>0&&ticks<10000))throw new Error('A note has an invalid or missing duration.');
        const onset=chord&&last?last.at:at;
        if(!chord||!last||last.staff!==staff||last.voice!==voice){
          const tuplet=el.querySelector('tuplet'),ratio=child(el,'time-modification');
          last={at:onset,size:ticks,staff,voice,divisions:state.divisions,notes:[],type:value(el,'type'),dots:xmlChildren(el,'dot').length,
            octave:octaves[staff-1],graces:graces.get(lane)||[],
            beam:value(el,'beam'),stem:value(el,'stem'),tuple:tuplet?.getAttribute('type'),
            actual:+value(ratio,'actual-notes'),normal:+value(ratio,'normal-notes'),
            signs:[...el.querySelectorAll('articulations > *,fermata,ornaments > trill-mark,arpeggiate')].map(s=>s.localName),
            short:!!el.querySelector('staccato,staccatissimo'),accent:!!el.querySelector('accent,strong-accent'),
            slurs:[...el.querySelectorAll('slur')].map(s=>({type:s.getAttribute('type'),number:s.getAttribute('number')||'1',
              placement:s.getAttribute('placement')}))};
          groups.push(last);
          remember(last,el);
          graces.delete(lane);
        }
        if(child(el,'pitch')){
          const note=musicPitch(el);
          last.notes.push(note);
          remember(note,el);
          written.push({part:p,group:last,note,tick:start+onset,ticks});
        }
        if(!chord)at+=ticks;
        length=Math.max(length,onset+ticks);
      }
    });
    const [num,den]=meter.split('/').map(Number);
    const nominal=num*16/den;
    if(!length)length=nominal;
    groups.sort((a,b)=>a.at-b.at);
    for(const g of groups)g.notes.sort((a,b)=>a.midi-b.midi);
    const staffClefs=measureClefs(groups,clefEvents,clefs,length);
    bars.push({start,length,groups,marks,words,key,meter,...staffClefs,final:i===count-1});
    start+=length;
  }
  resolveTies(written,source);
  written.sort((a,b)=>a.tick-b.tick);
  for(const p of written){
    const {part,group,note,tick,ticks}=p;
    p.attack=p.previous?.attack;
    if(!p.attack){
      p.attack={staff:group.staff,tick,notes:[note.midi],accent:group.accent};
      attacks.push(p.attack);
      staffState[part].strikes.push(p.attack);
    }
    p.attack.until=tick+ticks*(group.short&&!note.start ? .45 : 1);
  }
  if(!attacks.length&&!bars.some(b=>b.groups.length))throw new Error('This score contains no notes or rests.');
  for(const {strikes,directions} of staffState){
    // One set of markings between the staves normally serves both hands.
    // Preserve independent parts and explicit markings on both staves.
    if(new Set(directions.map(d=>d.staff)).size>1){
      for(const staff of [1,2])applyDynamics(strikes.filter(a=>a.staff===staff),directions.filter(d=>d.staff===staff));
    }else applyDynamics(strikes,directions);
  }
  tempos.sort((a,b)=>a.tick-b.tick);
  if(!tempos.length||tempos[0].tick>0)tempos.unshift({tick:0,bpm:96});
  const title=value(child(root,'work'),'work-title')||value(root,'movement-title')||filename.replace(/\.(musicxml|mxl|xml)$/i,'');
  return {xml,bars,tempos,attacks,title,duration:start,partOnly:selected.length<parts.length};
}

// Convert absolute score positions to seconds, preserving tempo changes and
// simultaneous voices. The inverse maps playback time back to the cursor.
function importedPlan(score,bpm){
  const ratio=bpm/score.tempos[0].bpm;
  const changes=[];
  for(const point of score.tempos){
    const prev=changes.at(-1);
    const time=prev?prev.time+(point.tick-prev.tick)*prev.seconds:0;
    changes.push({tick:point.tick,time,seconds:15/(ratio*point.bpm)});
  }
  function secondsAt(tick){
    const p=changes.findLast(c=>c.tick<=tick);
    return p.time+(tick-p.tick)*p.seconds;
  }
  function tickAt(time){
    const p=changes.findLast(c=>c.time<=time);
    return p.tick+(time-p.time)/p.seconds;
  }
  const attacks=score.attacks.map(a=>({...a,start:secondsAt(a.tick),end:secondsAt(a.until)})).sort((a,b)=>a.start-b.start);
  // Keep musical dynamics separate from chord gain, as with recorded notes.
  // Tuplets in different voices can land a rounding error apart.
  for(let i=0;i<attacks.length;){
    let end=i+1;
    while(end<attacks.length&&Math.abs(attacks[end].tick-attacks[i].tick)<1e-7)end++;
    for(let j=i;j<end;j++)attacks[j].voices=end-i;
    i=end;
  }
  return {tickAt,secondsAt,attacks,duration:secondsAt(score.duration)};
}

// Imported voices can have different rhythms and cross middle C. Their own
// staff, spelling and offsets take precedence over microphone split rules.
function drawImportedMeasure({bar,staves,ctx,x,w,startX,host,scale,text,label,links,layout,names}){
  const V=Vex.Flow;
  const [beats,unit]=bar.meter.split('/').map(Number);
  const column=t=>startX+layout.position(t,w+x-startX);
  const times=new Set([0]),centers=new Map();
  const namesAt=new Map();
  const hands=[],tieEnds=[];

  for(const staff of [1,2]){
    if(bar.words.length)hands.push(ctx.openGroup('written-hand'));
    const stave=staves[staff-1];
    for(const {hand,at,clef,offset} of layout.changes){
      if(hand===staff-1)new V.Clef(clef,'small').setStave(stave).setX(column(at)-offset).draw();
    }
    const groups=bar.groups.filter(g=>g.staff===staff);
    if(!groups.length)groups.push({at:0,notes:[],voice:'1',size:bar.length,type:'whole',slurs:[],dots:0,clef:bar.clefs[staff-1],staff});
    const ids=[...new Set(groups.map(g=>g.voice))];
    ids.forEach((voice,vi)=>{
      const items=groups.filter(g=>g.voice===voice);
      const notes=items.map(g=>{
        times.add(g.at);
        const note=styledNote(g,vi,ids.length,layout);
        if(g.notes.some(p=>!p.stop)){
          const pitches=namesAt.get(g.at)||[];
          pitches.push(...g.notes.map(p=>p.midi));
          namesAt.set(g.at,pitches);
        }
        return note;
      });
      const v=new V.Voice({num_beats:beats,beat_value:unit}).setStrict(false).addTickables(notes);
      const beams=writtenBeams(items,notes);
      new V.Formatter().joinVoices([v]).format([v],x+w-startX-22);
      notes.forEach((note,i)=>note.getTickContext().setX(column(items[i].at)-startX));
      v.draw(ctx,stave);
      notes.forEach((note,i)=>{
        const g=items[i];
        if(!centers.has(g.at)||g.notes.length)centers.set(g.at,note.getNoteHeadBeginX()+6);
      });
      beams.forEach(b=>b.setContext(ctx).draw());
      const points=drawPhrasing(items,notes,ctx,links,layout,text);
      drawRuns(items,notes,ctx,points);
      items.forEach((g,i)=>{
        const note=notes[i],group=bar.groups.indexOf(g);
        if(group>=0)for(let k=0;k<Math.max(1,g.notes.length);k++){
          const y=note.getYs()[k],cx=noteCenter(note,k);
          host.targets.push({group,k,start:bar.start,x:cx*scale,y:y*scale,scale});
        }
        g.notes.forEach((pitch,k)=>{
          if(!pitch.stop)placeHead(host,bar.start+g.at,pitch.midi,note,k,scale,staff);
          if(pitch.tieIn)tieEnds.push({id:pitch.tieIn,note,k});
          if(pitch.tieOut)links.ties.set(pitch.tieOut,{note,index:k});
        });
      });
    });
    if(bar.words.length)ctx.closeGroup();
  }
  // Both hands must be engraved before connecting a lower-to-upper tie.
  for(const {id,note,k} of tieEnds){
    const prev=links.ties.get(id);
    new V.StaveTie({first_note:prev?.note,last_note:note,first_indices:[prev?.index??k],last_indices:[k]}).setContext(ctx).draw();
    links.ties.delete(id);
  }
  drawDirections(bar,ctx,hands,x,w,t=>centers.get(t)??column(t)+6,text,links);
  for(const t of [...times].sort((a,b)=>a-b)){
    const cx=centers.get(t)??column(t)+6;
    host.anchors.push({tick:bar.start+t,x:cx*scale});
    const notes=namesAt.get(t)?.sort((a,b)=>a-b);
    if(notes&&names)label(noteLabel(notes,bar.key),cx);
  }
}

let priorSettings=null;
function leaveImported(){
  if(!imported)return;
  imported=null;
  scoreBars=[];
  lastScore='';
  for(const id of ['key','meter','split'])$(id).disabled=false;
  $('meter').querySelector('[data-import]')?.remove();
  $('key').value=priorSettings.key;
  $('meter').value=priorSettings.meter;
  setTempoValue(priorSettings.bpm);
  $('saveXML').title='Save an editable MusicXML score';
}
function showImported(score){
  clearPractice();
  if(!imported)priorSettings={key:$('key').value,meter:$('meter').value,bpm:tempoBpm};
  imported=score;
  const bar=score.bars[0];
  $('meter').querySelector('[data-import]')?.remove();
  if(!Array.from($('meter').options).some(o=>o.value===bar.meter)){
    const option=new Option(bar.meter,bar.meter);
    option.dataset.import='true';
    $('meter').add(option);
  }
  $('key').value=bar.key;
  $('meter').value=bar.meter;
  setTempoValue(score.playbackBpm??score.tempos[0].bpm);
  for(const id of ['key','meter','split'])$(id).disabled=true;
  $('saveXML').title=score.edited?'Save the corrected MusicXML score':'Download the original uncompressed MusicXML score';
  events=[];current=pitch=null;sounding=[];
  lastScore='';firstRow=0;
  $('alert').hidden=!score.partOnly;
  if(score.partOnly)$('alert').textContent='Showing and playing the first two-staff part of this ensemble score.';
  setMode('paused');
  $('status').textContent=score.edited?'Edited':score.interpreted?'Interpreted':'Loaded';
  render();
  goToRow(0,false);
  refreshTransport();
}

// Files on touch devices may not classify .musicxml and .mxl as XML.
// Let the system picker show them, then validate the actual file contents.
if(globalThis.navigator?.maxTouchPoints>0)$('fileXML').removeAttribute('accept');
$('openXML').onclick=()=>$('fileXML').click();
$('fileXML').onchange=async()=>{
  const file=$('fileXML').files[0];
  if(!file)return;
  $('fileXML').value='';
  $('openXML').disabled=true;
  try{
    const score=parseMusicXML(await readMusicFile(file),file.name);
    // Preflight the notation before replacing the user's current take.
    const staging=document.createElement('div');
    // VexFlow caches text widths. A detached SVG would cache zero-width
    // measurements for directions and octave brackets on the real score.
    staging.style.cssText='position:fixed;inset:0;visibility:hidden;pointer-events:none;overflow:hidden';
    document.body.append(staging);
    try{
      for(let i=0;i<score.bars.length;i+=perRow){
        const shown=score.bars.slice(i,i+perRow);
        engrave(staging,shown,{width:1200,height:244,key:shown[0].key,first:i,preflight:true,
          nextClefs:score.bars[i+perRow]?.clefs});
      }
    }finally{staging.remove()}
    stop();
    showImported(score);
    scoreLibrary.add('MusicXML',score.title,file.name);
    $('libraryDialog').close();
  }catch(error){
    const target=$('libraryDialog').open?$('libraryNote'):$('alert');
    target.hidden=false;
    target.textContent='Could not open this score. '+error.message;
  }finally{
    $('openXML').disabled=recording();
  }
};
