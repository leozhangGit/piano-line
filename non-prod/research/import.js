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
const articulationDB={ppp:-46,pp:-41,p:-36,mp:-30,mf:-25,f:-19,ff:-14,fff:-11};
const unitTicks={whole:16,half:8,quarter:4,eighth:2,'16th':1,'32nd':.5,'64th':.25,'128th':.125};
function musicPitch(note){
  const p=child(note,'pitch'),letter=value(p,'step'),octave=Number(value(p,'octave'));
  const alter=Number(value(p,'alter'));
  const semitone={C:0,D:2,E:4,F:5,G:7,A:9,B:11}[letter];
  const midi=12*(octave+1)+semitone+alter;
  if(!/^[A-G]$/.test(letter)||!value(p,'octave')||!Number.isInteger(octave)||!Number.isInteger(alter)||
    Math.abs(alter)>2||midi<0||midi>127)throw new Error('This score contains an unsupported pitch.');
  const ties=[...note.querySelectorAll('tie,tied')].map(t=>t.getAttribute('type'));
  return {midi,key:letter.toLowerCase()+['bb','b','','#','##'][alter+2]+'/'+octave,
    start:ties.includes('start')||ties.includes('continue'),stop:ties.includes('stop')||ties.includes('continue')};
}

function parseMusicXML(xml,filename){
  const root=readXML(xml);
  if(root.localName!=='score-partwise')throw new Error('Choose a partwise MusicXML piano score (.musicxml, .xml or .mxl).');
  const parts=xmlChildren(root,'part');
  if(!parts.length)throw new Error('This file has no musical parts.');
  const piano=parts.find(p=>+p.querySelector('staves')?.textContent===2);
  if(!piano && parts.length>2)throw new Error('Export the piano part separately to open it on the grand staff.');
  const selected=piano?[piano]:parts;
  const measures=selected.map(p=>xmlChildren(p,'measure'));
  const count=Math.max(...measures.map(m=>m.length));
  if(count>2000||root.querySelectorAll('note').length>50000)throw new Error('This score is too large. Open a shorter excerpt.');
  const bars=[],tempos=[],held=new Map(),attacks=[],staffState=selected.map(()=>({divisions:1,mark:'mf'}));
  let key='C',meter='4/4',start=0;
  for(let i=0;i<count;i++){
    const groups=[],marks=[];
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
          const mark=el.querySelector('dynamics')?.firstElementChild?.localName;
          if(Object.hasOwn(articulationDB,mark)){
            state.mark=mark;
            marks.push({at:at+offset,mark});
          }
          continue;
        }
        if(kind!=='note'||child(el,'grace'))continue;
        if(!(ticks>0&&ticks<10000))throw new Error('A note has an invalid or missing duration.');
        const chord=!!child(el,'chord');
        const staff=selected.length===2?p+1:Number(value(el,'staff')||1);
        const voice=value(el,'voice')||'1';
        if(staff!==1&&staff!==2)throw new Error('Invalid staff number.');
        const onset=chord&&last?last.at:at;
        if(!chord||!last||last.staff!==staff||last.voice!==voice){
          last={at:onset,size:ticks,staff,voice,notes:[],type:value(el,'type'),dots:xmlChildren(el,'dot').length,
            short:!!el.querySelector('staccato,staccatissimo'),accent:!!el.querySelector('accent,strong-accent'),
            slurs:[...el.querySelectorAll('slur')].map(s=>({type:s.getAttribute('type'),number:s.getAttribute('number')||'1'}))};
          groups.push(last);
        }
        if(child(el,'pitch')){
          const note=musicPitch(el);
          last.notes.push(note);
          const id=[staff,voice,note.midi].join('/');
          const previous=note.stop&&held.get(id);
          const attack=previous||{tick:start+onset,notes:[note.midi],db:articulationDB[state.mark],accent:last.accent};
          if(!previous)attacks.push(attack);
          attack.until=start+onset+ticks*(last.short && !note.start ? .45 : 1);
          if(note.start)held.set(id,attack);
          else held.delete(id);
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
    bars.push({start,length,groups,marks,key,meter});
    start+=length;
  }
  if(!attacks.length)throw new Error('This score contains no playable pitched notes.');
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
  // Bound gain by the number of notes sharing an attack.
  const counts=new Map();
  for(const e of attacks)counts.set(e.tick,(counts.get(e.tick)||0)+1);
  for(const e of attacks)e.db-=10*Math.log10(counts.get(e.tick));
  return {tickAt,attacks,duration:secondsAt(score.duration)};
}

