const test = require('node:test');
const assert = require('node:assert/strict');
const { timeline, buildMap, glitchEnvelope, EASING_PRESETS, EASING_SAMPLES, cubicEase, buildEasingLut, normalizeCurve } = require('../engine.js');
test('one-image timeline holds, travels, and returns to the original at its endpoint', () => {
  assert.equal(timeline(.5,3,1,false).progress,0);
  assert.equal(timeline(2.5,3,1,false).progress,.5);
  assert.equal(timeline(4,3,1,false).progress,0);
  assert.equal(timeline(4,3,1,false).outgoing,0);
});
test('two-image loop goes A to B then B to A, including hold and endpoint', () => {
  assert.deepEqual(timeline(2.5,3,1,true),{outgoing:0,incoming:1,progress:.5,holding:false,total:8});
  assert.deepEqual(timeline(4.5,3,1,true),{outgoing:1,incoming:0,progress:0,holding:true,total:8});
  assert.equal(timeline(6.5,3,1,true).progress,.5);
  assert.equal(timeline(8,3,1,true).outgoing,0);
});
test('zero hold still starts at original and handles repeated and negative time', () => {
  assert.equal(timeline(0,2,0,false).progress,0);
  assert.equal(timeline(5,2,0,false).progress,.5);
  assert.equal(timeline(-1,2,0,false).progress,.5);
});
function indices(map,height){return Array.from({length:height},(_,y)=>Math.round(((map[y*4]<<8)+map[y*4+1])/65535*(height-1)));}
test('sort maps preserve every source pixel and sort eligible rows by luminance', () => {
  const data=new Uint8Array([200,200,200,255,50,50,50,255,150,150,150,255,100,100,100,255]);
  const map=buildMap(data,1,4,{lower:0,upper:1,length:1,key:'brightness'});
  assert.deepEqual(indices(map,4),[1,3,2,0]);
  assert.deepEqual([...indices(map,4)].sort(),[0,1,2,3]);
});
test('thresholds exclude border pixels and stop segments crossing them', () => {
  const data=new Uint8Array([0,0,0,255,200,200,200,255,100,100,100,255,255,255,255,255]);
  const map=buildMap(data,1,4,{lower:.1,upper:.9,length:1,key:'brightness'});
  assert.deepEqual(indices(map,4),[0,2,1,3]);
});
test('transparent pixels stay put and are not sorted across', () => {
  const data=new Uint8Array([200,200,200,255,0,0,0,0,100,100,100,255]);
  const map=buildMap(data,1,3,{lower:0,upper:1,length:1,key:'brightness'});
  assert.deepEqual(indices(map,3),[0,1,2]);
});
function columnIndices(map,width,height,column){return Array.from({length:height},(_,y)=>{const i=(y*width+column)*4;return Math.round(((map[i]<<8)+map[i+1])/65535*(height-1));});}
function grayImage(rows){return new Uint8Array(rows.flatMap(row=>row.flatMap(value=>[value,value,value,255])));}
const allPixels={lower:0,upper:1,length:1,key:'brightness'};
test('wide bands share a row order while preserving the pixels of each column',()=>{
  const data=grayImage([[220,80],[20,200],[100,180],[160,60]]);
  const narrow=buildMap(data,2,4,{...allPixels,width:1});
  const wide=buildMap(data,2,4,{...allPixels,width:2});
  assert.notDeepEqual(columnIndices(narrow,2,4,0),columnIndices(narrow,2,4,1));
  assert.deepEqual(columnIndices(wide,2,4,0),columnIndices(wide,2,4,1));
  assert.deepEqual(columnIndices(wide,2,4,0),[1,3,2,0]);
  for(let x=0;x<2;x++)assert.deepEqual(columnIndices(wide,2,4,x).sort((a,b)=>a-b),[0,1,2,3]);
});
test('a partial band at the right edge has valid complete mappings',()=>{
  const data=grayImage([[200,150,220],[80,70,20],[120,100,160],[10,20,100]]);
  const map=buildMap(data,3,4,{...allPixels,width:2});
  // This is band 1, so the first run spans three rows even with a partial band.
  const right=columnIndices(map,3,4,2);
  assert.deepEqual(right,[1,2,0,3]);
  assert.deepEqual([...right].sort((a,b)=>a-b),[0,1,2,3]);
  assert.deepEqual(columnIndices(map,3,4,0),columnIndices(map,3,4,1));
});
test('a threshold protects only its own column in a wide band',()=>{
  const data=grayImage([[180,160],[0,120],[150,140],[100,80]]);
  const map=buildMap(data,2,4,{...allPixels,width:2,lower:.1});
  assert.deepEqual(columnIndices(map,2,4,0),[0,1,3,2]);
  assert.deepEqual(columnIndices(map,2,4,1),[3,1,2,0]);
});
test('glitch envelope is zero for clean holds and loop endpoints at any seed or rhythm',()=>{
  for(const seed of [1,42,9999])for(const bursts of [false,true]){
    for(const p of [0,1])assert.equal(glitchEnvelope(p,1,bursts,seed),0);
    assert.equal(glitchEnvelope(.5,0,bursts,seed),0);
    for(let p=0;p<=1;p+=.01){const amount=glitchEnvelope(p,.8,bursts,seed);assert.ok(amount>=0&&amount<=.8);}
  }
});
test('burst timing is repeatable when scrubbing backward and varies with the seed',()=>{
  const phases=Array.from({length:24},(_,i)=>(i+.5)/24);
  const forward=phases.map(p=>glitchEnvelope(p,.8,true,42));
  const backward=[...phases].reverse().map(p=>glitchEnvelope(p,.8,true,42)).reverse();
  assert.deepEqual(forward,backward);
  assert.notDeepEqual(forward,phases.map(p=>glitchEnvelope(p,.8,true,43)));
});

