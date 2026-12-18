'use strict';
// Optional browser regression check. Uses the normal local server and sample images.
const assert = require('node:assert/strict');
const test = require('node:test');
const { chromium } = require('playwright');
const { createServer } = require('../server.cjs');

test('the inspector preserves edits and opens timeline tools in place', async t => {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(async () => {
    await server.exports.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const byId = id => page.locator('#' + id);
  const click = id => byId(id).click();
  // Count actual links instead of asserting a hardware-dependent time limit.
  // Hold the FX completion signal so the pending state is testable on a warm GPU.
  await page.addInitScript(() => {
    const gl = WebGL2RenderingContext.prototype;
    const { linkProgram, getProgramParameter } = gl;
    window.links = 0;
    gl.linkProgram = function(program) {
      window.links++;
      return linkProgram.call(this, program);
    };
    gl.getProgramParameter = function(program, key) {
      if (window.holdFX && key === this.getExtension('KHR_parallel_shader_compile')?.COMPLETION_STATUS_KHR) return false;
      return getProgramParameter.call(this, program, key);
    };
  });
  await page.goto('http://127.0.0.1:' + server.address().port, { timeout: 60000 });
  assert.equal(await page.evaluate(() => window.links), 1);
  await page.reload({ timeout: 60000 });
  assert.deepEqual(errors, []);
  assert.equal(await byId('status').textContent(), '');
  await click('play');
  await byId('imageMode').selectOption('two');
  assert.ok(await byId('nextCard').isVisible());
  assert.equal(await byId('timingSummary').textContent(), '8 s loop');
  assert.ok(await byId('sorting').evaluate(p => p.scrollHeight === p.clientHeight));
  const stage = await byId('stage').boundingBox();
  await click('sortTab');
  await page.keyboard.press('ArrowRight');
  assert.ok(await byId('pixelFilters').isVisible());
  await click('balanceColors');
  assert.ok(await byId('balanceColors').isChecked());
  await click('showRange');
  assert.equal(await byId('showRange').getAttribute('aria-pressed'),'true');
  await click('showChanges');
  assert.equal(await byId('showRange').getAttribute('aria-pressed'),'false');
  await click('regionTab');
  await byId('scope').selectOption('saturated');
  assert.equal(await byId('showChanges').getAttribute('aria-pressed'),'true');
  assert.equal(await byId('selectionSummary').textContent(),'Saturated colors');
  await click('finishTool');
  await click('balanceColors');
  assert.equal(await byId('showChanges').getAttribute('aria-pressed'),'false');
  await byId('scope').selectOption('paint');
  assert.ok(await byId('canvasTools').isVisible());
  await click('finishTool');
  await click('timingLink');
  await click('inspectNotice');
  assert.ok(await byId('maskTools').isVisible());
  await byId('focusOverlay').click();
  await click('finishTool');
  assert.equal(await byId('selectionSummary').textContent(), 'Painted');
  await click('timingLink');
  assert.deepEqual(await byId('stage').boundingBox(), stage);
  await byId('distortionTiming').selectOption('custom');
  await page.locator('#editCurve summary').click();
  await byId('timing').evaluate(p => { p.scrollTop = 35; });
  await click('selectionTab');
  assert.ok(await byId('regionTools').isVisible());
  assert.ok(await byId('undoStroke').isEnabled());
  await click('timingTab');
  assert.equal(await byId('timing').evaluate(p => p.scrollTop), 35);

  assert.equal(await page.evaluate(() => window.links), 1);
  const parallel = await page.evaluate(() => {
    window.holdFX = !!document.querySelector('#preview').getContext('webgl2').getExtension('KHR_parallel_shader_compile');
    return window.holdFX;
  });
  await click('fxTab');
  assert.equal(await page.evaluate(() => window.links), 2);
  if (parallel) {
    assert.ok(await byId('export').isEnabled());
    await byId('glitchPreset').selectOption('feedback');
    assert.ok(await byId('fxBusy').isVisible());
    for (const id of ['saveFrame','export','renderPreview']) assert.ok(await byId(id).isDisabled());
    await byId('glitchPreset').selectOption('clean');
    assert.ok(await byId('export').isEnabled());
    await byId('glitchPreset').selectOption('feedback');
    await page.evaluate(() => { window.holdFX = false; });
    await byId('fxBusy').waitFor({ state:'hidden', timeout:60000 });
    for (const id of ['saveFrame','export','renderPreview']) assert.ok(await byId(id).isEnabled());
    await byId('glitchPreset').selectOption('clean');
    assert.equal(await page.evaluate(() => window.links), 2);
  }
  await click('eventsTab');
  await click('addEvent');
  await click('sortTab');
  await click('toggleControls');
  await page.locator('.event-block').click();
  assert.ok(await byId('eventStart').isVisible());
  assert.equal(await byId('eventsTab').getAttribute('aria-selected'), 'true');
  await click('sortTab');
  await click('methodPicker');
  assert.equal(await page.locator('#algorithms button:visible').count(), 5);
  await page.locator('[data-method="advection"]').click();
  await byId('sortBusy').waitFor({ state:'hidden' });
  assert.equal(await byId('sortSummary').textContent(), 'Advection');
  assert.ok(await byId('fluidDetail').isVisible());
  assert.ok(await byId('width').isHidden());
  assert.ok(await byId('renderPreview').isVisible());
  const seek = async value => {
    await byId('timeline').evaluate((el,v) => {
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles:true }));
    },value);
    return byId('preview').evaluate(async canvas => {
      const buffer = await (await new Promise(done => canvas.toBlob(done))).arrayBuffer();
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)));
    });
  };
  const peak = await seek(312);
  assert.notDeepEqual(await seek(215),peak);
  assert.deepEqual(await seek(312),peak);
  await click('shuffleFlow');
  await byId('sortBusy').waitFor({ state:'hidden' });
  assert.notDeepEqual(await seek(312),peak);
  await click('undoSort');
  await byId('sortBusy').waitFor({ state:'hidden' });
  assert.deepEqual(await seek(312),peak);
  assert.deepEqual(await seek(0),await seek(1000));
  assert.equal(await byId('preview').evaluate(c => c.getContext('webgl2').getError()),0);
  await click('methodPicker');
  await page.locator('[data-method="gravity"]').click();
  assert.ok(await byId('algorithms').isHidden());
  assert.equal(await byId('sortSummary').textContent(), 'Gravity');
  await page.locator('[data-behavior="attract"]').click();
  await page.keyboard.press('Escape');
  assert.ok(await byId('gravityOverlay').isHidden());
  await page.setViewportSize({ width: 320, height: 670 });
  await page.locator('.event-block').click();
  const editor = await byId('experimental').boundingBox();
  const start = await byId('eventStart').boundingBox();
  assert.ok(start.y >= editor.y && start.y + start.height <= editor.y + editor.height);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
});
