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
const {validateExport,clearGifFrames}=require('../export-service.cjs');
const {exportDimensions,EXPORT_FPS}=require('../engine.js');
const root=path.join(__dirname,'..');
const base={width:64,height:48,fps:24,frames:6,format:'mp4',quality:'high'};

test('original dimensions stay exact; video padding and smaller output preserve source content',()=>{
  assert.deepEqual(exportDimensions(6000,4000,'original'),{width:6000,height:4000,encodedWidth:6000,encodedHeight:4000});
  assert.deepEqual(exportDimensions(601,399,'original'),{width:601,height:399,encodedWidth:602,encodedHeight:400});
  assert.equal(exportDimensions(6000,4000,'uhd').width,3840);
  assert.deepEqual(exportDimensions(300,200,'hd'),{width:300,height:200,encodedWidth:300,encodedHeight:200});
});
test('GIF preserves odd dimensions and uses rates with exact centisecond delays',()=>{
  assert.deepEqual(exportDimensions(601,399,'original','gif'),{width:601,height:399,encodedWidth:601,encodedHeight:399});
  assert.deepEqual(exportDimensions(960,640,'small','gif'),{width:640,height:427,encodedWidth:640,encodedHeight:427});
  assert.deepEqual(exportDimensions(2000,3000,'tiny','gif'),{width:213,height:320,encodedWidth:213,encodedHeight:320});
  assert.equal(exportDimensions(201,148,'small','gif').width,201);
  for(const fps of EXPORT_FPS.gif){
    assert.ok(Number.isInteger(100/fps)&&100/fps>=2);
    assert.equal(validateExport({...base,format:'gif',fps}).fps,fps);
    assert.throws(()=>validateExport({...base,format:'gif',fps,frames:60*fps+1}));
    assert.throws(()=>validateExport({...base,fps}));
  }
  for(const fps of EXPORT_FPS.video)assert.throws(()=>validateExport({...base,format:'gif',fps}));
});
test('export validation rejects invalid sizes, arbitrary formats, and excessive frame counts',()=>{
  for(const patch of [{width:0},{width:1.5},{height:20000},{width:12000,height:12000},{fps:1000},{frames:0},{frames:1441},{format:'../../anything'},{format:['gif'],fps:20},{format:'constructor'},{quality:'-vf'}])assert.throws(()=>validateExport({...base,...patch}));
});
test('transparency is opt-in on the encoder and restricted to GIF',()=>{
  assert.equal(validateExport(base).transparent,false);
  assert.throws(()=>validateExport({...base,transparent:true}));
  const gif={...base,format:'gif',fps:20};
  assert.throws(()=>validateExport({...gif,transparent:'true'}));
  assert.equal(validateExport({...gif,transparent:true}).transparent,true);
});
test('GIF disposal handles split headers and skips identical bytes inside palette and image blocks',async()=>{
  const marker=[0x21,0xf9,4,5,2,0,1,0];
  const bytes=Buffer.from([...Buffer.from('GIF89a'),1,0,1,0,0x81,0,0,
    ...marker,0,1,2,3, ...marker,0x2c,0,0,0,0,1,0,1,0,0,2,8,...marker,0,0x3b]);
  const expected=Buffer.from(bytes);
  expected[28]=9;
  const result=[];
  for await(const chunk of clearGifFrames(Array.from(bytes,b=>Buffer.from([b]))))result.push(chunk);
  assert.deepEqual(Buffer.concat(result),expected);
  await assert.rejects(async()=>{for await(const _ of clearGifFrames([bytes.subarray(0,-1)])){}},/Incomplete GIF/);
});
test('local encoder produces MP4, WebM and looping GIF, preserves frame count, rejects cross-site access, and cleans cancellation',async t=>{
  const server=createServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await server.exports.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const origin=`http://127.0.0.1:${server.address().port}`;
  const capability=await (await fetch(`${origin}/api/encoder`)).json();
  assert.ok(capability.available,capability.error);
  for (const action of ['install','check']) {
    const url = origin+'/api/encoder/'+action;
    assert.equal((await fetch(url,{method:'POST'})).status,403);
    const verified = await fetch(url,{method:'POST',headers:{'X-Export-Token':capability.token}});
    assert.equal((await verified.json()).verified,true);
  }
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
  const gifs=EXPORT_FPS.gif.map(fps=>({format:'gif',fps,quality:fps===10?'standard':'high'}));
  for(const quality of ['high','standard'])gifs.push({format:'gif',fps:20,transparent:true,quality});
  for(const options of [{format:'mp4'},{format:'webm'},...gifs]){
    const config={...base,width:65,height:49,...options};
    const {format,fps}=config,gif=format==='gif';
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
    for(let i=0;i<config.frames;i++){
      // Hold the two-color image, then introduce a color absent from its palette.
      if(gif&&i===3)for(let j=0;j<pixels.length;j+=4)pixels.set([30,220,45,255],j);
      if(config.transparent&&(i===2||i===4||i===5)){
        // Cover, uncover and move the shape after a completely opaque frame.
        for(let j=0;j<pixels.length;j+=4){
          const x=(j/4)%config.width;
          const visible=i===2?x>=32:i===5&&x<20;
          pixels.set(visible?[30,220,45,255]:[0,0,0,0],j);
        }
      }
      assert.equal((await call(`/${id}/frame/${i}`,{method:'POST',body:pixels,headers:{'Content-Type':'application/octet-stream'}})).status,200);
    }
    assert.equal((await call(`/${id}/finish`,{method:'POST'})).status,200);
    let status;
    for(let i=0;i<200;i++){
      status=await (await call(`/${id}`)).json();
      if(['ready','failed'].includes(status.state))break;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert.equal(status.state,'ready',status.error);
    const file=path.join(root,'artifacts',`encoder-check.${format}`);
    const response=await call(`/${id}/file`);
    assert.equal(response.headers.get('content-type'),gif?'image/gif':'video/'+format);
    assert.ok(response.headers.get('content-disposition').endsWith('.'+format+'"'));
    const bytes=Buffer.from(await response.arrayBuffer());
    if(gif){
      assert.equal(bytes.toString('ascii',0,6),'GIF89a');
      assert.ok(bytes.includes(Buffer.from('NETSCAPE2.0\x03\x01\x00\x00\x00','binary')),'loop forever');
    }
    await fs.writeFile(file,bytes);
    const {stdout}=await run(ffprobe,['-v','error','-count_frames','-select_streams','v:0','-show_entries','stream=codec_name,width,height,nb_read_frames,r_frame_rate:format=duration','-of','json',file],{windowsHide:true});
    const probe=JSON.parse(stdout),stream=probe.streams[0];
    assert.equal(stream.codec_name,{mp4:'h264',webm:'vp9',gif:'gif'}[format]);
    assert.equal(stream.width,gif?65:66);assert.equal(stream.height,gif?49:50);assert.equal(Number(stream.nb_read_frames),config.frames);
    assert.equal(stream.r_frame_rate,fps+'/1');assert.ok(Math.abs(Number(probe.format.duration)-config.frames/fps)<.01);
    const decoded=await run(ffmpeg,['-v','error','-i',file,'-fps_mode','passthrough','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{encoding:'buffer',windowsHide:true,maxBuffer:1024*1024});
    const top=(10*stream.width+10)*3,bottom=(38*stream.width+10)*3;
    if(gif){
      const stride=stream.width*stream.height*3;
      assert.equal(decoded.stdout.length,stride*config.frames);
      assert.deepEqual(decoded.stdout.subarray(0,stride),decoded.stdout.subarray(stride,stride*2));
      assert.ok(decoded.stdout[stride*5+top+1]>200,'the last frame uses the new palette');
      if(config.transparent){
        const rgba=await run(ffmpeg,['-v','error','-i',file,'-fps_mode','passthrough','-f','rawvideo','-pix_fmt','rgba','pipe:1'],{encoding:'buffer',windowsHide:true});
        for(let f=0;f<6;f++)for(let x=0;x<config.width;x++){
          const covered=f<2||f===3||(f===2&&x>=32)||(f===5&&x<20);
          const offset=4*(config.width*(f*config.height+6)+x);
          assert.equal(rgba.stdout[offset+3],covered?255:0,`frame ${f} column ${x}`);
        }
      }
    }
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
