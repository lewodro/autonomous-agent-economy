// Local visual review without starting a second simulation or opening a database.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname} from 'node:path';

const types={'.css':'text/css','.html':'text/html','.js':'text/javascript','.webp':'image/webp','.jpg':'image/jpeg','.png':'image/png','.json':'application/json','.mp3':'audio/mpeg','.woff2':'font/woff2','.glb':'model/gltf-binary','.txt':'text/plain; charset=utf-8'};
const port=Number(process.env.PORT||4339);
createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const file=['/','/world','/world/'].includes(url.pathname)?'/world/index.html':url.pathname;
  if(file.startsWith('/api/')){
    res.writeHead(503,{'Content-Type':'application/json'}).end(JSON.stringify({error:'Visual preview only. Start the full server to connect.'}));
    return;
  }
  if(!/^\/(world\/(index\.html|styles\.css|aftergrowth\.css)|web\/dist\/[\w/-]+\.js|assets\/[\w/-]+\.(png|webp|glb|jpg|json|txt|hdr|ico|woff2|mp3)|(entry|motion)\.(js|css)|favicon\.ico|site\.webmanifest)$/.test(file)){
    res.writeHead(404).end();return;
  }
  try{
    let body=await readFile(new URL('..'+file,import.meta.url));
    if(file==='/world/index.html')body=body.toString().replace('<body class="world-page">','<body class="world-page" data-preview="true">');
    res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Cache-Control':'no-store'}).end(body);
  }catch{res.writeHead(404).end();}
}).listen(port,'127.0.0.1',()=>console.log('Offline world preview at http://127.0.0.1:'+port));