// Imported voices can have different rhythms and cross middle C. Their own
// staff, spelling and offsets take precedence over microphone split rules.
function drawImportedMeasure({bar,staves,ctx,x,w,startX,host,scale,text,extraTop,links}){
  const V=Vex.Flow;
  const [beats,unit]=bar.meter.split('/').map(Number);
  const column=t=>startX+22+(w+x-startX-36)*t/bar.length;
  const times=new Set([0]),centers=new Map();
  const namesAt=new Map();

  for(const staff of [1,2]){
    const stave=staves[staff-1],clef=staff===1?'treble':'bass';
    const groups=bar.groups.filter(g=>g.staff===staff);
    if(!groups.length)groups.push({at:0,notes:[],voice:'1',size:bar.length,type:'whole',slurs:[]});
    const ids=[...new Set(groups.map(g=>g.voice))];
    ids.forEach((voice,vi)=>{
      const items=groups.filter(g=>g.voice===voice);
      const notes=items.map(g=>{
        times.add(g.at);
        const rest=g.notes.length===0;
        const keys=rest?[staff===1?'b/4':'d/3']:g.notes.map(p=>p.key);
        const duration=({whole:'w',half:'h',quarter:'q',eighth:'8','16th':'16','32nd':'32','64th':'64','128th':'128'})[g.type]||
          lengths[g.size]||'q';
        const dots=Math.min(2,g.dots??0);
        const note=new V.StaveNote({clef,keys,duration:duration+'d'.repeat(dots)+(rest?'r':''),
          auto_stem:ids.length===1,stem_direction:vi%2?-1:1});
        for(let i=0;i<dots;i++)V.Dot.buildAndAttach([note],{all:true});
        if(!rest&&(g.short||g.accent))note.addModifier(new V.Articulation(g.short?'a.':'a>').setPosition(
          staff===1?V.Modifier.Position.ABOVE:V.Modifier.Position.BELOW));
        if(!rest&&g.notes.some(p=>!p.stop)){
          const pitches=namesAt.get(g.at)||[];
          pitches.push(...g.notes.map(p=>p.midi));
          namesAt.set(g.at,pitches);
        }
        return note;
      });
      const v=new V.Voice({num_beats:beats,beat_value:unit}).setStrict(false).addTickables(notes);
      V.Accidental.applyAccidentals([v],bar.key);
      const beams=V.Beam.generateBeams(notes,{groups:[new V.Fraction(1,4)]});
      new V.Formatter().joinVoices([v]).format([v],x+w-startX-22);
      notes.forEach((note,i)=>note.getTickContext().setX(column(items[i].at)-startX));
      v.draw(ctx,stave);
      notes.forEach((note,i)=>{
        const g=items[i];
        if(!centers.has(g.at)||g.notes.length)centers.set(g.at,note.getNoteHeadBeginX()+6);
      });
      beams.forEach(b=>b.setContext(ctx).draw());
      items.forEach((g,i)=>{
        const note=notes[i];
        g.notes.forEach((pitch,k)=>{
          if(!pitch.stop)placeHead(host,bar.start+g.at,pitch.midi,note,k,scale);
          const id=[staff,voice,pitch.midi].join('/');
          const prev=links.ties.get(id);
          if(pitch.stop){
            new V.StaveTie({first_note:prev?.note,last_note:note,first_indices:[prev?.index??k],last_indices:[k]}).setContext(ctx).draw();
            links.ties.delete(id);
          }
          if(pitch.start)links.ties.set(id,{note,index:k});
        });
        if(!g.notes.length)return;
        for(const slur of g.slurs){
          const id=staff+'/'+slur.number;
          const prev=links.slurs.get(id);
          if(slur.type==='start')links.slurs.set(id,note);
          if(slur.type==='stop'&&prev){
            new V.Curve(prev,note,{y_shift:7}).setContext(ctx).draw();
            links.slurs.delete(id);
          }
        }
      });
    });
  }
  for(const mark of bar.marks)text(mark.mark,centers.get(mark.at)??column(mark.at)+6,extraTop+119,ink,13,true);
  let last=-Infinity;
  for(const t of [...times].sort((a,b)=>a-b)){
    const cx=centers.get(t)??column(t)+6;
    host.anchors.push({tick:bar.start+t,x:cx*scale});
    const notes=namesAt.get(t)?.sort((a,b)=>a-b);
    if(notes&&$('labels').checked&&cx-last>29){
      text(noteLabel(notes,bar.key),cx,extraTop+16,gray,10);
      last=cx;
    }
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
  $('saveXML').title='Download the original uncompressed MusicXML score';
  events=[];current=pitch=harmony=null;sounding=[];
  lastScore='';firstRow=0;
  $('result').hidden=true;
  $('alert').hidden=!score.partOnly;
  if(score.partOnly)$('alert').textContent='Showing and playing the first two-staff part of this ensemble score.';
  setMode('paused');
  $('status').textContent='Loaded';
  render();
  goToRow(0,false);
  refreshTransport();
}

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
    for(let i=0;i<score.bars.length;i+=perRow){
      const shown=score.bars.slice(i,i+perRow);
      engrave(staging,shown,{width:1200,height:244,key:shown[0].key,first:i});
    }
    stop();
    takes.push({imported:score});
    const option=new Option(score.title,String(takes.length));
    option.title=file.name;
    $('takes').add(option);
    $('takes').value=option.value;
    $('takes').hidden=false;
    showImported(score);
  }catch(error){
    $('alert').hidden=false;
    $('alert').textContent='Could not open this score. '+error.message;
  }finally{
    $('openXML').disabled=false;
  }
};
