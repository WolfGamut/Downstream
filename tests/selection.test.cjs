'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {buildMap, distortionWindow, distortionAt} = require('../engine.js');
const pixels = rows => Uint8ClampedArray.from(rows.flatMap(c =>
  Array.isArray(c) ? [...c,255] : c===null ? [0,0,0,0] : [c,c,c,255]));
const sort = (rows,options={},guide) => {
  const map=buildMap(pixels(rows),1,rows.length,{key:'brightness',lower:0,upper:1,length:1,...options},
    guide&&pixels(guide));
  const order=rows.map((_,i)=>Math.round((map[4*i]*256+map[4*i+1])*(rows.length-1)/65535));
  const mask=rows.map((_,i)=>!!map[4*i+2]);
  return {order,mask};
};

test('edge stops split runs before sorting without losing boundary pixels',()=>{
  const rows=[220,200,40,20];
  assert.deepEqual(sort(rows).order,[3,2,1,0]);
  assert.deepEqual(sort(rows,{edgeStop:.5}),{order:[1,0,3,2],mask:Array(4).fill(true)});
  const guide=[240,240,240,0];
  assert.deepEqual(sort(rows,{edgeStop:.5},guide).order,[2,1,0,3]);
  assert.deepEqual(sort(rows,{edgeStop:0},guide),sort(rows));
  const chromatic=[[255,0,0],[255,0,0],[0,76,0],[0,76,0]];
  assert.deepEqual(sort(rows,{edgeStop:.5},chromatic).order,[1,0,3,2]);
});
test('wide bands stop independently at a local edge',()=>{
  const map=buildMap(pixels([230,200,220,190,40,180,20,170]),2,4,
    {width:2,lower:0,upper:1,key:'brightness',length:1,edgeStop:.5});
  const columns=[0,1].map(x=>Array.from({length:4},(_,y)=>{
    const i=(y*2+x)*4;
    return Math.round((map[i]*256+map[i+1])*3/65535);
  }));
  assert.deepEqual(columns,[[1,0,3,2],[3,2,1,0]]);
});
test('target color intersects saturation, brightness and transparency filters',()=>{
  const rows=[[255,0,0],[240,20,0],[70,70,70],[0,255,0],null,[255,0,0],[255,0,0]];
  const opt={useColor:true,targetColor:'#ff0000',tolerance:.1};
  assert.deepEqual(sort(rows,opt).mask,[true,true,false,false,false,true,true]);
  assert.deepEqual(sort(rows,{...opt,tolerance:0}).mask,[false,false,false,false,false,true,true]);
  assert.deepEqual(sort(rows,{...opt,tolerance:1,minSaturation:.1}).mask,[true,true,false,false,false,true,true]);
  assert.deepEqual(sort(rows,{...opt,upper:.19}).mask,Array(rows.length).fill(false));
  assert.deepEqual(sort(rows,{...opt,tolerance:1}),sort(rows));
});
test('descending keeps stable ties for all keys, mirror is a permutation',()=>{
  for(const [key,rows] of [['brightness',[20,20,180]],['hue',[[40,0,0],[100,0,0],[0,0,255]]],
    ['saturation',[[50,50,50],[100,100,100],[0,0,160]]]]){
    assert.deepEqual(sort(rows,{key,descending:true}).order,[2,0,1]);
  }
  assert.deepEqual(sort([20,40,60,80,100],{mirror:true}).order,[0,2,4,3,1]);
  assert.deepEqual(sort([20,40,60,null,100,120],{mirror:true,descending:true}).order,[2,0,1,3,5,4]);
});
test('gaps retain identity and exclude exactly the requested number of columns',()=>{
  const pixels=new Uint8Array(9*4*4).fill(255);
  const map=buildMap(pixels,9,4,{width:2,gap:2,lower:0,upper:1,length:1,key:'brightness'});
  const active=Array.from({length:9},(_,x)=>!!map[x*4+2]);
  assert.deepEqual(active,[true,true,false,false,true,true,false,false,true]);
  for(let y=0;y<4;y++)for(const x of [2,3,6,7]){
    const i=(y*9+x)*4;
    assert.equal(map[i]*256+map[i+1],y*21845);
    assert.equal(map[i+3],255);
  }
});
test('progressive and length variation are deterministic, and full growth respects manual settings',()=>{
  const rows=Array.from({length:512},(_,y)=>250-Math.floor(y/3));
  const manual={length:.42,upper:.9,lower:.3,edgeStop:.3,variation:.8,sortSeed:123};
  const run=strength=>sort(rows,{...manual,progressive:true,strength});
  assert.equal(run(0).mask.filter(Boolean).length,0);
  const half=run(.5);
  assert.ok(half.mask.some(Boolean));
  assert.ok(half.mask.filter(Boolean).length<run(1).mask.filter(Boolean).length);
  assert.deepEqual(run(1),sort(rows,manual));
  assert.notDeepEqual(run(1),sort(rows,{...manual,sortSeed:124}));
  assert.deepEqual(half,run(.5));
  assert.deepEqual(half.order.slice().sort((a,b)=>a-b),rows.map((_,i)=>i));
});
test('distortion reaches the chosen peak, lingers for the requested time and returns cleanly',()=>{
  for(const peak of [.05,.25,.5,.95])for(const linger of [0,.2,.9]){
    const w=distortionWindow(peak,linger);
    assert.ok(w.start>0&&w.end<1);
    assert.ok(Math.abs(w.end-w.start-linger)<1e-8);
    assert.equal(distortionAt(peak,w),1);
    assert.equal(distortionAt(0,w),0);
    assert.equal(distortionAt(1,w),0);
    assert.equal(distortionAt(w.start/2,w),.5);
    assert.ok(Math.abs(distortionAt((1+w.end)/2,w)-.5)<1e-8);
  }
});