test('Bezier time inversion matches known linear and smooth motion',()=>{
  for(let i=0;i<=100;i++){
    const t=i/100;
    assert.ok(Math.abs(cubicEase(t,EASING_PRESETS.linear)-t)<1e-7);
    assert.ok(Math.abs(cubicEase(t,EASING_PRESETS.smooth)-t*t*(3-2*t))<1e-7);
  }
});

test('all presets and extreme handles preserve endpoints and forward travel',()=>{
  const curves=[...Object.values(EASING_PRESETS),[1,0,0,1],[0,1,1,0],[1,1,0,0],[0,0,0,0],[1,1,1,1]];
  for(const curve of curves){
    assert.equal(cubicEase(0,curve),0);
    assert.equal(cubicEase(1,curve),1);
    let previous=0;
    for(let i=0;i<=1000;i++){
      const position=cubicEase(i/1000,curve);
      assert.ok(position>=previous&&position<=1,`${curve} reverses at ${i/1000}`);
      previous=position;
    }
  }
});

test('surge accelerates through the middle while middle slowdown does the opposite',()=>{
  const speed=(t,curve)=>(cubicEase(t+.001,curve)-cubicEase(t-.001,curve))/.002;
  assert.ok(speed(.5,EASING_PRESETS.surge)>5);
  assert.ok(speed(.5,EASING_PRESETS.surge)>speed(.35,EASING_PRESETS.surge)*3);
  assert.ok(speed(.5,EASING_PRESETS.dip)<speed(.15,EASING_PRESETS.dip));
});

test('GPU lookup preserves endpoints and closely tracks the editable curve',()=>{
  for(const curve of Object.values(EASING_PRESETS)){
    const data=buildEasingLut(curve);
    const value=i=>((data[i*4]<<8)+data[i*4+1])/65535;
    assert.equal(data.length,EASING_SAMPLES*4);
    assert.equal(value(0),0);assert.equal(value(EASING_SAMPLES-1),1);
    for(let i=1;i<EASING_SAMPLES;i++)assert.ok(value(i)>=value(i-1));
    for(let i=0;i<1000;i++){
      const t=(i+.37)/1000,at=t*(EASING_SAMPLES-1),left=Math.floor(at),fraction=at-left;
      const sampled=value(left)*(1-fraction)+value(left+1)*fraction;
      assert.ok(Math.abs(sampled-cubicEase(t,curve))<.0001,`lookup error at ${t} for ${curve}`);
    }
  }
});

test('invalid curve coordinates are bounded or restored to sensible defaults',()=>{
  assert.deepEqual(normalizeCurve([-2,Infinity,3,NaN]),[0,0,1,1]);
  assert.deepEqual(normalizeCurve(null),EASING_PRESETS.surge);
});
