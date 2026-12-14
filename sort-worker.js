'use strict';
importScripts('engine.js');
self.onmessage=event=>{
  try {
    const {pixels,width,height,settings}=event.data;
    const {map,paths}=FlowEngine.buildSort(new Uint8ClampedArray(pixels),width,height,settings,event.data.guide);
    const buffers=[map.buffer];
    if(paths)buffers.push(paths.buffer);
    self.postMessage({map:map.buffer,paths:paths?.buffer},buffers);
  } catch(error) {self.postMessage({error:error.message});}
};
