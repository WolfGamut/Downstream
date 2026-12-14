'use strict';
importScripts('engine.js');
self.onmessage=event=>{
  try {
    const {pixels,width,height,settings}=event.data;
    const map=FlowEngine.buildMap(new Uint8ClampedArray(pixels),width,height,settings,event.data.guide);
    self.postMessage({map:map.buffer},[map.buffer]);
  } catch(error) {self.postMessage({error:error.message});}
};
