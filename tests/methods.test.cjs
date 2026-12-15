'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {prepareAnimatedSort,animatedAmount,prepareReconstruction,reconstructionAmount,reconstructionColorPhase,reconstructionCurveTime,reconstructionOrder,EASING_PRESETS,buildSort,unpackProject,packProject,METHOD_DEFAULTS}=require('../engine.js');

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
  const gravity={algorithm:'gravity',weight:'dark',gravityDirection:'right',cohesion:1};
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
  const o={algorithm:'gravity',strength:1,weight:'light',cohesion:1,curve:EASING_PRESETS.smooth};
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
test('reconstruction places the actual source colors in the target brightness order',()=>{
  const o={algorithm:'reconstruct',resemblance:1,locality:0},a=[50,240,100,0],b=[170,20,255,55];
  assert.deepEqual(sortLine(a,o,b),[2,3,1,0]);
  assert.deepEqual(sortLine(b,o,a),[3,2,0,1]);
  assert.deepEqual(sortLine(a,{...o,resemblance:0},b),[0,1,2,3]);
  assert.deepEqual(sortLine(a,{...o,locality:4},b),[0,1,2,3]);
  assert.deepEqual(sortLine(a,o,[170,null,255,55]),[0,1,2,3]);
  assert.throws(()=>sortLine(a,o),/second image/);
});
test('intermediate reconstruction reranks original pixels and is independent of scrub order',()=>{
  const a=photo(8,5,(x,y)=>x*24+y*7);
  const b=photo(8,5,(x,y)=>245-x*26-y*4);
  const o={algorithm:'reconstruct',resemblance:1,locality:0,curve:EASING_PRESETS.smooth};
  assert.equal(reconstructionAmount(0,o),0);
  assert.ok(Math.abs(reconstructionAmount(.5,o)-1)<1e-8);
  const custom={...o,distortionTiming:'custom',peakAt:.4,linger:.25};
  assert.equal(reconstructionAmount(.45,custom),1);
  assert.ok(Math.abs(reconstructionAmount(.15,custom)-.5)<1e-8);
  const rank=prepareReconstruction(a,b,8,5,o);
  const order=Array.from({length:40},(_,i)=>i);
  const positions=m=>order.map(i=>source(m,i,8));
  const m=rank(.53);
  assert.notDeepEqual(m,rank(0));
  assert.notDeepEqual(m,rank(1));
  assert.deepEqual(positions(rank(0)),order);
  assert.deepEqual(positions(m).sort((x,y)=>x-y),order);
  assert.deepEqual(rank(.53,rank(.8)),m);
});
test('reconstruction hands off at the peak and resolves the target in both timing modes',()=>{
  for(const curve of Object.values(EASING_PRESETS)){
    for(const distortionTiming of ['linked','custom']){
      const options={distortionTiming,curve,peakAt:.42,linger:.2,resemblance:.8};
      assert.equal(reconstructionColorPhase(0,options),0);
      let before=0;
      for(let i=0;i<=100;i++){
        const t=i/100;
        const color=reconstructionColorPhase(t,options);
        assert.ok(color>=before&&color<=1);
        if(color>0)assert.equal(reconstructionAmount(t,options),options.resemblance);
        before=color;
      }
      assert.equal(before,1);
    }
  }
  const independent={distortionTiming:'custom',curve:EASING_PRESETS.linear,peakAt:.5,linger:.2};
  assert.equal(reconstructionCurveTime(.55,independent),0);
  assert.equal(reconstructionColorPhase(.60,independent),0);
  assert.ok(Math.abs(reconstructionColorPhase(.80,independent)-.5)<1e-6);
  assert.equal(reconstructionColorPhase(1,independent),1);
});
test('target tones change from bright to dark and distribute ties across their full rank interval',()=>{
  const order=reconstructionOrder(photo(4,1,x=>[11,181,181,250][x]));
  const interval=(table,k)=>Array.from(table.slice(4*k,4*k+2));
  assert.deepEqual(interval(order,250),[0,64]);
  assert.deepEqual(interval(order,181),[64,191]);
  assert.deepEqual(interval(order,11),[191,255]);
  const flat=reconstructionOrder(photo(9,3,()=>140));
  assert.deepEqual(interval(flat,140),[0,255]);
  const transparent=reconstructionOrder(photo(2,1,x=>x?[220,20,15,0]:[15,240,90,0]));
  assert.deepEqual(interval(transparent,34),[0,255]);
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
      const {map}=buildSort(a,w,h,{algorithm,lower:.15,upper:.95,locality:10},b);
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
test('0.4 projects get classic defaults and new algorithm settings survive a round trip',async()=>{
  const bytes=fs.readFileSync(path.join(__dirname,'../examples/Contours.downstream'));
  const {current,sources,variations}=await unpackProject(new Blob([bytes]));
  for(const [key,value] of Object.entries(METHOD_DEFAULTS))assert.equal(current.settings[key],value);
  Object.assign(current.settings,{algorithm:'reconstruct',locality:4});
  assert.throws(()=>packProject(current,variations,sources));
  current.two=true;
  Object.assign(variations[0].settings,{algorithm:'gravity',gravityDirection:'left',cohesion:.54});
  Object.assign(variations[1].settings,{algorithm:'crystal',seedCount:70,growth:.46,crystalSeed:250});
  const result=await unpackProject(packProject(current,variations,sources));
  assert.deepEqual(result.current,current);assert.deepEqual(result.variations,variations);
  for(const bad of [{algorithm:'bad'},{seedCount:500},{gravityDirection:'other'},{resemblance:-1}]){
    assert.throws(()=>packProject({...current,settings:{...current.settings,...bad}},variations,sources));
  }
});
