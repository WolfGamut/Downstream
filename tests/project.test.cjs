'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {packProject,unpackProject,MAX_VARIATIONS} = require('../engine.js');

const example = () => new Blob([fs.readFileSync(path.join(__dirname,'../examples/Incoming edges.downstream'))]);

test('the example contains a matching pair of guided comparisons, Classic and an in-place variation',async()=>{
  const {current,variations,sources}=await unpackProject(example());
  assert.equal(current.settings.edgeSource,'other');
  assert.equal(variations.length,4);
  const [guided,local,classic,still]=variations;
  assert.equal(local.settings.edgeSource,'self');
  assert.deepEqual({...local.settings,edgeSource:'other'},guided.settings);
  assert.equal(guided.position,local.position);
  assert.equal(classic.settings.progressive,false);
  assert.equal(classic.settings.width,1);
  assert.equal(still.two,false);
  assert.equal(still.settings.movement,'still');
  assert.ok(sources.every(s=>s.file===null));
});

test('older projects stop at transparency and new edits can sort through it independently',async()=>{
  const {current,variations,sources}=await unpackProject(example());
  for(const edit of [current,...variations])assert.equal(edit.settings.alphaMode,'stop');
  current.settings.alphaMode='through';
  variations[1].settings.alphaMode='through';
  const saved=await unpackProject(packProject(current,variations,sources));
  assert.equal(saved.current.settings.alphaMode,'through');
  assert.deepEqual(saved.variations,variations);
  current.settings.alphaMode='invalid';
  assert.throws(()=>packProject(current,variations,sources));
});

test('column stagger defaults to the original pattern and saves independently per variation',async()=>{
  const {current,variations,sources}=await unpackProject(example());
  for(const edit of [current,...variations])assert.equal(edit.settings.staggerSeed,0);
  current.settings.staggerSeed=999999;
  variations[0].settings.staggerSeed=13;
  const saved=await unpackProject(packProject(current,variations,sources));
  assert.deepEqual(saved.current.settings,current.settings);
  assert.deepEqual(saved.variations,variations);
  for(const staggerSeed of [-1,1000000,1.5,'8',null]){
    const invalid={...current,settings:{...current.settings,staggerSeed}};
    assert.throws(()=>packProject(invalid,variations,sources));
  }
});

test('binary projects retain originals, Unicode, masks, events, seeds and variations',async()=>{
  const {current,variations}=await unpackProject(example());
  const sources=['fixture-a.svg','fixture-b.svg'].map((filename,i)=>({
    file:new Blob([fs.readFileSync(path.join(__dirname,filename))],{type:'image/svg+xml'}),
    name:'雪🌙 '+i+'.svg'
  }));
  current.strokes=[{clear:true},{erase:false,size:.1,points:[{x:0,y:.4},{x:1,y:.6,lift:true}]}];
  current.settings.events=[{type:'freeze',id:'event-1',start:.2,duration:.3,intensity:.8}];
  const packed=packProject(current,variations,sources);
  const loaded=await unpackProject(packed);
  assert.deepEqual(loaded.current,current);
  assert.deepEqual(loaded.variations,variations);
  for(const [i,s] of sources.entries()){
    assert.equal(loaded.sources[i].name,s.name);
    assert.equal(loaded.sources[i].file.type,s.file.type);
    assert.deepEqual(await loaded.sources[i].file.arrayBuffer(),await s.file.arrayBuffer());
  }
  await assert.rejects(unpackProject(packed.slice(0,packed.size-1)));
  await assert.rejects(unpackProject(new Blob([packed,'x'])));
});

test('project decoding rejects invalid signatures, bad headers and incompatible settings',async()=>{
  const valid=example();
  for(const file of [new Blob(['not a project']),valid.slice(0,30),new Blob(['DOWNSTREAM/1\n99999999'])]){
    await assert.rejects(unpackProject(file));
  }
  const {current,variations,sources}=await unpackProject(valid);
  for(const change of [{width:-1},{gap:-2},{length:2},{strength:NaN},{curve:[1,2,3]},
    {key:'invalid'},{edgeSource:'invalid'},{events:[{id:'event-1',type:'constructor',start:0,duration:1,intensity:1}]}]){
    const invalid={...current,settings:{...current.settings,...change}};
    assert.throws(()=>packProject(invalid,variations,sources));
  }
  assert.throws(()=>packProject(current,Array(MAX_VARIATIONS+1).fill(variations[0]),sources));
  assert.throws(()=>packProject({...current,strokes:[{size:.1,erase:true,points:[{x:4,y:1}]}]},[],sources));
});

test('a single photo can omit B unless a saved variation still uses it',async()=>{
  const {variations,sources}=await unpackProject(example());
  const still=variations[3];
  const a=sources.slice(0,1);
  assert.equal((await unpackProject(packProject(still,[],a))).sources.length,1);
  assert.throws(()=>packProject(still,variations,a));
  assert.equal((await unpackProject(packProject(still,variations,sources))).sources.length,2);
});
