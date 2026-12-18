'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {buildSort,fluidTime,fluidGrid,fluidThumbnail,METHOD_DEFAULTS,EASING_PRESETS,packProject,unpackProject}=require('../engine.js');

const settings={...METHOD_DEFAULTS,algorithm:'advection',strength:.85,alphaMode:'through',
  distortionTiming:'linked',curve:EASING_PRESETS.smooth,peakAt:.5,linger:0};
const w=105,h=81;
function fixture(width,height,solid=false){
  const p=new Uint8Array(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const a=solid?255:Math.min(255,Math.max(0,Math.round((.3-Math.hypot(x/width-.5,y/height-.5))*4000)));
    p.set([x*5,y*3,(x+y)*5,a],4*(y*width+x));
  }
  return p;
}
const photo=fixture(w,h);
const flow=(overrides={},image=photo)=>buildSort(image,w,h,{...settings,...overrides});
test('the currents depend on the photo, detail, turbulence, viscosity and seed',()=>{
  const first=flow();
  assert.deepEqual(first,flow());
  for(const change of [{turbulence:0},{fluidViscosity:.98},{fluidDetail:.1},{fluidSeed:2334}]){
    assert.notDeepEqual(first.paths,flow(change).paths);
  }
  const swapped=photo.slice();
  for(let i=0;i<photo.length;i+=4){
    swapped[i]=photo[i+2];swapped[i+2]=photo[i];
  }
  assert.notDeepEqual(first.paths,flow({},swapped).paths);
  const clean=photo.slice();
  for(let i=0;i<photo.length;i+=4)if(!clean[i+3])clean.fill(0,i,i+3);
  assert.deepEqual(first,flow({},clean));
});

test('filters protect visible artwork and edge mode pins all coverage during transport',()=>{
  const {map,paths}=flow();
  const open=fluidThumbnail(photo,w,h,map,paths,.85);
  const stopped=flow({alphaMode:'stop'});
  const locked=fluidThumbnail(photo,w,h,stopped.map,stopped.paths,.85);
  const filtered=flow({useColor:true,targetColor:'#ffffff',tolerance:0});
  assert.deepEqual(fluidThumbnail(photo,w,h,map,paths,0),new Uint8ClampedArray(photo));
  let spread=0,changed=0;
  for(let i=0;i<photo.length;i+=4){
    assert.equal(map[i],255);
    assert.equal(stopped.map[i],photo[i+3]?255:0);
    assert.equal(filtered.map[i],photo[i+3]?0:255);
    assert.equal(locked[i+3],photo[i+3]);
    if(!photo[i+3]&&open[i+3])spread++;
    if(locked[i]!==photo[i])changed++;
  }
  assert.ok(spread>100&&changed>100);
  const solid=fixture(w,h,true);
  assert.deepEqual(flow({},solid),flow({alphaMode:'stop'},solid));
});

test('advection returns to clean ends and keeps evolving at equal distortion',()=>{
  for(const distortionTiming of ['linked','custom']){
    const at=t=>fluidTime(t,{...settings,distortionTiming,linger:.4});
    assert.equal(at(0).distance,0);
    assert.equal(at(1).distance,0);
    assert.equal(at(0).exchange,0);
    assert.equal(at(1).exchange,1);
    assert.ok(at(.5).distance>.2);
    assert.ok(Math.abs(at(.34).distance-at(.66).distance)<1e-6);
    assert.ok(at(.34).clock<at(.66).clock);
    if(distortionTiming==='custom')assert.equal(at(.34).distance,at(.5).distance);
    let previous=0;
    for(let frame=0;frame<=100;frame++){
      const {exchange}=at(frame/100);
      assert.ok(exchange>=previous);
      previous=exchange;
    }
  }
  assert.equal(fluidTime(.5,{...settings,strength:0}).distance,0);
});

test('velocity textures stay bounded with full-size per-pixel masks at extreme aspect ratios',()=>{
  for(const [x,y] of [[320,190],[2,4000],[2049,3],[1057,743],[2,2]]){
    const [u,v]=fluidGrid(x,y);
    const {map,paths}=buildSort(fixture(x,y,true),x,y,settings);
    assert.ok(u>0&&v>0&&Math.max(u,v)<=320);
    assert.equal(map.length,4*x*y);
    assert.equal(paths.length,4*u*v);
    assert.ok(!paths.includes(0));
  }
});

test('the example preserves four variations and older projects acquire valid defaults',async()=>{
  const example=name=>unpackProject(new Blob([fs.readFileSync(path.join(__dirname,'../examples',name+'.downstream'))]));
  const old=await example('Gravity');
  assert.equal(old.current.settings.fluidDetail,METHOD_DEFAULTS.fluidDetail);
  const {current,variations,sources}=await example('Advection');
  assert.equal(current.settings.algorithm,'advection');
  assert.equal(current.two,true);
  assert.deepEqual(variations.map(v=>v.two),[false,false,false,true]);
  assert.ok(sources.every(s=>s.file===null));
  const saved=await unpackProject(packProject(current,variations,sources));
  assert.deepEqual(saved.variations,variations);
  assert.deepEqual(saved.current,current);
  for(const change of [{fluidSeed:0},{fluidSeed:3.1},{turbulence:1.3},{fluidViscosity:-1},{fluidDetail:NaN}]){
    assert.throws(()=>packProject({...current,settings:{...current.settings,...change}},variations,sources));
  }
});
