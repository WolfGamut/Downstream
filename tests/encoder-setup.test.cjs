'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createEncoderSetup } = require('../encoder-setup.cjs');
const manifest = require('../tools/ffmpeg-provenance.json');

async function fixture(t, request) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'downstream-encoder-'));
  t.after(() => fs.rm(root, { recursive:true, force:true }));
  const tools = path.join(root, 'tools');
  await fs.mkdir(tools);
  return { tools, encoder:createEncoderSetup(root, { request }) };
}

test('startup and manual checks stay offline and protect an unverified copy', async t => {
  const { encoder } = await fixture(t, () => assert.fail('unexpected download'));
  assert.equal((await encoder.refresh()).missing, true);
  await fs.mkdir(path.dirname(encoder.executable), { recursive:true });
  await fs.writeFile(encoder.executable,'wrong build');
  assert.match((await encoder.refresh(true)).error,/failed verification/);
  assert.equal(await fs.readFile(encoder.executable,'utf8'),'wrong build');
});

test('two install clicks share one verified-host download and reject a corrupt ZIP before extraction', async t => {
  const requests = [];
  const { encoder, tools } = await fixture(t, async (url, options) => {
    requests.push([String(url),options.redirect]);
    return requests.length === 1 ? Response.redirect('https://release-assets.githubusercontent.com/file',302) : new Response('corrupt');
  });
  const first = encoder.refresh(true);
  assert.equal(first,encoder.refresh(true));
  await assert.rejects(first,/ZIP verification failed/);
  assert.deepEqual(requests,[[manifest.download,'manual'],['https://release-assets.githubusercontent.com/file','error']]);
  assert.deepEqual(await fs.readdir(tools),[]);
});

test('unexpected redirects, oversized files and unavailable servers leave setup retryable', async t => {
  const responses = [
    Response.redirect('https://unrelated.example/file',302),
    new Response('large',{headers:{'Content-Length':'999999999'}}),
    new Response('busy',{status:503})
  ];
  const { encoder, tools } = await fixture(t,async () => responses.shift());
  for(const message of [/Unexpected download host/,/expected ZIP/,/HTTP 503/]){
    await assert.rejects(encoder.refresh(true),message);
    assert.equal((await encoder.refresh()).missing,true);
    assert.deepEqual(await fs.readdir(tools),[]);
  }
});
