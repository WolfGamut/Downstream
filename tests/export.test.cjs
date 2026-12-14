'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const http=require('node:http');
const fs=require('node:fs/promises');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const run=promisify(execFile);
const {createServer}=require('../server.cjs');
const {validateExport}=require('../export-service.cjs');
const {exportDimensions}=require('../engine.js');
const root=path.join(__dirname,'..');
const base={width:64,height:48,fps:24,frames:6,format:'mp4',quality:'high'};

test('original dimensions stay exact; video padding and smaller output preserve source content',()=>{
  assert.deepEqual(exportDimensions(6000,4000,'original'),{width:6000,height:4000,encodedWidth:6000,encodedHeight:4000});
  assert.deepEqual(exportDimensions(601,399,'original'),{width:601,height:399,encodedWidth:602,encodedHeight:400});
  assert.equal(exportDimensions(6000,4000,'uhd').width,3840);
  assert.deepEqual(exportDimensions(300,200,'hd'),{width:300,height:200,encodedWidth:300,encodedHeight:200});
});
test('export validation rejects invalid sizes, arbitrary formats, and excessive frame counts',()=>{
  for(const patch of [{width:0},{width:1.5},{height:20000},{width:12000,height:12000},{fps:1000},{frames:0},{frames:1441},{format:'../../anything'},{quality:'-vf'}])assert.throws(()=>validateExport({...base,...patch}));
});
test('local encoder produces actual MP4/WebM, preserves frame count, rejects cross-site access, and cleans cancellation',async t=>{
  const server=createServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await server.exports.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const origin=`http://127.0.0.1:${server.address().port}`;
  const capability=await (await fetch(`${origin}/api/encoder`)).json();
  assert.ok(capability.available,capability.error);
  const headers={'X-Export-Token':capability.token,'Content-Type':'application/json'};
  const call=(suffix,options={})=>fetch(`${origin}/api/exports${suffix}`,{...options,headers:{...headers,...options.headers}});
  assert.equal((await fetch(`${origin}/api/encoder`,{headers:{Origin:'https://unrelated.example'}})).status,403);
  const foreignHostStatus=await new Promise((resolve,reject)=>http.get(`${origin}/api/encoder`,{headers:{Host:'unrelated.example'}},response=>{response.resume();resolve(response.statusCode);}).on('error',reject));
  assert.equal(foreignHostStatus,403);
  assert.equal((await fetch(`${origin}/api/exports`,{method:'POST',body:JSON.stringify(base)})).status,403);
  assert.equal((await fetch(`${origin}/tools/ffmpeg-provenance.json`)).status,404);
  const manifest=JSON.parse(await fs.readFile(path.join(root,'tools','ffmpeg-provenance.json'),'utf8'));
  const ffprobe=path.join(root,'tools',manifest.directory,'bin','ffprobe.exe');
  const ffmpeg=path.join(root,'tools',manifest.directory,'bin','ffmpeg.exe');
  await fs.mkdir(path.join(root,'artifacts'),{recursive:true});
  for(const format of ['mp4','webm']){
    const config={...base,width:65,height:49,format};
    const started=await call('',{method:'POST',body:JSON.stringify(config)});assert.equal(started.status,201);
    const {id}=await started.json();
    assert.equal((await call(`/${id}/finish`,{method:'POST'})).status,409);
    assert.equal((await call('',{method:'POST',body:JSON.stringify(base)})).status,409);
    const pixels=Buffer.alloc(config.width*config.height*4);
    for(let y=0;y<config.height;y++)for(let x=0;x<config.width;x++){
      const i=(y*config.width+x)*4;
      pixels[i]=y<config.height/2?10:240;pixels[i+1]=40;pixels[i+2]=y<config.height/2?240:10;pixels[i+3]=255;
    }
    assert.equal((await call(`/${id}/frame/1`,{method:'POST',body:pixels,headers:{'Content-Type':'application/octet-stream'}})).status,409);
    for(let i=0;i<config.frames;i++)assert.equal((await call(`/${id}/frame/${i}`,{method:'POST',body:pixels,headers:{'Content-Type':'application/octet-stream'}})).status,200);
    assert.equal((await call(`/${id}/finish`,{method:'POST'})).status,200);
    let status;
    for(let i=0;i<200;i++){
      status=await (await call(`/${id}`)).json();
      if(['ready','failed'].includes(status.state))break;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert.equal(status.state,'ready',status.error);
    const file=path.join(root,'artifacts',`encoder-check.${format}`);
    await fs.writeFile(file,Buffer.from(await (await call(`/${id}/file`)).arrayBuffer()));
    const {stdout}=await run(ffprobe,['-v','error','-count_frames','-select_streams','v:0','-show_entries','stream=codec_name,width,height,nb_read_frames,r_frame_rate:format=duration','-of','json',file],{windowsHide:true});
    const probe=JSON.parse(stdout),stream=probe.streams[0];
    assert.equal(stream.codec_name,format==='mp4'?'h264':'vp9');
    assert.equal(stream.width,66);assert.equal(stream.height,50);assert.equal(Number(stream.nb_read_frames),config.frames);
    assert.equal(stream.r_frame_rate,'24/1');assert.ok(Math.abs(Number(probe.format.duration)-.25)<.05);
    const decoded=await run(ffmpeg,['-v','error','-i',file,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{encoding:'buffer',windowsHide:true,maxBuffer:1024*1024});
    const top=(10*66+10)*3,bottom=(38*66+10)*3;
    assert.ok(decoded.stdout[top]>200&&decoded.stdout[top+2]<50,'top should be red after vertical flip');
    assert.ok(decoded.stdout[bottom+2]>200&&decoded.stdout[bottom]<50,'bottom should be blue after vertical flip');
    assert.equal((await call(`/${id}`,{method:'DELETE'})).status,200);
    await assert.rejects(fs.stat(path.join(root,'.exports',`${id}.${format}`)));
  }
  const {id}=await (await call('',{method:'POST',body:JSON.stringify(base)})).json();
  assert.equal((await call(`/${id}`,{method:'DELETE'})).status,200);
  assert.equal((await call(`/${id}`)).status,404);
  const after=await call('',{method:'POST',body:JSON.stringify(base)});assert.equal(after.status,201);
  const next=await after.json();await call(`/${next.id}`,{method:'DELETE'});
});
