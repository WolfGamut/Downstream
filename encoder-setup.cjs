'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);
const manifest = require('./tools/ffmpeg-provenance.json');
const { directory, version, download:source, archiveSha256, ffmpegSha256 } = manifest;
const maxBytes = 160 * 1024 * 1024;

async function sha256(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

// The browser can request this single package. It cannot supply a URL, path or hash.
async function download(file, request, signal) {
  let response = await request(source, { redirect:'manual', signal });
  if (response.status === 302) {
    const asset = new URL(response.headers.get('location'));
    await response.body?.cancel();
    if (asset.origin !== 'https://release-assets.githubusercontent.com' || asset.username || asset.password) {
      throw new Error('Unexpected download host. Nothing was installed.');
    }
    response = await request(asset, { redirect:'error', signal });
  }
  if (response.status !== 200 || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw new Error('GitHub did not return the expected ZIP (HTTP ' + response.status + '). Check your firewall and try again later.');
  }
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  await pipeline(response.body, async function* (chunks) {
    for await (const chunk of chunks) {
      bytes += chunk.length;
      if (bytes > maxBytes) throw new Error('Download exceeded the expected size. Nothing was installed.');
      hash.update(chunk);
      yield chunk;
    }
  }, fs.createWriteStream(file, { flags:'wx' }), { signal });
  if (hash.digest('hex') !== archiveSha256) throw new Error('ZIP verification failed. Nothing was installed.');
}

async function extract(archive, staging, signal) {
  const tar = path.join(process.env.SystemRoot, 'System32', 'tar.exe');
  await run(tar, ['-xf', archive, '-C', staging], { windowsHide:true, timeout:120000, signal });
}

function createEncoderSetup(root, { request = fetch } = {}) {
  if (directory !== 'ffmpeg-' + version + '-essentials_build' || !/^[0-9.]+$/.test(version) ||
      source !== 'https://github.com/GyanD/codexffmpeg/releases/download/' + version + '/' + directory + '.zip') {
    throw new Error('Invalid FFmpeg package configuration.');
  }
  const tools = path.join(root, 'tools');
  const destination = path.join(tools, directory);
  const executable = path.join(destination, 'bin', 'ffmpeg.exe');
  let pending;
  const shutdown = new AbortController();
  async function check() {
    try {
      if (await sha256(executable) !== ffmpegSha256) {
        return { available:false, error:'FFmpeg failed verification. Move the existing FFmpeg folder out of tools before installing again.' };
      }
      await fsp.mkdir(path.join(root, '.exports'), { recursive:true });
      return { available:true, version, verified:true };
    } catch (error) {
      if (error.code !== 'ENOENT') return { available:false, error:'Cannot access the local encoder or export folder. Check folder permissions.' };
      if (fs.existsSync(destination)) return { available:false, error:'Incomplete installation. Move the existing FFmpeg folder out of tools and try again.' };
      return { available:false, missing:true, error:'Set up FFmpeg to export animations.' };
    }
  }
  async function install() {
    const current = await check();
    if (!current.missing) return current;
    const staging = await fsp.mkdtemp(path.join(tools, 'ffmpeg-setup-'));
    const archive = path.join(staging, 'package.zip');
    try {
      await download(archive, request, AbortSignal.any([shutdown.signal,AbortSignal.timeout(300000)]));
      await extract(archive, staging, shutdown.signal);
      const folder = path.join(staging, directory);
      if (await sha256(path.join(folder, 'bin', 'ffmpeg.exe')) !== ffmpegSha256 ||
          await sha256(path.join(folder, 'bin', 'ffprobe.exe')) !== manifest.ffprobeSha256) {
        throw new Error('Executable verification failed. Nothing was installed.');
      }
      await fsp.rename(folder, destination);
      return await check();
    } finally {
      await fsp.rm(staging, { recursive:true, force:true, maxRetries:3 });
    }
  }
  function refresh(allowDownload = false) {
    if (!pending) pending = (allowDownload ? install() : check()).finally(() => { pending = null; });
    return pending;
  }
  async function close() {
    shutdown.abort();
    if (pending) await pending.catch(() => {});
  }
  return { executable, refresh, close, details:{ source, directory, version } };
}
module.exports = { createEncoderSetup };
