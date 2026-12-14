'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {buildFeatures, fittedRect, LOOKS, GLITCH_FIELDS, EVENT_TYPES, eventLevels, eventLanes, MAX_EVENTS, effectValues, timeline} = require('../engine.js');

function raster(w,h,shade) {
  const pixels = new Uint8Array(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const v=shade(x,y);
    pixels.set([v,v,v,255],(y*w+x)*4);
  }
  return pixels;
}
function sample(data,w,x,y){
  const p=4*(x+w*y);
  return {row:data[p]*4+(data[p+1]>>6),gain:data[p+1]&63,height:data[p+2],edge:data[p+3]};
}

test('constant images give a level surface with no false edges, even at borders',()=>{
  for(const [w,h] of [[1,1],[16,9],[9,16],[128,317]]){
    const field=buildFeatures(raster(w,h,()=>164),w,h);
    for(let i=0;i<field.length;i+=4){
      assert.equal(field[i+1],0);
      assert.equal(field[i+2],164);
      assert.equal(field[i+3],0);
    }
  }
  const hidden=raster(4,4,(x,y)=>x*y*20);
  for(let i=3;i<hidden.length;i+=4)hidden[i]=0;
  assert.deepEqual(sample(buildFeatures(hidden,4,4),4,2,2),{row:0,gain:0,height:34,edge:0});
});

test('Melt picks bright sides of both edge polarities and the trail decays downstream',()=>{
  const pixels=raster(3,960,(x,y)=>x===0?0:y>=730&&y<800?240:12);
  const original=pixels.slice();
  const field=buildFeatures(pixels,3,960);
  assert.deepEqual(pixels,original);
  assert.deepEqual(field,buildFeatures(original,3,960));
  assert.equal(sample(field,3,0,740).gain,0);
  assert.equal(sample(field,3,2,720).gain,0);
  const high=sample(field,3,2,730),low=sample(field,3,2,800);
  assert.equal(high.edge,255);
  assert.equal(low.edge,255);
  assert.ok(high.row>=730&&high.row<=731);
  assert.equal(low.row,799);
  assert.ok(low.gain>sample(field,3,2,959).gain);
  assert.throws(()=>buildFeatures(pixels,3,959));
});

test('the Relief height channel smooths grain but the edge channel keeps a sharp boundary',()=>{
  const pixels=raster(7,7,(x,y)=>x===3&&y===3?255:0);
  const field=buildFeatures(pixels,7,7);
  assert.equal(sample(field,7,3,3).height,28);
  assert.equal(sample(field,7,2,3).edge,255);
  assert.equal(sample(field,7,1,3).height,0);
});

test('focus and brush coordinates are relative to the photo in landscape and portrait',()=>{
  assert.deepEqual(fittedRect(960,640,600,800),{left:0,top:200,width:600,height:400});
  assert.deepEqual(fittedRect(640,960,800,600),{left:200,top:0,width:400,height:600});
  assert.deepEqual(fittedRect(101,101,333,333),{left:0,top:0,width:333,height:333});
});

test('every look can be scheduled independently and all mixer fields are reachable',()=>{
  assert.equal(Object.keys(LOOKS).length,6);
  assert.deepEqual(new Set(Object.values(EVENT_TYPES).map(e=>e.field).filter(Boolean)),new Set(GLITCH_FIELDS));
  for(const [type,look] of Object.entries(LOOKS)){
    assert.equal(look.mix[look.field],1);
    const event={type,start:.3,duration:.4,intensity:.67};
    assert.deepEqual(Object.entries(eventLevels(.5,[event])).filter(([,v])=>v>0),[[look.field,.67]]);
    assert.equal(eventLevels(.8,[event])[look.field],0);
  }
});

test('events never cover each other and reuse rows when their windows do not overlap',()=>{
  const all=Array.from({length:MAX_EVENTS},()=>({start:.4,duration:.2}));
  const {lanes,rows}=eventLanes(all,500);
  assert.equal(rows,MAX_EVENTS);
  assert.equal(new Set(lanes.map(l=>l.row)).size,MAX_EVENTS);
  const sparse=eventLanes([{start:.5,duration:.5},{start:.4,duration:.1},{start:0,duration:.5}],300);
  assert.equal(sparse.rows,2);
  assert.equal(sparse.lanes[0].row,sparse.lanes[2].row);
  const tiny=eventLanes([{start:.99,duration:.005},{start:.995,duration:.005}],350);
  assert.equal(tiny.rows,2);
  assert.equal(tiny.lanes[1].left,.98);
});

test('events-only bypasses the shader outside each timed effect, including Freeze and Time',()=>{
  const fx={...Object.fromEntries(GLITCH_FIELDS.map(key=>[key,.85])),glitchAmount:1,glitchSeed:42,
    duration:3,hold:1,eventsOnly:true,events:[]};
  const at=(t,amount)=>effectValues(fx,timeline(t,3,1,true),t/8,amount);
  assert.equal(at(2).damage,0);
  for(const type of Object.keys(EVENT_TYPES)){
    fx.events=[{type,start:.25,duration:.125,intensity:1}];
    assert.equal(at(1.99).damage,0,type);
    assert.equal(at(3.01).damage,0,type);
    assert.equal(at(6.5).damage,0,type);
    assert.equal(at(2.5).damage,1,type);
    assert.equal(at(2.5,0).damage,0,type);
    fx.events[0].intensity=0;
    assert.equal(at(2.5).damage,0,type);
  }
  fx.eventsOnly=false;
  assert.equal(at(0).damage,0);
  assert.equal(at(2).damage,1);
  assert.equal(at(4.5).damage,0);
});
