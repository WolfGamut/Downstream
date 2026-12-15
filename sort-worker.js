'use strict';
importScripts('engine.js');
let rank;
self.onmessage=event=>{
  try {
    const {pixels,width,height,settings,guide,amount,buffer}=event.data;
    if(amount!==undefined){
      if(pixels)rank=FlowEngine.prepareAnimatedSort(new Uint8ClampedArray(pixels),guide,width,height,settings);
      const map=rank(amount,buffer?new Uint8Array(buffer):undefined);
      const paths=pixels?rank.paths?.buffer:undefined;
      self.postMessage({map:map.buffer,paths},paths?[map.buffer,paths]:[map.buffer]);
      return;
    }
    const {map,paths}=FlowEngine.buildSort(new Uint8ClampedArray(pixels),width,height,settings,guide);
    const buffers=[map.buffer];
    if(paths)buffers.push(paths.buffer);
    self.postMessage({map:map.buffer,paths:paths?.buffer},buffers);
  } catch(error) {self.postMessage({error:error.message});}
};
