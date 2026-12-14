'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {buildSort, buildMap, packProject, unpackProject} = require('../engine.js');

const defaults = {lower:0,upper:1,length:1,width:1,key:'brightness',contour:1};
function image(w,h,value){
  const pixels=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const v=value(x,y);
    pixels.set([v,v,v,v===null?0:255],(y*w+x)*4);
  }
  return pixels;
}
const column=(paths,index)=>((paths[index*4]&127)<<8)|paths[index*4+1];
const lane=(paths,index)=>(paths[index*4+2]<<8)|paths[index*4+3];
const row=(map,index,h)=>Math.round(((map[index*4]<<8)|map[index*4+1])*(h-1)/65535);

test('0% bypasses paths, and flat images have the original vertical order',()=>{
  const w=107,h=83;
  const pixels=image(w,h,(_,y)=>200-y);
  const expected=buildMap(pixels,w,h,defaults);
  assert.deepEqual(buildSort(pixels,w,h,{...defaults,contour:0}),{map:expected,paths:null});
  const {map,paths}=buildSort(pixels,w,h,defaults);
  assert.deepEqual(map,expected);
  for(let i=0;i<w*h;i++)assert.equal(column(paths,i),i%w);
});

test('a diagonal brightness field bends downward paths in either direction',()=>{
  const w=112,h=53;
  for(const sign of [-1,1]){
    const pixels=image(w,h,(x,y)=>130+2*(x-56)-sign*(y-26));
    const drift=contour=>column(buildSort(pixels,w,h,{...defaults,contour}).paths,40*w+56)-56;
    const full=drift(1),half=drift(.5);
    assert.ok(sign*full>=16&&sign*full<=22);
    assert.ok(Math.abs(half*2-full)<=3);
  }
});

test('the complete sort is one-to-one, including restarts, wide groups and transparent holes',()=>{
  const w=331,h=121;
  const pixels=image(w,h,(x,y)=>x===120||y===57?null:128+110*Math.cos(.14*x+Math.sin(y/8)));
  const guide=image(w,h,(_,y)=>y<84?20:250);
  for(const width of [1,7,24]){
    const options={...defaults,width,edgeStop:.6,mirror:true,lower:.12,upper:.9,minLength:.15,length:.42};
    const {map,paths}=buildSort(pixels,w,h,options,guide);
    const seen=new Uint8Array(w*h);
    let resets=0,turns=0;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const dst=y*w+x,l=lane(paths,dst),index=y*w+l;
      assert.equal(column(paths,index),x);
      const sy=row(map,index,h);
      const sx=column(paths,sy*w+l);
      const source=sy*w+sx;
      assert.equal(seen[source]++,0);
      const v=pixels[dst*4];
      if(!pixels[dst*4+3]||v<.12*255||v>.9*255)assert.equal(source,dst);
      if(y<84)assert.ok(sy<84);
      else assert.ok(sy>=84);
      if(y<57)assert.ok(sy<57);
      if(y>57)assert.ok(sy>57);
      if(paths[index*4]&128)resets++;
      if(x!==sx)turns++;
      for(let t=Math.min(y,sy)+1;t<=Math.max(y,sy);t++){
        assert.equal(paths[(t*w+l)*4]&128,0);
        assert.ok(Math.abs(column(paths,t*w+l)-column(paths,(t-1)*w+l))<=1);
      }
    }
    assert.ok(resets>0&&turns>0);
    assert.ok(seen.every(n=>n===1));
  }
});

test('the streak range is bounded and coherent without skipped columns',()=>{
  const w=720,h=200;
  const pixels=image(w,h,(_,y)=>250-y);
  const options={...defaults,minLength:.12,length:.46,sortSeed:11};
  const {map}=buildSort(pixels,w,h,options);
  const lengths=Array.from({length:w},(_,i)=>row(map,i,h)+1);
  assert.ok(lengths.every(n=>n>=24&&n<=92));
  assert.ok(Math.max(...lengths)-Math.min(...lengths)>32);
  for(let i=1;i<w;i++)assert.ok(Math.abs(lengths[i]-lengths[i-1])<5);
  assert.deepEqual(map,buildSort(pixels,w,h,options).map);
  assert.notDeepEqual(map,buildSort(pixels,w,h,{...options,sortSeed:12}).map);
});

test('old projects default to straight paths and retain spacing, new ones round-trip',async()=>{
  const load=name=>unpackProject(new Blob([fs.readFileSync(path.join(__dirname,'../examples',name+'.downstream'))]));
  const old=await load('Incoming edges');
  assert.equal(old.current.settings.contour,0);
  assert.equal(old.current.settings.minLength,0);
  assert.equal(old.current.settings.variation,.33);
  const {current,variations,sources}=await load('Contours');
  assert.ok(current.settings.contour>0);
  assert.ok(variations.some(v=>v.settings.minLength>0));
  const saved=await unpackProject(packProject(current,variations,sources));
  assert.deepEqual(saved.variations,variations);
  for(const change of [{minLength:.99},{minLength:-.1},{contour:2},{contour:'on'}]){
    assert.throws(()=>packProject({...current,settings:{...current.settings,...change}},variations,sources));
  }
});
