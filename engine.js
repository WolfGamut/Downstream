(function (root) {
  'use strict';
  const clamp = (x, min = 0, max = 1) => Math.min(max, Math.max(min, x));
  const smooth = x => x * x * (3 - 2 * x);
  function exportDimensions(width,height,mode) {
    const limit={original:Infinity,uhd:3840,hd:1920,preview:960}[mode];
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<2||height<2||limit===undefined)throw new Error('Invalid source dimensions or export size.');
    const scale=Math.min(1,limit/Math.max(width,height));
    const w=Math.max(2,Math.round(width*scale)),h=Math.max(2,Math.round(height*scale));
    return {width:w,height:h,encodedWidth:w+w%2,encodedHeight:h+h%2};
  }
  const EASING_SAMPLES = 2048;
  const EASING_PRESETS = {
    surge: [.82, 0, .18, 1],
    smooth: [1/3, 0, 2/3, 1],
    late: [.85, 0, .85, 1],
    early: [.15, 0, .15, 1],
    dip: [.18, .82, .82, .18],
    linear: [0, 0, 1, 1]
  };
  function normalizeCurve(points) {
    return EASING_PRESETS.surge.map((fallback,i)=>Number.isFinite(points?.[i])?clamp(points[i]):fallback);
  }
  function bezierComponent(t, a, b) {
    const s = 1 - t;
    return 3*s*s*t*a + 3*s*t*t*b + t*t*t;
  }
  function cubicEase(time, points) {
    if (time <= 0) return 0;
    if (time >= 1) return 1;
    // X is time, so invert the parametric X curve before evaluating its Y value.
    let low = 0, high = 1;
    for (let i=0;i<26;i++) {
      const middle = (low+high)/2;
      if (bezierComponent(middle,points[0],points[2]) < time) low=middle; else high=middle;
    }
    return clamp(bezierComponent((low+high)/2,points[1],points[3]));
  }
  function buildEasingLut(points) {
    const curve=normalizeCurve(points), data=new Uint8Array(EASING_SAMPLES*4);
    for(let i=0;i<EASING_SAMPLES;i++) {
      const value=Math.round(cubicEase(i/(EASING_SAMPLES-1),curve)*65535);
      data[i*4]=value>>8;data[i*4+1]=value&255;data[i*4+3]=255;
    }
    return data;
  }
  function seededNoise(seed, index) {
    let value = (Math.imul(seed | 0, 1597334677) ^ Math.imul(index | 0, 3812015801)) >>> 0;
    value = Math.imul(value ^ (value >>> 16), 2246822507) >>> 0;
    value = Math.imul(value ^ (value >>> 13), 3266489909) >>> 0;
    return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
  }
  function glitchEnvelope(progress, amount, bursts, seed) {
    if (progress <= 0 || progress >= 1) return 0;
    const edge = smooth(clamp(progress / .16)) * smooth(clamp((1 - progress) / .16));
    const pulse = bursts ? .12 + .88 * smooth(clamp((seededNoise(seed, Math.floor(progress * 24)) - .4) / .3)) : 1;
    return edge * clamp(amount) * pulse;
  }
  const LOOKS = {
    melt:    { label:'Melt', field:'meltAmount', title:'Pull colors down from edges in the photo', mix:{meltAmount:1, rgbDrag:.12, timeDisplace:.08} },
    relief:  { label:'Relief', field:'reliefAmount', title:'Raise scan lines with the brightness of the photo', mix:{reliefAmount:1, bendAmount:.08} },
    vortex:  { label:'Vortex', field:'vortexAmount', title:'Twist the falling image around the focus point', mix:{vortexAmount:1, rgbDrag:.1} },
    glass:   { label:'Glass', field:'glassAmount', title:'Split the photo into falling, refracting shards', mix:{glassAmount:1, rgbDrag:.08} },
    weave:   { label:'Weave', field:'weaveAmount', title:'Interlace two moments of the transition', mix:{weaveAmount:1} },
    print:   { label:'Print', field:'printAmount', title:'Separate the colors into offset halftone plates', mix:{printAmount:1} }
  };
  const LOOK_FIELDS=Object.values(LOOKS).map(look=>look.field);
  const GLITCH_FIELDS=['rgbDrag','sliceTear','echoTrail','freezeAmount','timeDisplace','bendAmount','blockDamage','feedbackAmount',...LOOK_FIELDS];
  const EVENT_TYPES={
    ...Object.fromEntries(Object.entries(LOOKS).map(([id,{label,field}])=>[id,{label,field}])),
    freeze:{label:'Freeze',field:'freezeAmount'},time:{label:'Time offset',field:'timeDisplace'},bend:{label:'Bend',field:'bendAmount'},
    blocks:{label:'Blocks',field:'blockDamage'},feedback:{label:'Feedback',field:'feedbackAmount'},tear:{label:'Tear',field:'sliceTear'},
    rgb:{label:'RGB drag',field:'rgbDrag'},echo:{label:'Echo trails',field:'echoTrail'},burst:{label:'Burst'}
  };
  // Work in the fitted photo's coordinate space. Reuse this field at all export
  // sizes so a fine texture in the original cannot change which edges drip.
  function buildFeatures(pixels,width,height) {
    if(width<1||height<1||width>960||height>960||pixels.length!==width*height*4)throw new Error('Invalid preview dimensions.');
    const field=new Uint8Array(width*height*4);
    const luma=new Float32Array(width*height);
    for(let i=0;i<luma.length;i++){
      const p=i*4,a=pixels[p+3]/255;
      luma[i]=(.2126*pixels[p]+.7152*pixels[p+1]+.0722*pixels[p+2])*a+34*(1-a);
    }
    const radius=Math.max(1,Math.round(Math.min(width,height)/240));
    // A low-pass height channel keeps grain from breaking the contour lines.
    // Two running sums avoid an extra texture and a blur pass on every frame.
    const blur=Math.max(1,Math.round(Math.min(width,height)/125));
    const temp=new Float32Array(width*height);
    for(let y=0;y<height;y++){
      const start=y*width;
      let sum=0;
      for(let x=-blur;x<width;x++){
        if(x+blur<width)sum+=luma[start+x+blur];
        if(x>blur)sum-=luma[start+x-blur-1];
        if(x>=0)temp[start+x]=sum/(1+Math.min(blur,x)+Math.min(blur,width-1-x));
      }
    }
    const decay=Math.exp(-1/Math.max(1,height*.16));
    for(let x=0;x<width;x++){
      let peak=0,ridge=0,sum=0;
      const left=Math.min(x,radius),right=Math.min(width-1-x,radius);
      for(let y=-blur;y<height;y++){
        if(y+blur<height)sum+=temp[(y+blur)*width+x];
        if(y>blur)sum-=temp[(y-blur-1)*width+x];
        if(y<0)continue;
        const i=y*width+x,at=i*4,up=i-Math.min(y,radius)*width,down=i+Math.min(height-1-y,radius)*width;
        const dx=luma[i+right]-luma[i-left],dy=luma[down]-luma[up];
        // Keep the strongest recent vertical transition. The maximum decays
        // with distance so nearby, smaller features can start new trails.
        const score=Math.max(0,Math.abs(dy)-4);
        peak*=decay;
        if(score>peak){peak=score;ridge=dy>0?Math.min(height-1,y+radius):Math.max(0,y-radius);}
        // Pack a 10-bit row and 6-bit strength into RG. B is height, A is edge.
        field[at]=ridge>>2;
        field[at+1]=((ridge&3)<<6)|Math.round(63*peak/(peak+6));
        field[at+2]=Math.round(sum/(1+Math.min(blur,y)+Math.min(blur,height-1-y)));
        field[at+3]=Math.round(255*smooth(clamp((Math.sqrt(dx*dx+dy*dy)-4)/38)));
      }
    }
    return field;
  }

  // Canvas object-fit: contain can letterbox on either axis.
  function fittedRect(width,height,boxWidth,boxHeight) {
    const scale=Math.min(boxWidth/width,boxHeight/height);
    return {left:(boxWidth-width*scale)/2,top:(boxHeight-height*scale)/2,width:width*scale,height:height*scale};
  }
  const MAX_EVENTS=12;
  function eventLanes(events,width) {
    const ends=[],lanes=[];
    const ordered=events.map((event,i)=>({...event,i})).sort((a,b)=>a.start-b.start);
    const minWidth=7/Math.max(7,width);
    for(const {start,duration,i} of ordered){
      const left=Math.min(start,1-minWidth);
      let row=ends.findIndex(end=>end<=left+1e-8);
      if(row===-1)row=ends.length;
      ends[row]=left+Math.max(minWidth,duration);
      lanes[i]={row,left};
    }
    return {lanes,rows:ends.length};
  }
  function eventEnvelope(position,event) {
    if(!Number.isFinite(event.start)||!Number.isFinite(event.duration)||event.duration<=0||!Number.isFinite(event.intensity))return 0;
    const t=(position-event.start)/event.duration;
    if(t<=0||t>=1)return 0;
    return clamp(event.intensity)*smooth(clamp(t/.12))*smooth(clamp((1-t)/.25));
  }
  function eventLevels(position,events) {
    const levels=Object.fromEntries(GLITCH_FIELDS.map(field=>[field,0]));
    for(const event of events.slice(0,MAX_EVENTS)){
      const type=EVENT_TYPES[event.type];if(!type)continue;
      const amount=eventEnvelope(position,event);
      const fields=event.type==='burst'?GLITCH_FIELDS:[type.field];
      for(const field of fields)levels[field]=Math.max(levels[field],amount);
    }
    return levels;
  }
  function temporalEventData(events,travelStart,travelLength,amount) {
    const data=new Float32Array(MAX_EVENTS*4);let index=0;
    if(!Number.isFinite(travelStart)||!Number.isFinite(travelLength)||travelLength<=0)return data;
    for(const event of events.slice(0,MAX_EVENTS)){
      const kind={freeze:1,time:2,burst:3}[event.type];
      if(!kind||!Number.isFinite(event.start)||!(event.duration>0)||!Number.isFinite(event.intensity))continue;
      const start=clamp((event.start-travelStart)/travelLength),end=clamp((event.start+event.duration-travelStart)/travelLength);
      if(end-start<.00001)continue;
      data.set([start,end,clamp(event.intensity)*clamp(amount),kind],index++*4);
    }
    return data;
  }
  function effectValues(fx,frame,position,amount=fx.glitchAmount) {
    const edge=glitchEnvelope(frame.progress,1,false,fx.glitchSeed);
    const rhythm=fx.glitchRhythm==='bursts'?glitchEnvelope(frame.progress,1,true,fx.glitchSeed)/(edge||1):1;
    const levels=eventLevels(position,fx.events);
    const travelStart=(frame.outgoing*(fx.duration+fx.hold)+fx.hold)/frame.total;
    const timing=temporalEventData(fx.events,travelStart,fx.duration/frame.total,amount);
    let enabled=false;
    for(const name of GLITCH_FIELDS){
      const temporal=name==='freezeAmount'||name==='timeDisplace';
      const base=fx.eventsOnly?0:fx[name]*(temporal?1:rhythm);
      levels[name]=temporal?base*amount:Math.max(base,levels[name]);
      if(levels[name]>0)enabled=true;
    }
    for(let i=0;i<timing.length&&timing[i+3];i+=4){
      if(timing[i+2]>0&&frame.progress>timing[i]&&frame.progress<timing[i+1])enabled=true;
    }
    // Bypass all coordinate transforms outside events, including float roundoff
    // from mirroring. The result is exactly the same draw as the Off preset.
    return {damage:enabled?edge*amount:0,levels,timing};
  }
  function eventWindow(time,duration,hold,twoImages) {
    const leg=duration+hold,total=leg*(twoImages?2:1);
    const wrapped=((time%total)+total)%total,legStart=Math.floor(wrapped/leg)*leg;
    const start=clamp(wrapped,legStart+hold,legStart+hold+duration*.85);
    return {start:start/total,duration:Math.min(duration*.3,legStart+leg-start)/total};
  }
  function timeline(time, duration, hold, twoImages) {
    const leg = duration + hold;
    const total = leg * (twoImages ? 2 : 1);
    // The exact right endpoint is the original image, useful when scrubbing.
    const wrapped = time === total ? 0 : ((time % total) + total) % total;
    const index = Math.floor(wrapped / leg);
    const local = wrapped - index * leg;
    return { outgoing: twoImages ? index % 2 : 0, incoming: twoImages ? (index + 1) % 2 : 0,
      progress: clamp((local - hold) / duration), holding: local < hold, total };
  }
  function colorKey(r, g, b, mode) {
    if (mode === 'brightness') return .2126 * r + .7152 * g + .0722 * b;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (mode === 'saturation') return max ? d / max : 0;
    if (!d) return 0;
    let h = max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d;
    return (h + 6) % 6;
  }
  function buildMap(pixels, width, height, options) {
    const map = new Uint8Array(width * height * 4);
    const lo = options.lower * 255, hi = options.upper * 255;
    const limit = Math.max(2, Math.round(height * options.length));
    const bandWidth = clamp(Math.round(options.width || 1), 1, width);
    const keys = new Float32Array(height);
    const order = new Uint32Array(height);
    const runStart = new Int32Array(height);
    const next = new Uint32Array(height);
    const codes = new Uint16Array(height);
    const sources = new Uint16Array(height);
    for (let y = 0; y < height; y++) codes[y] = Math.round(y / Math.max(1, height - 1) * 65535);
    const compare = (a,b) => keys[a] - keys[b] || a - b;
    for (let x = 0; x < width; x += bandWidth) {
      const bandEnd = Math.min(width, x + bandWidth);
      let shared = true, rows = 0;
      // The band shares a sort key. Protected pixels don't contribute to it
      // and only break the vertical run in their own column.
      for (let y = 0; y < height; y++) {
        let count = 0;
        keys[y] = 0;
        for (let column = x; column < bandEnd; column++) {
          const i = (y * width + column) * 4;
          const brightness = .2126 * pixels[i] + .7152 * pixels[i + 1] + .0722 * pixels[i + 2];
          if (brightness < lo || brightness > hi || pixels[i + 3] === 0) continue;
          keys[y] += options.key === 'brightness' ? brightness : colorKey(pixels[i], pixels[i + 1], pixels[i + 2], options.key);
          map[i + 2] = 255;
          count++;
        }
        if (count) {
          if (count < bandEnd - x) shared = false;
          keys[y] /= count;
          order[rows++] = y;
        }
      }
      // Sort once per band, then distribute rows in that order into each
      // column's runs. Identical masks need just one permutation for the band.
      order.subarray(0, rows).sort(compare);
      const step = shared ? bandEnd - x : 1;
      const bandIndex = x / bandWidth;
      const firstLength = Math.max(2, limit - ((bandIndex * 37) % limit));
      for (let column = x; column < bandEnd; column += step) {
        let y = 0, length = firstLength;
        while (y < height) {
          if (!map[(y * width + column) * 4 + 2]) {
            runStart[y++] = -1;
            continue;
          }
          const start = y;
          while (y < height && y - start < length && map[(y * width + column) * 4 + 2]) runStart[y++] = start;
          length = limit;
          if (y - start < 2) runStart[start] = -1;
          else next[start] = start;
        }
        for (let i = 0; i < rows; i++) {
          const source = order[i], start = runStart[source];
          if (start >= 0) sources[next[start]++] = codes[source];
        }
        for (let y = 0; y < height; y++) {
          // RG encodes the source row. Blue marks runs long enough to sort,
          // even when the source pixels already happen to be in order.
          const sortable = runStart[y] >= 0;
          const code = sortable ? sources[y] : codes[y];
          for (let c = column; c < column + step; c++) {
            const at = (y * width + c) * 4;
            map[at] = code >> 8; map[at + 1] = code & 255;
            map[at + 2] = sortable ? 255 : 0; map[at + 3] = 255;
          }
        }
      }
    }
    return map;
  }
  root.FlowEngine = { clamp, smooth, timeline, buildMap, buildFeatures, fittedRect, colorKey, seededNoise, glitchEnvelope, exportDimensions,
    EASING_SAMPLES, EASING_PRESETS, normalizeCurve, cubicEase, buildEasingLut,
    LOOKS, LOOK_FIELDS, GLITCH_FIELDS, EVENT_TYPES, MAX_EVENTS, eventEnvelope, eventLevels, temporalEventData, eventWindow, eventLanes, effectValues };
  if (typeof module !== 'undefined') module.exports = root.FlowEngine;
})(typeof window === 'undefined' ? globalThis : window);
