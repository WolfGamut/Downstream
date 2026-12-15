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
  // The plateau always contains the chosen peak. The remaining time
  // is split proportionally between the build and the release.
  function distortionWindow(peak, linger) {
    const start = peak * (1 - linger);
    return {start, end:start + linger};
  }
  function distortionAt(t, {start, end}) {
    if (t <= 0 || t >= 1) return 0;
    if (t < start) return smooth(t / start);
    if (t > end) return smooth((1 - t) / (1 - end));
    return 1;
  }
  function colorKey(r, g, b, mode) {
    if (mode === 'brightness') return .2126 * r + .7152 * g + .0722 * b;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (mode === 'saturation') return max ? d / max : 0;
    if (!d) return 0;
    let h = max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d;
    return (h + 6) % 6;
  }
  // Smooth the orientation of nearby edges, ignoring whether a boundary
  // goes from light to dark or the other way around. Work on a small grid
  // so a large export follows the same features as the preview.
  function contourField(pixels, width, height, amount) {
    const cell = Math.max(1, Math.ceil(Math.max(width,height) / 256));
    const w = Math.ceil(width / cell), h = Math.ceil(height / cell);
    const luma = new Float32Array(w*h);
    for (let y=0; y<height; y++) {
      const row = Math.floor(y/cell)*w;
      for (let x=0; x<width; x++) {
        const i = (y*width+x)*4;
        luma[row+Math.floor(x/cell)] += (.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2])*pixels[i+3]/255;
      }
    }
    for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
      luma[y*w+x] /= Math.min(cell,width-x*cell)*Math.min(cell,height-y*cell);
    }
    // A tangent (vx,1) minimizes the change dx*vx + dy along the path.
    // A vertical bias stabilizes flat areas and nearly horizontal edges.
    const xx = new Float32Array(w*h), xy = new Float32Array(w*h);
    for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
      const i=y*w+x;
      const dx=luma[i+(x<w-1?1:0)]-luma[i-(x?1:0)];
      const dy=luma[i+(y<h-1?w:0)]-luma[i-(y?w:0)];
      xx[i]=dx*dx+.075*dy*dy;
      xy[i]=-dx*dy;
    }
    const scratch=new Float32Array(w*h);
    function blur(field,radius) {
      for (let y=0; y<h; y++) {
        let sum=0;
        for (let x=-radius; x<w; x++) {
          if(x+radius<w)sum+=field[y*w+x+radius];
          if(x>radius)sum-=field[y*w+x-radius-1];
          if(x>=0)scratch[y*w+x]=sum/(1+Math.min(radius,x)+Math.min(radius,w-1-x));
        }
      }
      for (let x=0; x<w; x++) {
        let sum=0;
        for (let y=-radius; y<h; y++) {
          if(y+radius<h)sum+=scratch[(y+radius)*w+x];
          if(y>radius)sum-=scratch[(y-radius-1)*w+x];
          if(y>=0)field[y*w+x]=sum/(1+Math.min(radius,y)+Math.min(radius,h-1-y));
        }
      }
    }
    const radius=Math.max(1,Math.round(Math.min(w,h)/36));
    for (const field of [xx,xy]) { blur(field,radius); blur(field,radius); }
    for(let i=0;i<xy.length;i++)xy[i]=amount*clamp(xy[i]/(xx[i]+1.8),-1,1);
    return {slope:xy,w,h,cell};
  }

  // Store both directions of the lookup. Slots that end at an edge
  // restart at an uncovered pixel and set bit 15, splitting the sort run.
  function buildPaths(pixels,width,height,amount) {
    const {slope,w,h,cell}=contourField(pixels,width,height,amount);
    const paths=new Uint8Array(width*height*4);
    const owner=new Int32Array(width), free=new Int32Array(width);
    const velocity=new Float32Array(w);
    for(let x=0;x<width;x++){
      paths[4*x]=paths[4*x+2]=x>>8;
      paths[4*x+1]=paths[4*x+3]=x&255;
    }
    for(let y=1;y<height;y++){
      const v=clamp(y/cell-.5,0,h-1), top=Math.floor(v), bottom=Math.min(top+1,h-1);
      // A common low-discrepancy threshold turns fractional slopes into
      // integer steps. Neighboring paths generally take the step together.
      const threshold=(.5+y*.61803398875)%1;
      for(let i=0;i<w;i++){
        velocity[i]=slope[top*w+i]+(slope[bottom*w+i]-slope[top*w+i])*(v-top);
      }
      owner.fill(-1);
      let unused=0;
      for(let x=0;x<width;x++){
        const above=((y-1)*width+x)*4;
        const lane=(paths[above+2]<<8)|paths[above+3];
        const u=clamp((x+.5)/cell-.5,0,w-1), left=Math.floor(u);
        const right=Math.min(left+1,w-1);
        const dx=velocity[left]+(velocity[right]-velocity[left])*(u-left);
        const step=Math.floor(dx+threshold);
        const dest=x+step;
        if(dest<0||dest>=width||owner[dest]!==-1){
          free[unused++]=lane;
          continue;
        }
        owner[dest]=lane;
      }
      let next=0;
      for(let x=0;x<width;x++){
        const start=owner[x]===-1;
        const lane=start?free[next++]:owner[x];
        const at=(y*width+lane)*4, inverse=(y*width+x)*4;
        paths[inverse+2]=lane>>8;paths[inverse+3]=lane&255;
        paths[at]=(x>>8)|(start?128:0);paths[at+1]=x&255;
      }
    }
    return paths;
  }
  function pathX(paths,index) {
    return ((paths[4*index]&127)<<8) | paths[4*index+1];
  }
  const METHOD_DEFAULTS = Object.freeze({
    algorithm:'classic', weight:'light', gravityDirection:'down', cohesion:.6,
    seedCount:46, growth:.75, crystalSeed:23, resemblance:1, locality:0
  });
  const METHODS = ['classic','gravity','crystal','reconstruct'];
  // Extra methods encode one source address per destination. RG and BA
  // store 14-bit x and y. The top bit of R marks eligible pixels.
  function address(map,index,source,w,active=true) {
    const x=source%w, y=Math.floor(source/w), i=index*4;
    map[i]=(x>>8)|(active?128:0);map[i+1]=x&255;
    map[i+2]=y>>8;map[i+3]=y&255;
  }
  function brightness(data,i) {
    return data[i]*.2126+data[i+1]*.7152+data[i+2]*.0722;
  }
  function selection(pixels,w,h,o) {
    const allowed=new Uint8Array(w*h), target=parseInt(o.targetColor?.slice(1),16);
    const r=target>>16,g=(target>>8)&255,b=target&255;
    const radius=3*(255*(o.tolerance??1))**2, lo=(o.lower??0)*255,hi=(o.upper??1)*255;
    for(let j=0;j<allowed.length;j++){
      const i=j*4, v=brightness(pixels,i);
      if(!pixels[i+3]||v<lo||v>hi)continue;
      if(o.minSaturation&&colorKey(pixels[i],pixels[i+1],pixels[i+2],'saturation')<o.minSaturation)continue;
      if(o.useColor&&(pixels[i]-r)**2+(pixels[i+1]-g)**2+(pixels[i+2]-b)**2>radius)continue;
      allowed[j]=1;
    }
    return allowed;
  }

  // Gravity. Stable ordering by projected position after acceleration
  // lets heavy pixels overtake light pixels without leaving empty rows.
  // Compute on connected intervals so a protected pixel acts as a floor.
  function prepareGravity(pixels,w,h,o) {
    const horizontal=['left','right'].includes(o.gravityDirection);
    const sign=['left','up'].includes(o.gravityDirection)?-1:1;
    const step=horizontal?1:w, span=horizontal?w:h, count=horizontal?h:w;
    const mask=selection(pixels,w,h,o);
    // Retain the layer boundaries and acceleration. A frame only has to
    // project the layers and pack them back into each unprotected interval.
    const sizes=new Uint16Array(w*h), acceleration=new Float32Array(w*h);
    const threshold=255*(1-(o.edgeStop||0))**2;
    const masses=new Uint8Array(w*h);
    for(let i=0;i<masses.length;i++){
      const j=i*4;
      const v=o.weight==='saturation'?255*colorKey(pixels[j],pixels[j+1],pixels[j+2],'saturation'):brightness(pixels,j);
      masses[i]=Math.round(o.weight==='dark'?255-v:v);
    }
    const reach=span*1.35;
    const band=Math.max(1,Math.round(span*.04*o.cohesion));
    const near=Math.max(1,Math.round(count/300)),far=Math.max(2,Math.round(count/90));
    for(let lane=0;lane<count;lane++){
      const origin=horizontal?lane*w:lane, cross=horizontal?w:1;
      let pos=0;
      while(pos<span){
        const k=origin+pos*step;
        if(!mask[k]){pos++;continue;}
        const start=pos;
        // Cohesive layers break at material boundaries. Projecting a layer
        // as one body avoids turning fine photographic grain into static.
        while(pos<span){
          const first=origin+pos*step;
          if(!mask[first]||(pos>start&&threshold<255&&boundary(pixels,first*4,(first-step)*4,threshold)))break;
          const top=pos;
          if(pos===start)mask[first]=2;
          let mass=0;
          while(pos<span&&pos-top<band){
            const j=origin+pos*step;
            if(!mask[j]||(pos>top&&(Math.abs(masses[j]-masses[first])>14||
              boundary(pixels,j*4,(j-step)*4,Math.min(22,threshold)))))break;
            const l=lane>=near&&mask[j-cross*near]?masses[j-cross*near]:masses[j];
            const r=lane+near<count&&mask[j+cross*near]?masses[j+cross*near]:masses[j];
            const a=lane>=far&&mask[j-cross*far]?masses[j-cross*far]:masses[j];
            const b=lane+far<count&&mask[j+cross*far]?masses[j+cross*far]:masses[j];
            mass+=.54*masses[j]+.16*(l+r)+.07*(a+b);
            pos++;
          }
          sizes[first]=pos-top;
          mass/=255*sizes[first];
          acceleration[first]=sign*reach*mass*mass;
        }
      }
    }
    const order=new Uint32Array(span), target=new Float64Array(span);
    const compare=(a,b)=>target[a]-target[b]||a-b;
    return function rank(amount,map=new Uint8Array(w*h*4)){
      for(let lane=0;lane<count;lane++){
        const origin=horizontal?lane*w:lane;
        let pos=0;
        while(pos<span){
          const k=origin+pos*step;
          if(!mask[k]){address(map,k,k,w,false);pos++;continue;}
          const start=pos;
          let groups=0;
          do{
            const j=origin+pos*step;
            order[groups++]=pos;
            target[pos]=pos+.5*sizes[j]+amount*acceleration[j];
            pos+=sizes[j];
          }while(pos<span&&mask[origin+pos*step]===1);
          if(groups>1)order.subarray(0,groups).sort(compare);
          let dest=start;
          for(let g=0;g<groups;g++){
            const first=origin+order[g]*step;
            for(let j=0;j<sizes[first];j++)address(map,origin+dest++*step,first+j*step,w,pos-start>1);
          }
        }
      }
      return map;
    };
  }

  // Stable counting sort preserves fine structure in ties. The same
  // workspace is reused across the crystal cells.
  function rankWorkspace(capacity,bins=4096) {
    const count=new Uint32Array(bins), a=new Uint32Array(capacity), b=new Uint32Array(capacity);
    function order(n,indices,key,out){
      count.fill(0);
      for(let i=0;i<n;i++)count[key(indices[i])]++;
      let offset=0;
      for(let k=0;k<bins;k++){
        const size=count[k];count[k]=offset;offset+=size;
      }
      for(let i=0;i<n;i++){
        const p=indices[i];out[count[key(p)]++]=p;
      }
    }
    return (map,w,indices,n,key,goal)=>{
      if(n<2)return;
      order(n,indices,key,a);order(n,indices,goal,b);
      for(let j=0;j<n;j++)address(map,b[j],a[j],w);
    };
  }
  function toneKey(data,i) {
    return Math.round(brightness(data,4*i)*16);
  }
  // A changing target ordering draws B using the exact pixels of A. Cache
  // the source order once per leg. Every intermediate frame comes directly
  // from its time on the curve, independent of which frame came before it.
  function reconstructionAmount(t,o) {
    const limit=o.distortionTiming==='custom'?distortionWindow(o.peakAt,o.linger).start:0;
    const phase=limit?t/limit:2*cubicEase(t,o.curve);
    return o.resemblance*smooth(clamp(phase));
  }
  // Each brightness level occupies an interval in the target histogram.
  // Its start/end ranks let flat areas fill gradually and keep low-contrast
  // photos from changing color in a single step. Transparent pixels use
  // the same neutral background as photo() in the renderer.
  function reconstructionOrder(pixels) {
    const count=new Uint32Array(256), n=pixels.length/4;
    const order=new Uint8Array(256*4);
    const background=255*(.13*.2126+.135*.7152+.15*.0722);
    for(let i=0;i<pixels.length;i+=4){
      const a=pixels[i+3]/255;
      count[Math.round(brightness(pixels,i)*a+background*(1-a))]++;
    }
    let seen=0;
    for(let k=255;k>=0;k--){
      order[4*k]=Math.round(255*seen/n);
      seen+=count[k];
      order[4*k+1]=Math.round(255*seen/n);
      order[4*k+3]=255;
    }
    return order;
  }
  // The first pass sorts A into B's shapes. The second pass replaces
  // those colors in position, in the target's brightness order.
  function reconstructionCurveTime(t,o) {
    if(o.distortionTiming!=='custom')return t;
    const {end}=distortionWindow(o.peakAt,o.linger);
    return clamp((t-end)/(1-end));
  }
  function reconstructionColorPhase(t,o) {
    const progress=cubicEase(reconstructionCurveTime(t,o),o.curve);
    return o.distortionTiming==='custom'?progress:clamp(2*progress-1);
  }
  function prepareReconstruction(pixels,guide,w,h,o) {
    if(!guide||guide.length!==pixels.length)throw new Error('Reconstruction needs a second image.');
    const mask=selection(pixels,w,h,o);
    const divisions=o.locality||1;
    const columns=Math.min(w,Math.max(1,Math.round(divisions*w/Math.max(w,h))));
    const rows=Math.min(h,Math.max(1,Math.round(divisions*h/Math.max(w,h))));
    const from=new Uint16Array(w*h), to=new Uint16Array(w*h);
    const sources=new Uint32Array(w*h);
    const count=new Uint32Array(4096);
    const ranges=[];
    let offset=0;
    function offsets(){
      let cursor=offset;
      for(let k=0;k<count.length;k++){
        const size=count[k];count[k]=cursor;cursor+=size;
      }
      return cursor;
    }
    for(let cy=0;cy<rows;cy++)for(let cx=0;cx<columns;cx++){
      const x0=Math.floor(w*cx/columns),x1=Math.floor(w*(cx+1)/columns);
      const y0=Math.floor(h*cy/rows),y1=Math.floor(h*(cy+1)/rows);
      count.fill(0);
      for(let y=y0;y<y1;y++)for(let i=y*w+x0;i<y*w+x1;i++){
        if(mask[i]&&guide[i*4+3]){
          from[i]=toneKey(pixels,i);
          to[i]=toneKey(guide,i);
          count[from[i]]++;
        }else from[i]=65535;
      }
      const end=offsets();
      for(let y=y0;y<y1;y++)for(let i=y*w+x0;i<y*w+x1;i++){
        if(from[i]!==65535)sources[count[from[i]]++]=i;
      }
      ranges.push({x0,x1,y0,y1,start:offset,active:end-offset>1});
      offset=end;
    }
    return function rank(amount,map=new Uint8Array(w*h*4)){
      for(const {x0,x1,y0,y1,start,active} of ranges){
        count.fill(0);
        for(let y=y0;y<y1;y++)for(let i=y*w+x0;i<y*w+x1;i++){
          if(from[i]!==65535)count[Math.round(from[i]+amount*(to[i]-from[i]))]++;
        }
        offset=start;offsets();
        for(let y=y0;y<y1;y++)for(let i=y*w+x0;i<y*w+x1;i++){
          if(!active||from[i]===65535){address(map,i,i,w,false);continue;}
          const key=Math.round(from[i]+amount*(to[i]-from[i]));
          address(map,i,sources[count[key]++],w);
        }
      }
      return map;
    };
  }

  // Choose a high-contrast nucleation site from several candidates in
  // each stratum. Faceted distance gives the time at which a growing
  // crystal first reaches a pixel. The earliest arrival owns it.
  function crystalMap(pixels,w,h,o,mask,map) {
    const count=Math.min(w*h,o.seedCount);
    const rows=clamp(Math.round(Math.sqrt(count*h/w)),1,Math.min(count,h));
    const spacing=Math.sqrt(w*h/count), seed=o.crystalSeed;
    const sites=[], byRow=[];
    const radius=Math.max(1,Math.round(spacing*.04));
    for(let row=0;row<rows;row++){
      const n=Math.floor((row+1)*count/rows)-Math.floor(row*count/rows);
      const strip=[];
      for(let col=0;col<n;col++){
        const index=sites.length;
        const noise=k=>seededNoise(seed,index*64+k);
        let best=-Infinity,sx=0,sy=0;
        for(let trial=0;trial<16;trial++){
          const x=Math.floor((col+.08+.84*noise(trial*2))*w/n);
          const y=Math.floor((row+.08+.84*noise(trial*2+1))*h/rows);
          const i=y*w+x;
          const dx=brightness(pixels,4*(i+Math.min(radius,w-1-x)))-brightness(pixels,4*(i-Math.min(radius,x)));
          const dy=brightness(pixels,4*(i+Math.min(radius,h-1-y)*w))-brightness(pixels,4*(i-Math.min(radius,y)*w));
          const score=dx*dx+dy*dy+noise(32+trial)*56+(mask[i]?140000:0);
          if(score>best){best=score;sx=x;sy=y;}
        }
        const angle=noise(48)*Math.PI, stretch=.62+noise(49)*.52;
        strip.push(index);
        sites.push({x:sx,y:sy,c:Math.cos(angle),s:Math.sin(angle),stretch,
          start:noise(50)*.14,size:0,extent:0});
      }
      byRow.push(strip);
    }
    const labels=new Uint16Array(w*h), when=new Uint16Array(w*h);
    const scale=16384/spacing;
    const candidates=[];
    for(let y=0;y<h;y++){
      const row=Math.floor(y*rows/h);
      let last=-1;
      for(let x=0;x<w;x++){
        const i=y*w+x;
        address(map,i,i,w,false);
        if(!mask[i])continue;
        const cell=Math.floor(x*count/(w*rows));
        if(cell!==last){
          candidates.length=0;last=cell;
          // Include adjacent strips, with extra columns for the partial row.
          for(let j=Math.max(0,row-2);j<=Math.min(rows-1,row+2);j++){
            const strip=byRow[j],mid=Math.floor(x*strip.length/w);
            for(let k=Math.max(0,mid-3);k<=Math.min(strip.length-1,mid+3);k++)candidates.push(strip[k]);
          }
        }
        let nearest=0,t=Infinity;
        for(let k=0;k<candidates.length;k++){
          const id=candidates[k],p=sites[id],dx=x-p.x,dy=y-p.y;
          const u=Math.abs(dx*p.c+dy*p.s)*p.stretch;
          const v=Math.abs(dy*p.c-dx*p.s)/p.stretch;
          const time=Math.max(u,.5*u+.8660254*v);
          if(time<t){nearest=id;t=time;}
        }
        const site=sites[nearest];
        labels[i]=nearest;when[i]=Math.min(65535,Math.round(scale*t));
        site.extent=Math.max(site.extent,when[i]);
        site.size++;
      }
    }
    let total=0,largest=0;
    for(const site of sites){
      site.offset=total;total+=site.size;
      largest=Math.max(largest,site.size);
    }
    const indices=new Uint32Array(total);
    for(let i=0;i<labels.length;i++)if(mask[i])indices[sites[labels[i]].offset++]=i;
    const assign=rankWorkspace(largest);
    const key=i=>toneKey(pixels,i);
    const times=new Uint8Array(w*h*4);
    for(const site of sites){
      if(site.size<2||site.extent===0)continue;
      const group=indices.subarray(site.offset-site.size,site.offset);
      // Rank a faceted surface, including its growth rings, using only
      // colors that belong to this crystal. Lighting changes the order.
      for(let j=0;j<group.length;j++){
        const i=group[j], t=when[i]/site.extent;
        const x=i%w-site.x,y=Math.floor(i/w)-site.y;
        const u=(x*site.c+y*site.s)*site.stretch,v=(y*site.c-x*site.s)/site.stretch;
        const axial=Math.abs(u)>.5*Math.abs(u)+.8660254*Math.abs(v);
        const nx=(axial?1:.5)*Math.sign(u),ny=axial?0:.8660254*Math.sign(v);
        const light=nx*(-site.c-.65*site.s)+ny*(site.s-.65*site.c);
        const phase=t*(6+site.start*26)+.23*light;
        const rings=phase-Math.floor(phase);
        const score=.77-.58*t+.24*light*(.35+.65*t)+.13*rings;
        const rank=Math.round(4095*clamp((score+.2)/1.4));
        times[4*i+2]=rank>>8;times[4*i+3]=rank&255;
        const arrival=Math.round(65535*(site.start+(1-site.start)*t));
        times[4*i]=arrival>>8;times[4*i+1]=arrival&255;
      }
      assign(map,w,group,site.size,key,i=>times[i*4+2]*256+times[i*4+3]);
    }
    return times;
  }
  function animatedAmount(t,o){
    if(o.algorithm==='reconstruct')return reconstructionAmount(t,o);
    const envelope=o.distortionTiming==='custom'?
      distortionAt(t,distortionWindow(o.peakAt,o.linger)):
      Math.sin(Math.PI*cubicEase(t,o.curve));
    const amount=clamp(envelope*o.strength);
    return amount*amount;
  }
  function prepareAnimatedSort(pixels,guide,w,h,settings){
    const o={...METHOD_DEFAULTS,...settings};
    return o.algorithm==='gravity'?prepareGravity(pixels,w,h,o):prepareReconstruction(pixels,guide,w,h,o);
  }
  function buildMethod(pixels,w,h,settings,guide) {
    const o={...METHOD_DEFAULTS,...settings};
    if(o.algorithm==='reconstruct'||o.algorithm==='gravity'){
      const rank=prepareAnimatedSort(pixels,guide,w,h,o);
      return {map:rank(o.algorithm==='gravity'?1:o.resemblance),paths:null};
    }
    if(o.algorithm!=='crystal')throw new Error('Unknown sort method.');
    const mask=selection(pixels,w,h,o),map=new Uint8Array(w*h*4);
    return {map,paths:crystalMap(pixels,w,h,o,mask,map)};
  }
  function buildSort(pixels,width,height,options,guide) {
    if(options.algorithm && options.algorithm!=='classic')return buildMethod(pixels,width,height,options,guide);
    const paths=options.contour>0 ? buildPaths(pixels,width,height,options.contour) : null;
    const map=buildMap(pixels,width,height,options,guide,paths);
    return {map,paths};
  }
  // Edge breaks sit BETWEEN two rows. Neither pixel has to be discarded.
  function boundary(pixels, i, above, threshold) {
    return Math.abs(pixels[i] - pixels[above]) > threshold ||
      Math.abs(pixels[i+1] - pixels[above+1]) > threshold ||
      Math.abs(pixels[i+2] - pixels[above+2]) > threshold ||
      Math.abs(pixels[i+3] - pixels[above+3]) > threshold;
  }
  function buildMap(pixels, width, height, options, guide = pixels, paths = null) {
    const map = new Uint8Array(width * height * 4);
    const lo = options.lower * 255, hi = options.upper * 255;
    const amount = options.progressive ? clamp(options.strength ?? 1) : 1;
    const limit = Math.max(2, Math.round(height * options.length * (.12 + .88 * amount)));
    const edgeThreshold = 255 * (1 - (options.edgeStop || 0)) ** 2;
    const softThreshold = 255 * (.04 + .96 * amount ** 2);
    const target = options.useColor ? parseInt(options.targetColor.slice(1), 16) : 0;
    const tr = target >> 16, tg = (target >> 8) & 255, tb = target & 255;
    const radius2 = 3 * (255 * (options.tolerance ?? 1)) ** 2;
    const seed = options.sortSeed ?? 42;
    const variation = options.variation || 0;
    const minimum = options.minLength ? Math.max(2, Math.round(limit * options.minLength/options.length)) : 0;
    const gap = options.gap || 0;
    const bandWidth = clamp(Math.round(options.width || 1), 1, width);
    const keys = new Float32Array(height);
    const order = new Uint32Array(height);
    const runStart = new Int32Array(height);
    const next = new Uint32Array(height);
    const codes = new Uint16Array(height);
    const sources = new Uint16Array(height);
    for (let y = 0; y < height; y++) codes[y] = Math.round(y / Math.max(1, height - 1) * 65535);
    const direction = options.descending ? -1 : 1;
    const compare = (a,b) => direction * (keys[a] - keys[b]) || a - b;
    const ends = options.mirror ? new Uint32Array(height) : null;
    const stride = bandWidth + gap;
    for (let x = 0; x < width; x += stride) {
      const bandIndex = x / stride;
      const bandEnd = Math.min(width, x + bandWidth);
      // Gaps retain their original rows and stay out of the selection.
      for (let c = bandEnd; c < Math.min(x + stride, width); c++) {
        for (let y = 0; y < height; y++) {
          const i = (y * width + c) * 4;
          map[i] = codes[y] >> 8; map[i+1] = codes[y] & 255; map[i+3] = 255;
        }
      }
      let shared = true, rows = 0, tile = -1, active = true;
      const offsetY = amount < 1 ? seededNoise(seed + 1, bandIndex) : 0;
      // The band shares a sort key. Protected pixels don't contribute to it
      // and only break the vertical run in their own column.
      for (let y = 0; y < height; y++) {
        // Reveal the same pieces on every scrub. Their activation thresholds
        // stay fixed as strength rises, so increasing it only opens more area.
        if (amount < 1) {
          const cell = Math.floor(8 * y / height + offsetY);
          if (cell !== tile) {
            tile = cell;
            active = seededNoise(seed, bandIndex * 9 + cell) < amount;
          }
          if (!active) continue;
        }
        let count = 0;
        keys[y] = 0;
        for (let column = x; column < bandEnd; column++) {
          const slot = y * width + column;
          const at = slot * 4;
          const i = paths ? (y * width + pathX(paths,slot))*4 : at;
          const brightness = .2126 * pixels[i] + .7152 * pixels[i + 1] + .0722 * pixels[i + 2];
          if (brightness < lo || brightness > hi || pixels[i + 3] === 0) continue;
          const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
          if (options.minSaturation && colorKey(r,g,b,'saturation') < options.minSaturation) continue;
          if (options.useColor && (r-tr)**2 + (g-tg)**2 + (b-tb)**2 > radius2) continue;
          const above = paths && y ? ((y-1)*width + pathX(paths,slot-width))*4 : i-width*4;
          if (y && ((paths && (paths[at] & 128)) ||
                    (edgeThreshold < 255 && boundary(guide, i, above, edgeThreshold)) ||
                    (amount < 1 && boundary(pixels, i, above, softThreshold)))) {
            map[at+3] = 1; // Temporary break flag, replaced with opaque alpha below.
            if (bandWidth > 1) shared = false;
          }
          keys[y] += options.key === 'brightness' ? brightness : colorKey(r,g,b,options.key);
          map[at + 2] = 255;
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
      // Smooth the length across nearby lanes. The random knots do not
      // move as the user adjusts the length, and the seed survives scrubbing.
      const knot = x / Math.max(3*bandWidth,width/24);
      const left = Math.floor(knot), blend = smooth(knot-left);
      function variedLength(run) {
        const a=seededNoise(seed+run*97,left), b=seededNoise(seed+run*97,left+1);
        return Math.round(minimum+(limit-minimum)*(a+(b-a)*blend));
      }
      const firstLength = Math.max(2, limit - ((bandIndex * 37) % limit));
      for (let column = x; column < bandEnd; column += step) {
        let y = 0, length = firstLength, run = 0;
        while (y < height) {
          if (!map[(y * width + column) * 4 + 2]) {
            runStart[y++] = -1;
            continue;
          }
          const start = y;
          if (minimum) length=variedLength(run++);
          else if (variation) {
            const noise = seededNoise(seed + bandIndex, start);
            length = Math.max(2, Math.round(length * (1 - variation * noise)));
          }
          do { runStart[y++] = start; }
          while (y < height && y - start < length && map[(y * width + column) * 4 + 2] &&
            !map[(y * width + column) * 4 + 3]);
          if (ends) ends[start] = y;
          length = limit;
          if (y - start < 2) runStart[start] = -1;
          else next[start] = start;
        }
        for (let i = 0; i < rows; i++) {
          const source = order[i], start = runStart[source];
          if (start < 0) continue;
          const offset = next[start]++ - start;
          // Mirroring fills alternating ends inward, within the same run.
          const dest = !ends ? start + offset : offset % 2 ?
            ends[start] - 1 - (offset >> 1) : start + (offset >> 1);
          sources[dest] = codes[source];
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
  // A small JSON header followed by the original image bytes. File slices keep
  // a pair of large photos out of JS strings and preserve original resolution.
  const PROJECT_TAG = 'DOWNSTREAM/1\n';
  const MAX_HEADER = 16 * 1024 * 1024;
  const MAX_IMAGE = 80 * 1024 * 1024;
  const MAX_VARIATIONS = 24;
  function requireValue(valid) {
    if (!valid) throw new Error('Invalid or incomplete Downstream project.');
  }
  const between = (value, lo = 0, hi = 1) => Number.isFinite(value) && value >= lo && value <= hi;
  const integer = (value, lo, hi) => Number.isInteger(value) && between(value,lo,hi);
  const list = (value, max) => Array.isArray(value) && value.length <= max;
  const shortText = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
  function validateEdit(edit) {
    requireValue(edit && typeof edit.two === 'boolean' && between(edit.position) && shortText(edit.preset,40));
    const s=edit.settings;
    requireValue(s && METHODS.includes(s.algorithm) && (s.algorithm!=='reconstruct'||edit.two));
    requireValue(['dark','light','saturation'].includes(s.weight) &&
      ['down','up','left','right'].includes(s.gravityDirection) && between(s.cohesion) &&
      integer(s.seedCount,3,240) && integer(s.crystalSeed,1,999999) && between(s.growth) &&
      between(s.resemblance) && [0,4,10,24].includes(s.locality));
    requireValue(s && ['descending','mirror','progressive','useColor','eventsOnly','maskSort','followPhoto']
      .every(key=>typeof s[key] === 'boolean'));
    requireValue(['strength','lower','upper','minSaturation','tolerance','edgeStop','variation','contour','glitchAmount',
      'focusX','focusY','glitchDensity',...GLITCH_FIELDS].every(key=>between(s[key])));
    requireValue(between(s.minLength,0,Math.round(s.length*100-1)/100) && (!s.minLength||!s.variation));
    requireValue(s.lower < s.upper && between(s.length,.03,.8) && between(s.stagger,0,.65) &&
      integer(s.width,1,64) && integer(s.gap,0,48) && integer(s.sortSeed,0,0x7fffffff) &&
      between(s.duration,.5,20) && between(s.hold,0,10) && between(s.peakAt,.05,.95) &&
      between(s.linger,0,.9) && between(s.preRoll,0,.9) && between(s.focusSize,.05,1) &&
      between(s.lookScale,.35,2.5) && integer(s.blockSize,16,160) && between(s.freezeLength,.05,.3) &&
      integer(s.glitchSeed,1,9999) && typeof s.targetColor === 'string' && /^#[a-f0-9]{6}$/i.test(s.targetColor));
    requireValue(['down','still'].includes(s.movement) && ['linked','custom'].includes(s.distortionTiming) &&
      ['brightness','hue','saturation'].includes(s.key) && ['self','other'].includes(s.edgeSource) &&
      ['all','inside','outside','paint','invert','edges','lights','darks'].includes(s.scope) &&
      ['flow','bursts'].includes(s.glitchRhythm) && [...Object.keys(EASING_PRESETS),'custom'].includes(s.easing));
    requireValue(list(s.curve,4) && s.curve.length===4 && s.curve.every(v=>between(v)));
    requireValue(list(s.events,MAX_EVENTS));
    const ids = new Set();
    for(const event of s.events){
      requireValue(event && typeof event.id==='string' && /^event-[1-9]\d{0,8}$/.test(event.id) &&
        !ids.has(event.id) && typeof event.type==='string' && Object.hasOwn(EVENT_TYPES,event.type) &&
        between(event.start) && between(event.intensity) && between(event.duration) && event.duration>0 &&
        event.start+event.duration<=1.0000001);
      ids.add(event.id);
    }
    requireValue(list(edit.strokes,50000));
    for(const item of edit.strokes){
      if(item?.clear===true)continue;
      requireValue(item && typeof item.erase==='boolean' && between(item.size,.01,.75) &&
        list(item.points,250000) && item.points.every(p=>p&&between(p.x)&&between(p.y)));
    }
  }
  function validateProject(meta) {
    requireValue(meta && list(meta.variations,MAX_VARIATIONS));
    validateEdit(meta.current);
    let pair=meta.current.two;
    for(const edit of meta.variations){
      validateEdit(edit);
      requireValue(shortText(edit.name,60));
      pair ||= edit.two;
    }
    requireValue(list(meta.images,2) && meta.images.length===(pair?2:1));
    for(const image of meta.images){
      requireValue(image && shortText(image.name,512) && integer(image.size,0,MAX_IMAGE) &&
        (image.size===0 ? image.type==='sample' : typeof image.type==='string' && /^image\/[a-z0-9.+-]+$/i.test(image.type)));
    }
  }
  function packProject(current,variations,sources) {
    const images=sources.map(({file,name})=>({
      name,size:file?.size??0,type:!file?'sample':file.type.startsWith('image/')?file.type:'image/unknown'
    }));
    const meta={current,variations,images};
    validateProject(meta);
    const header=new Blob([JSON.stringify(meta)]);
    if(header.size>MAX_HEADER)throw new Error('Too much mask history. Remove a variation and try again.');
    return new Blob([PROJECT_TAG,String(header.size).padStart(8,'0'),header,
      ...sources.filter(s=>s.file).map(s=>s.file)],{type:'application/octet-stream'});
  }
  async function unpackProject(file) {
    const prefixSize=PROJECT_TAG.length+8;
    const prefix=await file.slice(0,prefixSize).text();
    if(!prefix.startsWith(PROJECT_TAG))throw new Error('Choose a Downstream v1 project.');
    const size=Number(prefix.slice(PROJECT_TAG.length));
    requireValue(integer(size,1,MAX_HEADER));
    let offset=prefixSize+size;
    const meta=JSON.parse(await file.slice(prefixSize,offset).text());
    // Version 1 files created in 0.3 have only the straight path.
    if(list(meta?.variations,MAX_VARIATIONS)){
      for(const edit of [meta.current,...meta.variations]){
        if(edit?.settings && typeof edit.settings==='object'){
          for(const [field,value] of Object.entries(METHOD_DEFAULTS)){
            if(edit.settings[field]===undefined)edit.settings[field]=value;
          }
          if(edit.settings.contour===undefined)edit.settings.contour=0;
          if(edit.settings.minLength===undefined)edit.settings.minLength=0;
        }
      }
    }
    validateProject(meta);
    const sources=meta.images.map(({name,type,size})=>{
      const image=size?file.slice(offset,offset+size,type):null;
      offset+=size;
      return {name,file:image};
    });
    requireValue(offset===file.size);
    return {current:meta.current,variations:meta.variations,sources};
  }
  root.FlowEngine = { METHOD_DEFAULTS, METHODS, prepareAnimatedSort, animatedAmount, prepareReconstruction, reconstructionAmount, reconstructionOrder, reconstructionCurveTime, reconstructionColorPhase, packProject, unpackProject, MAX_VARIATIONS, clamp, smooth, timeline, distortionWindow, distortionAt, buildSort, buildMap, buildFeatures, fittedRect, colorKey, seededNoise, glitchEnvelope, exportDimensions,
    EASING_SAMPLES, EASING_PRESETS, normalizeCurve, cubicEase, buildEasingLut,
    LOOKS, LOOK_FIELDS, GLITCH_FIELDS, EVENT_TYPES, MAX_EVENTS, eventEnvelope, eventLevels, temporalEventData, eventWindow, eventLanes, effectValues };
  if (typeof module !== 'undefined') module.exports = root.FlowEngine;
})(typeof window === 'undefined' ? globalThis : window);
