'use strict';

// Durations on the score's sixteenth-note grid. MusicXML divisions are
// per quarter note, so the integer lengths can be used directly.
const xmlDurations={1:'16th',2:'eighth',3:'eighth',4:'quarter',6:'quarter',8:'half',12:'half',16:'whole'};
const xmlKinds={'':'major',m:'minor',dim:'diminished',aug:'augmented',sus2:'suspended-second',
  sus4:'suspended-fourth','7':'dominant',maj7:'major-seventh',m7:'minor-seventh',
  'ø7':'half-diminished',dim7:'diminished-seventh'};

function xmlPitch(n,key,element='pitch'){
  const [name,octave]=spelling(n,key);
  const prefix=element==='pitch'?'':element+'-';
  const alter=name[1]==='#'?1:name[1]==='b'?-1:0;
  const stepTag=prefix+'step', alterTag=prefix+'alter';
  return '<'+element+'><'+stepTag+'>'+name[0]+'</'+stepTag+'>'+
    (alter?'<'+alterTag+'>'+alter+'</'+alterTag+'>':'')+
    (prefix?'':'<octave>'+octave+'</octave>')+'</'+element+'>';
}

function xmlHarmony(notes,key){
  const chord=identifyChord(notes);
  if(!chord)return '';
  const {root,suffix,bass}=chord;
  return '<harmony>'+xmlPitch(root+60,key,'root')+'<kind>'+xmlKinds[suffix]+'</kind>'+
    (bass===root?'':xmlPitch(bass+60,key,'bass'))+'<staff>1</staff></harmony>';
}

function musicXML(bars,{title,key,beats,bpm,split}){
  // The interpreted copy can contain independent hand rhythms and triplets.
  const factor=bars[0]?.hands?3:1;
  const part=(i,staff)=>bars[i]?.hands?.[staff-1]??bars[i];
  const escaped=title.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const lines=[
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">',
    '<work><work-title>'+escaped+'</work-title></work>',
    '<identification><encoding><software>Piano Line</software></encoding></identification>',
    '<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>',
    '<part id="P1">'
  ];
  const hand=(item,staff)=>(item?.event?.notes||[]).filter(n=>staff===1?n>=split:n<split);
  const slur=(a,b,staff)=>{
    if(!a?.event?.connected||!b?.event||b.tied||b.event.short||b.event.accent)return false;
    const left=hand(a,staff),right=hand(b,staff);
    return left.length===1&&right.length===1&&left[0]!==right[0];
  };
  let lastMark='';
  bars.forEach((bar,i)=>{
    const length=part(i,1).reduce((total,item)=>total+item.size*factor,0);
    if(!length)return;
    // A recording may finish partway through its final measure.
    lines.push('<measure number="'+(i+1)+'"'+(length<beats*4*factor?' implicit="yes"':'')+'>');
    if(i===0)lines.push(
      '<attributes><divisions>'+4*factor+'</divisions><key><fifths>'+(signatures.indexOf(key)-7)+'</fifths></key>',
      '<time><beats>'+beats+'</beats><beat-type>4</beat-type></time><staves>2</staves>',
      '<clef number="1"><sign>G</sign><line>2</line></clef>',
      '<clef number="2"><sign>F</sign><line>4</line></clef></attributes>',
      '<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit>'+
      '<per-minute>'+bpm+'</per-minute></metronome></direction-type><staff>1</staff>'+
      '<sound tempo="'+bpm+'"/></direction>');
    for(const staff of [1,2]){
      // Rewind by the actual measure length for the independent bass voice.
      if(staff===2)lines.push('<backup><duration>'+length+'</duration></backup>');
      const items=part(i,staff);
      items.forEach((item,j)=>{
        const {event:e,tied,size}=item;
        const prev=items[j-1]??part(i-1,staff)?.at(-1);
        const next=items[j+1]??part(i+1,staff)?.[0];
        if(staff===1&&e&&!tied){
          if(e.mark!==lastMark){
            lines.push('<direction placement="below"><direction-type><dynamics><'+e.mark+
              '/></dynamics></direction-type><staff>1</staff></direction>');
            lastMark=e.mark;
          }
          if((e.harmony??e.notes).length>=3)lines.push(xmlHarmony(e.harmony??e.notes,key));
        }
        const pitches=hand(item,staff);
        if(!pitches.length)pitches.push(null);
        pitches.forEach((n,k)=>{
          const ties=[],marks=[];
          if(n!==null){
            if(e.continued?.includes(n)??tied)ties.push('stop');
            if(next?.event?.continued?.includes(n)??next?.tied)ties.push('start');
            if(k===0){
              if(slur(prev,item,staff))marks.push('<slur type="stop" number="'+staff+'"/>');
              if(slur(item,next,staff))marks.push('<slur type="start" number="'+staff+'"/>');
              if(!tied&&(e.short||e.accent)&&(staff===1||e.notes.at(-1)<split))
                marks.push('<articulations>'+(e.short?'<staccato/>':'<accent/>')+'</articulations>');
            }
          }
          if(!k&&(item.triplet===1||item.triplet===3))
            marks.unshift('<tuplet type="'+(item.triplet===1?'start':'stop')+'"/>');
          const ratio=item.triplet?'<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>':'';
          const beam=!k&&item.beam?'<beam number="1">'+item.beam+'</beam>':'';
          // Sound ties and engraved ties are separate MusicXML elements.
          const notations=ties.map(t=>'<tied type="'+t+'"/>').join('')+marks.join('');
          lines.push('<note>'+(k?'<chord/>':'')+(n===null?'<rest/>':xmlPitch(n,key))+
            '<duration>'+size*factor+'</duration>'+ties.map(t=>'<tie type="'+t+'"/>').join('')+
            '<voice>'+staff+'</voice><type>'+(item.triplet?'eighth':xmlDurations[size])+'</type>'+
            ([3,6,12].includes(size)?'<dot/>':'')+ratio+'<staff>'+staff+'</staff>'+beam+
            (notations?'<notations>'+notations+'</notations>':'')+'</note>');
        });
      });
    }
    if(i===bars.length-1)lines.push('<barline location="right"><bar-style>light-heavy</bar-style></barline>');
    lines.push('</measure>');
  });
  return lines.concat('</part>','</score-partwise>','').join('\n');
}
