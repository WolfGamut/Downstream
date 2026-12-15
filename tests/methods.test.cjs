'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {prepareAnimatedSort,animatedAmount,prepareReconstruction,transportTime,EASING_PRESETS,buildSort,unpackProject,packProject,METHOD_DEFAULTS}=require('../engine.js');

function photo(w,h,value){
  const pixels=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const v=value(x,y);
    pixels.set(Array.isArray(v)?v:[v,v,v,v===null?0:255],4*(y*w+x));
  }
  return pixels;
}
function source(map,i,w){
  const x=((map[i*4]&63)<<8)+map[i*4+1],y=(map[i*4+2]<<8)+map[i*4+3];
  assert.ok(x<w);
  return y*w+x;
}
function sortLine(values,options,guide){
  const w=values.length;
  const {map}=buildSort(photo(w,1,x=>values[x]),w,1,options,guide&&photo(w,1,x=>guide[x]));
  return values.map((_,x)=>source(map,x,w));
}

test('gravity swaps heavy pixels toward the selected pole and honors barriers',()=>{
  const gravity={algorithm:'gravity',gravityBehavior:'original',weight:'dark',gravityDirection:'right',cohesion:1};
  const data=[0,255,0,255];
  assert.deepEqual(sortLine(data,gravity),[1,3,0,2]);
  assert.deepEqual(sortLine(data,{...gravity,gravityDirection:'left'}),[0,2,1,3]);
  assert.deepEqual(sortLine(data,{...gravity,weight:'light'}),[0,2,1,3]);
  assert.deepEqual(sortLine(data,{...gravity,edgeStop:.5}),[0,1,2,3]);
  assert.deepEqual(sortLine([0,255,null,0,255],gravity),[1,0,2,4,3]);
  assert.deepEqual(sortLine([[255,0,0,255],[127,127,127,255]],{...gravity,weight:'saturation'}),[1,0]);
  const image=photo(1,4,(_,y)=>data[y]);
  for(const [direction,expected] of [['down',[1,3,0,2]],['up',[0,2,1,3]]]){
    const {map}=buildSort(image,1,4,{...gravity,gravityDirection:direction});
    assert.deepEqual(data.map((_,i)=>source(map,i,1)),expected);
  }
});
test('gravity exchanges layers on each frame without duplicating pixels',()=>{
  const w=29,h=172;
  const a=photo(w,h,(x,y)=>y<70?250-y%4:10+x%3);
  const o={algorithm:'gravity',gravityBehavior:'original',strength:1,weight:'light',cohesion:1,curve:EASING_PRESETS.smooth};
  const rank=prepareAnimatedSort(a,null,w,h,o);
  const order=Array.from({length:w*h},(_,i)=>i);
  const start=rank(0),mid=rank(animatedAmount(.25,o)),peak=rank(1);
  assert.deepEqual(order.map(i=>source(start,i,w)),order);
  assert.deepEqual(order.map(i=>source(mid,i,w)).sort((a,b)=>a-b),order);
  assert.notDeepEqual(mid,start);
  assert.notDeepEqual(mid,peak);
  assert.deepEqual(rank(animatedAmount(.75,o)),mid);
  assert.notDeepEqual(mid,prepareAnimatedSort(a,null,w,h,{...o,cohesion:0})(animatedAmount(.25,o)));
});
test('collapse and rebuild preserves the pixel set and closes without rewinding',()=>{
  const w=93,h=137,n=w*h;
  const a=photo(w,h,(x,y)=>x%27===0?null:[(x*3+y*11)%256,y<72?220:60,x+17,255]);
  for(const gravityBehavior of ['settle','erode','flow','attract'])for(const gravityDirection of ['down','right','left','up']){
    const o={algorithm:'gravity',gravityBehavior,gravityDirection,strength:.91,lower:.17,upper:.96,cohesion:.4};
    const rank=prepareAnimatedSort(a,null,w,h,o);
    const buffer=new Uint8Array(n*4),start=rank(0);
    assert.deepEqual(start,rank(1));
    assert.deepEqual(rank(.5,buffer,0),start);
    const earlier=rank(.31),later=rank(.69);
    assert.notDeepEqual(earlier,later);
    assert.notDeepEqual(start,later);
    const peak=rank(.5);
    assert.deepEqual(peak,buildSort(a,w,h,o).map);
    for(const t of [.69,.2,.99,.31,.5,1,0]){
      assert.equal(rank(t,buffer),buffer);
      const used=new Uint8Array(n);
      for(let i=0;i<n;i++){
        const j=source(buffer,i,w);
        assert.equal(used[j]++,0);
        if(t===0||t===1||!(start[4*i]&128))assert.equal(j,i);
        if(!a[4*i+3])assert.equal(buffer[4*i]&128,0);
      }
      if(t===.5)assert.deepEqual(peak,buffer);
    }
  }
});
test('flow exchanges material across columns, settle stays in each column, and edges block falling layers',()=>{
  const w=103,h=142;
  const a=photo(w,h,(x,y)=>y<h/2?225:15);
  const opts={algorithm:'gravity',gravityDirection:'down',weight:'light',strength:1};
  const make=(gravityBehavior,more={})=>prepareAnimatedSort(a,null,w,h,{...opts,gravityBehavior,...more})(.5);
  const settle=make('settle'),flow=make('flow'),protectedMap=make('settle',{edgeStop:.8});
  let crossed=0,fallen=0;
  for(let i=0;i<w*h;i++){
    assert.equal(source(settle,i,w)%w,i%w);
    if(source(flow,i,w)%w!==i%w)crossed++;
    if(i>=w*h/2&&source(settle,i,w)<w*h/2)fallen++;
    assert.equal(source(protectedMap,i,w)<w*h/2,i<w*h/2);
  }
  assert.ok(crossed>w*h*.05&&fallen>w*h*.1);
  assert.notDeepEqual(flow,make('flow',{viscosity:0}));
  assert.notDeepEqual(make('erode',{erosion:1}),make('erode',{erosion:0}));
  assert.notDeepEqual(settle,make('settle',{cohesion:0}));
});
test('attraction uses both points, supports moving the center and is independent of hidden direction',()=>{
  const w=87,h=111,a=photo(w,h,(x,y)=>(y*19+x)%256);
  const opts={algorithm:'gravity',gravityBehavior:'attract',pullX:.1,pullY:.8,pullBX:.9,pullBY:.2};
  const rank=changes=>prepareAnimatedSort(a,null,w,h,{...opts,...changes});
  const one=rank({}),dual=rank({attraction:'two'}),travel=rank({attraction:'travel'});
  const peak=travel(.5);
  assert.deepEqual(peak,rank({pullX:.5,pullY:.5})(.5));
  assert.notDeepEqual(one(.5),peak);assert.notDeepEqual(one(.5),dual(.5));
  assert.deepEqual(one(.5),rank({gravityDirection:'left'})(.5));
  travel(.29);travel(.86);assert.deepEqual(peak,travel(.5));
  for(const t of [0,.25,.5,.85,1]){
    const frame=travel(t);
    assert.equal(new Set(Array.from({length:w*h},(_,i)=>source(frame,i,w))).size,w*h);
  }
});
test('Gravity timing supports independent peak and linger and linked motion curves',()=>{
  const o={algorithm:'gravity',gravityBehavior:'settle',curve:EASING_PRESETS.smooth,distortionTiming:'custom',peakAt:.4,linger:.25};
  for(const distortionTiming of ['linked','custom']){
    const s={...o,distortionTiming};let last=0;
    for(let i=0;i<=100;i++){
      const t=animatedAmount(i/100,s);
      assert.ok(t>=last);last=t;
      if(distortionTiming==='custom'&&i>=30&&i<=55)assert.ok(Math.abs(t-.5)<1e-6);
    }
    assert.equal(last,1);
  }
});
test('Gravity sample round-trips, rejects bad point values, and old projects keep the original behavior',async()=>{
  const example=name=>unpackProject(new Blob([fs.readFileSync(path.join(__dirname,'../examples/'+name+'.downstream'))]));
  const old=await example('Three methods');
  assert.equal(old.current.settings.gravityBehavior,'original');
  assert.equal(old.current.settings.gravityPair,'down');
  assert.equal(old.current.settings.movement,'still');
  const {current,sources,variations}=await example('Gravity');
  assert.equal(current.settings.movement,'still');
  assert.equal(current.settings.gravityPair,'rebuild');
  assert.deepEqual(new Set(variations.map(v=>v.settings.gravityBehavior)),new Set(['settle','erode','flow','attract','original']));
  const reopened=await unpackProject(packProject(current,variations,sources));
  assert.deepEqual(reopened.current,current);assert.deepEqual(reopened.variations,variations);
  for(const bad of [{gravityBehavior:'bad'},{gravityPair:3},{attraction:'invalid'},{pullX:1.1},{pullBY:-.3},{erosion:9},{viscosity:'0'}]){
    assert.throws(()=>packProject({...current,settings:{...current.settings,...bad}},variations,sources));
  }
});
test('a bright disk physically crosses the middle without duplicating or losing pixels',()=>{
  const w=128,h=80;
  const disk=cx=>photo(w,h,(x,y)=>(x-cx)**2+(y-40)**2<=12**2?255:0);
  const a=disk(22),b=disk(106),rank=prepareReconstruction(a,b,w,h,{});
  const map=new Uint8Array(w*h*4),seen=new Uint8Array(w*h);
  let last=0;
  for(let step=0;step<=120;step++){
    assert.equal(rank(step/120,map),map);
    seen.fill(0);
    let count=0,sum=0,middle=0;
    for(let i=0;i<w*h;i++){
      const j=source(map,i,w);
      assert.equal(seen[j]++,0);
      if(!step)assert.equal(j,i);
      const dest=source(rank.paths,j,w);
      if(step===120)assert.equal(dest,i);
      assert.equal(a[4*j],b[4*dest]);
      if(!a[4*j])continue;
      count++;sum+=i%w;
      if(i%w>=40&&i%w<88)middle++;
    }
    assert.equal(count,441);
    const center=sum/count;
    assert.ok(center>=last-.2);
    last=center;
    if(step===60){assert.equal(middle,441);assert.ok(Math.abs(center-64)<2);}
  }
  assert.equal(last,106);
});
test('reconstruction is deterministic across workers, seeks and direction changes',()=>{
  const w=113,h=81;
  const a=photo(w,h,(x,y)=>[x*2,y*3,(x+y)%256,255]);
  const b=photo(w,h,(x,y)=>[y*3,(x+y)%256,255-2*x,255]);
  const o={algorithm:'reconstruct'},rank=prepareAnimatedSort(a,b,w,h,o);
  const mid=rank(.5),{map,paths}=buildSort(a,w,h,o,b);
  assert.deepEqual(mid,map);assert.deepEqual(paths,rank.paths);
  const cached=prepareAnimatedSort(a,b,w,h,o,structuredClone(paths));
  for(const t of [.98,.12,.6,0,.83,1,.5]){
    assert.deepEqual(rank(t),cached(t));
    if(t!==.5)assert.notDeepEqual(mid,rank(t));
  }
  for(const change of [{stretch:.93},{strandWidth:13},{binding:0},{proximity:1},
      {flowDirection:'left'},{flowDirection:'up'},{flowDirection:'right'}]){
    const alt=prepareAnimatedSort(a,b,w,h,{...o,...change})(.5);
    assert.notDeepEqual(alt,mid);
    assert.equal(new Set(Array.from({length:w*h},(_,i)=>source(alt,i,w))).size,w*h);
  }
  assert.throws(()=>prepareReconstruction(a,null,w,h,o),/second image/);
});
test('color mode and both color sliders leave pixel matches and trajectories intact',()=>{
  const w=61,h=47;
  const a=photo(w,h,(x,y)=>[220-x,2*y,x+y,255]);
  const b=photo(w,h,(x,y)=>[y,x+y,190+2*y,255]);
  const rank=prepareReconstruction(a,b,w,h,{colorMode:'original'});
  for(const colorSpread of [0,1])for(const colorBlending of [0,1]){
    const migration=prepareReconstruction(a,b,w,h,{colorMode:'migration',colorSpread,colorBlending});
    assert.deepEqual(migration.paths,rank.paths);
    for(const t of [0,.13,.5,.84,1])assert.deepEqual(migration(t),rank(t));
  }
});
test('reconstruction protects transparency in both photos, including an empty selection',()=>{
  const w=19,h=23;
  const a=photo(w,h,(x,y)=>x%4===0?null:255-10*y);
  const b=photo(w,h,(x,y)=>y%3===0?null:10*x);
  for(const lower of [.4,1]){
    const rank=prepareReconstruction(a,b,w,h,{lower,upper:.85});
    for(const map of [rank.paths,rank(.7),rank(1)]){
      for(let i=0;i<w*h;i++){
        const v=a[4*i];
        if(!a[4*i+3]||!b[4*i+3]||v<255*lower||v>255*.85){
          assert.equal(source(map,i,w),i);assert.equal(map[4*i]&128,0);
        }
      }
    }
  }
});
test('identical photos keep their original pairings and sort in place',()=>{
  const w=48,h=75;
  const a=photo(w,h,(x,y)=>(y*7+x*11)%256);
  const rank=prepareReconstruction(a,a,w,h,{});
  for(let i=0;i<w*h;i++)assert.equal(source(rank.paths,i,w),i);
  assert.deepEqual(rank(0),rank(1));
  assert.notDeepEqual(rank(.5),rank(0));
  const still=prepareReconstruction(a,a,w,h,{stretch:0});
  assert.deepEqual(still(.5),rank(0));
});
test('linked curves and independent timing move continuously from source to destination',()=>{
  for(const curve of Object.values(EASING_PRESETS))for(const distortionTiming of ['linked','custom']){
    const o={algorithm:'reconstruct',curve,distortionTiming,peakAt:.25,linger:.2};
    assert.equal(transportTime(0,o),0);assert.equal(transportTime(1,o),1);
    let previous=0;
    for(let step=1;step<=100;step++){
      const t=step/100,amount=animatedAmount(t,o);
      assert.equal(amount,transportTime(t,o));
      assert.ok(amount>=previous);
      previous=amount;
    }
    if(distortionTiming==='custom'){
      assert.equal(transportTime(.2,o),.5);
      assert.equal(transportTime(.4,o),.5);
      assert.ok(transportTime(.7,o)>.5);
    }
  }
});
test('0.5 reconstruction projects upgrade the previous tile size to locality',async()=>{
  const file=new Blob([fs.readFileSync(path.join(__dirname,'../examples/Three methods.downstream'))]);
  const {settings}= (await unpackProject(file)).variations[2];
  assert.equal(settings.algorithm,'reconstruct');assert.equal(settings.proximity,.18);
  assert.equal(settings.stretch,METHOD_DEFAULTS.stretch);
  assert.equal(settings.locality,undefined);assert.equal(settings.resemblance,undefined);
});
test('crystal sites respond to detail, produce a range of arrival times and are repeatable',()=>{
  const w=173,h=205;
  const a=photo(w,h,(x,y)=>x<y?40:240);
  const opts={algorithm:'crystal',seedCount:17,crystalSeed:545};
  const first=buildSort(a,w,h,opts);
  assert.deepEqual(first,buildSort(a,w,h,opts));
  const arrivals=new Set();
  for(let i=0;i<w*h;i++)arrivals.add(first.paths[i*4]);
  assert.ok(arrivals.size>200);
  assert.notDeepEqual(first.paths,buildSort(a,w,h,{...opts,crystalSeed:546}).paths);
  assert.notDeepEqual(first.paths,buildSort(a,w,h,{...opts,seedCount:53}).paths);
  assert.notDeepEqual(first.paths,buildSort(photo(w,h,()=>40),w,h,opts).paths);
});
test('all new peak maps are bijections, including transparent and excluded colors',()=>{
  for(const [w,h] of [[305,281],[2,11],[609,2],[2,600]]){
    const a=photo(w,h,(x,y)=>x%17===0?null:(11*x+23*y)%256);
    const b=photo(w,h,(x,y)=>(29*x+7*y)%256);
    for(const algorithm of ['gravity','crystal','reconstruct']){
      const {map}=buildSort(a,w,h,{algorithm,lower:.15,upper:.95,proximity:.75},b);
      const seen=new Uint8Array(w*h);
      for(let i=0;i<w*h;i++){
        const j=source(map,i,w),v=a[i*4];
        assert.equal(seen[j]++,0);
        if(!a[i*4+3]||v<.15*255||v>.95*255){
          assert.equal(j,i);
          assert.equal(map[i*4]&128,0);
        }
      }
      assert.ok(seen.every(n=>n===1));
    }
  }
});
test('old Reconstruction edits keep the original blend while new edits use migration',async()=>{
  const load=name=>unpackProject(new Blob([fs.readFileSync(path.join(__dirname,'../examples/'+name+'.downstream'))]));
  const previous=await load('Reconstruction');
  for(const {settings} of [previous.current,...previous.variations]){
    assert.equal(settings.colorMode,'original');
    assert.equal(settings.colorSpread,METHOD_DEFAULTS.colorSpread);
    assert.equal(settings.colorBlending,METHOD_DEFAULTS.colorBlending);
  }
  const {current,variations,sources}=await load('Color migration');
  assert.equal(METHOD_DEFAULTS.colorMode,'migration');
  const {settings}=current;
  for(const key of ['colorMode','colorSpread','colorBlending'])assert.equal(settings[key],METHOD_DEFAULTS[key]);
  assert.equal(variations[1].settings.colorMode,'original');
  assert.equal(variations[2].settings.colorBlending,0);
  const reopened=await unpackProject(packProject(current,variations,sources));
  assert.deepEqual(reopened.current,current);
  assert.deepEqual(reopened.variations,variations);
});
test('0.4 projects get classic defaults and new algorithm settings survive a round trip',async()=>{
  const bytes=fs.readFileSync(path.join(__dirname,'../examples/Contours.downstream'));
  const {current,sources,variations}=await unpackProject(new Blob([bytes]));
  for(const [key,value] of Object.entries(METHOD_DEFAULTS))assert.equal(current.settings[key],value);
  Object.assign(current.settings,{algorithm:'reconstruct',proximity:.4,flowDirection:'left',strandWidth:14});
  assert.throws(()=>packProject(current,variations,sources));
  current.two=true;
  Object.assign(variations[0].settings,{algorithm:'gravity',gravityDirection:'left',cohesion:.54});
  Object.assign(variations[1].settings,{algorithm:'crystal',seedCount:70,growth:.46,crystalSeed:250});
  const result=await unpackProject(packProject(current,variations,sources));
  assert.deepEqual(result.current,current);assert.deepEqual(result.variations,variations);
  for(const bad of [{algorithm:'bad'},{seedCount:500},{gravityDirection:'other'},{stretch:-1},{strandWidth:0},{binding:2},{flowDirection:'north'},{proximity:1.5},
    {colorMode:'noise'},{colorBlending:1.01},{colorSpread:-.2},{colorBlending:'0'},{colorSpread:NaN}]){
    assert.throws(()=>packProject({...current,settings:{...current.settings,...bad}},variations,sources));
  }
});
