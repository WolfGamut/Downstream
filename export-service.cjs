'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { cpus } = require('node:os');
const { EXPORT_FPS } = require('./engine.js');
const { createEncoderSetup } = require('./encoder-setup.cjs');
const mediaTypes = {mp4:'video/mp4', webm:'video/webm', gif:'image/gif'};

function fail(message, status = 400) { return Object.assign(new Error(message), { status }); }
function validateExport(value) {
  if(!value||typeof value!=='object'||Array.isArray(value))throw fail('Invalid export settings.');
  const { width, height, fps, frames, format, quality, transparent=false } = value;
  if(typeof transparent!=='boolean'||(transparent&&format!=='gif'))throw fail('Transparency is only available for GIF.');
  if (![width,height,frames].every(Number.isInteger) || width < 2 || height < 2 || width > 16384 || height > 16384 || width*height > 100000000)
    throw fail('Choose a frame size between 2 and 16,384 pixels per side, under 100 megapixels.');
  if (typeof format!=='string' || !Object.hasOwn(mediaTypes,format) || !['high','standard'].includes(quality)) throw fail('Unsupported export format or quality.');
  const rates=EXPORT_FPS[format==='gif'?'gif':'video'];
  if (!rates.includes(fps) || frames < 1 || frames > fps*60) throw fail('Choose a supported frame rate and a loop of at most 60 seconds.');
  return { width, height, fps, frames, format, quality, transparent };
}
function encoderArgs(config, file) {
  const { width,height,fps,frames,format,quality } = config;
  // WebGL readPixels gives bottom-up RGBA for every format.
  const args = ['-hide_banner','-loglevel','error','-nostdin','-y','-f','rawvideo','-pixel_format','rgba',
    '-video_size',`${width}x${height}`,'-framerate',String(fps),'-i','pipe:0','-an',
    '-filter_threads','2'];
  if (format === 'gif') {
    // A palette per frame keeps the pipe streaming even for long loops and
    // adapts to both photos. Ordered dithering stays fixed in screen space.
    const colors=quality==='high'?256:128;
    const dither=quality==='high'?'bayer:bayer_scale=3':'none';
    const filter='vflip,split[frames][colors];'+
      `[colors]palettegen=stats_mode=single:max_colors=${colors}[palette];`+
      `[frames][palette]paletteuse=new=1:dither=${dither}`;
    args.push('-vf',filter,'-c:v','gif','-loop','0','-final_delay',String(100/fps));
    // Each transparent frame needs a fresh canvas and a complete local palette.
    if(config.transparent)args.push('-gifflags','0','-global_palette','0');
  } else {
    // Pad odd sides for YUV 4:2:0 without stretching the photo.
    args.push('-vf','vflip,pad=ceil(iw/2)*2:ceil(ih/2)*2:0:0','-pix_fmt','yuv420p',
      '-threads',String(Math.max(1,Math.min(8,cpus().length))));
    if (format === 'mp4') args.push('-c:v','libx264','-preset','fast','-crf',quality==='high'?'18':'22','-movflags','+faststart');
    else args.push('-c:v','libvpx-vp9','-deadline','good','-cpu-used','4','-row-mt','1','-crf',quality==='high'?'26':'32','-b:v','0');
  }
  return [...args,'-frames:v',String(frames),'-progress','pipe:3','-f',format,file];
}
// FFmpeg leaves fully opaque frames in place. If the next frame has holes,
// those holes would show the previous image. Set GIF disposal to "restore to
// background" (2) on every full frame, preserving its transparency flag.
// Walk block lengths so compressed pixels and palette bytes are never edited.
async function* clearGifFrames(chunks) {
  let state='screen',skip=10;
  const paletteSize=flags=>flags&128?3*(2<<(flags&7)):0;
  for await(const chunk of chunks){
    let i=0;
    while(i<chunk.length){
      if(skip){
        const count=Math.min(skip,chunk.length-i);
        i+=count;skip-=count;continue;
      }
      const byte=chunk[i++];
      switch(state){
        case 'screen':skip=2+paletteSize(byte);state='block';break;
        case 'block':
          if(byte===0x21)state='extension';
          else if(byte===0x2c){skip=8;state='image';}
          else if(byte===0x3b)state='end';
          else throw new Error('Invalid GIF block.');
          break;
        case 'extension':
          if(byte===0xf9){skip=1;state='control';}
          else state='size';
          break;
        case 'control':
          chunk[i-1]=(byte&~0x1c)|8;
          skip=4;state='block';break;
        case 'image':skip=paletteSize(byte)+1;state='size';break;
        case 'size':if(byte)skip=byte;else state='block';break;
        case 'end':throw new Error('Unexpected bytes after GIF trailer.');
      }
    }
    yield chunk;
  }
  if(state!=='end')throw new Error('Incomplete GIF.');
}
async function readBody(req, limit, exact = false) {
  const announced = Number(req.headers['content-length']);
  if (announced > limit || (exact && announced !== limit)) throw fail('Unexpected request size.',413);
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw fail('Request is too large.',413);
    chunks.push(chunk);
  }
  if (exact && size !== limit) throw fail('Incomplete video frame.');
  return Buffer.concat(chunks,size);
}
function json(res, status, data) {
  res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(data));
}
function createExportService(root) {
  const token = crypto.randomBytes(32).toString('hex'), jobs = new Map();
  const outputDirectory = path.join(root,'.exports');
  const encoder = createEncoderSetup(root);
  const { executable } = encoder;
  let creating = false;
  function status(job) { return { id:job.id, state:job.state, received:job.received, encoded:job.encoded, frames:job.config.frames, error:job.error || null }; }
  async function remove(job) {
    if (!jobs.has(job.id)) return;
    job.state = 'cancelled';
    if (job.process.exitCode === null && job.process.signalCode === null) job.process.kill();
    await job.done;
    await fsp.rm(job.file,{force:true});
    jobs.delete(job.id);
  }
  const reaper = setInterval(()=>{for(const job of jobs.values())if(Date.now()-job.touched>15*60*1000)remove(job).catch(()=>{});},60000);
  reaper.unref();
  async function handle(req,res,url) {
    if (url.pathname === '/api/encoder' && req.method === 'GET') {
      json(res,200,{...encoder.details,...await encoder.refresh(),token});return;
    }
    if (req.headers['x-export-token'] !== token) throw fail('Export session is not authorized. Reload this page.',403);
    if (req.method === 'POST' && ['/api/encoder/install','/api/encoder/check'].includes(url.pathname)) {
      try {
        const availability = await encoder.refresh(url.pathname === '/api/encoder/install');
        json(res,200,{...encoder.details,...availability,token});return;
      } catch(error) {
        const message = error.name === 'TimeoutError' || error.name === 'AbortError' || error.message === 'fetch failed'
          ? 'Download failed. Check your firewall and internet connection, then try again.'
          : error.code ? 'Could not install FFmpeg. Check disk space and folder permissions, or use manual setup.' : error.message;
        throw fail(message,503);
      }
    }
    if (url.pathname === '/api/exports' && req.method === 'POST') {
      if (creating || [...jobs.values()].some(job=>['receiving','encoding'].includes(job.state))) throw fail('An export is already running. Cancel it or wait for it to finish.',409);
      creating=true;
      try {
      let value; try {value=JSON.parse((await readBody(req,4096)).toString());} catch(error) {throw error.status?error:fail('Invalid export settings.');}
      const config = validateExport(value), id = crypto.randomBytes(16).toString('hex');
      const file = path.join(outputDirectory,`${id}.${config.format}`);
      const availability = await encoder.refresh();
      if (!availability.available) throw fail(availability.error,503);
      const child = spawn(executable,encoderArgs(config,file),{windowsHide:true,shell:false,stdio:['pipe','ignore','pipe','pipe']});
      const job = {id,file,config,process:child,state:'receiving',received:0,encoded:0,touched:Date.now(),busy:false,error:null,stderr:''};
      jobs.set(id,job);
      child.stderr.on('data',data=>{job.stderr=(job.stderr+data.toString()).slice(-5000);});
      let progress = '';
      child.stdio[3].on('data',data=>{
        progress+=data.toString();const lines=progress.split(/\r?\n/);progress=lines.pop();
        for(const line of lines)if(line.startsWith('frame='))job.encoded=Number(line.slice(6))||0;
      });
      child.stdin.on('error',error=>{job.error=job.stderr.trim()||`Encoder input failed: ${error.message}`;});
      job.done = new Promise(resolve=>{
        child.on('error',error=>{job.error=`Could not launch FFmpeg: ${error.message}`;job.state='failed';});
        child.on('close',code=>{
          if(job.state!=='cancelled'){
            job.state=code===0&&job.received===config.frames?'ready':'failed';
            if(job.state==='failed')job.error=job.stderr.trim()||job.error||'Encoding ended before every frame arrived.';
          }
          resolve();
        });
      });
      json(res,201,status(job));return;
      } finally {creating=false;}
    }
    const match = /^\/api\/exports\/([a-f0-9]{32})(?:\/(frame\/(\d+)|finish|file))?$/.exec(url.pathname);
    const job = match && jobs.get(match[1]);
    if (!job) throw fail('Export session not found.',404);
    job.touched = Date.now();
    if (!match[2] && req.method === 'DELETE') {await remove(job);json(res,200,{cancelled:true});return;}
    if (!match[2] && req.method === 'GET') {json(res,200,status(job));return;}
    if (match[3]!==undefined && req.method === 'POST') {
      if(job.state!=='receiving'||job.busy||Number(match[3])!==job.received||job.received>=job.config.frames)throw fail(job.error||'Video frames must arrive once and in order.',409);
      job.busy = true;
      try {
        const frame=await readBody(req,job.config.width*job.config.height*4,true);
        await new Promise((resolve,reject)=>job.process.stdin.write(frame,error=>error?reject(error):resolve()));
        job.received++;job.touched=Date.now();
        json(res,200,status(job));
      } catch(error) {job.error=job.stderr.trim()||error.message;await remove(job);throw fail(job.error,400);}
      finally {job.busy=false;}
      return;
    }
    if (match[2]==='finish' && req.method === 'POST') {
      if(['ready','encoding'].includes(job.state)){json(res,200,status(job));return;}
      if(job.state!=='receiving'||job.busy||job.received!==job.config.frames)throw fail(job.error||'Wait for all frames before finishing.',409);
      job.state='encoding';job.process.stdin.end();json(res,200,status(job));return;
    }
    if (match[2]==='file' && req.method === 'GET') {
      if(job.state!=='ready')throw fail(job.error||'The export is still encoding.',409);
      const stat=await fsp.stat(job.file);
      res.writeHead(200,{'Content-Type':mediaTypes[job.config.format],'Content-Length':stat.size,'Cache-Control':'no-store','Content-Disposition':`attachment; filename="downstream-loop.${job.config.format}"`});
      const file=fs.createReadStream(job.file);
      if(job.config.transparent)await pipeline(file,clearGifFrames,res);
      else await pipeline(file,res);
      return;
    }
    throw fail('Unsupported export request.',405);
  }
  return {handle,async close(){clearInterval(reaper);await Promise.all([encoder.close(), ...[...jobs.values()].map(remove)]);}};
}
module.exports = {createExportService,validateExport,encoderArgs,clearGifFrames,json};
