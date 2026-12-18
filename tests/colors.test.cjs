'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {buildSort,packProject,unpackProject,METHODS}=require('../engine.js');

// Flat adjacent bands sampled from the two cheeks of the color test artwork.
const hues=[[255,48,52],[255,121,0],[255,204,0],[72,221,0],[7,88,250],[155,25,246]];
const w=96,h=72;
const data=new Uint8ClampedArray(4*w*h);
function band(i){
  return Math.floor(i/w/24)+(i%w>=w/2?3:0);
}
for(let i=0;i<w*h;i++)data.set([...hues[band(i)],255],4*i);
const options={alphaMode:'stop',strength:1,lower:0,upper:1,key:'saturation',length:1,width:1,weight:'saturation'};
const from=(map,i,classic)=>classic?
  Math.round((map[i*4]*256+map[i*4+1])*(h-1)/65535)*w+i%w:
  (map[i*4+2]*256+map[i*4+3])*w+(map[i*4]&63)*256+map[i*4+1];

function changes(algorithm,balanceColors,key='saturation',weight='saturation'){
  const o={...options,algorithm,balanceColors,key,weight};
  const {map}=buildSort(data,w,h,o);
  const moved=new Array(6).fill(0),seen=new Set();
  for(let i=0;i<w*h;i++){
    const s=from(map,i,algorithm==='classic');
    assert.equal(s%w,i%w);
    seen.add(s);
    if(band(i)!==band(s))moved[band(i)]++;
  }
  assert.equal(seen.size,w*h);
  return moved;
}

test('balanced strips move both ordered warm bands and cool bands without changing the defaults',()=>{
  const before=changes('classic',false);
  assert.deepEqual(before.slice(0,3),[0,0,0]);
  assert.ok(before.slice(3).every(n=>n>0));
  for(const method of ['classic','gravity']){
    for(const [key,weight] of [['saturation','saturation'],['brightness','light'],['brightness','dark']]){
      const result=changes(method,true,key,weight);
      assert.ok(result.every(n=>n>0),method+' '+key+' '+weight+' '+result);
      assert.deepEqual(result,changes(method,true,key,weight));
      assert.deepEqual(changes(method,undefined,key,weight),changes(method,false,key,weight));
    }
  }
});

test('the same balanced cutoffs select all six saturated bands and protect grays in all five methods',()=>{
  const pixels=data.slice();
  for(let j=0;j<6*w;j++)pixels.set([128,128,128,255],j*4);
  const o={...options,lower:.4,upper:.6,minSaturation:.85,balanceColors:true};
  for(const algorithm of METHODS){
    const {map}=buildSort(pixels,w,h,{...o,algorithm},pixels);
    const hit=new Array(6).fill(0);
    for(let i=0;i<w*h;i++){
      const active=algorithm==='classic'?map[i*4+2]>0:!!(map[i*4]&128);
      if(i<6*w)assert.equal(active,false,algorithm);
      else if(active)hit[band(i)]++;
    }
    assert.ok(hit.every(n=>n>0),algorithm+' '+hit);
  }
});

test('balance keeps neutral order, exact color targets, opacity gates and width intact',()=>{
  const pixels=data.slice();
  for(let i=0;i<w*h;i++)pixels.set(i%w<8?[20,20,20,255]:i%w>=88?[255,0,255,0]:pixels.subarray(4*i,4*i+4),4*i);
  const opts={...options,width:4,balanceColors:true};
  const {map}=buildSort(pixels,w,h,opts);
  const selected=buildSort(pixels,w,h,{...opts,useColor:true,targetColor:'#ff7900',tolerance:0}).map;
  for(let i=0;i<w*h;i++){
    if(i%w<8||i%w>=88)assert.equal(from(map,i,true),i);
    if(i%w>=88)assert.equal(map[i*4+2],0);
    if(selected[i*4+2])assert.equal(pixels[4*i+1],121);
    if(i%4)assert.equal(from(map,i,true),from(map,i-1,true)+1);
  }
  assert.ok(selected.some((v,i)=>i%4===2&&v));
});

test('older files default to original colors and each variation remembers its balance and region',async()=>{
  const file=new Blob([fs.readFileSync(require.resolve('../examples/Gravity.downstream'))]);
  const {current,variations,sources}=await unpackProject(file);
  for(const edit of [current,...variations])assert.equal(edit.settings.balanceColors,false);
  current.settings.balanceColors=true;
  variations[0].settings.scope='saturated';
  const result=await unpackProject(packProject(current,variations,sources));
  assert.deepEqual(result.current,current);
  assert.deepEqual(result.variations,variations);
  for(const value of ['yes',1,null]){
    current.settings.balanceColors=value;
    assert.throws(()=>packProject(current,variations,sources));
  }
});
