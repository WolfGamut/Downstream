const test=require('node:test');
const assert=require('node:assert/strict');
const {eventEnvelope,eventLevels,eventWindow,temporalEventData,GLITCH_FIELDS,MAX_EVENTS}=require('../engine.js');

test('event envelopes stay bounded and disappear outside their scheduled window',()=>{
  const event={type:'bend',start:.2,duration:.3,intensity:.8};
  assert.equal(eventEnvelope(.19,event),0);assert.equal(eventEnvelope(.2,event),0);assert.equal(eventEnvelope(.5,event),0);
  assert.equal(eventEnvelope(.35,event),.8);
  for(let i=0;i<=1000;i++){const value=eventEnvelope(i/1000,event);assert.ok(value>=0&&value<=.8);}
  for(const patch of [{duration:0},{duration:-1},{intensity:NaN},{start:Infinity}])assert.equal(eventEnvelope(.3,{...event,...patch}),0);
});
test('events mix by effect, burst covers every effect, and overlap never adds beyond one',()=>{
  const event={start:.2,duration:.4,intensity:.7};
  const levels=eventLevels(.4,[{...event,type:'bend'},{...event,type:'blocks',intensity:.5},{...event,type:'bend',intensity:.9}]);
  assert.equal(levels.bendAmount,.9);assert.equal(levels.blockDamage,.5);assert.equal(levels.feedbackAmount,0);
  const burst=eventLevels(.4,[{...event,type:'burst',intensity:2}]);
  for(const field of GLITCH_FIELDS)assert.equal(burst[field],1);
  assert.deepEqual(eventLevels(.1,[{...event,type:'burst'}]),Object.fromEntries(GLITCH_FIELDS.map(field=>[field,0])));
});
test('scheduled events produce the same values when scrubbing backward',()=>{
  const events=[{type:'burst',start:.1,duration:.3,intensity:1},{type:'feedback',start:.5,duration:.2,intensity:.6}];
  const positions=Array.from({length:101},(_,i)=>i/100);
  assert.deepEqual(positions.map(p=>eventLevels(p,events)),positions.toReversed().map(p=>eventLevels(p,events)).reverse());
});
test('new events snap from holds into travel and stay within each transition',()=>{
  for(const two of [false,true])for(const time of [0,.5,1,2,3.99,4.2,7.99,8]){
    const window=eventWindow(time,3,1,two),total=two?8:4;
    const start=window.start*total,end=(window.start+window.duration)*total;
    const leg=Math.floor((start+1e-8)/4);
    assert.ok(start>=leg*4+1-1e-8&&end<=(leg+1)*4+1e-8);
    assert.ok(window.duration>0);
  }
  const second=eventWindow(4.2,3,1,true);
  assert.equal(second.start,5/8);assert.ok(Math.abs(second.duration-.9/8)<1e-12);
});
test('temporal events are clipped into the current travel leg and keep their fixed intensity',()=>{
  const events=[{type:'freeze',start:.1,duration:.2,intensity:.8},{type:'time',start:.65,duration:.1,intensity:1},{type:'bend',start:.2,duration:.6,intensity:1}];
  const first=temporalEventData(events,.125,.375,.5);
  assert.ok(Math.abs(first[0])<1e-6);assert.ok(Math.abs(first[1]-(.3-.125)/.375)<1e-6);
  assert.ok(Math.abs(first[2]-.4)<1e-6);assert.equal(first[3],1);assert.equal(first[7],0);
  const second=temporalEventData(events,.625,.375,1);
  assert.ok(Math.abs(second[0]-(.65-.625)/.375)<1e-6);assert.equal(second[3],2);
  assert.equal(temporalEventData(events,0,0,1).every(value=>value===0),true);
  const many=temporalEventData(Array.from({length:100},()=>({type:'burst',start:.1,duration:.2,intensity:1})),0,1,1);
  assert.equal(many.length,MAX_EVENTS*4);assert.equal(many.at(-1),3);
});
