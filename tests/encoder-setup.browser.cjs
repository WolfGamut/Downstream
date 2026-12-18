'use strict';
// Optional Chrome check. Pass a cached release ZIP to test extraction with no internet access.
const { chromium } = require('playwright');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createReadStream } = require('node:fs');
const manifest = require('../tools/ffmpeg-provenance.json');
const root = path.join(__dirname,'..');

test('first run, offline editing, retry and manual verification', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'downstream-ui-'));
  t.after(() => fs.rm(dir,{recursive:true,force:true,maxRetries:3}));
  await fs.mkdir(path.join(dir,'tools'));
  for (const name of ['app.js','engine.js','index.html','style.css','sort-worker.js','server.cjs','encoder-setup.cjs','export-service.cjs','tools/ffmpeg-provenance.json']) {
    await fs.copyFile(path.join(root,name),path.join(dir,name));
  }
  let requests = 0;
  t.mock.method(globalThis,'fetch',async url => {
    assert.equal(url,manifest.download);
    requests++;
    if(requests === 1)return new Response('offline',{status:503});
    return new Response(createReadStream(process.env.DOWNSTREAM_TEST_ZIP));
  });
  const server = require(path.join(dir,'server.cjs')).createServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await server.exports.close();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  });
  const browser = await chromium.launch({channel:'chrome',headless:true});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:1280,height:800}});
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  const origin = 'http://127.0.0.1:'+server.address().port;
  page.on('request',req=>{
    if(/^https?:/.test(req.url()) && new URL(req.url()).origin!==origin)errors.push(req.url());
  });
  await page.goto(origin);
  await page.waitForSelector('#encoderSetup[open]');
  assert.equal(requests,0);
  assert.equal(await page.getAttribute('#setupLink','href'),manifest.download);
  if(process.env.DOWNSTREAM_SCREENSHOTS)await page.screenshot({path:path.join(root,'artifacts','setup-first.png')});
  await page.click('#skipEncoder');
  await page.reload({waitUntil:'networkidle'});
  assert.equal(await page.isVisible('#encoderSetup'),false);
  await page.click('#export');
  await page.click('#setupExport');
  await page.click('#manualSetup summary');
  await page.click('#checkEncoder');
  await page.getByText(/FFmpeg was not found/).waitFor();
  assert.equal(requests,0);
  await page.click('#installEncoder');
  await page.getByText(/HTTP 503/).waitFor();
  assert.equal(requests,1);
  await page.setViewportSize({width:360,height:650});
  assert.ok(await page.locator('#encoderSetup').evaluate(el=>el.scrollWidth<=el.clientWidth));
  if(process.env.DOWNSTREAM_SCREENSHOTS)await page.screenshot({path:path.join(root,'artifacts','setup-manual.png')});
  const folder = path.join(dir,'tools',manifest.directory);
  if(process.env.DOWNSTREAM_TEST_ZIP){
    await page.click('#installEncoder');
    await page.waitForSelector('#startExport:enabled');
    assert.equal(requests,2);
    await fs.rename(folder,path.join(dir,'saved'));
    await page.reload();
    await page.waitForSelector('#encoderSetup[open]');
    await fs.rename(path.join(dir,'saved'),folder);
  }else{
    await fs.mkdir(path.join(folder,'bin'),{recursive:true});
    await fs.copyFile(path.join(root,'tools',manifest.directory,'bin','ffmpeg.exe'),path.join(folder,'bin','ffmpeg.exe'));
  }
  if(!await page.isVisible('#checkEncoder'))await page.click('#manualSetup summary');
  await page.click('#checkEncoder');
  await page.waitForSelector('#encoderSetup',{state:'hidden'});
  await page.reload({waitUntil:'networkidle'});
  assert.equal(await page.isVisible('#encoderSetup'),false);
  await page.click('#export');
  await page.waitForSelector('#startExport:enabled');
  assert.equal(requests,process.env.DOWNSTREAM_TEST_ZIP?2:1);
  assert.deepEqual(errors,[]);
});
