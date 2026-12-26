'use strict';

// A draft owns a private XML document. Weak references point from the rendered
// notes to their source, including chord tones that were sorted for engraving.
function editableScore(xml,title,root=readXML(xml)){
  const source={root,nodes:new WeakMap()};
  return {source,score:parseMusicXML(xml,title,source)};
}
// Use only for change detection. Removing and reinserting a sign can move
// indentation between sibling elements, even if the score is unchanged.
function comparisonXML(xml){
  return xml.replace(/>\s+</g,'><');
}
const pitchLetters='cdefgab';
function pitchParts(key){
  const [name,oct]=key.split('/');
  return {step:7*Number(oct)+pitchLetters.indexOf(name[0]),alter:pitchAlter(key)};
}
function pitchAtStep(step,signature,alter){
  const octave=Math.floor(step/7),index=step-7*octave;
  const letter=pitchLetters[index];
  alter??=keyAlter(letter,signature);
  return {letter,octave,alter,key:letter+(alter?accidentalCode(alter):'')+'/'+octave,
    midi:12*(octave+1)+[0,2,4,5,7,9,11][index]+alter};
}
function pitchText(pitch){
  if(!pitch)return 'Rest';
  const [name,oct]=pitch.key.split('/');
  return name[0].toUpperCase()+symbols(name.slice(1))+oct;
}
function accidentalEdit(pitch,context,requested){
  const force=context.written!==requested;
  const alter=force?requested:context.inherited;
  return {next:pitchAtStep(pitchParts(pitch.key).step,null,alter),force};
}
function checkPitch(group,pitch,except){
  if(pitch.midi<21||pitch.midi>108)throw Error('Choose a pitch between A0 and C8.');
  if(group.notes.some(n=>n!==except&&n.midi===pitch.midi))throw Error('This pitch is already in the chord.');
}
function suggestedTone(g,selected,key){
  const step=selected?pitchParts(selected.key).step:g.clef==='treble'?28:16;
  const occupied=new Set(g.notes.map(n=>pitchParts(n.key).step));
  const offsets=selected?[2,4,-2,1,-1]:[0];
  for(let i=1;i<=52;i++)offsets.push(i,-i);
  let fallback;
  for(const offset of offsets){
    const pitch=pitchAtStep(step+offset,key);
    if(pitch.midi<21||pitch.midi>108||g.notes.some(n=>n.midi===pitch.midi))continue;
    // G and G♯ sound different but occupy the same staff position.
    if(!occupied.has(step+offset))return pitch;
    fallback??=pitch;
  }
  if(fallback)return fallback;
  throw Error('No free pitch in this chord.');
}
// Recalculate only chord names that Piano Line inferred for its own takes.
// A composer's harmony in an imported score can intentionally differ.
function syncAutoHarmony({score,source},index,group){
  if(source.root.querySelector('identification > encoding > software')?.textContent!=='Piano Line')return;
  const bar=score.bars[index],at=notationTime(bar.groups[group].at);
  const column=bar.groups.filter(g=>notationTime(g.at)===at);
  const anchor=source.nodes.get(column.find(g=>g.staff===1));
  if(!anchor)return;
  let previous=anchor.previousElementSibling;
  while(previous?.localName==='direction')previous=previous.previousElementSibling;
  if(previous?.localName==='harmony')previous.remove();
  const pitches=bar.groups.filter(g=>notationTime(g.at)<=at&&notationTime(g.at+g.size)>at)
    .flatMap(g=>g.notes.map(n=>n.midi)).sort((a,b)=>a-b);
  const xml=xmlHarmony(pitches,bar.key);
  if(xml)anchor.before(anchor.ownerDocument.importNode(readXML(xml),true));
  return true;
}
function xmlInsert(parent,tag,before=null,text){
  const node=parent.ownerDocument.createElementNS(parent.namespaceURI,tag);
  if(text!==undefined)node.textContent=String(text);
  parent.insertBefore(node,before);
  return node;
}
function inOrder(parent,tag,after,text){
  return xmlInsert(parent,tag,Array.from(parent.children).find(e=>after.includes(e.localName))||null,text);
}
function notationContainer(note){
  return child(note,'notations')||inOrder(note,'notations',['lyric','play','listen']);
}
function removeNotation(el){
  let outer=el.parentElement;
  el.remove();
  while(outer&&!outer.children.length&&['notations','articulations','technical','ornaments','direction-type'].includes(outer.localName)){
    const parent=outer.parentElement;
    outer.remove();
    outer=parent;
  }
  if(outer?.localName==='direction'&&!child(outer,'direction-type')&&!child(outer,'sound'))outer.remove();
}

