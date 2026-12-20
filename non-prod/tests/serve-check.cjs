// Run the browser tests against just the extracted production archive.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {spawn}=require('node:child_process');
const folder=fs.realpathSync(process.argv[2]);
const types={'.html':'text/html','.css':'text/css','.js':'text/javascript','.wav':'audio/wav'};
const server=http.createServer((req,res)=>{
  const target=req.url.split('?')[0].slice(1)||'index.html';
  const file=path.join(folder,target);
  if(!/^(?:(?:models|samples|vendor)\/)?[\w.-]+$/.test(target)||!types[path.extname(file)]||!fs.existsSync(file)){
    res.writeHead(404);res.end();return;
  }
  res.setHeader('Content-Type',types[path.extname(file)]);
  fs.createReadStream(file).pipe(res);
});
server.listen(0,'127.0.0.1',()=>{
  const check=process.argv[3]==='--playback'?'playback.cjs':process.argv[4]==='--library'?'library.cjs':'browser.cjs';
  const child=spawn(process.execPath,[path.join(__dirname,check),...process.argv.slice(3,4)],
    {stdio:'inherit',env:{...process.env,PIANO_PORT:String(server.address().port)}});
  child.on('exit',code=>{server.close();process.exitCode=code??1});
});
