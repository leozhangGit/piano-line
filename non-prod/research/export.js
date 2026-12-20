'use strict';
function scoreTitle(){
  if(imported)return imported.title;
  return $('takes').value?'Take '+$('takes').value:'Piano Line';
}
function downloadScore(blob,title,extension){
    const link=document.createElement('a');
    link.href=URL.createObjectURL(blob);
    link.download=title.replaceAll(' ','-')+'.'+extension;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}

$('saveXML').onclick=()=>{
  pausePlayback();
  const title=scoreTitle();
  const xml=imported?.xml??musicXML(scoreBars,{title,key:$('key').value,beats:parseInt($('meter').value),
    bpm:scoreTempo(),split:+$('split').value});
  downloadScore(new Blob([xml],{type:'application/vnd.recordare.musicxml+xml'}),title,'musicxml');
};

// Render from all measures, independently of the viewport and playback cursor.
function paperScore(){
  const paper=$('paper');
  paper.replaceChildren();
  const bpm=scoreTempo(), beats=parseInt($('meter').value);
  const key=$('key').value, split=+$('split').value;
  const title=scoreTitle();
  const info=bpm+' BPM     /     '+$('meter').value;
  const width=1200,height=252;
  const pages=[];
  const columns=+$('density').value;
  for(let first=0;first<scoreBars.length;first+=columns){
    if(first%(columns*5)===0){
      const sheet=document.createElement('article');
      const header=document.createElement('h1');
      header.textContent=title;
      const meta=document.createElement('span');
      meta.textContent=info;
      header.append(meta);
      sheet.append(header);
      paper.append(sheet);
      pages.push(sheet);
    }
    const line=document.createElement('div');
    const shown=scoreBars.slice(first,first+columns);
    // A short final system retains the spacing of the preceding systems.
    const lineWidth=shown.length===columns?width:Math.round(160+1040*shown.length/columns);
    pages.at(-1).append(line);
    engrave(line,shown,{width:lineWidth,height,key,beats,split,first,tieOut:outgoingTies(scoreBars[first+columns])});
    const svg=line.querySelector('svg');
    // Preserve VexFlow's scaled viewBox. Its inline pixel dimensions
    // would override the print stylesheet at narrower paper widths.
    svg.removeAttribute('style');
    line.style.width=100*lineWidth/width+'%';
  }
  pages.forEach((sheet,index)=>{
    const footer=document.createElement('p');
    footer.textContent=(index+1)+' / '+pages.length;
    sheet.append(footer);
  });
  return {pages,title,info,width,height};
}
window.addEventListener('beforeprint',paperScore);
window.addEventListener('afterprint',()=>$('paper').replaceChildren());
$('print').onclick=()=>{
  pausePlayback();
  window.print();
};

async function rasterize(svg){
  const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'}));
  try{
    const img=new Image();
    img.src=url;
    await img.decode();
    const canvas=document.createElement('canvas');
    canvas.width=2*img.naturalWidth;
    canvas.height=2*img.naturalHeight;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    return blob.arrayBuffer();
  }finally{URL.revokeObjectURL(url)}
}

$('save').onclick=async()=>{
  pausePlayback();
  const button=$('save');
  button.disabled=true;
  button.querySelector('span').textContent='Saving…';
  $('alert').hidden=true;
  try{
    const {pages,title,info,width,height}=paperScore();
    const pdf=await PDFLib.PDFDocument.create();
    pdf.setTitle(title);
    pdf.setCreator('Piano Line');
    const font=await pdf.embedFont(PDFLib.StandardFonts.HelveticaBold);
    for(const [index,sheet] of pages.entries()){
      const page=pdf.addPage([612,792]);
      page.drawText(title.replace(/[^ -~]/g,'?').slice(0,34),{x:36,y:740,size:20,font});
      page.drawText(info,{x:472,y:743,size:10});
      let y=714;
      for(const svg of sheet.querySelectorAll('svg')){
        const image=await pdf.embedPng(await rasterize(svg));
        page.drawImage(image,{x:36,y:y-540*height/width,width:540*image.width/(2*width),height:540*height/width});
        y-=132;
      }
      page.drawText((index+1)+' / '+pages.length,{x:296,y:30,size:10});
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    const blob=new Blob([await pdf.save()],{type:'application/pdf'});
    downloadScore(blob,title,'pdf');
  }catch(error){
    console.error(error);
    $('alert').textContent='Could not create the PDF. Choose Print and select Save as PDF.';
    $('alert').hidden=false;
  }finally{
    $('paper').replaceChildren();
    button.disabled=recording()||(!imported&&!events.length);
    button.querySelector('span').textContent='Save PDF';
  }
};