function neighborGroups(draft,g,forward){
  const bars=draft.score.bars,delta=forward?1:-1;
  let index=draft.index,first=bars[index].groups.indexOf(g)+delta;
  const result=[];
  while(bars[index]){
    const groups=bars[index].groups;
    for(let i=first;groups[i];i+=delta){
      if(groups[i].staff===g.staff&&groups[i].voice===g.voice)result.push(groups[i]);
    }
    index+=delta;
    first=forward?0:(bars[index]?.groups.length??0)-1;
  }
  return result;
}
function removeTie(note,type){
  if(!note)return;
  for(const tag of ['tie','tied']){
    for(const item of note.querySelectorAll(tag)){
      if(item.getAttribute('type')===type)removeNotation(item);
      else if(item.getAttribute('type')==='continue')item.setAttribute('type',type==='start'?'stop':'start');
    }
  }
}
function putTie(note,type){
  // An excerpt may already contain an unmatched tag in this direction.
  removeTie(note,type);
  const after=['instrument','footnote','level','voice','type','dot','accidental','time-modification','stem','notehead','staff','beam','notations','lyric'];
  if(type==='stop')after.unshift('tie');
  inOrder(note,'tie',after).setAttribute('type',type);
  const container=notationContainer(note);
  const before=Array.from(container.children).find(n=>n.localName!=='tied'||type==='stop');
  xmlInsert(container,'tied',before||null).setAttribute('type',type);
}
// Use the imported pair for existing ties, including a change of staff.
// For a new tie require an adjacent tone from the same part and voice.
function tiePeer(draft,g,p,forward){
  const {source,index,score}=draft;
  if(forward&&p.start)return source.ties.get(p.tieOut)?.to;
  if(!forward&&p.stop)return source.ties.get(p.tieIn)?.from;
  const bar=score.bars[index],tick=bar.start+g.at+(forward?g.size:0);
  const part=source.nodes.get(p).parentNode.parentNode;
  const candidates=[];
  for(const b of [bar,score.bars[index+(forward?1:-1)]]){
    for(const group of b?.groups??[]){
      if(group.voice!==g.voice||
          notationTime(b.start+group.at+(forward?0:group.size))!==notationTime(tick))continue;
      const note=group.notes.find(n=>n.key===p.key);
      if(!note||(forward?note.stop:note.start)||source.nodes.get(note).parentNode.parentNode!==part)continue;
      if(group.staff===g.staff)return {group,note};
      candidates.push({group,note});
    }
  }
  if(candidates.length===1)return candidates[0];
}
function unlinkPitch(draft,p){
  const {nodes,ties}=draft.source;
  // The playable note may hide a dangling stop in the original XML.
  // Clear both directions on this node, but only touch actual paired peers.
  removeTie(nodes.get(p),'start');
  removeTie(nodes.get(p),'stop');
  removeTie(nodes.get(ties.get(p.tieOut)?.to.note),'stop');
  removeTie(nodes.get(ties.get(p.tieIn)?.from.note),'start');
}
function toggleTie(draft,g,p){
  toggleTiePair(draft,p,tiePeer(draft,g,p,true)?.note);
}
function toggleTiePair(draft,p,other){
  const {nodes}=draft.source;
  if(p.start){
    removeTie(nodes.get(p),'start');
    removeTie(nodes.get(other),'stop');
  }else{
    if(!other)throw Error('A tie needs the same pitch on the next note of this voice.');
    putTie(nodes.get(p),'start');
    putTie(nodes.get(other),'stop');
  }
}
function removeSlur(draft,g,item){
  const forward=item.getAttribute('type')==='start';
  const number=item.getAttribute('number')||'1';
  const opposite=forward?'stop':'start';
  for(const next of neighborGroups(draft,g,forward)){
    const pair=Array.from(draft.source.nodes.get(next).querySelectorAll('slur')).find(s=>
      s.getAttribute('type')===opposite&&(s.getAttribute('number')||'1')===number);
    if(pair){removeNotation(pair);break}
  }
  removeNotation(item);
}
function toggleSlur(draft,g){
  const note=draft.source.nodes.get(g);
  const slur=note.querySelector('slur[type="start"]');
  if(slur){removeSlur(draft,g,slur);return}
  const next=neighborGroups(draft,g,true).find(group=>group.notes.length);
  if(!next)throw Error('A slur needs another note in this voice.');
  const number=String(g.staff+4);
  for(const [group,type] of [[g,'start'],[next,'stop']]){
    const mark=xmlInsert(notationContainer(draft.source.nodes.get(group)),'slur');
    mark.setAttribute('type',type);
    mark.setAttribute('number',number);
  }
}
function writeAccidental(note,alter,force){
  child(note,'accidental')?.remove();
  if(!force)return;
  const name=['flat-flat','flat','natural','sharp','double-sharp'][alter+2];
  inOrder(note,'accidental',['time-modification','stem','notehead','notehead-text','staff','beam','notations','lyric','play','listen'],name);
}
function writePitch(note,pitch,force=false){
  const target=child(note,'pitch')||child(note,'rest');
  const node=xmlInsert(note,'pitch',target);
  target.remove();
  xmlInsert(node,'step',null,pitch.letter.toUpperCase());
  if(pitch.alter)xmlInsert(node,'alter',null,pitch.alter);
  xmlInsert(node,'octave',null,pitch.octave);
  writeAccidental(note,pitch.alter,force);
  for(const attr of ['default-y','relative-y','print-object'])note.removeAttribute(attr);
}
function replacePitch(draft,g,p,pitch,force=false){
  const node=draft.source.nodes.get(p||g);
  // A courtesy accidental changes only the symbol. Preserve ties and the
  // original pitch element, including any engraving metadata on the note.
  if(p?.key===pitch.key){writeAccidental(node,pitch.alter,force);return}
  checkPitch(g,pitch,p);
  if(p)unlinkPitch(draft,p);
  if(p&&pitchParts(p.key).step===pitchParts(pitch.key).step){
    const target=child(node,'pitch'),alter=child(target,'alter');
    if(!pitch.alter)alter?.remove();
    else if(alter)alter.textContent=String(pitch.alter);
    else xmlInsert(target,'alter',child(target,'octave'),pitch.alter);
    writeAccidental(node,pitch.alter,force);
    return;
  }
  writePitch(node,pitch,force);
}
function addPitch(draft,g,pitch){
  checkPitch(g,pitch);
  const base=draft.source.nodes.get(g);
  if(!g.notes.length){writePitch(base,pitch);return}
  const added=base.cloneNode(false);
  for(const a of Array.from(added.attributes))added.removeAttribute(a.name);
  xmlInsert(added,'chord');
  xmlInsert(added,'rest');
  for(const el of base.children){
    if(['duration','instrument','voice','type','dot','time-modification','stem','staff'].includes(el.localName))added.append(el.cloneNode(true));
  }
  writePitch(added,pitch);
  let last=base;
  while(last.nextElementSibling?.localName==='note'&&child(last.nextElementSibling,'chord'))last=last.nextElementSibling;
  last.after(added);
}
function deletePitch(draft,g,p){
  const {nodes}=draft.source;
  const note=nodes.get(p),base=nodes.get(g);
  unlinkPitch(draft,p);
  if(g.notes.length===1){
    for(const s of note.querySelectorAll('slur'))if(s.parentNode)removeSlur(draft,g,s);
    const pitch=child(note,'pitch');
    xmlInsert(note,'rest',pitch);
    pitch.remove();
    for(const tag of ['stem','accidental','notehead'])xmlChildren(note,tag).forEach(n=>n.remove());
    // A rest still belongs to its rhythmic group, including tuplet endpoints.
    for(const item of note.querySelectorAll('notations > :not(tuplet)'))removeNotation(item);
    return;
  }
  if(note===base){
    // Promote the next written tone without advancing the voice a second time.
    const next=note.nextElementSibling;
    child(next,'chord').remove();
    for(const beam of xmlChildren(base,'beam'))next.insertBefore(beam,child(next,'notations')||child(next,'lyric')||null);
    for(const entry of Array.from(child(base,'notations')?.children||[])){
      if(!['tied','technical'].includes(entry.localName))notationContainer(next).append(entry);
    }
  }
  note.remove();
}
function toggleSign(draft,g,sign){
  const note=draft.source.nodes.get(g);
  const existing=note.querySelector(sign);
  if(existing){removeNotation(existing);return}
  const marks=notationContainer(note);
  if(['fermata','arpeggiate'].includes(sign)){xmlInsert(marks,sign);return}
  const tag=sign==='trill-mark'?'ornaments':'articulations';
  const list=child(marks,tag)||xmlInsert(marks,tag);
  if(sign==='staccato'||sign==='staccatissimo')list.querySelector('staccato,staccatissimo')?.remove();
  if(sign==='accent'||sign==='strong-accent')list.querySelector('accent,strong-accent')?.remove();
  xmlInsert(list,sign);
}
function editFinger(draft,p,finger){
  const note=draft.source.nodes.get(p);
  const old=note.querySelector('technical > fingering');
  if(old)removeNotation(old);
  if(!finger)return;
  const markings=notationContainer(note);
  xmlInsert(child(markings,'technical')||xmlInsert(markings,'technical'),'fingering',null,finger);
}
function directionAt(bar,g,kind){
  return bar[kind].filter(m=>notationTime(m.at)===notationTime(g.at)&&(kind==='marks'||m.staff===g.staff));
}
function editDirection(draft,g,kind,content,previous){
  const {nodes}=draft.source;
  const old=nodes.get(previous);
  if(old){
    if(!content)removeNotation(old);
    else if(kind==='words')old.textContent=content;
    else{old.replaceChildren();xmlInsert(old,content)}
    return;
  }
  if(!content)return;
  const base=nodes.get(g);
  const dir=xmlInsert(base.parentElement,'direction',base);
  dir.setAttribute('placement',kind==='words'?'above':'below');
  const type=xmlInsert(dir,'direction-type');
  if(kind==='words')xmlInsert(type,'words',null,content);
  else xmlInsert(xmlInsert(type,'dynamics'),content);
  xmlInsert(dir,'staff',null,child(base,'staff')?.textContent||'1');
}
