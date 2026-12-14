'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {buildMap} = require('../engine.js');

// Grayscale rows with null for transparent pixels.
function columns(rows, options = {}) {
  const width = rows[0].length, height = rows.length;
  const pixels = Uint8Array.from(rows.flatMap(row => row.flatMap(value =>
    value === null ? [255,255,255,0] : [value,value,value,255])));
  const map = buildMap(pixels, width, height, {width, lower:0, upper:1, length:1, key:'brightness', ...options});
  return rows[0].map((_, x) => {
    const source = [], mask = [];
    for (let y = 0; y < height; y++) {
      const i = (y * width + x) * 4;
      source.push(Math.round(((map[i] << 8) + map[i+1]) * (height - 1) / 65535));
      mask.push(map[i+2]);
      assert.equal(map[i+3], 255);
    }
    return {source, mask};
  });
}

test('a protected strip no longer prevents the rest of a wide band from sorting', () => {
  const [dark, left, right, transparent] = columns([
    [0, 180, 180, null],
    [0,  60, 200, null],
    [0, 100, 100, null],
    [0,  90, 170, null]
  ], {lower:.1});
  assert.deepEqual(dark, {source:[0,1,2,3], mask:[0,0,0,0]});
  assert.deepEqual(transparent, dark);
  // Both columns follow the average of the selected pixels, with stable ties.
  assert.deepEqual(left, {source:[2,1,3,0], mask:[255,255,255,255]});
  assert.deepEqual(right, left);
});

test('overlapping runs have a shared ordering without crossing local boundaries', () => {
  const [a,b,c] = columns([
    [200, 200, 200],
    [150, 150, 150],
    [null,120, 120],
    [ 90, 255,  90],
    [ 60,  60,  60],
    [ 30,  30,  30]
  ], {upper:.9});
  assert.deepEqual(a, {source:[1,0,2,5,4,3], mask:[255,255,0,255,255,255]});
  assert.deepEqual(b, {source:[2,1,0,3,5,4], mask:[255,255,255,0,255,255]});
  assert.deepEqual(c, {source:[5,4,3,2,1,0], mask:[255,255,255,255,255,255]});
});

test('the selection channel includes ordered runs and excludes isolated or leftover pixels', () => {
  const [a,b] = columns([
    [10, 10],
    [20, null],
    [30, 30],
    [40, null],
    [50, 50]
  ], {length:.4});
  assert.deepEqual(a, {source:[0,1,2,3,4], mask:[255,255,255,255,0]});
  assert.deepEqual(b, {source:[0,1,2,3,4], mask:[0,0,0,0,0]});
  assert.deepEqual(columns([[80],[50]], {upper:.1})[0].mask, [0,0]);
});

test('sorting boundaries advance once per chosen band, even below five pixels', () => {
  const rows = Array.from({length:10}, (_, i) => Array(13).fill(200 - i * 10));
  for (const width of [1,2,3,4,5,6]) {
    const bands = columns(rows, {length:.5,width});
    assert.deepEqual(bands[0].source, [4,3,2,1,0,9,8,7,6,5]);
    assert.deepEqual(bands[width].source, [2,1,0,7,6,5,4,3,9,8]);
    for (let x=0;x<bands.length;x++) {
      assert.deepEqual(bands[x],bands[x-x%width]);
    }
  }
});
