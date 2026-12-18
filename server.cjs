'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createExportService, json } = require('./export-service.cjs');
const root = __dirname;
const files = new Set(['index.html','style.css','engine.js','app.js','sort-worker.js']);
const types = {'.html':'text/html','.css':'text/css','.js':'text/javascript'};
function createServer() {
  const exports = createExportService(root);
  const server = http.createServer(async(req,res)=>{
    // Reject foreign Host/Origin values: this is a local, same-origin encoder only.
    const port = server.address()?.port;
    const host = req.headers.host;
    if (![`127.0.0.1:${port}`,`localhost:${port}`].includes(host) || (req.headers.origin && req.headers.origin !== `http://${host}`) || req.headers['sec-fetch-site']==='cross-site') {
      json(res,403,{error:'Only same-origin local requests are accepted.'});return;
    }
    try {
      const url = new URL(req.url,`http://${host}`);
      if(url.pathname.startsWith('/api/')){await exports.handle(req,res,url);return;}
      const name=url.pathname.slice(1)||'index.html';
      if(!files.has(name)||!['GET','HEAD'].includes(req.method)){res.writeHead(404);res.end('Not found');return;}
      res.writeHead(200,{
        'Content-Type':`${types[path.extname(name)]}; charset=utf-8`,'Cache-Control':'no-store','X-DNS-Prefetch-Control':'off',
        'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',
        'Content-Security-Policy':"default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self'; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
      });
      if(req.method==='HEAD')res.end();else fs.createReadStream(path.join(root,name)).pipe(res);
    }catch(error){if(!res.headersSent)json(res,error.status||500,{error:error.message});else res.destroy();}
  });
  server.requestTimeout=120000;
  server.exports=exports;
  return server;
}
if(require.main===module){
  const address='http://127.0.0.1:8769';
  const launch=process.argv.includes('--open')&&process.platform==='win32';
  function openEditor(){
    require('node:child_process').spawn('cmd.exe',['/c','start','',address],{windowsHide:true,stdio:'ignore'});
  }
  const server=createServer();
  server.on('error',async error=>{
    // A second launch should open the existing editor, without restarting it.
    if(launch&&error.code==='EADDRINUSE'){
      try{
        const response=await fetch(address,{redirect:'error',signal:AbortSignal.timeout(2000)});
        if(response.ok&&(await response.text()).includes('<title>Downstream Dev · Pixel Sort</title>')){
          openEditor();return;
        }
      }catch{
        console.error('Could not reach Downstream Dev. Please check the firewall.');
      }
    }
    console.error(error.message);process.exitCode=1;
  });
  server.listen(8769,'127.0.0.1',()=>{
    console.log('Downstream Dev is ready at '+address);
    if(launch)openEditor();
  });
  let stopping=false;
  async function stop(){if(stopping)return;stopping=true;await server.exports.close();server.close(()=>process.exit(0));server.closeAllConnections();}
  process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
module.exports={createServer};
