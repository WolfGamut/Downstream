'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildSort,buildMap}=require('../engine.js');
const w=65,h=85;
const opts={length:1,width:1,lower:0,upper:1,key:'brightness',alphaMode:'through',strength:1,edgeStop:0,seedCount:5};
function band(start,end,color) {
  const pixels=new Uint8Array(w*h*4);
  for(let i=start*w;i<end*w;i++)pixels.set([...color,255],i*4);
  return pixels;
}
const a=band(2,27,[235,160,85]),b=band(46,72,[125,240,90]);
function source(map,i){
  const j=4*i;
  return ((map[j]&63)*256+map[j+1])+w*(map[j+2]*256+map[j+3]);
}

function rows(colors,settings={}){
  const h=colors.length;
  const map=buildMap(new Uint8Array(colors.flat()),1,h,{...opts,...settings});
  return colors.map((_,i)=>Math.round((map[4*i]*256+map[4*i+1])*(h-1)/65535));
}
const white=[255,255,255,255],black=[0,0,0,255],clear=[255,0,255,0];
test('Classic separates clear samples from opaque black and keeps faint edges next to the gap',()=>{
  const strip=[white,black,clear,[255,255,255,127],[128,128,128,255]];
  assert.deepEqual(rows(strip),[2,3,1,4,0]);
  assert.deepEqual(rows(strip,{descending:true}),[0,4,1,3,2]);
  assert.deepEqual(rows(strip,{alphaMode:'stop'}),[1,0,2,4,3]);
  assert.deepEqual(rows([white,clear,white,clear],{key:'saturation'}),[1,3,0,2]);
});

test('Classic keeps filters on the artwork and honors explicit edge stops',()=>{
  const strip=[white,clear,black,white,clear];
  assert.deepEqual(rows(strip,{lower:.2}),[1,0,2,4,3]);
  assert.deepEqual(rows(strip,{useColor:true,targetColor:'#ffffff',tolerance:0}),[1,0,2,4,3]);
  assert.deepEqual(rows(strip,{lower:.2,alphaMode:'stop'}),[0,1,2,3,4]);
  assert.deepEqual(rows(strip,{edgeStop:.1}),[0,1,2,3,4]);
});

const methods=['settle','erode','attract','original','flow'].map(gravityBehavior=>({algorithm:'gravity',gravityBehavior}));
methods.push({algorithm:'crystal'},{algorithm:'reconstruct'});
for(const method of methods){
  test([method.algorithm,method.gravityBehavior,'can move into clear areas without duplicating pixels'].filter(Boolean).join(' '),()=>{
    for(const alphaMode of ['through','stop']){
      const {map}=buildSort(a,w,h,{...opts,...method,alphaMode},b);
      const seen=new Set();
      let filled=0,cleared=0;
      for(let i=0;i<w*h;i++){
        const s=source(map,i);
        assert.ok(s<w*h);
        seen.add(s);
        if(a[4*s+3]&&!a[4*i+3])filled++;
        if(!a[4*s+3]&&a[4*i+3])cleared++;
      }
      assert.equal(seen.size,w*h);
      assert.equal(filled,cleared);
      assert.equal(filled>0,alphaMode==='through');
    }
  });
}

test('opaque images produce identical maps and paths in both transparency modes',()=>{
  const photo=seed=>Uint8Array.from({length:w*h*4},(_,i)=>i%4===3?255:(i*seed+(i>>8))%256);
  const left=photo(59),right=photo(37);
  for(const method of [{algorithm:'classic'},...methods]){
    const run=alphaMode=>buildSort(left,w,h,{...opts,...method,alphaMode},right);
    assert.deepEqual(run('through'),run('stop'),JSON.stringify(method));
  }
});
