(function (root) {
  'use strict';
  const clamp = (x, min = 0, max = 1) => Math.min(max, Math.max(min, x));
  const smooth = x => x * x * (3 - 2 * x);
  // GIF delays are integer hundredths of a second. These rates divide 100
  // evenly, with at least two hundredths per frame for browser playback.
  const EXPORT_FPS={video:[24,30,60],gif:[10,20,25,50]};
  function exportDimensions(width,height,mode,format='mp4') {
    const limit={original:Infinity,uhd:3840,hd:1920,preview:960,small:640,tiny:320}[mode];
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<2||height<2||limit===undefined)throw new Error('Invalid source dimensions or export size.');
    const scale=Math.min(1,limit/Math.max(width,height));
    const w=Math.max(2,Math.round(width*scale)),h=Math.max(2,Math.round(height*scale));
    const pad=format!=='gif';
    return {width:w,height:h,encodedWidth:pad?w+w%2:w,encodedHeight:pad?h+h%2:h};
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
    if (mode === 'saturation') return saturation(r,g,b,false);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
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
    algorithm:'classic', balanceColors:false, staggerSeed:0, weight:'light', gravityDirection:'down', cohesion:.6,
    gravityBehavior:'settle', gravityPair:'rebuild', erosion:.56, viscosity:.67,
    attraction:'one', pullX:.5, pullY:.5, pullBX:.76, pullBY:.33,
    seedCount:46, growth:.75, crystalSeed:23,
    strandWidth:3, stretch:.42, binding:.72, proximity:.38, flowDirection:'down',
    colorMode:'migration', colorSpread:.92, colorBlending:.32,
    turbulence:.69, fluidViscosity:.30, fluidDetail:.71, fluidSeed:17
  });
  const METHODS = ['classic','gravity','crystal','reconstruct','advection'];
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
  // HSL gives hues with the same high and low channels the same lightness.
  // Keep this measurement independent of the motion and of any preview matte.
  function toneAt(pixels,i,balance) {
    if(!balance)return brightness(pixels,i);
    const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
    return .5*(Math.max(r,g,b)+Math.min(r,g,b));
  }
  function saturation(r,g,b,balance) {
    const hi=Math.max(r,g,b),lo=Math.min(r,g,b);
    if(hi===lo)return 0;
    return (hi-lo)/(balance?Math.min(hi+lo,510-hi-lo):hi);
  }
  // Flat artwork often has adjacent, already ordered bands or identical
  // saturation keys. Break these up with a hue-dependent offset that stays
  // fixed along a strip and across all frames. Neutrals are unchanged.
  function balanceOrder(pixels,i,value,phase){
    const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
    const chroma=(Math.max(r,g,b)-Math.min(r,g,b))/255;
    if(!chroma)return value;
    const direction=Math.cos(phase+colorKey(r,g,b,'hue')*(Math.PI/3));
    return value+.46*chroma*(.5+.5*direction-value);
  }
  function stripPhase(lane){
    return 2*Math.PI*seededNoise(391,lane);
  }
  // Empty slots can carry a color during a sort, but have no color of
  // their own. Never use the hidden RGB of a clear pixel as a sort key.
  function sortTone(pixels,i,through,balance) {
    const value=toneAt(pixels,i,balance);
    if(!through||pixels[i+3]===255)return value;
    return value*pixels[i+3]/255;
  }
  function gravityMass(pixels,i,o,phase) {
    let value=o.weight==='saturation'?255*saturation(pixels[i],pixels[i+1],pixels[i+2],o.balanceColors):toneAt(pixels,i,o.balanceColors);
    if(o.balanceColors)value=255*balanceOrder(pixels,i,value/255,phase);
    const mass=o.weight==='dark'?255-value:value;
    return Math.round(o.alphaMode==='through'&&pixels[i+3]!==255?mass*pixels[i+3]/255:mass);
  }
  // Classic visits pixels in path order. The other methods consume a mask.
  // Use one predicate so filters and transparency agree across methods.
  function pixelFilter(o){
    const target=parseInt(o.targetColor?.slice(1),16);
    const r=target>>16,g=(target>>8)&255,b=target&255;
    const radius=3*(255*(o.tolerance??1))**2,lo=(o.lower??0)*255,hi=(o.upper??1)*255;
    const through=o.alphaMode==='through';
    return (pixels,i,v)=>{
      if(!pixels[i+3])return through;
      if(v<lo||v>hi)return false;
      if(o.minSaturation&&saturation(pixels[i],pixels[i+1],pixels[i+2],o.balanceColors)<o.minSaturation)return false;
      return !o.useColor||(pixels[i]-r)**2+(pixels[i+1]-g)**2+(pixels[i+2]-b)**2<=radius;
    };
  }
  function selection(pixels,w,h,o) {
    const allowed=new Uint8Array(w*h),accept=pixelFilter(o);
    for(let j=0;j<allowed.length;j++){
      const i=j*4;
      if(accept(pixels,i,toneAt(pixels,i,o.balanceColors)))allowed[j]=1;
    }
    return allowed;
  }

  // A monotonically increasing clock lets the rebuild keep moving forward.
  // Custom timing holds the exact midpoint for the entire linger interval.
  function gravityTime(t,o){
    if(o.distortionTiming!=='custom')return cubicEase(t,o.curve);
    const window=distortionWindow(o.peakAt,o.linger);
    const amount=.5*distortionAt(t,window);
    return t<=window.end?amount:1-amount;
  }
  const newGravity=o=>o.algorithm==='gravity'&&o.gravityBehavior!=='original';
  const peakAmount=o=>o.algorithm==='gravity'&&o.gravityBehavior==='original'?1:.5;

  // Each path is an ordered list of real pixels. Count into lanes, then
  // scatter once, so converging streams and spokes never lose a pixel.
  function gravityPaths(pixels,w,h,o,t,workspace){
    const n=w*h,radial=o.gravityBehavior==='attract',flow=o.gravityBehavior==='flow';
    const horizontal=['left','right'].includes(o.gravityDirection);
    const reverse=['left','up'].includes(o.gravityDirection);
    const span=horizontal?w:h,lanes=horizontal?h:w;
    if(!radial&&!flow){
      const ids=new Uint32Array(n),starts=new Uint32Array(lanes+1);
      for(let x=0,j=0;x<lanes;x++){
        starts[x]=j;
        for(let k=0;k<span;k++){
          const y=reverse?span-1-k:k;
          ids[j++]=horizontal?x*w+y:y*w+x;
        }
      }
      starts[lanes]=n;
      return {ids,starts};
    }
    // A moving point changes the path membership on every frame. Reuse
    // the full-size buffers for its lifetime, including during export.
    const ids=workspace.ids??=new Uint32Array(n);
    const key=workspace.key??=new Uint32Array(n);
    function bucket(source,keys,dest,bins){
      const offsets=new Uint32Array(bins+1);
      for(let j=0;j<n;j++)offsets[keys[j]]++;
      for(let k=1;k<=bins;k++)offsets[k]+=offsets[k-1];
      for(let j=n-1;j>=0;j--){
        const i=source?source[j]:j;
        dest[--offsets[keys[i]]]=i;
      }
      return offsets;
    }
    if(radial){
      const dual=o.attraction==='two',u=o.attraction==='travel'?t:0;
      const bx=o.pullBX*(w-1),by=o.pullBY*(h-1);
      const ax=(1-u)*o.pullX*(w-1)+u*bx,ay=(1-u)*o.pullY*(h-1)+u*by;
      const radius=Math.ceil(Math.hypot(w,h)),spokes=Math.max(16,Math.round(radius*(1.7-1.1*o.cohesion)));
      const depth=workspace.depth??=new Uint32Array(n);
      const order=workspace.order??=new Uint32Array(n);
      for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){
        let dx=x-ax,dy=y-ay,base=0;
        if(dual&&(x-bx)**2+(y-by)**2<dx*dx+dy*dy){dx=x-bx;dy=y-by;base=spokes;}
        const angle=Math.atan2(dy,dx)/(Math.PI*2)+.5;
        key[i]=base+Math.floor(angle*spokes)%spokes;
        depth[i]=Math.round(4*(radius-Math.sqrt(dx*dx+dy*dy)));
      }
      bucket(null,depth,order,4*radius+1);
      return {ids,starts:bucket(order,key,ids,spokes*(dual?2:1))};
    }
    // Bend the lane boundaries together. The gradient of each scanline
    // biases the current and the slowly varying shear joins nearby lanes.
    const order=new Uint32Array(n),pad=Math.ceil(Math.min(span,lanes)*.115)+2;
    const amp=(pad-2)*(.27+.73*o.viscosity);
    const wave=Float32Array.from({length:lanes},(_,x)=>Math.sin(x*9/lanes));
    let bias=0;
    for(let k=0,j=0;k<span;k++){
      const y=reverse?span-1-k:k,v=k/span;
      let moment=0;
      for(let x=0;x<lanes;x++){
        const i=horizontal?x*w+y:y*w+x;
        moment+=(x/lanes-.5)*sortTone(pixels,i*4,o.alphaMode==='through',o.balanceColors);
      }
      bias+=(moment/(lanes*255)-bias)*Math.min(1,22/span);
      const drift=.36*Math.sin(9*v)+.17*Math.sin(24*v+.5)+clamp(4*bias,-.2,.2);
      const bend=.26*Math.cos(13*v+1);
      for(let x=0;x<lanes;x++){
        const i=horizontal?x*w+y:y*w+x;
        order[j++]=i;
        key[i]=pad+x+Math.round(amp*(drift+bend*wave[x]));
      }
    }
    return {ids,starts:bucket(order,key,ids,lanes+2*pad)};
  }

  function prepareCollapse(pixels,w,h,o){
    const n=w*h,mask=selection(pixels,w,h,o),mass=new Uint8Array(n);
    const erode=o.gravityBehavior==='erode',flow=o.gravityBehavior==='flow';
    const radial=o.gravityBehavior==='attract',moving=radial&&o.attraction==='travel';
    const edge=erode?new Float32Array(n):null;
    const limit=255*(1-o.edgeStop)**2;
    const scale=radial?Math.min(w,h):['left','right'].includes(o.gravityDirection)?w:h;
    const band=Math.max(1,Math.round(scale*(erode ? .016 : flow ? .009 : .032)*o.cohesion));
    const across=!radial&&['left','right'].includes(o.gravityDirection)?w:1;
    const phases=o.balanceColors?Float64Array.from({length:across===1?w:h},(_,i)=>stripPhase(i)):null;
    for(let i=0;i<n;i++){
      const j=i*4;
      mass[i]=gravityMass(pixels,j,o,phases?.[across===1?i%w:Math.floor(i/w)]);
      if(erode){
        const x=i%w,y=Math.floor(i/w),dx=x>0&&x<w-1?4:0,dy=y>0&&y<h-1?w*4:0;
        for(let c=j;c<j+(o.alphaMode==='through'?4:3);c++)edge[i]=Math.max(edge[i],Math.abs(pixels[c+dx]-pixels[c-dx]),Math.abs(pixels[c+dy]-pixels[c-dy]));
        edge[i]=clamp((edge[i]-5)/52);
      }
    }
    // Store group size, acceleration and material release at the first
    // path index of each group. A negative size marks a new interval.
    const size=new Int32Array(n),speed=new Float32Array(n),release=new Float32Array(n);
    let order=new Uint32Array(0);
    const target=new Float32Array(n);
    const compare=(a,b)=>target[a]-target[b]||a-b;
    const workspace=moving?{}:null;
    let ids,starts,lastPoint=-1;
    function prepare(t){
      ({ids,starts}=gravityPaths(pixels,w,h,o,t,workspace||{}));
      lastPoint=t;
      const reach=Math.max(1,scale*(.004+.09*o.erosion)),decay=Math.exp(-1/reach);
      for(let lane=0;lane<starts.length-1;lane++){
        const end=starts[lane+1],start=starts[lane];
        if(end-start>order.length)order=new Uint32Array((end-start)*2);
        const loose=seededNoise(493,Math.floor(lane/(1+Math.floor(o.cohesion*4))));
        const wave=.5+.32*Math.sin(lane*32/starts.length)+.16*Math.sin(lane*81/starts.length);
        const current=loose*(1-o.cohesion)+wave*o.cohesion;
        const crack=seededNoise(632,Math.floor(lane/(1+Math.round(o.cohesion*5))));
        let pos=start;
        while(pos<end){
          if(!mask[ids[pos]]){size[pos++]=0;continue;}
          const first=pos++;
          while(pos<end&&mask[ids[pos]]){
            const i=ids[pos],previous=ids[pos-1];
            // Streams can leave a side of the photo and re-enter it.
            // The missing segment is a barrier, as are protected edges.
            if(flow&&(Math.abs(i%w-previous%w)>3||Math.abs(Math.floor(i/w)-Math.floor(previous/w))>3))break;
            if(limit<255&&boundary(pixels,i*4,previous*4,limit))break;
            pos++;
          }
          if(erode){
            let v=0;
            for(let j=first;j<pos;j++)release[j]=v=Math.max(edge[ids[j]],v*decay);
            v=0;
            for(let j=pos-1;j>=first;j--)release[j]=Math.max(release[j],v=Math.max(edge[ids[j]],v*decay));
          }
          for(let j=first;j<pos;){
            const top=j,origin=ids[j];
            let sum=0;
            do{
              const i=ids[j],c=across===1?i%w:Math.floor(i/w);
              const side=across===1?w:h;
              const l=c&&mask[i-across]?mass[i-across]:mass[i];
              const r=c+1<side&&mask[i+across]?mass[i+across]:mass[i];
              sum+=mass[i]+(.07+.16*o.cohesion)*(l+r-2*mass[i]);
              j++;
            }while(j<pos&&j-top<band&&Math.abs(mass[ids[j]]-mass[origin])<16&&!boundary(pixels,ids[j]*4,ids[j-1]*4,24));
            const m=sum/((j-top)*255);
            size[top]=(top===first?-1:1)*(j-top);
            const grain=seededNoise(824,origin);
            if(erode){
              const erosion=release[top];
              speed[top]=(.16+.93*m)*erosion*(.12+1.46*crack*crack)*(.25+.75*o.erosion);
              release[top]=(.63-.61*erosion)*(.85+.15*grain);
            }else if(flow){
              const drag=.16+.79*o.viscosity;
              speed[top]=(.18+.87*current)*(m*m*(1-drag)+m*drag)*1.7;
              release[top]=.22*(1-current);
            }else{
              speed[top]=m*m*(.8+.56*current)*(radial?2.3:1.15);
              release[top]=.17*(1-current);
            }
          }
        }
      }
    }
    if(!moving)prepare(0);
    return function rank(t,map=new Uint8Array(4*n),strength=o.strength??1){
      if(moving&&lastPoint!==t)prepare(t);
      const force=strength*strength;
      const collapse=Math.min(1,2*t)**.72;
      const rebuild=clamp((t-.5)*2);
      for(let lane=0;lane<starts.length-1;lane++){
        const end=starts[lane+1],start=starts[lane];
        const delay=.38*seededNoise(137,Math.floor(lane/(1+Math.round(o.cohesion*3))))+
          .13*(1+Math.sin(28*lane/starts.length));
        // Packed bands stay in motion while a ragged front locks the
        // original positions in path order, upstream to downstream.
        const front=clamp((rebuild-delay*.62)/(1-delay*.62));
        const width=Math.max(1,scale*(radial ? .12 : flow ? .27 : .19)*(.3+o.cohesion)*(.72+delay));
        let j=start;
        while(j<end){
          if(!size[j]){address(map,ids[j],ids[j],w,false);j++;continue;}
          const first=j;
          let groups=0;
          do{
            order[groups++]=j;
            j+=Math.abs(size[j]);
          }while(j<end&&size[j]>0);
          const length=j-first;
          let dest=first;
          if(groups>1&&t>0&&t<1&&force){
            for(let k=0;k<groups;k++){
              const a=order[k],mid=a-first+.5*Math.abs(size[a]);
              const fall=clamp((collapse-release[a])/(1-release[a]));
              const free=1-smooth(clamp((front*1.38-mid/length)/.38));
              const amount=force*fall*fall*free;
              const projected=mid+length*speed[a]*amount*(1+.38*rebuild);
              // Sediment collects in layers. Order a layer by density as
              // it settles, preserving the offset near either endpoint.
              if(!erode){
                const offset=projected/width+delay;
                const settle=smooth(clamp(2*amount))*(flow ? .98 : .92);
                target[a]=projected+settle*width*(speed[a]*.36-(offset-Math.floor(offset)));
              }else target[a]=projected;
            }
            order.subarray(0,groups).sort(compare);
          }
          for(let k=0;k<groups;k++){
            const a=order[k],stop=a+Math.abs(size[a]);
            for(let b=a;b<stop;b++)address(map,ids[dest++],ids[b],w,length>1);
          }
        }
      }
      return map;
    };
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
    const phases=o.balanceColors?Float64Array.from({length:count},(_,i)=>stripPhase(i)):null;
    for(let i=0;i<masses.length;i++){
      const j=i*4;
      masses[i]=gravityMass(pixels,j,o,phases?.[horizontal?Math.floor(i/w):i%w]);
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
  // Each pair keeps its identity from departure to arrival. The same
  // endpoints drive the source address, target color and trajectory.
  function transportTime(t,o) {
    if(o.distortionTiming!=='custom')return cubicEase(t,o.curve);
    const {start,end}=distortionWindow(o.peakAt,o.linger);
    if(t<start)return .5*smooth(clamp(t/start));
    if(t<=end)return .5;
    return .5+.5*cubicEase(clamp((t-end)/(1-end)),o.curve);
  }

  // Opponent colors, luminance and local contrast. Measure detail at a
  // consistent photo scale instead of matching individual grains.
  function descriptors(p,w,h,through,balance) {
    const n=w*h,r=Math.max(1,Math.round(Math.min(w,h)/240));
    const tone=new Uint8Array(n),red=new Uint8Array(n),blue=new Uint8Array(n),edge=new Uint8Array(n);
    for(let i=0;i<n;i++){
      const j=4*i;
      const coverage=through?p[j+3]/255:1;
      tone[i]=Math.round(sortTone(p,j,through,balance));
      red[i]=((p[j]-p[j+1])*coverage+256)>>1;
      blue[i]=((p[j+2]-p[j+1])*coverage+256)>>1;
    }
    for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){
      const dx=tone[i+Math.min(r,w-1-x)]-tone[i-Math.min(r,x)];
      const dy=tone[i+Math.min(r,h-1-y)*w]-tone[i-Math.min(r,y)*w];
      edge[i]=Math.min(255,Math.abs(dx)+Math.abs(dy));
    }
    return [tone,red,blue,edge];
  }
  // Split two equal-size sets of pixels along a common feature, then
  // recursively match their lower and upper parts. Spatial splits take
  // over as the two palettes narrow. All splits preserve ties.
  function matchPixels(a,b,w,h,mask,o){
    const n=w*h,source=new Uint32Array(n),target=new Uint32Array(n);
    let count=0;
    for(let i=0;i<n;i++)if(mask[i]){source[count]=target[count]=i;count++;}
    const scratch=new Uint32Array(count);
    const bins=new Uint32Array(Math.max(w,h,256));
    const ax=[...a,null,null],bx=[...b,null,null];
    const spatial=.12+.82*o.proximity+.17*o.binding;
    const weights=[1,.82,.82,.31,255*spatial/w,255*spatial/h];
    function value(i,axis,data){
      return axis===4?i%w:axis===5?Math.floor(i/w):data[axis][i];
    }
    function spread(ids,data,axis,lo,hi){
      let low=Infinity,high=-Infinity;
      const stride=Math.max(1,(lo===0&&hi===count)?1:Math.floor((hi-lo)/80));
      for(let j=lo;j<hi;j+=stride){
        const v=value(ids[j],axis,data);
        if(v<low)low=v;
        if(v>high)high=v;
      }
      return high-low;
    }
    function partition(ids,data,axis,lo,hi,mid,cut){
      if(cut<0){
        const length=axis<4?256:axis===4?w:h;
        bins.fill(0,0,length);
        for(let j=lo;j<hi;j++)bins[value(ids[j],axis,data)]++;
        let lower=lo;
        cut=0;
        while(lower+bins[cut]<mid)lower+=bins[cut++];
        let left=lo,right=mid,remaining=mid-lower;
        for(let j=lo;j<hi;j++){
          const id=ids[j],v=value(id,axis,data);
          if(v<cut||(v===cut&&remaining-- > 0))scratch[left++]=id;
          else scratch[right++]=id;
        }
      }else{
        let left=lo,right=mid;
        for(let j=lo;j<hi;j++){
          const id=ids[j];
          if(data[axis][id]<=cut)scratch[left++]=id;
          else scratch[right++]=id;
        }
      }
      ids.set(scratch.subarray(lo,hi),lo);
    }
    function pair(lo,hi,depth){
      const length=hi-lo;
      if(length<=8){
        // Match the last few neighbors directly to resolve color ties.
        for(let i=lo;i<hi-1;i++){
          let best=i,score=Infinity;
          for(let j=i;j<hi;j++){
            let cost=0;
            for(let k=0;k<6;k++){
              const delta=value(source[i],k,ax)-value(target[j],k,bx);
              cost+=weights[k]*weights[k]*delta*delta;
            }
            if(cost<score){best=j;score=cost;}
          }
          const tmp=target[best];target[best]=target[i];target[i]=tmp;
        }
        return;
      }
      let axis=4,score=0;
      for(let k=depth<9?0:4;k<6;k++){
        const sa=spread(source,ax,k,lo,hi),sb=spread(target,bx,k,lo,hi);
        const shared=Math.min(sa,sb);
        const size=(shared+.08*Math.max(sa,sb))*weights[k];
        if(size>score){score=size;axis=k;}
      }
      let mid=lo+(length>>1),cut=-1;
      // A shared gap in the tone histogram can isolate a small moving
      // highlight even when it is much smaller than half the image.
      if(axis<4&&depth<5){
        const ca=new Uint32Array(256),cb=new Uint32Array(256);
        for(let j=lo;j<hi;j++){ca[ax[axis][source[j]]]++;cb[bx[axis][target[j]]]++;}
        let na=0,nb=0,gap=12,prev=-1;
        for(let v=0;v<256;v++){
          if(!ca[v]&&!cb[v])continue;
          if(na&&na===nb&&v-prev>gap){mid=lo+na;cut=prev;gap=v-prev;}
          na+=ca[v];nb+=cb[v];prev=v;
        }
      }
      partition(source,ax,axis,lo,hi,mid,cut);
      partition(target,bx,axis,lo,hi,mid,cut);
      pair(lo,mid,depth+1);pair(mid,hi,depth+1);
    }
    // Look for distinctive bright or dark islands before dividing the
    // picture spatially. Allow sparse antialiased edges inside a tone gap.
    function tail(ids,tone,lo,hi,bright){
      bins.fill(0,0,256);
      for(let j=lo;j<hi;j++)bins[bright?255-tone[ids[j]]:tone[ids[j]]]++;
      const size=hi-lo,noise=Math.floor(size/40000);
      let total=0,last=-1,best=0,gap=16;
      for(let v=0;v<256&&total<=size*.08;v++){
        if(bins[v]>noise){
          if(total>size*.0002&&last>=0&&v-last>gap){best=total;gap=v-last;}
          last=v;
        }
        total+=bins[v];
      }
      return best;
    }
    let lo=0,hi=count;
    if(o.proximity<.9)for(const bright of [true,false]){
      const size=Math.min(tail(source,a[0],lo,hi,bright),tail(target,b[0],lo,hi,bright));
      if(!size)continue;
      const mid=bright?hi-size:lo+size;
      partition(source,ax,0,lo,hi,mid,-1);
      partition(target,bx,0,lo,hi,mid,-1);
      if(bright){pair(mid,hi,1);hi=mid;}
      else {pair(lo,mid,1);lo=mid;}
    }
    pair(lo,hi,0);
    const destination=new Uint32Array(n);
    for(let i=0;i<n;i++)destination[i]=i;
    for(let j=0;j<count;j++)destination[source[j]]=target[j];
    return destination;
  }
  // Project each pair onto its path, then pack along the two screen axes.
  // Counted ranks act as collision resolution. Even at a crossing every
  // selected slot has exactly one occupant, with no holes or overdraw.
  function prepareReconstruction(pixels,guide,w,h,options,matchedPaths){
    if(!guide||guide.length!==pixels.length)throw new Error('Reconstruction needs a second image.');
    const o={...METHOD_DEFAULTS,...options},n=w*h,mask=selection(pixels,w,h,o);
    const horizontal=['left','right'].includes(o.flowDirection);
    const sign=['up','left'].includes(o.flowDirection)?-1:1;
    const span=horizontal?w:h,lanes=horizontal?h:w;
    const across=horizontal?w:1,along=horizontal?1:w;
    const paths=matchedPaths||new Uint8Array(4*n),light=new Uint8Array(n);
    const through=o.alphaMode==='through';
    let count=0;
    for(let i=0;i<n;i++){
      if(!through&&!guide[4*i+3])mask[i]=0;
      count+=mask[i];
    }
    // Preview workers transfer packed matches. Reuse them on the main
    // thread without running the recursive search a second time.
    const dest=matchedPaths?new Uint32Array(n):
      matchPixels(descriptors(pixels,w,h,through,o.balanceColors),descriptors(guide,w,h,through,o.balanceColors),w,h,mask,o);
    const toneA=new Uint8Array(n),toneB=new Uint8Array(n);
    const slots=new Uint32Array(count),counts=new Uint32Array(lanes+1);
    let next=0;
    for(let x=0;x<lanes;x++){
      counts[x]=next;
      for(let y=0;y<span;y++){
        const i=x*across+y*along,j=i*4;
        if(matchedPaths)dest[i]=((paths[j]&63)*256+paths[j+1])+w*(paths[j+2]*256+paths[j+3]);
        else address(paths,i,dest[i],w,!!mask[i]);
        if(!mask[i])continue;
        slots[next++]=i;
        toneA[i]=Math.round(sortTone(pixels,j,through,o.balanceColors));
        toneB[i]=Math.round(sortTone(guide,4*dest[i],through,o.balanceColors));
      }
    }
    counts[lanes]=count;
    const laneKey=new Uint16Array(n),depth=new Uint16Array(n);
    const order=new Uint32Array(count),temp=new Uint32Array(count);
    // Distribute ties across the lane instead of pushing an entire top
    // or bottom section into the next one when two projected lanes meet.
    const precision=Math.min(32,Math.floor(65536/lanes));
    const bins=new Uint32Array(Math.max(256,precision*lanes,4*span));
    const band=new Float32Array(lanes);
    for(let x=0;x<lanes;x++){
      const k=Math.floor(x/o.strandWidth),q=(k+.5)*o.strandWidth/lanes;
      const loose=seededNoise(392,k)-.5;
      const wave=.27*Math.sin(24*q)+.16*Math.sin(57*q+1.8);
      band[x]=loose*(1-.82*o.binding)+wave*o.binding;
    }
    function sortBy(ids,key,out,length){
      bins.fill(0,0,length);
      for(let j=0;j<count;j++)bins[key[ids[j]]]++;
      let offset=0;
      for(let k=0;k<length;k++){
        const total=bins[k];bins[k]=offset;offset+=total;
      }
      for(let j=0;j<count;j++){
        const i=ids[j];out[bins[key[i]]++]=i;
      }
    }
    function rank(t,map=new Uint8Array(4*n)){
      if(count<n)for(let i=0;i<n;i++)if(!mask[i])address(map,i,i,w,false);
      if(t<=0||t>=1){
        for(let j=0;j<count;j++){
          const i=slots[j];address(map,t<=0?i:dest[i],i,w);
        }
        return map;
      }
      const peak=4*t*(1-t),pull=sign*span*o.stretch*peak;
      const extent=1+span*.22*o.stretch*(.45+.9*o.binding);
      const sorting=1-(1-peak)**3;
      for(let j=0;j<count;j++){
        const i=slots[j],d=dest[i];
        const x=horizontal?Math.floor(i/w):i%w,y=horizontal?i%w:Math.floor(i/w);
        const tx=horizontal?Math.floor(d/w):d%w,ty=horizontal?d%w:Math.floor(d/w);
        const drift=(1-t)*band[x]+t*band[tx];
        const u=t+drift*peak*.13;
        const pos=x+(tx-x)*u;
        const subpixel=((y*40503)&65535)/65536;
        laneKey[i]=Math.floor((pos+subpixel)*precision);
        // Both ends of a pair contribute to its position in the streak.
        // High tones overtake low tones along the chosen direction.
        const value=toneA[i]+t*(toneB[i]-toneA[i]);
        light[i]=Math.round(sign>0?value:255-value);
        const projected=y+(ty-y)*u+pull*(.31*(value/255-.5)+.27*drift);
        depth[i]=clamp(Math.round(span+projected*2),0,span*4-1);
      }
      sortBy(slots,laneKey,order,lanes*precision);
      // Keep the run boundaries fixed as time changes. Gradually replace
      // local depth order with tone order and restore it on arrival.
      for(let lane=0;lane<lanes;lane++){
        const width=o.stretch?Math.max(1,extent*(1.2+band[lane])):1;
        const offset=width*(1+band[lane]);
        for(let j=counts[lane];j<counts[lane+1];j++){
          const i=order[j];
          laneKey[i]=lane;
          const v=(depth[i]*.5+offset)/width;
          const run=Math.floor(v);
          depth[i]=run;
          light[i]=Math.round((1-sorting)*(v-run)*255+sorting*light[i]);
        }
      }
      sortBy(order,light,temp,256);
      sortBy(temp,depth,order,span*4);
      sortBy(order,laneKey,temp,lanes);
      for(let j=0;j<count;j++)address(map,slots[j],temp[j],w);
      return map;
    }
    rank.paths=paths;
    return rank;
  }

  // Choose a high-contrast nucleation site from several candidates in
  // each stratum. Faceted distance gives the time at which a growing
  // crystal first reaches a pixel. The earliest arrival owns it.
  function crystalMap(pixels,w,h,o,mask,map) {
    const count=Math.min(w*h,o.seedCount),through=o.alphaMode==='through';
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
          const dx=sortTone(pixels,4*(i+Math.min(radius,w-1-x)),through,o.balanceColors)-sortTone(pixels,4*(i-Math.min(radius,x)),through,o.balanceColors);
          const dy=sortTone(pixels,4*(i+Math.min(radius,h-1-y)*w),through,o.balanceColors)-sortTone(pixels,4*(i-Math.min(radius,y)*w),through,o.balanceColors);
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
    const key=i=>through&&!pixels[4*i+3]?0:1+Math.round(sortTone(pixels,4*i,through,o.balanceColors)*16);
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
    if(newGravity(o))return gravityTime(t,o);
    if(o.algorithm==='reconstruct')return transportTime(t,o);
    const envelope=o.distortionTiming==='custom'?
      distortionAt(t,distortionWindow(o.peakAt,o.linger)):
      Math.sin(Math.PI*cubicEase(t,o.curve));
    const amount=clamp(envelope*o.strength);
    return amount*amount;
  }
  function prepareAnimatedSort(pixels,guide,w,h,settings,matchedPaths){
    const o={...METHOD_DEFAULTS,...settings};
    if(o.algorithm==='gravity')return newGravity(o)?prepareCollapse(pixels,w,h,o):prepareGravity(pixels,w,h,o);
    return prepareReconstruction(pixels,guide,w,h,o,matchedPaths);
  }
  function fluidTime(t,o){
    const custom=o.distortionTiming==='custom',window=custom&&distortionWindow(o.peakAt,o.linger);
    const eased=custom?0:cubicEase(t,o.curve);
    const amount=custom?distortionAt(t,window):t<=0||t>=1?0:Math.sin(Math.PI*eased);
    const exchange=custom ? (t<window.start ? .5*amount : 1-.5*amount) : eased;
    // The envelope controls travel distance. The clock keeps turning the
    // current throughout recovery, including a custom peak plateau.
    const clock=custom?t:.45*t+.55*eased;
    return {distance:.43*amount*o.strength**1.65,clock,exchange};
  }
  function fluidGrid(width,height){
    const scale=Math.min(1,320/Math.max(width,height));
    return [Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale))];
  }
  function blurFluid(data,w,h,radius){
    const tmp=new Float32Array(w*h);
    function pass(src,dst,n,lines,step,stride){
      for(let line=0;line<lines;line++){
        const base=line*stride;
        let sum=0;
        for(let i=-radius;i<n;i++){
          if(i+radius<n)sum+=src[base+(i+radius)*step];
          if(i>radius)sum-=src[base+(i-radius-1)*step];
          if(i>=0)dst[base+i*step]=sum/(1+Math.min(i,radius)+Math.min(n-1-i,radius));
        }
      }
    }
    for(let i=0;i<3;i++){
      pass(data,tmp,w,h,1,w);
      pass(tmp,data,h,w,w,1);
    }
  }
  // Add oblique waves at several scales. Differentiating the sum produces
  // two independent, continuous stirring fields without grid seams.
  function stir(data,w,h,period,amplitude,seed){
    const sx=new Float32Array(w),cx=new Float32Array(w);
    for(let wave=0;wave<6;wave++){
      const angle=wave*2.4+seededNoise(seed,wave)*.8;
      const k=2*Math.PI*(.7+.6*seededNoise(seed,wave+10))/period;
      const phase=6.28*seededNoise(seed,wave+20);
      for(let x=0;x<w;x++){
        const a=(x+.5)*k*Math.cos(angle)+phase;
        sx[x]=Math.sin(a);cx[x]=Math.cos(a);
      }
      for(let y=0;y<h;y++){
        const b=(y+.5)*k*Math.sin(angle);
        const sy=Math.sin(b)*amplitude/k,cy=Math.cos(b)*amplitude/k;
        for(let x=0;x<w;x++)data[y*w+x]+=sy*cx[x]+cy*sx[x];
      }
    }
  }
  // A stream function on a bounded grid keeps the size of the currents
  // independent of export resolution. Its perpendicular gradient runs
  // along features and turns around them, including transparent edges.
  function advectionMap(pixels,width,height,o){
    const [w,h]=fluidGrid(width,height),n=w*h,span=Math.min(w,h);
    const {fluidDetail:detail,fluidViscosity:thick,turbulence}=o;
    const tone=new Float32Array(n),chroma=new Float32Array(n),counts=new Uint32Array(n);
    const mask=selection(pixels,width,height,o),map=new Uint8Array(pixels.length);
    let transparent=false;
    for(let y=0;y<height;y++){
      const row=Math.floor((y+.5)*h/height)*w;
      for(let x=0;x<width;x++){
        const i=y*width+x,j=i*4,k=row+Math.floor((x+.5)*w/width);
        const coverage=pixels[j+3]/255;
        tone[k]+=coverage*(.28+.72*toneAt(pixels,j,o.balanceColors)/255);
        chroma[k]+=coverage*(pixels[j]-.35*pixels[j+1]-.65*pixels[j+2])/255;
        counts[k]++;
        map[j]=mask[i]*255;
        if(coverage<1)transparent=true;
      }
    }
    for(let i=0;i<n;i++){
      tone[i]/=counts[i];chroma[i]/=counts[i];
    }
    const period=Math.max(9,span*.61*Math.pow(.28,detail));
    const r=Math.max(1,Math.round(period*(.038+.105*thick*thick)));
    const large=tone.slice();
    blurFluid(large,w,h,Math.max(1,Math.round(period*.21)));
    blurFluid(tone,w,h,r);
    blurFluid(chroma,w,h,r);
    const fields=new Uint8Array(n*4);
    for(let layer=0;layer<2;layer++){
      const psi=new Float32Array(n);
      for(let i=0;i<n;i++){
        const edge=layer?chroma[i]*.75-tone[i]*.52:tone[i]+.32*chroma[i];
        psi[i]=r*edge*3.7+large[i]*period*(layer ? .44 : .26);
      }
      // Couple the stirring pattern to broad tones and local color.
      const seed=o.fluidSeed+layer*113;
      const force=(.06+.56*turbulence)*(1-.42*thick);
      const currents=new Float32Array(n);
      stir(currents,w,h,period*1.9,force,seed);
      stir(currents,w,h,period,force*.83,seed+37);
      stir(currents,w,h,period*.43,force*turbulence*(1-thick)*1.05,seed+71);
      for(let i=0;i<n;i++){
        psi[i]+=currents[i]*(.83+.34*large[i]+.22*chroma[i]);
      }
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const i=y*w+x;
        const dx=(psi[i+(x<w-1?1:0)]-psi[i-(x?1:0)])*.5;
        const dy=(psi[i+(y<h-1?w:0)]-psi[i-(y?w:0)])*.5;
        const gain=127*(1-.37*thick)/Math.sqrt(1+dx*dx+dy*dy);
        fields[4*i+2*layer]=128+Math.round(dy*gain);
        fields[4*i+2*layer+1]=128-Math.round(dx*gain);
      }
    }
    // A broad, irregular arrival time travels with the pigment for A → B.
    const front=new Float32Array(n);
    stir(front,w,h,Math.max(6,span*.57),1/Math.max(span,1),o.fluidSeed+53);
    stir(front,w,h,period,.65/period,o.fluidSeed+68);
    for(let i=0;i<n;i++)front[i]=clamp(.5+front[i]+.28*(tone[i]-.5));
    for(let y=0;y<height;y++){
      const v=clamp((y+.5)*h/height-.5,0,h-1),y0=Math.floor(v),y1=Math.min(h-1,y0+1);
      for(let x=0;x<width;x++){
        const u=clamp((x+.5)*w/width-.5,0,w-1),x0=Math.floor(u),x1=Math.min(w-1,x0+1);
        const a=front[y0*w+x0]*(1-u+x0)+front[y0*w+x1]*(u-x0);
        const b=front[y1*w+x0]*(1-u+x0)+front[y1*w+x1]*(u-x0);
        const j=4*(y*width+x);
        map[j+1]=Math.round(255*(a+(v-y0)*(b-a)));
        if(transparent&&o.alphaMode==='stop')map[j+2]=255;
      }
    }
    return {map,paths:fields};
  }
  // The gallery is built before WebGL links. Evaluate the same midpoint
  // tracing rule at thumbnail size without compiling a second program on load.
  function fluidThumbnail(pixels,w,h,map,fields,strength){
    const result=new Uint8ClampedArray(pixels.length),steps=28;
    const delta=.43*strength**1.65*Math.min(w,h)/steps;
    const basis=Array.from({length:steps},(_,i)=>{
      const angle=((i+.5)/steps-.5)*2.3;
      return [Math.cos(angle)/127,Math.sin(angle)/127];
    });
    const velocity=(x,y,channel,a,b)=>{
      const at=4*(clamp(Math.floor(y),0,h-1)*w+clamp(Math.floor(x),0,w-1))+channel;
      const d=channel?Math.min(y,h-y):Math.min(x,w-x);
      return ((fields[at]-128)*a+(fields[at+2]-128)*b)*smooth(clamp(d/(.085*Math.min(w,h))));
    };
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const pos=4*(j*w+i);
      let x=i+.5,y=j+.5;
      for(const [a,b] of basis){
        const mx=x-.5*delta*velocity(x,y,0,a,b),my=y-.5*delta*velocity(x,y,1,a,b);
        x-=delta*velocity(mx,my,0,a,b);y-=delta*velocity(mx,my,1,a,b);
      }
      const k=4*(clamp(Math.floor(y),0,h-1)*w+clamp(Math.floor(x),0,w-1));
      const src=map[pos]&&map[k]?k:pos;
      result.set(pixels.subarray(src,src+4),pos);
      if(map[pos+2])result[pos+3]=pixels[pos+3];
    }
    return result;
  }
  function buildMethod(pixels,w,h,settings,guide) {
    const o={...METHOD_DEFAULTS,...settings};
    if(o.algorithm==='reconstruct'||o.algorithm==='gravity'){
      const rank=prepareAnimatedSort(pixels,guide,w,h,o);
      return {map:rank(peakAmount(o)),paths:rank.paths||null};
    }
    if(o.algorithm==='advection')return advectionMap(pixels,w,h,o);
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
    const accept=pixelFilter(options);
    const amount = options.progressive ? clamp(options.strength ?? 1) : 1;
    const limit = Math.max(2, Math.round(height * options.length * (.12 + .88 * amount)));
    const edgeThreshold = 255 * (1 - (options.edgeStop || 0)) ** 2;
    const softThreshold = 255 * (.04 + .96 * amount ** 2);
    const through = options.alphaMode === 'through';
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
      const phase=options.balanceColors?stripPhase(bandIndex):0;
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
          const alpha=pixels[i+3], value=toneAt(pixels,i,options.balanceColors);
          if(!accept(pixels,i,value))continue;
          const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
          const above = paths && y ? ((y-1)*width + pathX(paths,slot-width))*4 : i-width*4;
          if (y && ((paths && (paths[at] & 128)) ||
                    (edgeThreshold < 255 && boundary(guide, i, above, edgeThreshold)) ||
                    (amount < 1 && (!through || (alpha===255 && pixels[above+3]===255)) &&
                     boundary(pixels, i, above, softThreshold)))) {
            map[at+3] = 1; // Temporary break flag, replaced with opaque alpha below.
            if (bandWidth > 1) shared = false;
          }
          let key = options.key === 'brightness' ? value :
            options.key==='saturation' ? saturation(r,g,b,options.balanceColors) : colorKey(r,g,b,options.key);
          if(options.balanceColors&&alpha&&options.key!=='hue'){
            const scale=options.key==='brightness'?255:1;
            key=scale*balanceOrder(pixels,i,key/scale,phase);
          }
          // Keep clear and nearly clear edge samples together, ahead of
          // even solid black. Otherwise antialiasing cuts holes into a fill.
          if (through && alpha < 255) key = alpha < 128 ? (alpha-128)/128 : key*alpha/255;
          keys[y] += key;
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
    requireValue(s && ['stop','through'].includes(s.alphaMode) && METHODS.includes(s.algorithm) && (s.algorithm!=='reconstruct'||edit.two));
    requireValue(['dark','light','saturation'].includes(s.weight) &&
      ['down','up','left','right'].includes(s.gravityDirection) && between(s.cohesion) &&
      ['original','settle','erode','flow','attract'].includes(s.gravityBehavior)&&
      ['one','two','travel'].includes(s.attraction)&&['rebuild','down'].includes(s.gravityPair)&&
      ['erosion','viscosity','pullX','pullY','pullBX','pullBY'].every(key=>between(s[key]))&&
      between(s.turbulence)&&between(s.fluidViscosity)&&between(s.fluidDetail)&&integer(s.fluidSeed,1,999999)&&
      integer(s.seedCount,3,240) && integer(s.crystalSeed,1,999999) && between(s.growth) &&
      integer(s.strandWidth,1,64)&&between(s.stretch)&&between(s.binding)&&between(s.proximity)&&
      ['down','up','left','right'].includes(s.flowDirection)&&
      ['migration','original'].includes(s.colorMode)&&between(s.colorSpread)&&between(s.colorBlending));
    requireValue(s && ['descending','mirror','progressive','useColor','balanceColors','eventsOnly','maskSort','followPhoto']
      .every(key=>typeof s[key] === 'boolean'));
    requireValue(['strength','lower','upper','minSaturation','tolerance','edgeStop','variation','contour','glitchAmount',
      'focusX','focusY','glitchDensity',...GLITCH_FIELDS].every(key=>between(s[key])));
    requireValue(between(s.minLength,0,Math.round(s.length*100-1)/100) && (!s.minLength||!s.variation));
    requireValue(s.lower < s.upper && between(s.length,.03,.8) && between(s.stagger,0,.65) && integer(s.staggerSeed,0,999999) &&
      integer(s.width,1,64) && integer(s.gap,0,48) && integer(s.sortSeed,0,0x7fffffff) &&
      between(s.duration,.5,20) && between(s.hold,0,10) && between(s.peakAt,.05,.95) &&
      between(s.linger,0,.9) && between(s.preRoll,0,.9) && between(s.focusSize,.05,1) &&
      between(s.lookScale,.35,2.5) && integer(s.blockSize,16,160) && between(s.freezeLength,.05,.3) &&
      integer(s.glitchSeed,1,9999) && typeof s.targetColor === 'string' && /^#[a-f0-9]{6}$/i.test(s.targetColor));
    requireValue(['down','still'].includes(s.movement) && ['linked','custom'].includes(s.distortionTiming) &&
      ['brightness','hue','saturation'].includes(s.key) && ['self','other'].includes(s.edgeSource) &&
      ['all','inside','outside','paint','invert','edges','lights','darks','saturated'].includes(s.scope) &&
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
          // Translate the previous tiled match sizes to a distance preference.
          const s=edit.settings;
          if(s.proximity===undefined&&s.locality!==undefined){
            requireValue([0,4,10,24].includes(s.locality)&&between(s.resemblance));
            s.proximity=({0:.18,4:.5,10:.75,24:1})[s.locality];
            delete s.locality;delete s.resemblance;
          }
          if(s.algorithm==='gravity'&&s.gravityBehavior===undefined){
            s.gravityBehavior='original';
            s.gravityPair='down';
          }
          // Previously a transparent pixel always split the sort.
          if(s.alphaMode===undefined)s.alphaMode='stop';
          // Preserve the original highlight-first finish on existing edits.
          if(s.algorithm==='reconstruct'&&s.colorMode===undefined)s.colorMode='original';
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
  root.FlowEngine = { METHOD_DEFAULTS, METHODS, fluidGrid, fluidTime, fluidThumbnail, prepareAnimatedSort, animatedAmount, gravityTime, peakAmount, prepareReconstruction, transportTime, packProject, unpackProject, MAX_VARIATIONS, clamp, smooth, timeline, distortionWindow, distortionAt, buildSort, buildMap, buildFeatures, fittedRect, colorKey, seededNoise, glitchEnvelope, exportDimensions, EXPORT_FPS,
    EASING_SAMPLES, EASING_PRESETS, normalizeCurve, cubicEase, buildEasingLut,
    LOOKS, LOOK_FIELDS, GLITCH_FIELDS, EVENT_TYPES, MAX_EVENTS, eventEnvelope, eventLevels, temporalEventData, eventWindow, eventLanes, effectValues };
  if (typeof module !== 'undefined') module.exports = root.FlowEngine;
})(typeof window === 'undefined' ? globalThis : window);
