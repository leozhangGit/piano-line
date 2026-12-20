'use strict';
// Keep the index small on tablets. Only the open piece needs a parsed score.
// The index and its source (MusicXML or timestamped notes) commit together.
const scoreLibrary=(()=>{
  const lastKey='piano-line.last-score.1',countKey='piano-line.take-number.1';
  const dialog=$('libraryDialog'),manage=$('manageDialog'),list=$('libraryList');
  const pending=new Map(),temporary=new Map();
  let current=null,rows=[],counter=0,manageItem,action,unavailable=false;
  function setting(key,value){
    try{
      if(value===undefined)return localStorage.getItem(key);
      if(value===null)localStorage.removeItem(key);
      else localStorage.setItem(key,value);
    }catch{} // The library can still work without a remembered selection.
  }
  function warn(){
    const message=$('libraryWarning');
    message.hidden=!unavailable&&!temporary.size;
    message.textContent=unavailable?'Local storage is unavailable. New scores stay in this tab. Export them before closing.':
      'Some scores could not be saved. Export the entries marked “This tab only” before closing.';
  }
  const ready=new Promise((resolve,reject)=>{
    const req=indexedDB.open('piano-line.scores',1);
    req.onupgradeneeded=()=>{
      req.result.createObjectStore('index',{keyPath:'id'});
      req.result.createObjectStore('scores');
    };
    req.onerror=()=>reject(req.error);
    req.onblocked=()=>reject(Error('Library is locked'));
    req.onsuccess=()=>{
      req.result.onversionchange=()=>req.result.close();
      resolve(req.result);
    };
  }).catch(()=>{unavailable=true;warn();return null});
  async function transaction(write,run){
    const db=await ready;
    if(!db)throw Error('Storage unavailable');
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['index','scores'],write?'readwrite':'readonly');
      tx.onabort=()=>reject(tx.error);
      try{
        const request=run(tx.objectStore('index'),tx.objectStore('scores'));
        tx.oncomplete=()=>resolve(request?.result);
        // Send writes to storage immediately, even if the user refreshes in
        // the same frame as Apply. No further requests are queued here.
        if(write)tx.commit?.();
      }catch(error){tx.abort();reject(error)}
    });
  }
  function select(item){
    current=item;
    const name=$('currentScore');
    name.hidden=!item;
    name.textContent=name.title=item?item.title+(item.kind==='MusicXML'?'':' · '+item.kind):'';
    if(item)setting(lastKey,item.id);
  }
  function summary(item){
    const controls={};
    for(const id of ['key','meter','split','bpm','reference'])controls[id]=$(id).value;
    return {...item,updated:Date.now(),controls,bars:scoreBars.length,duration:Math.ceil(plan.duration)};
  }
  function save(item){
    const source=imported?imported.xml:structuredClone(events);
    select(item);
    const write=transaction(true,(index,scores)=>{
      index.put(item);
      scores.put(source,item.id);
    }).then(()=>temporary.delete(item.id),()=>{
      // Quota and privacy settings must never prevent playing or exporting.
      temporary.set(item.id,{item,source});
    }).finally(()=>{
      if(pending.get(item.id)===write)pending.delete(item.id);
      warn();
    });
    pending.set(item.id,write);
    return item;
  }
  function add(kind,title,filename=''){
    const id=crypto.randomUUID?.()??crypto.getRandomValues(new Uint32Array(4)).join('-');
    return save(summary({id,kind,title,filename}));
  }
  function update(){
    if(current)save(summary(current));
  }
  function nextTakeName(){
    counter=Math.max(counter,Number(setting(countKey))||0)+1;
    setting(countKey,counter);
    return 'Take '+counter;
  }
  function showOriginal(item,notes){
    clearPractice();
    leaveImported();
    for(const id of ['key','meter','split','reference'])$(id).value=item.controls[id];
    setTempoValue(item.controls.bpm);
    events=structuredClone(notes);
    lastScore='';
    firstRow=0;
    setMode('paused');
    $('alert').hidden=true;
    render();
    goToRow(0,false);
    refreshTransport();
    select(item);
  }
  async function openItem(item,restore=false){
    const source=temporary.get(item.id)?.source??
      await transaction(false,(_,scores)=>scores.get(item.id));
    // Never replace something the user started while the database was opening.
    if(restore?(mode!=='idle'||current||running||document.querySelector('dialog[open]')):!dialog.open)return;
    if(!source)throw Error('Missing score');
    const original=item.kind==='Original';
    const score=original?null:parseMusicXML(source,item.title);
    stopPlayback();
    clearKeyboard();
    if(original)showOriginal(item,source);
    else{
      score.interpreted=item.kind==='Interpreted';
      score.edited=item.kind==='Edited';
      score.playbackBpm=Number(item.controls.bpm);
      showImported(score);
      select(item);
    }
    if(!restore)dialog.close();
  }
  function clearScore(){
    stopPlayback();
    clearPractice();
    clearKeyboard();
    leaveImported();
    select(null);
    setting(lastKey,null);
    lastScore='';
    firstRow=0;
    $('alert').hidden=true;
    events=[];
    time=0;
    setMode('idle');
    render();
    goToRow(0,false);
    refreshTransport();
  }
  function element(tag,cls,text){
    const el=document.createElement(tag);
    el.className=cls;
    if(text!==undefined)el.textContent=text;
    return el;
  }
  function icon(id){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    const use=document.createElementNS(svg.namespaceURI,'use');
    use.setAttribute('href','#'+id);
    svg.setAttribute('aria-hidden','true');
    svg.append(use);
    return svg;
  }
  const dateFormat=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});
  function paint(){
    const query=$('librarySearch').value.trim().toLocaleLowerCase();
    list.replaceChildren();
    const visible=rows.filter(item=>[item.title,item.kind,item.filename].join(' ').toLocaleLowerCase().includes(query));
    $('libraryCount').textContent=rows.length+(rows.length===1?' score':' scores');
    if(!visible.length){
      const empty=element('div','library-empty');
      empty.append(icon('music'),element('strong','',query?'No matching scores':'Your library is empty'),
        element('p','',query?'Try a different name or file type.':'Open a MusicXML file or record a piece. Your scores will appear here.'));
      list.append(empty);
    }
    for(const item of visible){
      const {id,title,kind,bars,duration,controls}=item;
      const row=element('div','library-row');
      row.setAttribute('role','listitem');
      row.dataset.kind=kind;
      const open=element('button','open-score');
      open.setAttribute('aria-label','Open '+title+' · '+kind);
      const art=element('span','score-icon');
      art.append(icon(({Original:'mic',Edited:'renameIcon',Interpreted:'keys'})[kind]||'music'));
      const info=element('span','score-info');
      const heading=element('span','score-heading');
      const name=element('strong','',title);
      name.title=item.filename||title;
      heading.append(name);
      if(id===current?.id){
        open.setAttribute('aria-current','true');
        heading.append(element('small','current-label','Current'));
      }
      const details=[bars+(bars===1?' bar':' bars'),clockText(duration),symbols(controls.key),controls.meter,controls.bpm+' BPM'];
      const source=element('span','score-source',kind+' · '+dateFormat.format(item.updated));
      if(temporary.has(id))source.append(element('b','',' · This tab only'));
      info.append(heading,element('span','score-details',details.join(' · ')),source);
      open.append(art,info);
      open.onclick=async()=>{
        if(current?.id===id){dialog.close();return}
        try{await openItem(item)}
        catch{$('libraryNote').textContent='Could not open this score. Try opening the original file.'}
      };
      row.append(open);
      for(const type of ['Rename','Delete']){
        const btn=element('button','manage-score');
        btn.title=type;
        btn.setAttribute('aria-label',type+' '+title+' · '+kind);
        btn.append(icon(type==='Rename'?'renameIcon':'trashIcon'));
        btn.onclick=()=>manageScore(type,item);
        row.append(btn);
      }
      list.append(row);
    }
  }
  async function refresh(){
    await Promise.all(pending.values());
    const items=new Map();
    try{
      for(const item of await transaction(false,index=>index.getAll()))items.set(item.id,item);
      $('libraryNote').textContent='Saved in this browser on this device. Export a copy for backup.';
    }catch{
      $('libraryNote').textContent='Could not access the saved library. Only temporary scores are shown.';
    }
    for(const [id,{item}] of temporary)items.set(id,item);
    rows=Array.from(items.values()).sort((a,b)=>b.updated-a.updated);
    paint();
  }
  function manageScore(type,item){
    manageItem=item;
    action=type;
    const remove=type==='Delete';
    $('manageTitle').textContent=remove?'Delete score?':'Rename score';
    $('manageInfo').textContent=remove?'“'+item.title+' · '+item.kind+'” will be removed from this library. Other versions and files will stay in place.':
      'The new name is used in your library and for exports. The original file stays unchanged.';
    $('manageConfirm').textContent=remove?'Delete':'Rename';
    $('libraryName').hidden=remove;
    $('libraryName').value=item.title;
    $('manageError').hidden=true;
    manage.dataset.action=type;
    manage.showModal();
    if(remove)$('manageCancel').focus();
    else $('libraryName').select();
  }
  $('manageCancel').onclick=()=>manage.close();
  $('manageForm').onsubmit=async event=>{
    event.preventDefault();
    const {id}=manageItem;
    const remove=action==='Delete';
    const title=$('libraryName').value.trim();
    if(!remove&&!title){$('libraryName').focus();return}
    const updated={...manageItem,title};
    $('manageConfirm').disabled=true;
    try{
      // A temporary copy can shadow an older saved version after a failed edit.
      if(remove){
        if(!unavailable)await transaction(true,(index,scores)=>{index.delete(id);scores.delete(id)});
        temporary.delete(id);
        if(current?.id===id)clearScore();
        else if(setting(lastKey)===id)setting(lastKey,null);
      }else{
        if(temporary.has(id))temporary.get(id).item=updated;
        else await transaction(true,index=>index.put(updated));
        if(current?.id===id)select(updated);
      }
      warn();
      manage.close();
      await refresh();
    }catch{
      $('manageError').textContent='Could not change this score. Check available browser storage.';
      $('manageError').hidden=false;
    }finally{$('manageConfirm').disabled=false}
  };
  $('libraryButton').onclick=()=>{
    pausePlayback();
    $('librarySearch').value='';
    list.replaceChildren();
    $('libraryNote').textContent='Opening library…';
    dialog.showModal();
    refresh();
  };
  $('librarySearch').oninput=paint;
  $('libraryImport').onclick=()=>$('fileXML').click();
  for(const button of document.querySelectorAll('.close-sheet'))button.onclick=()=>button.closest('dialog').close();
  const last=setting(lastKey);
  if(last)transaction(false,index=>index.get(last)).then(item=>item&&openItem(item,true)).catch(()=>{
    $('libraryWarning').textContent='Could not reopen the previous score. Open Library to choose another.';
    $('libraryWarning').hidden=false;
  });
  return {get current(){return current},add,update,nextTakeName,showOriginal,detach:()=>select(null)};
})();
