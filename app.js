/* Images stay local. Exported frames go only to this project's loopback FFmpeg service. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const { METHOD_DEFAULTS, METHODS, prepareAnimatedSort, animatedAmount, peakAmount, transportTime, clamp, timeline, distortionWindow, distortionAt, buildSort, buildFeatures, fittedRect, effectValues, exportDimensions, EASING_SAMPLES, EASING_PRESETS, normalizeCurve, cubicEase, buildEasingLut,
    LOOKS, LOOK_FIELDS, GLITCH_FIELDS, EVENT_TYPES, MAX_EVENTS, eventEnvelope, eventWindow, eventLanes, seededNoise } = FlowEngine;
  const canvas = $('preview');
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, preserveDrawingBuffer: true });
  if (!gl) {
    $('status').textContent = 'WebGL 2 is unavailable. Open Downstream Dev in a browser with hardware acceleration enabled.';
    $('play').disabled = $('export').disabled = true;
    return;
  }
  const presets = {
    soft: {strength:.4, length:.12, width:1, stagger:.1},
    cascade: {strength:.85, length:.3, width:1, stagger:.25},
    shred: {strength:1, length:.7, width:1, stagger:.55}
  };
  const selectionDefaults = {...METHOD_DEFAULTS, alphaMode:'through', lower:0, upper:1, key:'brightness', descending:false, mirror:false, gap:0, variation:0, contour:0, minLength:0,
    progressive:false, sortSeed:42, edgeStop:0, edgeSource:'self', minSaturation:0, useColor:false, targetColor:'#df824a', tolerance:.18};
  const defaults = { ...presets.cascade, ...selectionDefaults,
    movement:'still', distortionTiming:'linked', peakAt:.5, linger:0, preRoll:0, duration:3, hold:1, easing:'smooth', curve:[...EASING_PRESETS.smooth] };
  const settings = { ...structuredClone(defaults), glitchAmount:0,
    ...Object.fromEntries(GLITCH_FIELDS.map(field=>[field,0])), lookScale:1, focusX:.5,focusY:.5,focusSize:.35,scope:'all',maskSort:true,followPhoto:false,
    blockSize: 64, freezeLength: .18, glitchDensity: .65, glitchRhythm: 'flow', glitchSeed: 42, eventsOnly: false, events: [] };
  const state = { guide:false, picking:null, images: [], sources:[{name:'Sample A',file:null},{name:'Sample B',file:null}], frames: [], maps: [], easingTexture: null, two: false, playing: true, time: 0, last: performance.now(), export: null, renderScale: 1, loading: 0, imageLoads: [0, 0], eventSerial: 0, selectedEvent: null };
  const originalSettings=structuredClone(settings);
  const vertex = `#version 300 es
    in vec2 position;
    out vec2 uv;
    void main() { uv = vec2((position.x+1.0)*0.5, (1.0-position.y)*0.5); gl_Position=vec4(position,0,1); }
  `;
  const fragment = `#version 300 es
    precision highp float;
    precision highp int;
    in vec2 uv;
    out vec4 color;
    uniform highp sampler2D imageA, imageB, mapA, mapB, easeLut, fieldA, fieldB, paintMask, pathA, pathB, fluidLookup;
    uniform bool fluidPair;
    uniform bool curved,gravityPair,gravityRadial,gravityDual,gravityTravel;
    uniform vec4 pullPoints;
    uniform int method;
    uniform float growthDelay;
    uniform vec2 strandDirection;
    uniform float strandWidth, colorSpread, colorBlending;
    uniform float contourAmount;
    uniform bool lockAlpha,balanceColors,maskSort,followPhoto,classicEase,showRange,showChanges,bypass,inPlace,independent,keepAlpha;
    uniform vec2 peakWindow;
    uniform float movementDelay;
    uniform vec2 size, focusPoint;
    uniform float focusSize, lookScale;
    uniform int scope;
    uniform float progress, strength, stagger, sortWidth, sortGap, pixelScale;
    uniform uint staggerSeed;
    uniform vec2 staggerPhase;
    uniform float damage, rgbDrag, sliceTear, echoTrail, glitchDensity, glitchSeed;
    uniform float freezeAmount, timeDisplace, bendAmount, blockDamage, feedbackAmount, blockSize, freezeLength;
    uniform float meltAmount, reliefAmount, vortexAmount, glassAmount, weaveAmount, printAmount;
    uniform vec4 timedEvents[${MAX_EVENTS}];
    float hashValue(uint x) {
      x = (x ^ (x >> 16u)) * 2246822507u;
      x = (x ^ (x >> 13u)) * 3266489909u;
      return float(x ^ (x >> 16u)) / 4294967296.0;
    }
    float random(float n) {
      return hashValue(uint(n)*1597334677u ^ uint(glitchSeed)*3812015801u);
    }
    float easedProgress(float t) {
      if (t <= 0.0) return 0.0;
      if (t >= 1.0) return 1.0;
      if (classicEase) return t*t*(3.0-2.0*t);
      float position = t * ${EASING_SAMPLES - 1}.0;
      float lower = floor(position);
      vec2 a = texture(easeLut, vec2((lower+.5)/${EASING_SAMPLES}.0,.5)).rg;
      vec2 b = texture(easeLut, vec2((lower+1.5)/${EASING_SAMPLES}.0,.5)).rg;
      return mix(dot(a,vec2(65280.0,255.0)),dot(b,vec2(65280.0,255.0)),fract(position))/65535.0;
    }
    float pairTime(float t){
      if(!independent)return easedProgress(t);
      if(t<peakWindow.x)return .5*smoothstep(0.0,peakWindow.x,t);
      if(t<=peakWindow.y)return .5;
      return .5+.5*easedProgress(clamp((t-peakWindow.y)/(1.0-peakWindow.y),0.0,1.0));
    }
    float travelAt(float t) {
      if(inPlace||method==3)return 0.0;
      if(independent)t=clamp((t-movementDelay)/(1.0-movementDelay),0.0,1.0);
      return easedProgress(t);
    }
    vec2 tileGrid() { return size / (blockSize * pixelScale * vec2(1.0, .65)); }
    float tileKey(vec2 coordinate) { vec2 tile=floor(coordinate*tileGrid()); return tile.x+tile.y*4096.0; }
    float stripKey(vec2 coordinate) { return floor(coordinate.x*size.x/max(blockSize*.4*pixelScale,sortWidth*3.0)); }
    // Constant weights and monotone window curves keep held pixels moving forward on release.
    float holdWindow(float t,float begin,float finish,float holdFraction) {
      if(t<=begin||t>=finish)return t;
      float release=begin+(finish-begin)*holdFraction;
      return mix(begin,t,smoothstep(release,finish,t));
    }
    float motionPhase(vec2 coordinate) {
      float t=progress,key=tileKey(coordinate),strip=stripKey(coordinate);
      float tileMask=random(key+417.0)<glitchDensity?1.0:0.0;
      float stripMask=random(strip+227.0)<glitchDensity?1.0:0.0;
      for(int i=0;i<${MAX_EVENTS};i++){
        vec4 e=timedEvents[i];if(e.w<.5)break;if(e.z<=0.0)continue;
        if((e.w<1.5||e.w>2.5)&&tileMask>0.0)t=mix(t,holdWindow(t,e.x,e.y,.65),e.z);
        if(e.w>1.5&&stripMask>0.0&&t>e.x&&t<e.y){
          float u=(t-e.x)/(e.y-e.x);
          float warped=pow(u,exp2((random(strip+751.0)*2.0-1.0)*3.0*e.z));
          t=e.x+warped*(e.y-e.x);
        }
      }
      if(freezeAmount>0.0&&tileMask>0.0){
        float begin=.08+random(key+101.0)*.44;
        float length=freezeLength*(.8+random(key+317.0)*.4);
        float finish=min(.97,begin+length*1.6);
        t=mix(t,holdWindow(t,begin,finish,.625),freezeAmount);
      }
      return clamp(t,0.0,1.0);
    }
    vec2 mirrorUV(vec2 coordinate) { return 1.0-abs(mod(coordinate,2.0)-1.0); }
    const vec3 lumaWeights=vec3(.2126,.7152,.0722);
    const vec3 matte=vec3(.13,.135,.15);
    // Mix coverage with the same weights and coordinates as the colors.
    // Premultiplication keeps the preview matte out of transparent edges.
    vec4 compositePixel(vec4 pixel) {
      if(keepAlpha)return vec4(pixel.rgb*pixel.a,pixel.a);
      return vec4(mix(matte,pixel.rgb,pixel.a),1.0);
    }
    vec4 photo(vec2 coord,bool arriving) {
      return compositePixel(arriving?texture(imageB,coord):texture(imageA,coord));
    }
    // At a protected cutout edge the destination owns the coverage.
    // Read the source RGB before compositing so the matte never travels.
    vec4 sortedPhoto(vec2 dest,vec2 src,bool arriving){
      vec4 ink=arriving?texture(imageB,src):texture(imageA,src);
      if(lockAlpha){
        vec4 base=arriving?texture(imageB,dest):texture(imageA,dest);
        if(ink.a==0.0)ink.rgb=base.rgb;
        ink.a=base.a;
      }
      return compositePixel(ink);
    }
    vec3 onMatte(vec4 pixel) {
      return pixel.rgb+matte*(1.0-pixel.a);
    }
    vec4 outputPixel(vec4 pixel) {
      if(!keepAlpha)return vec4(pixel.rgb,1.0);
      if(pixel.a<.5)return vec4(0.0);
      return vec4(pixel.rgb/pixel.a,1.0);
    }
    vec4 features(vec2 coord,bool arriving) {
      return arriving?texture(fieldB,coord):texture(fieldA,coord);
    }
    float gravityPhase(float p){
      if(!independent)return easedProgress(p);
      if(p<peakWindow.x)return .5*smoothstep(0.0,peakWindow.x,p);
      return .5+.5*smoothstep(peakWindow.y,1.0,p);
    }
    // All conveyor samples share the same transition, even at different offsets.
    float conveyorBlend;
    vec4 conveyor(vec2 q,float p) {
      if(method==3||gravityPair||fluidPair)return mix(photo(q,false),photo(q,true),conveyorBlend);
      return photo(vec2(q.x,fract(q.y-p)),q.y<p);
    }
    // Compare against the same clean frame as Compare, including travel.
    // Swaps between identical colors should stay dark in this view.
    vec4 displayPixel(vec4 result){
      if(!showChanges)return outputPixel(result);
      vec3 original=conveyor(uv,travelAt(progress)).rgb;
      vec3 delta=abs(result.rgb-original);
      float changed=max(delta.r,max(delta.g,delta.b));
      vec3 base=vec3(dot(original,lumaWeights)*.22);
      return vec4(mix(base,vec3(1.0,.53,.21),smoothstep(.5/255.0,.09,changed)),1.0);
    }
    float region(vec2 coord,float p) {
      if(scope==0)return 1.0;
      if(scope<=2) {
        float d=length((coord-focusPoint)*size)/min(size.x,size.y);
        float inside=1.0-smoothstep(.68*focusSize,focusSize,d);
        return scope==1?inside:1.0-inside;
      }
      if(scope==6||scope==7){
        vec2 q=followPhoto?vec2(coord.x,fract(coord.y-p)):coord;
        float paint=texture(paintMask,q).a;
        return scope==6?paint:1.0-paint;
      }
      vec2 q=vec2(coord.x,fract(coord.y-p));
      if(scope==3)return features(q,coord.y<p).a;
      // Use the original straight RGB for color measurements. A transparent
      // export and the composited preview must make the same selection.
      if(balanceColors||scope==8){
        vec4 raw;
        if(method==3||gravityPair||fluidPair){
          vec4 a=texture(imageA,q),b=texture(imageB,q);
          raw=mix(vec4(a.rgb*a.a,a.a),vec4(b.rgb*b.a,b.a),conveyorBlend);
          raw.rgb/=max(raw.a,.00001);
        }else raw=coord.y<p?texture(imageB,q):texture(imageA,q);
        if(raw.a==0.0)return 0.0;
        float hi=max(raw.r,max(raw.g,raw.b)),lo=min(raw.r,min(raw.g,raw.b));
        if(scope==8){
          float denom=balanceColors?min(hi+lo,2.0-hi-lo):hi;
          return smoothstep(.15,.75,(hi-lo)/max(.00001,denom));
        }
        float light=smoothstep(.27,.73,.5*(hi+lo));
        return scope==4?light:1.0-light;
      }
      float light=smoothstep(.27,.73,dot(onMatte(conveyor(coord,p)),lumaWeights));
      return scope==4?light:1.0-light;
    }
    // At each row BA maps photo column -> lane. RG maps lane -> photo
    // column, with a run-break flag in the high bit. Walk the path at the
    // interpolated row so halfway frames also follow the same contour.
    float pathColumn(vec2 pair) {
      vec2 bytes=floor(pair*255.0+.5);
      return (mod(bytes.x,128.0)*256.0+bytes.y+.5)/size.x;
    }
    vec2 laneUV(vec2 q,bool arriving) {
      if(!curved)return q;
      vec4 path=arriving?texture(pathB,q):texture(pathA,q);
      return vec2(pathColumn(path.ba),q.y);
    }
    // The turn at the end of each run lets a color front fan out from a
    // short segment without a hard seam where the next strand starts.
    float strandPhase(float lane){
      return hashValue(uint(lane+2.0)*1597334677u ^ 3812015801u);
    }
    float strandFront(float phase){
      float u=fract(phase);
      return min(u/.78,(1.0-u)/.22);
    }
    // Give each group its own run length. Use the same front on both
    // sides of a boundary so adjacent groups influence one another.
    float strandArrival(float lane,float depth){
      float rate=1.08+1.32*strandPhase(lane+36217.0);
      return strandFront(depth*rate+strandPhase(lane));
    }
    float migration(vec2 q,vec2 source,vec2 target,float p,float t){
      // Keep independent timing's still interval. Let the motion curve
      // influence color without compressing all the changes into its peak.
      float clock=p;
      if(independent){
        clock=.5*min(p/peakWindow.x,1.0)+.5*max((p-peakWindow.y)/(1.0-peakWindow.y),0.0);
      }
      clock=mix(clock,t,.28);
      vec2 across=abs(strandDirection.yx);
      float column=floor(dot(q*size,across));
      float lane=floor(column/strandWidth);
      float travel=smoothstep(.005,.32,length(target-source));
      // Follow a portion of the pair's actual path. Long trips pick up
      // color earlier. Fine strands inside a band share its overall timing.
      float depth=.5+dot(mix(q,(source+target)*.5,.19),strandDirection);
      depth+=(strandPhase(column+19753.0)-.5)*.038;
      float front=strandArrival(lane,depth);
      float neighbors=.5*(strandArrival(lane-1.0,depth)+strandArrival(lane+1.0,depth));
      front=mix(front,neighbors,.15);
      // Stay inside the leg even for a sharp exchange at maximum spread.
      float shift=front*(1.0-front)*.54*(.5-travel);
      float center=mix(.5,.01+.98*(front+shift),colorSpread);
      float width=colorBlending*mix(.57,.23,travel);
      if(width==0.0)return step(center,clock);
      return smoothstep(max(0.0,center-width),min(1.0,center+width),clock);
    }
    vec2 gravitySource(sampler2D addresses,vec2 q){
      vec4 bytes=floor(texture(addresses,q)*255.0+.5);
      return (mod(bytes.rb,64.0)*256.0+bytes.ga+.5)/size;
    }
    // The two images settle separately. A ragged front follows the fall
    // paths and reveals the incoming sort before it finishes rebuilding.
    vec4 rebuildGravity(vec2 q,float p){
      vec2 a=gravitySource(mapA,q),b=gravitySource(mapB,q);
      float t=gravityPhase(p);
      float depth=.5+dot(q-.5,strandDirection);
      float lane=dot(q*size,abs(strandDirection.yx));
      if(gravityRadial){
        vec2 center=pullPoints.xy;
        if(gravityTravel)center=mix(center,pullPoints.zw,t);
        vec2 delta=(q-center)*size;
        vec2 other=(q-pullPoints.zw)*size;
        if(gravityDual&&length(other)<length(delta))delta=other;
        depth=1.0-clamp(length(delta)/(.62*length(size)),0.0,1.0);
        lane=(atan(delta.y,delta.x+.00001)+3.142)*min(size.x,size.y)*.35;
      }
      float offset=strandPhase(floor(lane/3.0))-.5;
      float weight=clamp(.19+.56*depth+.26*offset+.14*(dot(b-a,strandDirection)),.1,.9);
      float k=smoothstep(weight-.095,weight+.095,t);
      return mix(sortedPhoto(q,a,false),sortedPhoto(q,b,true),mix(t,k,strength));
    }
    // Average a narrow set of samples only where a stretched filament
    // crosses several source pixels. Flat and resting areas stay pixel sharp.
    vec4 pigment(vec2 q,vec2 src,vec2 spread,bool arriving,float allowed,bool lockCoverage){
      if(lockCoverage){
        // Keep antialiased opacity anchored to the original silhouette.
        vec4 fixedEdge=arriving?texture(imageB,q):texture(imageA,q);
        if(allowed>.5)fixedEdge.rgb=arriving?texture(imageB,src).rgb:texture(imageA,src).rgb;
        return compositePixel(fixedEdge);
      }
      vec4 center=photo(mix(q,src,allowed),arriving);
      if(allowed<.5 || dot(spread*size,spread*size)<.24)return center;
      vec2 lo=src-spread,hi=src+spread;
      float keepLo=arriving?texture(mapB,lo).r:texture(mapA,lo).r;
      float keepHi=arriving?texture(mapB,hi).r:texture(mapA,hi).r;
      return center+.3*((photo(lo,arriving)-center)*keepLo+(photo(hi,arriving)-center)*keepHi);
    }
    // Both photos share a moving coordinate system. The irregular boundary
    // between them follows that same path, carrying the incoming color with it.
    vec4 advect(vec2 q,float p){
      float travel=fluidPair?0.0:travelAt(p);
      q.y=fract(q.y-travel);
      vec4 bytes=floor(texture(fluidLookup,q)*255.0+.5);
      vec2 src=(bytes.xy*256.0+bytes.zw)/65535.0;
      vec3 a=texture(mapA,q).rgb;
      vec2 movedA=texture(mapA,src).rg;
      float allowA=step(.5,min(a.r,movedA.r));
      vec2 dx=dFdx(src),dy=dFdy(src);
      vec2 spread=(dot(dx*size,dx*size)>dot(dy*size,dy*size)?dx:dy)*.32;
      if(dot(spread,spread)>.04)spread=vec2(0.0); // Conveyor seam.
      vec4 first=pigment(q,src,spread,false,allowA,a.b>.5);
      if(!fluidPair)return first;
      vec3 b=texture(mapB,q).rgb;
      vec2 movedB=texture(mapB,src).rg;
      float allowB=step(.5,min(b.r,movedB.r));
      vec4 second=pigment(q,src,spread,true,allowB,b.b>.5);
      float t=gravityPhase(p);
      float center=.09+.82*(.65*movedA.g+.35*movedB.g);
      float arrival=smoothstep(center-.09,center+.09,t);
      return mix(first,second,mix(t,arrival,smoothstep(0.0,.65,strength)*max(allowA,allowB)));
    }
    // A plain sort path is also the base under the spatial mask.
    vec4 flowSample(vec2 coordinate, float phase, float offsetAmount) {
      coordinate = clamp(coordinate, vec2(0.5)/size, vec2(1.0)-vec2(0.5)/size);
      // Match buildMap's integer bands, including the partial band at the right.
      float stride = sortWidth + sortGap;
      float column = floor(coordinate.x * size.x / stride);
      float left = column * stride;
      float center = (left + min(left + sortWidth, size.x)) * 0.5 / size.x;
      // Zero keeps the original delay pattern for existing edits.
      float jitter = staggerSeed == 0u ? fract(sin(column*127.1+311.7)*43758.5453)
        : hashValue(uint(column)*1597334677u ^ staggerSeed*3812015801u);
      float delay = (0.55*jitter + 0.45*(0.5+0.5*sin(center*11.0+staggerPhase.x))) * stagger;
      // Delay adjacent columns smoothly when following contours. Independent
      // per-column jitter would shear a curved path into vertical slivers.
      if(curved){
        float wave=staggerSeed==0u ? .5+.23*sin(center*8.0)+.075*sin(center*21.0+1.8)
          : .5+.23*sin(center*8.0+staggerPhase.x)+.075*sin(center*21.0+1.8+staggerPhase.y);
        delay=mix(delay,wave*stagger,smoothstep(0.0,.24,contourAmount));
      }
      float p = clamp((phase-delay)/(1.0-stagger),0.0,1.0);
      if(!curved && sortGap>0.0 && coordinate.x*size.x >= left+sortWidth) p=phase;
      if(offsetAmount>0.0&&random(stripKey(coordinate)+227.0)<glitchDensity)
        p=pow(p,exp2((random(stripKey(coordinate)+751.0)*2.0-1.0)*3.0*offsetAmount));
      if(method==4)return advect(coordinate,p);
      if(method==3){
        // mapA maps a screen slot to a particle. pathA stores its permanent
        // endpoint in B. Both photographs follow the same moving particle.
        vec4 bytes=floor(texture(mapA,coordinate)*255.0+.5);
        vec2 source=(mod(bytes.rb,64.0)*256.0+bytes.ga+.5)/size;
        vec4 pair=floor(texture(pathA,source)*255.0+.5);
        vec2 target=(mod(pair.rb,64.0)*256.0+pair.ga+.5)/size;
        vec4 a=sortedPhoto(coordinate,source,false),b=sortedPhoto(coordinate,target,true);
        float t=pairTime(p);
        if(colorSpread>=0.0){
          if(bytes.r<128.0)return mix(a,b,t);
          return mix(a,b,migration(coordinate,source,target,p,t));
        }
        float start=.12+.45*(1.0-dot(onMatte(b),lumaWeights));
        return mix(a,b,smoothstep(start,start+.31,t));
      }
      if(gravityPair)return rebuildGravity(coordinate,p);
      float localPhase=p;
      p = independent ? travelAt(p) : easedProgress(p);
      float envelope;
      if(independent){
        envelope=smoothstep(0.0,peakWindow.x,localPhase)*(1.0-smoothstep(peakWindow.y,1.0,localPhase));
      }else{
        envelope=p<=0.0||p>=1.0 ? 0.0 : sin(p*3.14159265359);
      }
      if(inPlace)p=0.0;
      bool arriving = coordinate.y < p;
      float localY = arriving ? coordinate.y-p+1.0 : coordinate.y-p;
      vec2 localUV = vec2(coordinate.x, clamp(localY, 0.5/size.y, 1.0-0.5/size.y));
      vec2 lane=laneUV(localUV,arriving);
      vec4 encoded = arriving ? texture(mapB, lane) : texture(mapA, lane);
      if(method==1||method==2){
        if(encoded.r<.5 || strength<=0.0)return photo(localUV,arriving);
        vec4 bytes=floor(encoded*255.0+.5);
        vec2 source=(mod(bytes.rb,64.0)*256.0+bytes.ga+.5)/size;
        float amount=strength*envelope;
        if(method==1)return sortedPhoto(localUV,source,arriving);
        vec2 front=arriving?texture(pathB,localUV).rg:texture(pathA,localUV).rg;
        float arrival=dot(front,vec2(65280.0,255.0))/65535.0;
        float delay=.93*growthDelay*arrival;
        float span=1.0-.93*growthDelay;
        float t=smoothstep(delay,delay+span,amount);
        // Grow out from each nucleus without sampling through another cell.
        return mix(photo(localUV,arriving),sortedPhoto(localUV,source,arriving),t);
      }
      float sortedY = (encoded.r*255.0*256.0 + encoded.g*255.0)/65535.0;
      sortedY = (sortedY*(size.y-1.0)+0.5)/size.y;
      // Interpolate sampling coordinates, creating streaks without a color crossfade.
      float sampledY = mix(localUV.y, sortedY, strength*envelope);
      vec2 sampleUV = vec2(coordinate.x, clamp(sampledY,0.5/size.y,1.0-0.5/size.y));
      if(curved && encoded.b>.5){
        vec2 point=vec2(lane.x,sampleUV.y);
        vec4 path=arriving?texture(pathB,point):texture(pathA,point);
        sampleUV.x=pathColumn(path.rg);
      }
      return sortedPhoto(localUV,sampleUV,arriving);
    }
    vec4 flowSample(vec2 coordinate, float phase) {
      return flowSample(coordinate,phase,timeDisplace);
    }
    float laneNoise(float x){
      float i=floor(x);
      return mix(random(i),random(i+1.0),smoothstep(0.0,1.0,fract(x)));
    }
    vec4 melt(vec4 base,vec2 coord,float travel,float t,float amount) {
      float lane=coord.x*size.x/(pixelScale*lookScale);
      float speed=.12+.54*laneNoise(211.0+lane/31.0)+.34*laneNoise(831.0+lane/4.0);
      float filament=random(573.0+floor(lane));
      // A bounded offset makes an uneven leading edge. Its derivative stays
      // positive so even the slowest filament still moves down.
      float front=travel+travel*(1.0-travel)*(speed*1.48+.39*filament-.92);
      vec2 q=vec2(coord.x,fract(coord.y-front));
      vec4 data=features(q,coord.y<front);
      float packedG=floor(data.g*255.0+.5);
      float y=(floor(data.r*255.0+.5)*4.0+floor(packedG/64.0)+.5)/float(textureSize(fieldA,0).y);
      float distanceDown=max(0.0,q.y-y);
      float extent=(.03+.45*speed*speed+.12*filament)*(.7+.3*sin(t*9.0+4.0*speed));
      float wet=1.0-smoothstep(.70*extent,extent,distanceDown);
      float coverage=smoothstep(.05,.75,mod(packedG,64.0)/63.0)*wet;
      float from=mix(q.y,y,coverage);
      vec4 ink=photo(vec2(q.x,from),coord.y<front);
      ink.rgb*=.85+.25*filament+.18*pow(speed,4.0);
      vec4 sheet=conveyor(coord,front);
      return mix(base,mix(sheet,ink,coverage),amount*(.85+.15*coverage));
    }
    vec2 twist(vec2 q,float t,float amount) {
      vec2 d=(q-focusPoint)*size;
      float radius=length(d)/min(size.x,size.y);
      float r=radius/(lookScale*.66);
      float angle=amount*(3.1+3.5*t)*exp(-r*r*2.1);
      mat2 spin=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
      float ripple=sin(35.0*r-13.0*t)*.075;
      return mirrorUV(focusPoint+spin*d*(1.0+amount*(ripple-.28)*exp(-r*r))/size);
    }
    // The two closest jittered cell centers give a stable beveled edge.
    vec3 shard(inout vec2 coord,float t,float amount) {
      vec2 cells=size/(pixelScale*lookScale*vec2(77.0,110.0));
      vec2 z=(coord-vec2(0.0,t*.62))*cells;
      vec2 origin=floor(z),local=fract(z);
      float first=9.0,second=9.0,winner=0.0;
      vec2 delta=vec2(0.0);
      for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
        vec2 shift=vec2(i,j);
        float id=dot(origin+shift,vec2(1.0,4096.0))+2097152.0;
        vec2 v=shift+.12+.76*vec2(random(id),random(id+701.0))-local;
        float d=dot(v,v);
        if(d<first){second=first;first=d;delta=v;winner=id;}
        else second=min(second,d);
      }
      float edge=sqrt(second)-sqrt(first);
      float rim=1.0-smoothstep(.0,.038,edge);
      vec2 normal=vec2(random(winner+913.0),random(winner+1013.0))-.5;
      float shine=dot(normal,normalize(vec2(.5,-.9)))+.25*delta.x;
      vec2 offset=normal*vec2(1.45,2.4)+delta*(.15+shine*.52);
      coord=mirrorUV(coord+amount*(offset+rim*normal*.4)/cells);
      return vec3(shine,rim,normal.x);
    }
    // Draw successive height profiles back to front. The crests closer to
    // the viewer hide the lower lines, like a moving wireframe relief.
    vec3 relief(vec3 base,vec2 coord,float travel,float t) {
      float spacing=11.0*pixelScale*lookScale/size.y;
      float scan=(coord.y-travel)/spacing;
      float row=floor(scan);
      vec3 ink=vec3(.018,.025,.046);
      for(int i=0;i<=9;i++){
        float r=row+float(i);
        float y=r*spacing;
        vec2 q=vec2(coord.x,fract(y));
        vec3 c=photo(q,y<0.0).rgb;
        float light=features(q,y<0.0).b;
        float d=scan-r+light*7.6+.25*sin(light*17.0+coord.x*24.0-t*8.0);
        float line=1.0-smoothstep(.008,.145,abs(d));
        float pulse=.55+.45*cos(r*.24-t*11.0+light*4.0);
        vec3 hue=mix(vec3(.12,.56,.84),vec3(1.0,.41,.16),smoothstep(.32,.68,light));
        vec3 thread=mix(hue,c,.25)*(.66+.65*pulse);
        ink=mix(ink,vec3(.012,.018,.034)+base*.12,smoothstep(-.12,.03,d));
        ink+=thread*(1.25*line+.30*exp(-abs(d)*3.0))+.2*line*base;
      }
      return ink;
    }
    vec4 weave(vec2 q,float t) {
      vec2 threads=(q-vec2(0.0,t*.44))*size/(pixelScale*lookScale*vec2(11.0,9.0));
      vec2 df=fract(threads)-.5;
      vec2 cell=floor(threads);
      float crossOver=mod(cell.x+cell.y,2.0);
      float gap=smoothstep(.40,.50,mix(abs(df.y),abs(df.x),crossOver));
      float over=mix(crossOver,1.0-crossOver,gap);
      float offset=.06+.21*random(cell.x+319.0);
      float warp=travelAt(max(0.0,t-offset));
      float weft=travelAt(min(1.0,t+.09+.16*random(cell.y+4096.0)));
      vec4 a=conveyor(q-vec2(.0,.08*df.x*df.x),warp);
      vec4 b=conveyor(q+vec2(.055*df.y*df.y,.0),weft);
      float across=mix(df.y,df.x,over),along=mix(df.x,df.y,over);
      float sheen=.72+.29*cos(6.0*across)+.16*cos(6.0*along);
      vec4 fiber=mix(b,a,over);
      fiber.rgb=fiber.rgb*sheen+.13*exp(-100.0*(across+.16)*(across+.16))*fiber.a;
      return fiber;
    }
    float plate(vec2 v,float angle,float ink) {
      vec2 s=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*v;
      vec2 df=fract(s)-.5;
      float radius=.59*sqrt(clamp(ink,0.0,1.0));
      return smoothstep(-.05,.05,radius-length(df))*smoothstep(0.0,.035,ink);
    }
    vec3 halftone(vec3 base,vec2 q,float travel,float t) {
      vec2 grid=(q-vec2(0.0,travel))*size/(pixelScale*lookScale*8.0);
      vec2 slip=vec2(1.5*sin(8.0*t),cos(t*12.0));
      vec3 c=mix(base,conveyor(q,travel).rgb,.68);
      vec3 inks=clamp(1.0-(c-.10)*1.24,0.0,1.0);
      float k=min(inks.x,min(inks.y,inks.z))*.82;
      inks=(inks-k)/(1.0-k);
      float edge=features(vec2(q.x,fract(q.y-travel)),q.y<travel).a;
      float cyan=plate(grid+slip,.26,inks.x);
      float magenta=plate(grid-slip,1.31,inks.y);
      float yellow=plate(grid,0.0,inks.z);
      float black=plate(grid,.7854,k);
      vec3 paper=vec3(1.0,.934,.805);
      paper*=mix(vec3(1.0),vec3(.03,.68,.84),cyan);
      paper*=mix(vec3(1.0),vec3(.96,.12,.42),magenta);
      paper*=mix(vec3(1.0),vec3(1.0,.87,.07),yellow);
      return mix(paper,vec3(.048,.034,.095),max(black,.93*edge));
    }
    void main() {
      if(method==-1){color=texture(imageA,uv);return;}
      if(method==3)conveyorBlend=pairTime(progress);
      else if(gravityPair||fluidPair)conveyorBlend=gravityPhase(progress);
      // Every disturbance is derived from timeline position and seed, never previous draws.
      if(bypass){color=conveyor(uv,travelAt(progress));return;}
      if(showRange){
        float p=travelAt(progress);
        vec2 q=vec2(uv.x,fract(uv.y-p));
        vec4 source=uv.y<p?texture(imageB,q):texture(imageA,q);
        vec3 base=mix(matte,source.rgb,source.a);
        vec2 lane=laneUV(q,uv.y<p);
        vec4 mapped=uv.y<p?texture(mapB,lane):texture(mapA,lane);
        float eligible=source.a==0.0?0.0:(method==0?mapped.b:step(.5,mapped.r));
        if(maskSort)eligible*=region(uv,p);
        color=vec4(mix(vec3(dot(base,lumaWeights)*.24),mix(base,vec3(.13,.76,.83),.33),eligible),1.0);
        return;
      }
      if(progress<=0.0||progress>=1.0){
        color=displayPixel(photo(uv,progress>=1.0));
        return;
      }
      float position=travelAt(progress);
      float mask=region(uv,position);`;
  // The driver can inline the whole sort at every FX sample. Keep just
  // one sample in the initial program, with the same timing and masks.
  const sortFragment=fragment+`
      vec4 result=flowSample(uv,progress,0.0);
      if(maskSort&&mask<1.0)result=mix(conveyor(uv,position),result,mask);
      color=displayPixel(result);
    }
  `;
  const effectsFragment=fragment+`
      vec4 background=vec4(0.0);
      if(mask<1.0)background=maskSort?conveyor(uv,position):flowSample(uv,progress,0.0);
      if(mask<=0.0){color=displayPixel(background);return;}
      float phase=motionPhase(uv);
      float travel=travelAt(phase);
      float power=damage*glitchDensity;
      float tick = floor(phase * 24.0);
      float band = floor(uv.y * size.y / max(4.0*pixelScale, sortWidth));
      float bandMask = random(band + tick*131.0 + 17.0) < glitchDensity ? 1.0 : 0.0;
      vec2 coordinate = uv;
      if(vortexAmount>0.0)coordinate=twist(coordinate,phase,power*vortexAmount);
      vec3 facet=vec3(0.0);
      if(glassAmount>0.0)facet=shard(coordinate,phase,power*glassAmount);
      if(bendAmount>0.0&&damage>0.0){
        float wave=sin(uv.y*18.0-phase*13.0+sin(uv.x*7.0+phase*5.0)*2.0);
        float fold=sin(uv.x*16.0+uv.y*9.0-phase*7.0);
        coordinate.x+=(wave+.55*fold)*.12*bendAmount*power;
      }
      coordinate.x += (random(band+tick*197.0+913.0)-0.5) * 0.18 * sliceTear * damage * bandMask;
      float cell=tileKey(uv),blockMask=random(cell+tick*53.0+619.0)<glitchDensity?1.0:0.0;
      float corruption=blockDamage*damage*blockMask;
      if(corruption>0.0){
        vec2 block=floor(coordinate*tileGrid());
        vec2 shift=floor(vec2(random(cell+tick*71.0+11.0),random(cell+tick*79.0+29.0))*7.0)-3.0;
        vec2 shifted=coordinate+shift/tileGrid();
        float steps=2.0+floor((1.0-corruption)*18.0);
        vec2 quantized=(block+(floor(fract(shifted*tileGrid())*steps)+.5)/steps)/tileGrid();
        coordinate=mix(coordinate,shifted*.35+quantized*.65,corruption);
      }
      if(any(lessThan(coordinate,vec2(0.0)))||any(greaterThan(coordinate,vec2(1.0))))coordinate=mirrorUV(coordinate);
      vec4 result = flowSample(coordinate, phase);
      if (damage > 0.0 && rgbDrag > 0.0) {
        float split = rgbDrag * damage * 0.05 * bandMask;
        result.r = flowSample(coordinate + vec2(split*.3, split), phase).r;
        result.b = flowSample(coordinate - vec2(split*.3, split*.7), phase).b;
      }
      if (damage > 0.0 && echoTrail > 0.0) {
        // Analytic echoes of earlier phases keep backward scrubbing and export identical.
        vec4 nearEcho = flowSample(coordinate, max(0.0, phase-0.045));
        vec4 farEcho = flowSample(coordinate, max(0.0, phase-0.095));
        float echoMask = smoothstep(1.0-glitchDensity-0.08, 1.0-glitchDensity+0.08, random(band+71.0));
        if (glitchDensity <= 0.0) echoMask = 0.0;
        if (glitchDensity >= 1.0) echoMask = 1.0;
        result = mix(result, result*.52 + nearEcho*.30 + farEcho*.18, damage*echoTrail*echoMask);
      }
      if(corruption>0.0){
        float levels=3.0+(1.0-corruption)*29.0;
        vec3 quantized=floor(result.rgb*levels+.5)/levels;
        vec3 chroma=flowSample(coordinate+vec2(1.25/tileGrid().x,0.0),phase).rgb;
        float luma=dot(result.rgb,vec3(.2126,.7152,.0722));
        float otherLuma=dot(chroma,vec3(.2126,.7152,.0722));
        result.rgb=mix(result.rgb,quantized*.5+(chroma-otherLuma+luma)*.5,corruption*.9);
        if(random(cell+tick*61.0+983.0)<.14)result=mix(result,flowSample((floor(uv*tileGrid())+.5)/tileGrid(),phase),corruption);
      }
      if(feedbackAmount>0.0&&damage>0.0&&random(cell+881.0)<glitchDensity){
        vec2 repeated=coordinate;
        float angle=(random(cell+953.0)-.5)*.32;
        mat2 turn=mat2(cos(angle),-sin(angle),sin(angle),cos(angle));
        vec4 accumulation=result;float weight=1.0,normalizer=1.0;
        for(int i=0;i<4;i++){
          repeated=turn*((repeated-.5)*(1.18+feedbackAmount*.3))+.5+vec2(.045,-.025)*float(i+1);
          if(i==1||i==3)repeated.x=1.0-repeated.x;
          weight*=.68;
          accumulation+=flowSample(mirrorUV(repeated),max(0.0,phase-.04*float(i+1)))*weight;
          normalizer+=weight;
        }
        result=mix(result,accumulation/normalizer,feedbackAmount*damage*.95);
      }
      if(meltAmount>0.0)result=melt(result,coordinate,travel,phase,power*meltAmount);
      if(weaveAmount>0.0)result=mix(result,weave(coordinate,phase),power*weaveAmount*.88);
      // Color-only treatments keep the moving silhouette.
      if(reliefAmount>0.0)result.rgb=mix(result.rgb,relief(result.rgb,coordinate,travel,phase)*result.a,power*reliefAmount);
      if(printAmount>0.0)result.rgb=mix(result.rgb,halftone(result.rgb,coordinate,travel,phase)*result.a,power*printAmount);
      if(glassAmount>0.0) {
        vec3 refraction=facet.x*vec3(.18,.22,.25)+facet.z*vec3(.15,0.0,-.12);
        result.rgb+=power*glassAmount*(refraction+facet.y*(.32+refraction))*result.a;
      }
      if(mask<1.0)result=mix(background,result,mask);
      color=displayPixel(result);
    }
  `;
  const parallel=gl.getExtension('KHR_parallel_shader_compile');
  function linkProgram(source) {
    const program=gl.createProgram();
    for(const [type,code] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,source]]){
      const shader=gl.createShader(type);
      gl.shaderSource(shader,code);gl.compileShader(shader);
      gl.attachShader(program,shader);gl.deleteShader(shader);
    }
    gl.bindAttribLocation(program,0,'position');
    gl.linkProgram(program);
    return program;
  }
  // Start linking while the CPU prepares the sample images and sort maps.
  const sortProgram=linkProgram(sortFragment);
  const buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
  const samplers=['imageA','imageB','mapA','mapB','easeLut','fieldA','fieldB','paintMask','pathA','pathB','fluidLookup'];
  const flags=['lockAlpha','balanceColors','keepAlpha','classicEase','showRange','showChanges','bypass','inPlace','independent','curved','gravityPair','gravityRadial','gravityDual','gravityTravel'];
  function renderer(program){
    if(!gl.getProgramParameter(program,gl.LINK_STATUS)){
      const logs=(gl.getAttachedShaders(program)||[]).map(shader=>gl.getShaderInfoLog(shader));
      logs.push(gl.getProgramInfoLog(program));
      gl.deleteProgram(program);
      throw new Error(logs.filter(Boolean).join('\n')||'Shader link failed.');
    }
    gl.useProgram(program);
    const names=[...samplers,...flags,'fluidPair','pair','distanceScale','clockTime','exchange','method','pullPoints','strandDirection','strandWidth','colorSpread','colorBlending','growthDelay','size','progress','strength','stagger','staggerSeed','staggerPhase','sortWidth','sortGap','contourAmount','peakWindow','movementDelay','pixelScale','damage',...GLITCH_FIELDS,'blockSize','freezeLength','glitchDensity','glitchSeed','timedEvents[0]','focusPoint','focusSize','lookScale','scope','maskSort','followPhoto'];
    const uniforms=Object.fromEntries(names.map(name=>[name,gl.getUniformLocation(program,name)]));
    samplers.forEach((name,i)=>gl.uniform1i(uniforms[name],i));
    return {program,uniforms};
  }
  let sortRenderer,fxRenderer,fxStarted=false,fxError='';
  // Link only on demand. Reloading with a link in flight can block the
  // next page while Chrome tears down the old graphics context.
  function prepareEffects(){
    if(fxStarted)return;
    fxStarted=true;
    const program=linkProgram(effectsFragment);
    function check(){
      if(gl.isContextLost())return;
      // Even querying LINK_STATUS or a uniform too early can stall the page.
      if(parallel&&!gl.getProgramParameter(program,parallel.COMPLETION_STATUS_KHR)){
        setTimeout(check,50);return;
      }
      try{fxRenderer=renderer(program);}
      catch(error){fxError='Could not prepare FX. '+error.message;}
      updateAvailability();
      if(state.export||buildingPreview)return;
      scheduleThumbnails();render();
    }
    setTimeout(check,0);
  }

  // Integrate trajectories into a lookup texture once per frame. Keeping
  // this out of flowSample avoids tracing every echo and FX tap separately.
  // The lookup stores coordinates, never blurred or previously rendered color.
  const fluidFragment=`#version 300 es
    precision highp float;
    uniform highp sampler2D pathA,pathB;
    uniform vec2 size;
    uniform float distanceScale,clockTime,exchange;
    uniform bool pair;
    out vec4 color;
    vec2 velocity(vec2 q,vec2 basis){
      vec4 v=texture(pathA,q);
      if(pair)v=mix(v,texture(pathB,q),exchange);
      v=(v*255.0-128.0)/127.0;
      vec2 rim=min(q,1.0-q)*size/min(size.x,size.y);
      return (basis.x*v.xy+basis.y*v.zw)*smoothstep(vec2(0),vec2(.085),rim);
    }
    void main(){
      // Texture row zero is the top of the image, including in this target.
      vec2 q=gl_FragCoord.xy/size;
      const int steps=28;
      vec2 dt=distanceScale*min(size.x,size.y)/(size*float(steps));
      for(int i=0;i<steps;i++){
        float s=(float(i)+.5)/float(steps);
        float angle=(clockTime-.5)*4.2+(s-.5)*2.3;
        vec2 basis=vec2(cos(angle),sin(angle));
        vec2 mid=q-.5*dt*velocity(q,basis);
        q-=dt*velocity(mid,basis);
      }
      vec2 code=floor(clamp(q,0.0,1.0)*65535.0+.5);
      color=vec4(floor(code/256.0),mod(code,256.0))/255.0;
    }
  `;
  let fluidRenderer,fluidTarget;
  function releaseFlow(){
    if(!fluidTarget)return;
    gl.deleteFramebuffer(fluidTarget.fbo);
    gl.deleteTexture(fluidTarget.lookup);
    fluidTarget=null;
  }
  function traceFlow(width,height,a,b,phase,options){
    if(!fluidRenderer)fluidRenderer=renderer(linkProgram(fluidFragment));
    // The six FX swatches sample the same underlying trajectories.
    const {distance,clock,exchange}=FlowEngine.fluidTime(phase,options);
    if(fluidTarget&&fluidTarget.width===width&&fluidTarget.height===height&&
       fluidTarget.a===a&&fluidTarget.b===b&&fluidTarget.distance===distance&&
       fluidTarget.clock===clock&&fluidTarget.exchange===exchange)return fluidTarget.lookup;
    const {program,uniforms}=fluidRenderer;
    gl.useProgram(program);
    if(!fluidTarget||fluidTarget.width!==width||fluidTarget.height!==height){
      releaseFlow();
      const lookup=texture(null,width,height), fbo=gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,lookup,0);
      fluidTarget={lookup,fbo,width,height};
      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE){
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);releaseFlow();
        throw new Error('Could not allocate the flow map. Try a smaller size.');
      }
    }
    const {lookup,fbo}=fluidTarget;
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
    gl.viewport(0,0,width,height);
    gl.uniform2f(uniforms.size,width,height);
    gl.uniform1f(uniforms.distanceScale,distance);
    gl.uniform1f(uniforms.clockTime,clock);
    gl.uniform1f(uniforms.exchange,exchange);
    gl.uniform1i(uniforms.pair,Number(a!==b));
    gl.activeTexture(gl.TEXTURE8);gl.bindTexture(gl.TEXTURE_2D,a);
    gl.activeTexture(gl.TEXTURE9);gl.bindTexture(gl.TEXTURE_2D,b);
    gl.disable(gl.DITHER);
    gl.drawArrays(gl.TRIANGLES,0,6);
    gl.enable(gl.DITHER);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    Object.assign(fluidTarget,{a,b,distance,clock,exchange});
    return lookup;
  }
  function pathTexture(paths,w,h,method){
    if(!paths)return null;
    if(method!=='advection')return texture(paths,w,h);
    const field=texture(paths,...FlowEngine.fluidGrid(w,h));
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    return field;
  }

  function texture(data, width, height) {
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    if(gl.getError()!==gl.NO_ERROR){gl.deleteTexture(tex);throw new Error('The GPU could not allocate this image. Choose a smaller export resolution.');}
    return tex;
  }
  function demo(kind) {
    const c = document.createElement('canvas'); c.width = 960; c.height = 640;
    const ctx = c.getContext('2d');
    const sky = ctx.createLinearGradient(0, 0, 0, 640);
    sky.addColorStop(0, kind ? '#152c42' : '#8aa5a4');
    sky.addColorStop(.6, kind ? '#67898e' : '#d2c9a4');
    sky.addColorStop(1, kind ? '#c1b49b' : '#e0ac76');
    ctx.fillStyle=sky; ctx.fillRect(0,0,960,640);
    ctx.fillStyle=kind?'#d8dcd1':'#f2e3b5';ctx.beginPath();ctx.arc(kind?680:288,kind?140:178,kind?44:60,0,Math.PI*2);ctx.fill();
    const colors=kind?['#627f88','#456a77','#2c4c5c','#203e4b','#142b37']:['#aa9171','#a36e49','#bd7b48','#885b3e','#503c2e'];
    for(let layer=0;layer<5;layer++) {
      ctx.beginPath();ctx.moveTo(0,640);
      for(let x=0;x<=960;x+=2) {
        const y=280+layer*64+Math.sin(x/(120+layer*25)+layer*1.7+(kind?2:0))*(52-layer*5)+Math.cos(x/70+layer)*13;
        ctx.lineTo(x,y);
      }
      ctx.lineTo(960,640);ctx.closePath();ctx.fillStyle=colors[layer];ctx.fill();
    }
    // Subtle fixed grain makes sorting visible without loading any remote assets.
    const data=ctx.getImageData(0,0,960,640);let seed=12;
    for(let i=0;i<data.data.length;i+=4){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const grain=(seed/4294967296-.5)*8;data.data[i]+=grain;data.data[i+1]+=grain;data.data[i+2]+=grain;}
    ctx.putImageData(data,0,0);return c;
  }
  function fitImage(source,width=canvas.width,height=canvas.height) {
    const c=document.createElement('canvas');c.width=width;c.height=height;
    const ctx=c.getContext('2d',{willReadFrequently:true});
    const sw=source.naturalWidth||source.width,sh=source.naturalHeight||source.height;
    const scale=Math.max(c.width/sw,c.height/sh);
    ctx.drawImage(source,(c.width-sw*scale)/2,(c.height-sh*scale)/2,sw*scale,sh*scale);
    return ctx.getImageData(0,0,c.width,c.height);
  }
  function setSize() {
    const source=state.images[0];
    const w=source.naturalWidth||source.width,h=source.naturalHeight||source.height;
    const {width,height}=exportDimensions(w,h,'preview');
    canvas.width=width;canvas.height=height;
    gl.viewport(0,0,canvas.width,canvas.height);
    $('resolution').textContent=`${w} × ${h}`;
    $('resolution').title=`Source dimensions. Preview ${canvas.width} × ${canvas.height}`;
    sizePixelView(true);
  }
  function rebuildImages() {
    clearPreviewCache();
    cancelPreviewMaps();
    setSize();
    resizeMask();
    state.frames.forEach(frame=>{
      gl.deleteTexture(frame.texture);gl.deleteTexture(frame.field);
    });
    state.frames=state.images.map(source=>{
      const data=fitImage(source);
      const field=buildFeatures(data.data,canvas.width,canvas.height);
      return {data,transparent:hasTransparency(data.data),texture:texture(data.data,canvas.width,canvas.height),field:texture(field,canvas.width,canvas.height)};
    });
    rebuildMaps();
    methodThumbnails();
    positionFocus();
  }
  function useOtherEdges() {
    return state.two && (settings.algorithm==='reconstruct'||(settings.algorithm==='classic'&&settings.edgeStop>0&&settings.edgeSource==='other'));
  }
  function edgeGuide(index) {
    return useOtherEdges() ? state.frames[1-index].data.data : undefined;
  }
  const animatedSort=method=>method==='gravity'||method==='reconstruct';
  const canCache=method=>animatedSort(method)||method==='advection';
  const fluidPair=()=>settings.algorithm==='advection'&&state.two;
  const gravity=()=>settings.algorithm==='gravity';
  const rebuildPair=()=>state.two&&gravity()&&settings.gravityPair==='rebuild';
  function rebuildMaps(mapped=null) {
    if(settings.algorithm!=='advection')releaseFlow();
    state.maps.forEach(map=>{
      gl.deleteTexture(map.sort);
      if(map.path)gl.deleteTexture(map.path);
    });
    const frames=gravity()&&!state.two?state.frames.slice(0,1):state.frames;
    state.maps=frames.map((frame,index)=>{
      const rank=animatedSort(settings.algorithm)?
        prepareAnimatedSort(frame.data.data,edgeGuide(index),canvas.width,canvas.height,settings,mapped?.[index].paths):null;
      const {map,paths}=mapped?.[index].map?mapped[index]:rank?{map:rank(peakAmount(settings)),paths:rank.paths}:
        buildSort(frame.data.data,canvas.width,canvas.height,settings,edgeGuide(index));
      // Empty destinations are useful for motion, but the guide and its
      // percentage describe visible artwork. Classic maps are in lane order.
      const classic=settings.algorithm==='classic';
      const pixels=frame.data.data;
      let count=0,visible=0;
      for(let i=0;i<map.length;i+=4){
        if(!pixels[i+3])continue;
        visible++;
        if(classic){
          const slot=paths?i-i%(4*canvas.width)+4*(paths[i+2]*256+paths[i+3]):i;
          if(map[slot+2])count++;
        }else count+=map[i]>>7;
      }
      frame.eligible=visible?count/visible:0;
      return {algorithm:settings.algorithm,rank,amount:peakAmount(settings),buffer:rank?map:null,
        sort:texture(map,canvas.width,canvas.height),path:pathTexture(paths,canvas.width,canvas.height,settings.algorithm)};
    });
    $('sortBusy').hidden=true;
    updateSortNotice();
    scheduleThumbnails();
    render();
  }
  // Keep the preview running while the user drags a cutoff or width slider.
  // A busy worker finishes its current pass, then takes only the newest edit.
  let previewWorkers=[],pendingMaps=null,remapAgain=false;
  function cancelPreviewMaps(){
    previewWorkers.forEach(worker=>worker.terminate());
    previewWorkers=[];pendingMaps=null;remapAgain=false;
    $('sortBusy').hidden=true;
  }
  function workerResult({map,paths}){
    return {map:new Uint8Array(map),paths:paths?new Uint8Array(paths):null};
  }
  // Strand controls change the projection only. Reuse the packed matches
  // while the photos, selection and matching weights stay the same.
  function scheduleMaps(projectionOnly=false) {
    if(projectionOnly&&!pendingMaps&&reconstructing()&&state.maps.every(m=>m.algorithm==='reconstruct')){
      rebuildMaps(state.maps.map(m=>({paths:m.rank.paths})));
      return;
    }
    if(settings.algorithm==='gravity'){
      cancelPreviewMaps();rebuildMaps();return;
    }
    $('sortBusy').hidden=false;
    if(pendingMaps){remapAgain=true;return;}
    const maps=pendingMaps=[];
    let remaining=state.frames.length;
    try {
      state.frames.forEach((frame,index)=>{
        const worker=previewWorkers[index]??=new Worker('sort-worker.js');
        worker.onerror=event=>{event.preventDefault();if(pendingMaps===maps)flushMaps();};
        worker.onmessage=event=>{
          if(pendingMaps!==maps)return;
          if(event.data.error){flushMaps();return;}
          maps[index]=workerResult(event.data);
          if(--remaining)return;
          pendingMaps=null;
          if(remapAgain){remapAgain=false;scheduleMaps();}
          else rebuildMaps(maps);
        };
        worker.postMessage({pixels:frame.data.data.buffer,guide:edgeGuide(index),width:canvas.width,height:canvas.height,settings:sortValues()});
      });
    }catch{flushMaps();}
  }
  function flushMaps(){
    if(!pendingMaps)return;
    cancelPreviewMaps();rebuildMaps();
  }
  const inPlace=()=>rebuildPair()||fluidPair()||(!state.two&&settings.movement==='still');
  const independent=()=>settings.distortionTiming==='custom';
  const reconstructing=()=>settings.algorithm==='reconstruct';
  const stationary=()=>inPlace()||reconstructing();
  const motionDelay=()=>independent()&&!stationary()?settings.preRoll:0;
  const moveTime=t=>stationary()?0:clamp((t-motionDelay())/(1-motionDelay()));
  const staggerAmount=()=>settings.algorithm==='classic'?settings.stagger*(settings.progressive?settings.strength:1):0;
  function total(){return (settings.duration+settings.hold)*(state.two?2:1);}
  function uploadRanks(entry,amount,data){
    gl.bindTexture(gl.TEXTURE_2D,entry.sort);
    gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,data);
    entry.amount=amount;
  }
  const strandDirections={up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]};
  function drawFrame(frame,fx,thumbnail=false) {
    if(previewCache)previewCache.last=null;
    const preview=!thumbnail&&!state.export&&!buildingPreview;
    const picking=preview&&state.picking!==null;
    if(picking)frame={...frame,outgoing:state.picking,incoming:state.picking,progress:0};
    const ma=state.maps[frame.outgoing]||state.maps[0],mb=state.maps[frame.incoming]||state.maps[0];
    const fluid=ma.algorithm==='advection';
    let lookup=ma.sort;
    if(fluid&&frame.progress>0&&frame.progress<1&&!(preview&&(state.comparing||state.guide==='eligible'))){
      const w=thumbnail?Math.max(1,Math.round(canvas.width*state.renderScale)):canvas.width;
      const h=thumbnail?Math.max(1,Math.round(canvas.height*state.renderScale)):canvas.height;
      lookup=traceFlow(w,h,ma.path,mb.path,frame.progress,settings);
    }
    const {damage,levels,timing}=effectValues(fx,frame,state.time/total());
    const {program,uniforms}=fxRenderer&&damage>0&&fx.glitchDensity>0?fxRenderer:sortRenderer;
    gl.useProgram(program);
    gl.uniform1i(uniforms.classicEase,Number(settings.easing==='smooth'));
    gl.uniform1i(uniforms.inPlace,Number(inPlace()));
    gl.uniform1i(uniforms.keepAlpha,Number(!!state.export?.transparent));
    gl.uniform1i(uniforms.independent,Number(independent()));
    const {start,end}=distortionWindow(settings.peakAt,settings.linger);
    gl.uniform2f(uniforms.peakWindow,start,end);
    gl.uniform1f(uniforms.movementDelay,motionDelay());
    gl.uniform1i(uniforms.bypass,Number(preview&&!!state.comparing));
    gl.uniform1i(uniforms.showRange,Number(preview&&!picking&&state.guide==='eligible'));
    gl.uniform1i(uniforms.showChanges,Number(preview&&!picking&&state.guide==='changes'));
    const a=state.frames[frame.outgoing],b=state.frames[frame.incoming];
    gl.uniform1i(uniforms.fluidPair,Number(fluid&&state.two));
    const classic=ma.algorithm==='classic';
    if(ma.rank&&ma.algorithm===settings.algorithm&&frame.progress>0&&!picking){
      const amount=animatedAmount(frame.progress,settings);
      if(ma.amount!==amount)uploadRanks(ma,amount,ma.rank(amount,ma.buffer,settings.strength));
      if(ma.algorithm==='gravity'&&ma!==mb&&mb.amount!==amount){
        uploadRanks(mb,amount,mb.rank(amount,mb.buffer,settings.strength));
      }
    }
    gl.uniform1i(uniforms.method,METHODS.indexOf(ma.algorithm));
    gl.uniform1i(uniforms.gravityPair,Number(ma.algorithm==='gravity'&&rebuildPair()));
    if(ma.algorithm==='gravity'&&rebuildPair()){
      gl.uniform1i(uniforms.gravityRadial,Number(settings.gravityBehavior==='attract'));
      gl.uniform1i(uniforms.gravityDual,Number(settings.attraction==='two'));
      gl.uniform1i(uniforms.gravityTravel,Number(settings.attraction==='travel'));
      gl.uniform4f(uniforms.pullPoints,settings.pullX,settings.pullY,settings.pullBX,settings.pullBY);
      gl.uniform2f(uniforms.strandDirection,...strandDirections[settings.gravityDirection]);
    }
    if(ma.algorithm==='reconstruct'){
      gl.uniform2f(uniforms.strandDirection,...strandDirections[settings.flowDirection]);
      gl.uniform1f(uniforms.strandWidth,settings.strandWidth);
      gl.uniform1f(uniforms.colorSpread,settings.colorMode==='original'?-1:settings.colorSpread);
      gl.uniform1f(uniforms.colorBlending,settings.colorBlending);
    }
    gl.uniform1f(uniforms.growthDelay,settings.growth);
    gl.uniform1i(uniforms.curved,Number(classic&&!!ma.path));
    gl.uniform1f(uniforms.contourAmount,settings.contour);
    [a.texture,b.texture,ma.sort,mb.sort,state.easingTexture,a.field,b.field,maskTexture,ma.path||ma.sort,mb.path||mb.sort,lookup]
      .forEach((tex,i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,tex);});
    gl.uniform2f(uniforms.size,canvas.width,canvas.height);
    gl.uniform1f(uniforms.progress,frame.progress);gl.uniform1f(uniforms.strength,ma.algorithm==='reconstruct'?1:settings.strength);
    gl.uniform1f(uniforms.stagger,staggerAmount());
    const seed=classic?settings.staggerSeed:0;
    gl.uniform1ui(uniforms.staggerSeed,seed);
    gl.uniform2f(uniforms.staggerPhase,seed?2*Math.PI*seededNoise(seed,0):0,seed?2*Math.PI*seededNoise(seed,1):0);
    gl.uniform1f(uniforms.sortWidth,classic?settings.width:1);
    gl.uniform1f(uniforms.sortGap,classic?settings.gap:0);
    gl.uniform1f(uniforms.pixelScale,state.renderScale);
    gl.uniform2f(uniforms.focusPoint,fx.focusX,fx.focusY);
    gl.uniform1f(uniforms.focusSize,fx.focusSize);
    gl.uniform1f(uniforms.lookScale,fx.lookScale);
    gl.uniform1i(uniforms.scope,['all','inside','outside','edges','lights','darks','paint','invert','saturated'].indexOf(fx.scope));
    gl.uniform1i(uniforms.maskSort,Number(fx.maskSort));
    gl.uniform1i(uniforms.balanceColors,Number(settings.balanceColors));
    gl.uniform1i(uniforms.lockAlpha,Number(settings.alphaMode==='stop'));
    gl.uniform1i(uniforms.followPhoto,Number(fx.followPhoto));
    gl.uniform1f(uniforms.damage,damage);
    GLITCH_FIELDS.forEach(name=>gl.uniform1f(uniforms[name],levels[name]));
    ['blockSize','freezeLength','glitchDensity','glitchSeed'].forEach(name=>gl.uniform1f(uniforms[name],fx[name]));
    gl.uniform4fv(uniforms['timedEvents[0]'],timing);
    gl.drawArrays(gl.TRIANGLES,0,6);
  }
  // In linked mode, find the halfway point on the motion curve. A custom
  // peak uses the local clock of the band, independent of its travel.
  function peakPhase(){
    if(independent())return settings.peakAt;
    let lo=0,hi=1;
    for(let i=0;i<20;i++){
      const mid=(lo+hi)/2;
      if(cubicEase(mid,settings.curve)<.5)lo=mid;else hi=mid;
    }
    return (lo+hi)/2;
  }
  function centeredPhase(t){
    return t*(1-staggerAmount())+staggerAmount()*.5;
  }
  function peakTime(){
    const frame=timeline(state.time,settings.duration,settings.hold,state.two);
    return frame.outgoing*(settings.duration+settings.hold)+settings.hold+settings.duration*centeredPhase(peakPhase());
  }
  function clearPeak(){
    state.peak=null;
    $('peak').setAttribute('aria-pressed','false');
  }
  function previewPeak(){
    state.peak??={position:state.time/total(),playing:state.playing};
    playState(false);
    state.time=peakTime();
    $('peak').setAttribute('aria-pressed','true');
  }
  function inspectSort(){
    const {progress}=timeline(state.time,settings.duration,settings.hold,state.two);
    if(state.peak)state.time=peakTime();
    else if(progress<=0||progress>=1){
      if(state.playing)state.time=peakTime();
      else previewPeak();
    }
  }
  $('peak').onclick=()=>{
    if(state.guide==='eligible')showGuide(false);
    if(state.peak){
      const {position,playing}=state.peak;
      clearPeak();state.time=position*total();playState(playing);
    }else previewPeak();
    render();
  };
  const guides=[['showRange','eligible','eligible pixels'],['showChanges','changes','changes']];
  function showGuide(mode){
    state.guide=mode;
    for(const [id,value,label] of guides){
      const active=mode===value;
      $(id).setAttribute('aria-pressed',String(active));
      $(id).textContent=(active?'Hide ':'Show ')+label;
    }
    if(mode){placePoints(false);editFocus(false);}
    updateCanvasTools();
    render();
  }
  for(const [id,mode] of guides){
    $(id).onclick=()=>showGuide(state.guide===mode?false:mode);
  }
  // Navigation is session UI. Never change the edit, playhead or cache just
  // because a panel was opened. Each tool keeps its own scroll position.
  const panelScroll=new WeakMap();
  const panelFor=tab=>$(tab.getAttribute('aria-controls'));
  function methodGallery(open){
    $('methodPicker').setAttribute('aria-expanded',String(open));
    $('algorithms').hidden=!open;
    $('methodControls').hidden=open;
  }
  $('methodPicker').onclick=()=>methodGallery($('algorithms').hidden);
  function finishEditing(){
    if(state.picking!==null)stopPicking();
    if(state.guide)showGuide(false);
    if(!gravityOverlay.hidden)placePoints(false);
    if(!overlay.hidden)editFocus(false);
  }
  function activateTab(tab,reset=false){
    const list=tab.parentElement;
    const previous=list.querySelector('[aria-selected=true]');
    const panel=panelFor(tab);
    const scroller=panel.closest('.control-section');
    if(previous!==tab){
      if(!state.guide||!['pixelsTab','regionTab'].includes(tab.id))finishEditing();
      methodGallery(false);
      const oldPanel=panelFor(previous);
      panelScroll.set(oldPanel,oldPanel.closest('.control-section').scrollTop);
      previous.setAttribute('aria-selected','false');
      previous.tabIndex=-1;
      oldPanel.hidden=true;
      tab.setAttribute('aria-selected','true');
      tab.tabIndex=0;
      panel.hidden=false;
      scroller.scrollTop=panelScroll.get(panel)||0;
      scheduleThumbnails();
    }
    if(reset)scroller.scrollTop=0;
  }
  function openInspector(id,subtab){
    if(document.body.classList.contains('preview-expanded'))$('toggleControls').click();
    methodGallery(false);
    activateTab($(id),true);
    if(subtab)activateTab($(subtab),true);
  }
  for(const list of document.querySelectorAll('[role=tablist]')){
    const tabs=Array.from(list.children);
    tabs.forEach((tab,index)=>{
      tab.onclick=()=>activateTab(tab);
      tab.onkeydown=event=>{
        const next={ArrowRight:(index+1)%tabs.length,ArrowLeft:(index+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1}[event.key];
        if(next===undefined)return;
        event.preventDefault();
        tabs[next].focus({preventScroll:true});
        activateTab(tabs[next]);
      };
    });
  }
  $('timingLink').onclick=()=>openInspector('timingTab');
  $('inspectNotice').onclick=()=>{
    const target=$('inspectNotice').dataset.target;
    if(target==='sorting')openInspector('sortTab');
    else{
      openInspector('selectionTab',target==='paint'?'regionTab':'pixelsTab');
      if(target==='paint')editFocus(true);
      else showGuide('eligible');
    }
  };
  let previewCache=null,buildingPreview=null;
  const cacheButton=$('renderPreview'),cacheDialog=$('previewDialog');
  const cacheTitle=cacheButton.title;
  function clearPreviewCache(){
    if(buildingPreview)buildingPreview.cancelled=true;
    if(previewCache)gl.deleteTexture(previewCache.texture);
    previewCache=null;
    cacheButton.textContent='Render preview';
    cacheButton.title=cacheTitle;
    $('previewInfo').hidden=true;
  }
  function drawCachedFrame(frame){
    const cache=previewCache;
    if(!cache)return false;
    if(cache.key!==JSON.stringify(settings)){clearPreviewCache();return false;}
    if(state.export||state.comparing||state.guide||state.peak||state.picking!==null||!overlay.hidden)return false;
    const index=frame.outgoing*cache.steps+Math.round(frame.progress*cache.steps);
    const current=cache.frames[index%cache.frames.length];
    if(cache.last!==current){
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D,cache.texture);
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,cache.w,cache.h,gl.RGBA,gl.UNSIGNED_BYTE,current);
      gl.useProgram(sortRenderer.program);
      gl.uniform1i(sortRenderer.uniforms.method,-1);
      gl.drawArrays(gl.TRIANGLES,0,6);
      cache.last=current;
    }
    return true;
  }
  function cancelPreview(){
    if(buildingPreview)buildingPreview.cancelled=true;
  }
  $('cancelPreview').onclick=cancelPreview;
  cacheDialog.oncancel=event=>{event.preventDefault();cancelPreview();};
  cacheButton.onclick=async()=>{
    if(buildingPreview||state.export||state.loading||!canCache(settings.algorithm))return;
    placePoints(false);
    if(previewCache){clearPreviewCache();render();return;}
    const oldTime=state.time,wasPlaying=state.playing,peak=state.peak,range=state.guide;
    playState(false);stopPicking();compare(false);editFocus(false);
    if(state.guide)showGuide(false);
    clearPeak();
    const job=buildingPreview={cancelled:false};
    const {duration,hold}=settings;
    const steps=Math.ceil(duration*24),count=steps*(state.two?2:1);
    // Each hold and the exact end of a leg share the next leg's first
    // sample. Limit raw frame storage to 160 MiB even for long loops.
    const scale=Math.min(1,Math.sqrt(160*1024*1024/(4*count*canvas.width*canvas.height)));
    const w=Math.max(1,Math.floor(canvas.width*scale)),h=Math.max(1,Math.floor(canvas.height*scale));
    const frames=[],key=JSON.stringify(settings);
    $('previewProgress').value=0;
    $('previewStatus').textContent='Preparing sort…';
    cacheDialog.showModal();
    try{
      while(pendingMaps&&!job.cancelled)await pauseTask(35);
      clearTimeout(thumbTimer);
      const buffer=document.createElement('canvas');
      buffer.width=w;buffer.height=h;
      const ctx=buffer.getContext('2d',{alpha:false,willReadFrequently:true});
      ctx.imageSmoothingQuality='high';
      for(let i=0;i<count;i++){
        await pauseTask(0);
        if(job.cancelled||key!==JSON.stringify(settings))return;
        state.time=Math.floor(i/steps)*(duration+hold)+hold+(i%steps)*duration/steps;
        drawFrame(timeline(state.time,duration,hold,state.two),settings);
        if(gl.isContextLost())throw new Error('Graphics context lost.');
        ctx.drawImage(canvas,0,0,w,h);
        frames.push(new Uint8Array(ctx.getImageData(0,0,w,h).data.buffer));
        $('previewProgress').value=(i+1)/count;
        $('previewStatus').textContent=`Frame ${i+1} / ${count}`;
      }
      const tex=texture(null,w,h);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      previewCache={key,steps,frames,w,h,texture:tex};
      cacheButton.textContent='Clear preview';
      cacheButton.title='Remove cached frames and return to live playback';
      $('previewInfo').textContent=`Cached · ${w} × ${h} · ${Number((steps/duration).toFixed(1))} fps`;
      $('previewInfo').hidden=false;
    }catch(error){
      $('previewInfo').textContent='Preview failed. '+error.message;
      $('previewInfo').hidden=false;
    }finally{
      buildingPreview=null;
      cacheDialog.close();
      state.time=previewCache?0:oldTime;
      if(!previewCache&&peak){state.peak=peak;$('peak').setAttribute('aria-pressed','true');}
      if(!previewCache&&range)showGuide(range);
      render();playState(!!previewCache||wasPlaying);
    }
  };
  function render() {
    if(!sortRenderer||!state.frames.length||gl.isContextLost())return;
    const frame=timeline(state.time,settings.duration,settings.hold,state.two);
    if(!drawCachedFrame(frame))drawFrame(frame,settings);
    if(!overlay.hidden&&usesPaint())positionPaint();
    $('timeline').value=Math.round(state.time/total()*1000);
    $('currentTime').textContent=state.time.toFixed(2);
    const a=frame.outgoing?'B':'A',b=frame.incoming?'B':'A';
    $('stageLabel').textContent=`${a} → ${b}`;
    $('phaseLabel').textContent=state.picking!==null?'Pick color · '+(state.picking?'B':'A'):state.comparing?'Original':state.guide?'Selection':frame.holding?`Hold ${a}`:reconstructing()?
      'Sorting':fluidPair()?'Transition':inPlace()?'In place':'Travel';
    updateCurvePlayhead(frame.progress);
    updateEventPlayhead(frame.progress);
  }
  function playState(playing) {
    state.playing=playing;state.last=performance.now();
    $('play').classList.toggle('playing',playing);$('play').setAttribute('aria-label',playing?'Pause animation':'Play animation');
  }
  function loop(now) {
    if(state.playing&&!document.hidden&&!state.export&&!buildingPreview&&!state.comparing&&state.picking===null){
      state.time=(state.time+Math.max(0,now-state.last)/1000)%total();
      render();
    }
    state.last=now;requestAnimationFrame(loop);
  }
  function updateTiming(editing) {
    const before=total();
    settings.duration=clamp(Number($('duration').value)||3,.5,20);
    settings.hold=clamp(Number($('hold').value)||0,0,10);
    if(editing!=='duration')$('duration').value=settings.duration;
    if(editing!=='hold')$('hold').value=settings.hold;
    state.time=state.time/before*total();
    if(state.peak)state.time=peakTime();
    updateSummary();render();
  }
  function updatePeakMarkers(){
    const {start,end}=distortionWindow(settings.peakAt,settings.linger);
    for(const marker of $('timelineLabels').querySelectorAll('i')){
      marker.hidden=!independent();
      marker.style.left=centeredPhase(start)*100+'%';
      marker.style.width=(centeredPhase(end)-centeredPhase(start))*100+'%';
    }
  }
  function updateSummary() {
    $('totalTime').textContent=total().toFixed(2);
    updateTimingLink();
    $('loopSummary').textContent=`${state.two?'A → B → A':'A → A'} · ${Number(total().toFixed(2))} s`;
    const segments=[];
    for(let i=0;i<(state.two?2:1);i++){
      const a=i?'B':'A',b=state.two?(i?'A':'B'):'A';
      for(const [seconds,label,style] of [[settings.hold,'Hold '+a,'hold'],[settings.duration,a+' → '+b,i?'travel back':'travel']]){
        if(seconds<=0)continue;
        const part=document.createElement('span');
        part.style.width=seconds/total()*100+'%';part.className=style;
        if(style!=='hold')part.append(document.createElement('i'));
        part.title=label+' · '+seconds+' s';segments.push(part);
      }
    }
    $('timelineLabels').replaceChildren(...segments);
    updatePeakMarkers();
    $('timeline').title=segments.map(el=>el.title).join('  /  ');
    updateEventEditor();updateEventTrack();
  }
  function setMode(two,remapping=false) {
    clearPreviewCache();
    clearPeak();
    stopPicking();
    const wasGuided=useOtherEdges();
    if(!two&&settings.algorithm==='reconstruct'){
      settings.algorithm='classic';commitSort();
    }
    state.two=two;state.time=0;
    updateSelectionFields();updateEnvelope();
    if(!remapping&&(wasGuided!==useOtherEdges()||(gravity()&&two&&state.maps.length===1)))scheduleMaps();
    updateModeFields();
    updateSortNotice();
    updateSummary();scheduleThumbnails();render();
  }
  function updateModeFields(){
    const two=state.two;
    $('imageMode').value=two?'two':'one';
    $('nextCard').hidden=!two;
    updateImageInfo();
  }
  function updateImageInfo(){
    const [a,b]=state.images;
    $('sourceHelp').hidden=!state.two||a.width*b.height===b.width*a.height;
    for(const [index,id] of ['source','next'].entries()){
      const source=state.images[index];
      $(id+'Card').title=$(id+'Name').textContent+' · '+source.width+' × '+source.height+' · Choose image';
    }
  }
  function thumbnail(source, id) {
    const c=document.createElement('canvas');c.width=100;c.height=100;
    const ctx=c.getContext('2d');const w=source.naturalWidth||source.width,h=source.naturalHeight||source.height,scale=Math.max(100/w,100/h);
    ctx.drawImage(source,(100-w*scale)/2,(100-h*scale)/2,w*scale,h*scale);$(id).src=c.toDataURL();
  }
  async function decodeImage(file){
    const url=URL.createObjectURL(file);
    try{
      const image=new Image();image.src=url;
      await image.decode();
      if(image.naturalWidth<2||image.naturalHeight<2)throw new Error('Use an image at least 2 pixels on each side.');
      if(image.naturalWidth*image.naturalHeight>100000000)throw new Error('This image is too large. Choose one under 100 megapixels.');
      return image;
    }finally{URL.revokeObjectURL(url);}
  }
  async function loadImage(file,index) {
    if(!file||state.export||buildingPreview)return;
    stopPicking();
    const token=++state.imageLoads[index];
    if(file.size>80*1024*1024){$('status').textContent='Choose an image smaller than 80 MB.';return;}
    state.loading++;updateOutputButtons();
    try {
      const image=await decodeImage(file);
      if(token!==state.imageLoads[index])return;
      state.images[index]=image;
      previousEdit=null;
      state.sources[index]={name:file.name,file};
      $(index?'nextName':'sourceName').textContent=file.name;
      thumbnail(image,index?'nextThumb':'sourceThumb');
      clearPeak();
      state.time=0;rebuildImages();updateImageInfo();
      if(index)setMode(true);
      $('status').textContent='';
    }catch(error){$('status').textContent=`Could not open this image. ${/too large|at least 2 pixels|GPU/.test(error.message)?error.message:'Try a PNG, JPEG, or WebP file.'}`;}
    finally{state.loading--;updateOutputButtons();}
  }
  ['sourceFile','nextFile'].forEach((id,index)=>$(id).addEventListener('change',event=>{loadImage(event.target.files[0],index);event.target.value='';}));
  ['sourceCard','nextCard'].forEach((id,index)=>{
    $(id).addEventListener('dragover',e=>{e.preventDefault();$(id).classList.add('dragging');});
    $(id).addEventListener('dragleave',()=>$(id).classList.remove('dragging'));
    $(id).addEventListener('drop',e=>{e.preventDefault();$(id).classList.remove('dragging');if(!state.export)loadImage(e.dataTransfer.files[0],index);});
  });
  $('imageMode').onchange=()=>{
    finishEditing();
    methodGallery(false);
    setMode($('imageMode').value==='two');
  };
  const stage=$('stage');
  function sizePixelView(center=false){
    if(!stage.classList.contains('actual-pixels')||state.export)return;
    // CSS sizes are in logical pixels. Account for display scaling and browser zoom.
    const ratio=window.devicePixelRatio||1;
    stage.style.setProperty('--preview-width',canvas.width/ratio+'px');
    stage.style.setProperty('--preview-height',canvas.height/ratio+'px');
    if(center){
      stage.scrollLeft=(stage.scrollWidth-stage.clientWidth)/2;
      stage.scrollTop=(stage.scrollHeight-stage.clientHeight)/2;
    }
    positionFocus();positionPoints();
  }
  $('actualPixels').onclick=()=>{
    const actual=stage.classList.toggle('actual-pixels');
    $('actualPixels').setAttribute('aria-pressed',String(actual));
    $('actualPixels').title=actual?'Fit preview to window':'Show one preview pixel per screen pixel';
    if(actual)sizePixelView(true);
    else {stage.scrollTo(0,0);positionFocus();positionPoints();}
  };
  window.addEventListener('resize',()=>sizePixelView());
  stage.ondragover=event=>{event.preventDefault();stage.classList.add('dragging');};
  stage.ondragleave=event=>{if(!stage.contains(event.relatedTarget))stage.classList.remove('dragging');};
  stage.ondrop=event=>{
    event.preventDefault();stage.classList.remove('dragging');
    if(buildingPreview)return;
    const [a,b]=event.dataTransfer.files;
    if(a)loadImage(a,0);
    if(b)loadImage(b,1);
  };
  $('play').onclick=()=>{placePoints(false);clearPeak();playState(!state.playing);};
  $('restart').onclick=()=>{clearPeak();state.time=0;state.last=performance.now();render();};
  $('toggleControls').onclick=()=>{
    const hidden=document.body.classList.toggle('preview-expanded');
    if(hidden)finishEditing();
    $('toggleControls').title=hidden?'Show controls':'Hide controls';
    $('toggleControls').setAttribute('aria-label',$('toggleControls').title);
    $('toggleControls').setAttribute('aria-expanded',String(!hidden));
  };
  $('timeline').addEventListener('input',()=>{clearPeak();playState(false);state.time=Number($('timeline').value)/1000*total();render();});
  ['duration','hold'].forEach(id=>{
    $(id).addEventListener('change',updateTiming);
    $(id).addEventListener('input',()=>{
      const value=Number($(id).value);
      if($(id).value!==''&&Number.isFinite(value)&&value>=Number($(id).min)&&value<=Number($(id).max))updateTiming(id);
    });
  });
  const curveInputIds=['curveX1','curveY1','curveX2','curveY2'];
  const curvePoint=(x,y)=>[24+x*232,174-y*156];
  function updateTimingLink(){
    const mode=rebuildPair()||reconstructing()||fluidPair()?'transition':inPlace()?'sort':'travel';
    const ease=independent()?'Independent':$('easing').selectedOptions[0]?.textContent;
    $('timingText').textContent=`${settings.duration} s ${mode} · ${settings.hold} s hold · ${ease}`;
    $('timingSummary').textContent=Number(total().toFixed(2))+' s loop';
    $('timingTab').title=$('timingText').textContent;
    markEdits();
  }
  function updateEnvelope(){
    updateTimingLink();
    $('movementField').hidden=state.two&&!gravity();
    $('movement').options[0].textContent=state.two&&gravity()?'Collapse & rebuild':'In place';
    $('movement').value=state.two&&gravity()?(rebuildPair()?'still':'down'):settings.movement;
    $('durationLabel').textContent=rebuildPair()||reconstructing()||fluidPair()?'Transition time':inPlace()?'Sort time':'Travel time';
    $('curveLabel').textContent=reconstructing()?(independent()?'Arrival curve':'Transition curve'):'Motion curve';
    $('easing').setAttribute('aria-label',$('curveLabel').textContent+' preset');
    $('duration').setAttribute('aria-label',$('durationLabel').textContent+' in seconds');
    $('timingEditor').hidden=!independent();
    $('distortionTiming').value=settings.distortionTiming;
    $('distortionTiming').options[0].textContent=stationary()?'Use curve':'Follow motion';
    $('preRoll').closest('label').hidden=stationary();
    $('compare').title=reconstructing()||rebuildPair()||fluidPair()?'Hold for the transition without pixel movement':'Hold for motion without sorting or effects';
    $('envelopeGraph').setAttribute('aria-label',reconstructing()?'Stretch over the transition':'Distortion over one streak’s duration');
    $('editCurve').hidden=$('easing').closest('label').hidden=inPlace()&&independent();
    $('followField').hidden=stationary()||!usesPaint();
    const window=distortionWindow(settings.peakAt,settings.linger);
    const points=Array.from({length:161},(_,i)=>{
      const t=i/160;
      const u=reconstructing()?transportTime(t,settings):0;
      const level=reconstructing()?4*u*(1-u):distortionAt(t,window);
      return (10+t*260)+' '+(60-level*50);
    });
    $('envelopePath').setAttribute('d','M'+points.join('L'));
    $('envelopeArea').setAttribute('d','M'+points.join('L')+'Z');
    $('motionStart').setAttribute('d',motionDelay()?'M'+(10+260*motionDelay())+' 4V62':'');
    for(const field of ['peakAt','linger','preRoll']){
      $(field).value=Math.round(settings[field]*100);fillRange($(field));
      $(field+'Value').textContent=$(field).value+'%';
    }
    updatePeakMarkers();
  }
  function changeEnvelope(){
    if(state.guide)showGuide(false);
    updateEnvelope();updateSelectionFields();inspectSort();scheduleThumbnails();render();
  }
  for(const field of ['movement','distortionTiming']){
    $(field).onchange=()=>{
      if(field==='movement'&&state.two&&gravity()){
        settings.gravityPair=$('movement').value==='still'?'rebuild':'down';
        commitSort();
      }else settings[field]=$(field).value;
      changeEnvelope();
    };
  }
  for(const [field,title] of Object.entries({
    peakAt:'Choose the strongest moment in each streak.',
    linger:'Keep the sort at maximum for this fraction of the transition.',
    preRoll:'Build distortion before the photo begins moving. The blue line marks the start of travel.'
  })){
    $(field).closest('label').title=title+' Double-click to reset.';
    $(field).oninput=()=>{settings[field]=Number($(field).value)/100;changeEnvelope();};
    $(field).ondblclick=()=>{settings[field]=defaults[field];changeEnvelope();};
  }
  function updateCurvePlayhead(progress) {
    const t=clamp((progress-staggerAmount()*.5)/(1-staggerAmount()));
    if(independent())$('envelopePlayhead').setAttribute('d','M'+(10+t*260)+' 6V62');
    const {end}=distortionWindow(settings.peakAt,settings.linger);
    const travel=reconstructing()&&independent()?clamp((t-end)/(1-end)):stationary()?t:moveTime(t);
    const [x,y]=curvePoint(travel,cubicEase(travel,settings.curve));
    $('curvePosition').setAttribute('cx',x);$('curvePosition').setAttribute('cy',y);
    $('curvePlayhead').setAttribute('d',`M${x} 174V${y}`);
    $('speedPlayhead').setAttribute('d',`M${x} 8V51`);
  }
  function updateCurveEditor(skipInput) {
    const c=settings.curve, a=curvePoint(c[0],c[1]), b=curvePoint(c[2],c[3]);
    $('easing').value=settings.easing;
    updateTimingLink();
    $('miniCurve').setAttribute('d',`M2 26 C${2+c[0]*96} ${26-c[1]*24} ${2+c[2]*96} ${26-c[3]*24} 98 2`);
    $('curvePath').setAttribute('d',`M24 174C${a.join(' ')} ${b.join(' ')} 256 18`);
    $('curveHandleLines').setAttribute('d',`M24 174L${a.join(' ')}M${b.join(' ')}L256 18`);
    [a,b].forEach((point,i)=>{
      const handle=$(`curveHandle${i}`);handle.setAttribute('cx',point[0]);handle.setAttribute('cy',point[1]);
      handle.setAttribute('aria-description',`Time ${Math.round(c[i*2]*100)} percent, distance ${Math.round(c[i*2+1]*100)} percent. Use arrow keys to adjust.`);
    });
    curveInputIds.forEach((id,i)=>{if(id!==skipInput)$(id).value=Number(c[i].toFixed(3));});
    const speeds=Array.from({length:129},(_,i)=>{
      const t=i/128,lo=Math.max(0,t-.001),hi=Math.min(1,t+.001);
      return (cubicEase(hi,c)-cubicEase(lo,c))/(hi-lo);
    });
    const peak=Math.max(...speeds), scale=Math.max(1,peak);
    const points=speeds.map((speed,i)=>`${24+i/128*232} ${51-speed/scale*41}`);
    $('speedPath').setAttribute('d',`M${points.join('L')}`);
    $('speedArea').setAttribute('d',`M24 51L${points.join('L')}L256 51Z`);
    $('curvePeak').textContent=`${peak.toFixed(1)}× peak`;
    $('speedGraph').setAttribute('aria-label',`Speed through one moving band, peak ${peak.toFixed(1)} times its average speed`);
  }
  function refreshCurve(skipInput) {
    settings.curve=normalizeCurve(settings.curve);
    if(state.easingTexture)gl.deleteTexture(state.easingTexture);
    state.easingTexture=texture(buildEasingLut(settings.curve),EASING_SAMPLES,1);
    if(state.peak)state.time=peakTime();
    updateCurveEditor(skipInput);
    if(reconstructing()&&independent())updateEnvelope();
    scheduleThumbnails();render();
  }
  function setCurvePoint(index,x,y) {
    settings.curve[index*2]=Math.round(clamp(x)*1000)/1000;
    settings.curve[index*2+1]=Math.round(clamp(y)*1000)/1000;
    settings.easing='custom';refreshCurve();
  }
  $('easing').onchange=()=>{
    const preset=EASING_PRESETS[$('easing').value];
    if(preset){settings.easing=$('easing').value;settings.curve=[...preset];refreshCurve();}
  };
  $('resetCurve').onclick=()=>{settings.easing='smooth';settings.curve=[...EASING_PRESETS.smooth];refreshCurve();};
  curveInputIds.forEach((id,index)=>{
    $(id).addEventListener('input',()=>{
      const value=Number($(id).value);
      if($(id).value!==''&&Number.isFinite(value)&&value>=0&&value<=1){settings.curve[index]=value;settings.easing='custom';refreshCurve(id);}
    });
    $(id).addEventListener('change',()=>{
      const value=Number($(id).value);
      if($(id).value!==''&&Number.isFinite(value)){settings.curve[index]=clamp(value);settings.easing='custom';refreshCurve();}
      else updateCurveEditor();
    });
  });
  const curveSvg=$('curveEditor');let curveDrag=null;
  function dragCurve(event) {
    const matrix=curveSvg.getScreenCTM();if(!matrix)return;
    const point=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
    setCurvePoint(curveDrag.index,(point.x-24)/232,(174-point.y)/156);
  }
  curveSvg.addEventListener('pointerdown',event=>{
    const handle=event.target.closest('[data-handle]');if(!handle||state.export)return;
    event.preventDefault();handle.focus();curveDrag={index:Number(handle.dataset.handle),pointer:event.pointerId};
    curveSvg.setPointerCapture(event.pointerId);dragCurve(event);
  });
  curveSvg.addEventListener('pointermove',event=>{if(curveDrag&&event.pointerId===curveDrag.pointer)dragCurve(event);});
  function endCurveDrag(event){if(curveDrag&&event.pointerId===curveDrag.pointer){curveDrag=null;if(curveSvg.hasPointerCapture(event.pointerId))curveSvg.releasePointerCapture(event.pointerId);}}
  curveSvg.addEventListener('pointerup',endCurveDrag);curveSvg.addEventListener('pointercancel',endCurveDrag);
  curveSvg.addEventListener('lostpointercapture',()=>{curveDrag=null;});
  [0,1].forEach(index=>$(`curveHandle${index}`).addEventListener('keydown',event=>{
    const moves={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,1],ArrowDown:[0,-1]};
    if(!moves[event.key]||state.export)return;event.preventDefault();event.stopPropagation();
    const step=event.shiftKey ? .05 : .01,delta=moves[event.key];
    setCurvePoint(index,settings.curve[index*2]+delta[0]*step,settings.curve[index*2+1]+delta[1]*step);
  }));
  const fluidFields=['turbulence','fluidViscosity','fluidDetail'];
  const sortFields=[...fluidFields,'strength','length','width','stagger','lower','upper','edgeStop','minSaturation','tolerance','gap','variation','contour','minLength','cohesion','seedCount','growth','strandWidth','stretch','binding','proximity','colorSpread','colorBlending','erosion','viscosity'];
  const colorFields=['colorMode','colorSpread','colorBlending'];
  const renderOnlyFields=[...colorFields,'stagger','staggerSeed'];
  const staggerSeed=$('staggerSeed');
  const pixelsField=id=>id==='width'||id==='gap'||id==='strandWidth';
  const wholeField=id=>pixelsField(id)||id==='seedCount';
  const sortHistory=[],sortFuture=[];
  const sortValues=()=>Object.fromEntries([...Object.keys(presets.cascade),...Object.keys(selectionDefaults)].map(k=>[k,settings[k]]));
  let committedSort=sortValues();
  function commitSort(){
    const next=sortValues();
    if(Object.keys(next).every(k=>committedSort[k]===next[k]))return;
    sortHistory.push(committedSort);
    if(sortHistory.length>60)sortHistory.shift();
    committedSort=next;sortFuture.length=0;
    updateHistory();
  }
  function updateHistory(){
    $('undoSort').disabled=!sortHistory.length;
    $('redoSort').disabled=!sortFuture.length;
  }
  function restoreSort(from,to){
    if(!from.length)return;
    if(state.guide)showGuide(false);
    to.push(committedSort);committedSort=from.pop();
    const remap=Object.keys(committedSort).some(key=>!renderOnlyFields.includes(key)&&settings[key]!==committedSort[key]);
    Object.assign(settings,committedSort);
    if(settings.algorithm==='reconstruct'&&!state.two)setMode(true,true);
    updateHistory();refreshSort(remap);
  }
  $('undoSort').onclick=()=>restoreSort(sortHistory,sortFuture);
  $('redoSort').onclick=()=>restoreSort(sortFuture,sortHistory);
  $('resetSort').onclick=()=>{
    if(state.guide)showGuide(false);
    Object.assign(settings,presets.cascade,selectionDefaults);
    commitSort();refreshSort(true);
  };
  const sortTitles={
    turbulence:'Stir the image into stronger curls.',
    fluidViscosity:'Move larger patches together and slow the flow.',
    fluidDetail:'Change from broad currents to fine filaments.',
    erosion:'How far the collapse spreads from edges into flat areas.',
    viscosity:'Higher values bend the streams and pull neighboring colors together.',
    cohesion:'Keep longer groups of similar colors together as they fall. At 0% every pixel moves separately.',
    seedCount:'How many growth points to place across the photo.',
    growth:'Higher values keep the outer facets unchanged until the growth front arrives.',
    strandWidth:'Width in output pixels of a group that starts and arrives together.',
    stretch:'Spread bright and dark pixels along the strand direction.',
    binding:'Move neighboring strands together and give nearby colors similar paths.',
    proximity:'Higher values prefer nearby destinations over distant color matches.',
    colorSpread:'Higher values spread the arrival of color over more of the transition.',
    colorBlending:'At 0% each pixel keeps one of the two photo colors. Raise it to soften the change.',
    strength:'How far pixels move toward their sorted positions. Stagger controls motion separately.',
    length:'Maximum length of a sorted run as a percentage of the image height.',
    width:'Columns that sort and travel together. 1 px is one column at any output size.',
    stagger:'Offset when each column starts moving or sorting. Curved paths use a smooth wave of delays.',
    lower:'Protect pixels darker than this brightness.',
    upper:'Protect pixels brighter than this brightness.',
    contour:'Bend sorting paths along image contours. At 0% streaks stay vertical.',
    edgeStop:'Split streaks at color or opacity changes. Higher values detect finer edges.',
    minSaturation:'Leave neutral and muted pixels out of the sort.',
    tolerance:'Include more colors around the target. 0% matches exactly.',
    gap:'Leave clean columns between streaks. At width 1 and gap 1 this alternates every column.',
    variation:'0.3 random shortening. Reduce to zero to remove it.',
    minLength:'Set the shortest streak as a percentage of the photo height. Neighboring streaks vary together.'
  };
  function fillRange(input){
    const fraction=(Number(input.value)-Number(input.min))/(Number(input.max)-Number(input.min));
    input.style.setProperty('--fill',fraction*100+'%');
  }
  function updateSortNotice(){
    const activeFrames=state.frames.slice(0,state.two?2:1);
    $('alphaField').hidden=!activeFrames.some(frame=>frame.transparent);
    const none=activeFrames.filter(frame=>frame.eligible===0).length;
    const classic=settings.algorithm==='classic',reconstruct=settings.algorithm==='reconstruct';
    const suggestion=settings.useColor?'Increase tolerance or turn off Target color.':
      settings.minSaturation?'Reduce Min saturation.':(classic||settings.algorithm==='gravity')&&settings.edgeStop?'Reduce Protect edges.':
      settings.lower||settings.upper<1?'Widen the brightness range.':classic?'Increase distortion or length.':'Check the image transparency.';
    const disabled=!reconstruct&&!settings.strength;
    const message=disabled?(settings.algorithm==='classic'&&!inPlace()&&!settings.progressive&&settings.stagger?
      'Distortion is off. Stagger still controls travel.':'Distortion is off.'):
      none?(none===(state.two?2:1)?'No eligible pixels. ':
        'No eligible pixels in image '+(state.frames[0].eligible?'B':'A')+'. ')+suggestion:
      settings.scope==='paint'&&settings.maskSort&&(!strokes.length||strokes.at(-1).clear)?'Paint an area to enable sorting.':'';
    $('sortNotice').textContent=message;
    const target=disabled?'sorting':none?'pixels':'paint';
    // The canvas toolbar already guides painting. Don't resize the photo
    // under the brush when the first stroke satisfies an empty mask.
    $('noticeBar').hidden=!message||(target==='paint'&&!overlay.hidden);
    $('inspectNotice').dataset.target=target;
    $('inspectNotice').textContent={sorting:'Open Sort',pixels:'Inspect pixels',paint:'Edit mask'}[target];
    const filtered=!!(settings.lower>0||settings.upper<1||settings.minSaturation||settings.useColor||
      ((classic||gravity())&&settings.edgeStop));
    const restricted=filtered||(classic&&(settings.progressive||settings.gap));
    const selection=activeFrames.map(f=>{
      const percent=Math.round(100*f.eligible);
      return (percent===0&&f.eligible>0?'<1':percent)+'%';
    }).join(' / ');
    $('rangeHint').textContent=restricted&&selection?selection+' eligible':'';
    $('rangeHint').classList.toggle('active',restricted);
    $('rangeHint').title='Share of visible pixels eligible before the region mask, in image order';
    const region={all:'Entire image',inside:'Inside focus',outside:'Outside focus',paint:'Painted',invert:'Unpainted',edges:'Edges',lights:'Highlights',darks:'Shadows',saturated:'Saturated colors'}[settings.scope];
    const summary=filtered?(settings.scope==='all'?'Filtered':region+' + filters'):
      settings.balanceColors&&settings.scope==='all'?'Balanced colors':region;
    $('selectionSummary').textContent=summary;
    $('selectionSummary').title=summary;
    $('selectionTab').title=summary+(restricted&&selection?' · '+selection+' eligible before masking':'');
    $('selectionSummary').classList.toggle('active',filtered||settings.scope!=='all');
    $('regionTab').classList.toggle('applied',settings.scope!=='all');
    $('pixelsTab').classList.toggle('applied',filtered);
    markEdits();
  }
  // Compare the same clean, centered portion of A at full strength. These
  // are small independent sorts, not cached pictures or the user's masks.
  function methodThumbnails(){
    const w=216,h=100;
    const a=fitImage(state.images[0],w,h).data,b=fitImage(state.images[1],w,h).data;
    $('methodThumb').dataset.alpha=settings.alphaMode;
    for(const button of document.querySelectorAll('[data-method]')){
      const algorithm=button.dataset.method;
      const options={...selectionDefaults,...presets.cascade,algorithm,alphaMode:settings.alphaMode};
      const {map,paths}=buildSort(a,w,h,options,b);
      const canvas=button.firstElementChild;
      canvas.width=w;canvas.height=h;
      const ctx=canvas.getContext('2d'), result=ctx.createImageData(w,h);
      if(algorithm==='advection'){
        result.data.set(FlowEngine.fluidThumbnail(a,w,h,map,paths,options.strength));
        ctx.putImageData(result,0,0);
        continue;
      }
      for(let i=0;i<w*h;i++){
        const j=4*i;
        const x=algorithm==='classic'?i%w:((map[j]&63)<<8)+map[j+1];
        const y=algorithm==='classic'?Math.round(((map[j]<<8)+map[j+1])*(h-1)/65535):
          ((map[j+2]&63)<<8)+map[j+3];
        const k=4*(y*w+x);
        if(algorithm==='reconstruct'){
          const d=4*((paths[k+2]*256+paths[k+3])*w+((paths[k]&63)*256+paths[k+1]));
          for(let c=0;c<4;c++)result.data[j+c]=(a[k+c]+b[d+c])*.5;
        }else{
          result.data[j]=a[k];result.data[j+1]=a[k+1];result.data[j+2]=a[k+2];result.data[j+3]=a[k+3];
        }
      }
      ctx.putImageData(result,0,0);
    }
    updateMethodThumb();
  }
  function updateMethodThumb(){
    const active=document.querySelector('#algorithms [aria-pressed=true]');
    $('methodName').textContent=$('sortSummary').textContent=active.textContent;
    const ctx=$('methodThumb').getContext('2d');
    ctx.clearRect(0,0,216,100);
    ctx.drawImage(active.firstElementChild,0,0,216,100);
  }
  function updateMethodUI(){
    const method=settings.algorithm,classic=method==='classic';
    document.querySelectorAll('[data-method]').forEach(button=>{
      button.setAttribute('aria-pressed',String(button.dataset.method===method));
    });
    document.querySelector('.sorting .presets').hidden=!classic;
    if($('methodThumb').dataset.current!==method){
      $('methodThumb').dataset.current=method;
      updateMethodThumb();
    }
    $('progressive').hidden=$('ordering').hidden=$('seedDetails').hidden=!classic;
    $('seedHint').textContent=settings.staggerSeed;
    for(const id of ['length','width','stagger','contour'])$(id).closest('label').hidden=!classic;
    $('strength').closest('.slider-field').hidden=method==='reconstruct';
    $('flowDirection').value=settings.flowDirection;
    $('colorMode').value=settings.colorMode;
    $('migrationOptions').hidden=settings.colorMode!=='migration';
    $('advectionOptions').hidden=method!=='advection';
    $('gravityOptions').hidden=!gravity();
    $('previewTools').hidden=!canCache(method);
    const behavior=settings.gravityBehavior,attract=gravity()&&behavior==='attract';
    for(const button of document.querySelectorAll('[data-behavior]')){
      const active=button.dataset.behavior===behavior;
      button.classList.toggle('selected',active);button.setAttribute('aria-pressed',String(active));
    }
    $('attractOptions').hidden=!attract;
    $('attraction').value=settings.attraction;
    $('gravityDirection').closest('label').hidden=attract;
    $('erosion').closest('label').hidden=behavior!=='erode';
    $('viscosity').closest('label').hidden=behavior!=='flow';
    if(!attract||settings.strength===0)placePoints(false);
    else positionPoints();
    $('crystalOptions').hidden=method!=='crystal';
    $('reconstructOptions').hidden=method!=='reconstruct';
    $('weight').value=settings.weight;
    $('gravityDirection').value=settings.gravityDirection;
    $('edgeStop').closest('label').hidden=!classic&&method!=='gravity';
    $('edgeSource').closest('label').hidden=!classic||!settings.edgeStop||!state.two;
    $('strength').closest('.slider-field').title=classic?sortTitles.strength:
      method==='advection'?'How far the currents carry each color. Double-click to reset.':
      method==='gravity'?'Pull heavier colors farther through lighter ones. Double-click to reset.':
      'Maximum effect during the animation. Double-click to reset.';
  }
  function chooseMethod(method){
    if(settings.algorithm===method)return;
    if(state.guide)showGuide(false);
    placePoints(false);
    settings.algorithm=method;
    if(method==='reconstruct'&&!state.two)setMode(true,true);
    commitSort();refreshSort(true);
  }
  document.querySelectorAll('[data-method]').forEach(button=>{
    button.onclick=()=>{
      methodGallery(false);
      chooseMethod(button.dataset.method);
      $('methodPicker').focus({preventScroll:true});
    };
  });
  function setFluidSeed(seed){
    if(state.guide)showGuide(false);
    settings.fluidSeed=seed;
    commitSort();refreshSort(true);
  }
  $('fluidSeed').onchange=()=>{
    const seed=$('fluidSeed').valueAsNumber;
    if(Number.isInteger(seed)&&seed>=1&&seed<=999999)setFluidSeed(seed);
    else $('fluidSeed').value=settings.fluidSeed;
  };
  $('shuffleFlow').onclick=()=>setFluidSeed(1+(settings.fluidSeed+Math.floor(Math.random()*999998))%999999);
  $('reseed').onclick=()=>{
    settings.crystalSeed=settings.crystalSeed%999999+1;
    commitSort();refreshSort(true);
  };
  function updateSelectionFields(){
    updateMethodUI();
    for(const id of [...fluidFields,'fluidSeed','shuffleFlow','weight','gravityDirection','cohesion','erosion','viscosity','attraction','placePull','resetPull','seedCount','growth','reseed'])$(id).disabled=!settings.strength;
    $('stagger').disabled=(settings.progressive||inPlace())&&!settings.strength;
    const noStagger=$('stagger').disabled||!settings.stagger;
    staggerSeed.disabled=$('shuffleStagger').disabled=noStagger;
    $('staggerTools').title=$('stagger').disabled?'Raise Distortion to enable stagger.':
      !settings.stagger?'Raise Column stagger to change the timing pattern.':'0 restores the original timing pattern.';
    const noMotion=!settings.strength&&noStagger;
    $('width').disabled=$('gap').disabled=noMotion;
    $('progressive').setAttribute('aria-pressed',String(settings.progressive));
    $('patternRow').hidden=!settings.strength||(!settings.variation&&!settings.minLength&&(!settings.progressive||settings.strength===1));
    $('variation').closest('label').hidden=!settings.variation;
    $('minLength').closest('label').hidden=!!settings.variation;
    const range=settings.minLength?Math.round(settings.minLength*100)+'–'+Math.round(settings.length*100)+'%':'Off';
    $('minLengthValue').textContent=range;
    $('minLength').setAttribute('aria-valuetext',range);
    $('gap').closest('label').hidden=!settings.gap;
    $('legacySpacing').hidden=!settings.gap&&!settings.variation;
    $('targetColor').value=settings.targetColor;
    $('pickB').hidden=!state.two;
    $('tolerance').closest('label').hidden=!settings.useColor;
    $('edgeSource').value=settings.edgeSource;
    for(const id of ['useColor','descending','mirror','balanceColors'])$(id).checked=settings[id];
    $('sortKey').value=settings.key;
    $('alphaMode').value=settings.alphaMode;
    const legacy=settings.gap||settings.variation;
    $('orderHint').textContent=legacy?'Legacy spacing':[$('sortKey').selectedOptions[0].textContent,settings.descending?'↓':'↑',settings.mirror?'· Mirror':''].join(' ');
  }
  function refreshSort(remap,restoring=false,field){
    $('minLength').max=Math.max(1,Math.round(settings.length*100)-1);
    if($('fluidSeed').valueAsNumber!==settings.fluidSeed)$('fluidSeed').value=settings.fluidSeed;
    if(staggerSeed.valueAsNumber!==settings.staggerSeed)staggerSeed.value=settings.staggerSeed;
    for(const id of sortFields){
      const value=wholeField(id)?settings[id]:Math.round(settings[id]*100);
      $(id).value=value;
      $(id+'Value').textContent=value+(pixelsField(id)?' px':id==='seedCount'?'':'%');
      fillRange($(id));
    }
    for(const id of ['length','sortKey','descending','mirror','variation','contour','minLength'])$(id).disabled=settings.strength===0;
    updateSelectionFields();updateEnvelope();
    document.querySelectorAll('[data-preset]').forEach(button=>{
      const match=!settings.progressive&&!settings.contour&&!settings.minLength&&Object.entries(presets[button.dataset.preset]).every(([k,v])=>settings[k]===v);
      button.classList.toggle('selected',match);button.setAttribute('aria-pressed',String(match));
    });
    updateSortNotice();
    if(!state.frames.length||restoring)return;
    if($('methodThumb').dataset.alpha!==settings.alphaMode)methodThumbnails();
    if(!state.guide)inspectSort();
    if(remap&&!renderOnlyFields.includes(field))scheduleMaps(['stretch','strandWidth','flowDirection'].includes(field));
    else scheduleThumbnails();
    render();
  }
  for(const id of sortFields){
    $(id).closest('.slider-field').title=sortTitles[id]+' Double-click to reset.';
    $(id).addEventListener('input',()=>{
      settings[id]=Number($(id).value)/(wholeField(id)?1:100);
      if(id==='length')settings.minLength=Math.min(settings.minLength,(Number($(id).value)-1)/100);
      if(id==='lower'&&settings.lower>=settings.upper)settings.upper=Math.min(1,settings.lower+.01);
      if(id==='upper'&&settings.upper<=settings.lower)settings.lower=Math.max(0,settings.upper-.01);
      if(state.guide&&(fluidFields.includes(id)||colorFields.includes(id)||['stagger','contour','cohesion','erosion','viscosity','growth','seedCount','strandWidth','binding','stretch','proximity'].includes(id)||(id==='strength'&&(!settings.progressive||settings.algorithm!=='classic'))))showGuide(false);
      if(id==='strength'&&gravity())state.maps.forEach(m=>m.amount=null);
      refreshSort(id!=='growth'&&(id!=='strength'||(settings.algorithm==='classic'&&settings.progressive)),false,id);
    });
    $(id).addEventListener('change',commitSort);
    $(id).ondblclick=()=>{
      settings[id]=defaults[id];
      if(id==='length')settings.minLength=0;
      commitSort();refreshSort(true,false,id);
    };
  }
  for(const id of ['alphaMode','useColor','balanceColors','descending','mirror','sortKey','edgeSource','targetColor','weight','gravityDirection','flowDirection','colorMode']){
    $(id).onchange=()=>{
      settings[id==='sortKey'?'key':id]=$(id).type==='checkbox'?$(id).checked:$(id).value;
      if(id==='targetColor')settings.useColor=true;
      if(state.guide&&['alphaMode','sortKey','descending','mirror','weight','gravityDirection','flowDirection','colorMode'].includes(id))showGuide(false);
      commitSort();refreshSort(true,false,id);
    };
  }
  $('progressive').onclick=()=>{
    settings.progressive=!settings.progressive;
    commitSort();refreshSort(true);
  };
  $('clearSpacing').onclick=()=>{
    settings.gap=settings.variation=0;
    commitSort();refreshSort(true);
  };
  function setStaggerSeed(value){
    if(settings.staggerSeed===value)return;
    if(state.guide)showGuide(false);
    settings.staggerSeed=value;
    refreshSort(false);
  }
  staggerSeed.oninput=()=>{
    if(staggerSeed.value!==''&&staggerSeed.validity.valid)setStaggerSeed(staggerSeed.valueAsNumber);
  };
  staggerSeed.onchange=()=>{
    setStaggerSeed(staggerSeed.value&&staggerSeed.validity.valid?staggerSeed.valueAsNumber:committedSort.staggerSeed);
    staggerSeed.value=settings.staggerSeed;
    commitSort();
  };
  staggerSeed.onkeydown=event=>{if(event.key==='Enter')staggerSeed.blur();};
  $('shuffleStagger').onclick=()=>{
    const max=Number(staggerSeed.max);
    let seed=1+Math.floor(Math.random()*max);
    if(seed===settings.staggerSeed)seed=seed%max+1;
    setStaggerSeed(seed);
    commitSort();
  };
  $('shuffleSort').onclick=()=>{
    settings.sortSeed++;
    commitSort();refreshSort(true);
  };
  function stopPicking(){
    if(state.picking===null)return;
    $(state.picking?'pickB':'pickA').setAttribute('aria-pressed','false');
    state.picking=null;canvas.classList.remove('picking');updateCanvasTools();render();
  }
  for(const [index,id] of ['pickA','pickB'].entries()){
    $(id).onclick=()=>{
      const cancel=state.picking===index;
      stopPicking();
      if(cancel)return;
      placePoints(false);editFocus(false);state.picking=index;
      $(id).setAttribute('aria-pressed','true');
      canvas.classList.add('picking');updateCanvasTools();render();
    };
  }
  // Sample the clean, fitted source directly. Guides, grading and the
  // current animation time never influence which color gets selected.
  canvas.addEventListener('click',event=>{
    if(state.picking===null)return;
    const box=focusBox();
    const x=Math.floor((event.clientX-box.left)*canvas.width/box.width);
    const y=Math.floor((event.clientY-box.top)*canvas.height/box.height);
    if(x<0||x>=canvas.width||y<0||y>=canvas.height)return;
    const pixels=state.frames[state.picking].data.data,i=(y*canvas.width+x)*4;
    if(!pixels[i+3])return;
    settings.targetColor='#'+Array.from(pixels.subarray(i,i+3),c=>c.toString(16).padStart(2,'0')).join('');
    settings.useColor=true;stopPicking();commitSort();refreshSort(true);
  });
  document.addEventListener('pointerdown',event=>{
    if(state.picking!==null&&!event.target.closest('#preview,#pickA,#pickB,#finishTool'))stopPicking();
  },true);
  document.querySelectorAll('[data-preset]').forEach(button=>button.onclick=()=>{
    Object.assign(settings,presets[button.dataset.preset],{progressive:false,contour:0,minLength:0});
    if(state.guide)showGuide(false);
    commitSort();refreshSort(true);
  });
  const lookEntries=Object.entries(LOOKS);
  for(const [index,[id,look]] of lookEntries.entries()){
    const button=document.createElement('button');
    button.type='button';button.dataset.look=id;button.title=look.title;
    const swatch=document.createElement('canvas');
    swatch.width=220;swatch.height=120;swatch.setAttribute('aria-hidden','true');
    const name=document.createElement('span');name.textContent=look.label;
    button.append(swatch,name);$('lookGrid').append(button);
    button.onclick=()=>applyPreset(id);
    const label=document.createElement('label');label.className='slider-field';
    label.title=look.title;
    const caption=document.createElement('span'),value=document.createElement('output');
    value.id=look.field+'Value';caption.append(look.label,value);
    const input=document.createElement('input');input.type='range';input.min=0;input.max=100;
    input.id=look.field;input.setAttribute('aria-label',look.label);
    label.append(caption,input);$('lookSliders').append(label);
    $('glitchPreset').add(new Option(look.label,id),index+2);
  }
  for(const [id,type] of Object.entries(EVENT_TYPES))$('eventType').add(new Option(type.label,id));
  const glitchFields=['glitchAmount',...GLITCH_FIELDS,'glitchDensity','freezeLength','lookScale','focusSize'];
  const zeroEffects=Object.fromEntries(GLITCH_FIELDS.map(field=>[field,0]));
  const defaultFx={...zeroEffects,glitchDensity:.65,glitchRhythm:'flow',blockSize:64,freezeLength:.18,eventsOnly:false,lookScale:1};
  const glitchPresets={
    ...Object.fromEntries(lookEntries.map(([id,look])=>[id,{glitchAmount:1,glitchDensity:1,...look.mix}])),
    contour:{glitchAmount:1,glitchDensity:1,vortexAmount:1,reliefAmount:1,glassAmount:.24,meltAmount:.3},
    mosaic:{glitchAmount:1,glitchDensity:1,glassAmount:.92,printAmount:.8,rgbDrag:.23,lookScale:1.35},
    tapestry:{glitchAmount:1,glitchDensity:1,weaveAmount:.52,meltAmount:.97,bendAmount:.33,lookScale:1.4},
    clean:{glitchAmount:0},
    mixed:{glitchAmount:.7,rgbDrag:.25,sliceTear:.2,echoTrail:.15,freezeAmount:.75,timeDisplace:.5,bendAmount:.55,blockDamage:.3,feedbackAmount:.25},
    freeze:{glitchAmount:.95,freezeAmount:1,timeDisplace:.2,blockDamage:.15,blockSize:112,freezeLength:.24,glitchDensity:.75},
    bent:{glitchAmount:.9,bendAmount:1,timeDisplace:.65,echoTrail:.2,glitchDensity:.9},
    blocks:{glitchAmount:.95,blockDamage:1,freezeAmount:.7,sliceTear:.45,rgbDrag:.15,blockSize:96,glitchDensity:.8,glitchRhythm:'bursts'},
    feedback:{glitchAmount:1,feedbackAmount:1,bendAmount:.2,echoTrail:.35,glitchDensity:1,blockSize:112},
    chromatic:{glitchAmount:.45,rgbDrag:.65,sliceTear:.2,echoTrail:.35,glitchDensity:.55,glitchRhythm:'flow'},
    broken:{glitchAmount:.75,rgbDrag:.35,sliceTear:.85,echoTrail:.25,glitchDensity:.55,glitchRhythm:'bursts'},
    digital:{glitchAmount:.9,rgbDrag:.85,sliceTear:.75,echoTrail:.7,freezeAmount:.9,timeDisplace:.85,bendAmount:.8,blockDamage:.8,feedbackAmount:.65,glitchDensity:.85,glitchRhythm:'bursts',
      meltAmount:.5,reliefAmount:.25,vortexAmount:.4,glassAmount:.65,weaveAmount:.28,printAmount:.32}
  };
  for(const [key,label] of [['contour','Vortex + relief'],['mosaic','Glass + print'],['tapestry','Melt + weave']]){
    $('glitchPreset').add(new Option(label,key),$('glitchPreset').querySelector('[value="freeze"]'));
  }
  // Render swatches from the actual image pair and shader in a small viewport.
  // Restore the working frame synchronously before the next paint or download.
  let thumbTimer=0;
  function scheduleThumbnails(){
    clearTimeout(thumbTimer);
    if($('experimental').hidden||$('fxMix').hidden)return;
    if(!fxRenderer){prepareEffects();return;}
    thumbTimer=setTimeout(()=>{
      if(state.export||buildingPreview||!state.frames.length||gl.isContextLost())return;
      const scale=Math.min(1,360/Math.max(canvas.width,canvas.height));
      const w=Math.max(1,Math.round(canvas.width*scale)),h=Math.max(1,Math.round(canvas.height*scale));
      const frame={outgoing:0,incoming:state.two?1:0,progress:.46,total:total()};
      try{
        gl.viewport(0,0,w,h);
        for(const button of $('lookGrid').children){
          const id=button.dataset.look,swatch=button.firstElementChild;
          const ctx=swatch.getContext('2d');
          drawFrame(frame,{...settings,...defaultFx,...glitchPresets[id],scope:'all',focusX:.5,focusY:.5,events:[]},true);
          const zoom=Math.max(swatch.width/w,swatch.height/h);
          ctx.drawImage(canvas,0,canvas.height-h,w,h,(swatch.width-w*zoom)/2,(swatch.height-h*zoom)/2,w*zoom,h*zoom);
        }
      }finally{
        gl.viewport(0,0,canvas.width,canvas.height);
        render();
      }
    },180);
  }
  const undoStack=[];
  const mixKeys=[...Object.keys(defaultFx),'glitchAmount','glitchSeed','scope','focusX','focusY','focusSize','maskSort','followPhoto'];
  function rememberMix(){
    const previous={preset:lastPreset,values:Object.fromEntries(mixKeys.map(key=>[key,settings[key]]))};
    if(JSON.stringify(previous)===JSON.stringify(undoStack.at(-1)))return;
    if(undoStack.length===30)undoStack.shift();
    undoStack.push(previous);$('undoLook').disabled=false;
  }
  function setPresetLabel(id){
    lastPreset=id;
    $('glitchPreset').value=id;
    for(const button of $('lookGrid').children)button.setAttribute('aria-pressed',String(button.dataset.look===id));
  }
  function previewMix(){
    if(state.guide)showGuide(false);
    inspectSort();updateGlitchControls();render();
  }
  function applyPreset(id){
    if(!glitchPresets[id])return;
    rememberMix();
    Object.assign(settings,defaultFx,glitchPresets[id]);
    setPresetLabel(id);previewMix();
  }
  $('undoLook').onclick=()=>{
    const previous=undoStack.pop();if(!previous)return;
    Object.assign(settings,previous.values);setPresetLabel(previous.preset);
    $('undoLook').disabled=!undoStack.length;
    updateGlitchControls();editFocus(false);scheduleThumbnails();render();
  };
  $('shuffleLook').onclick=()=>{
    rememberMix();
    const seed=settings.glitchSeed%9999+1;
    const rand=index=>seededNoise(seed,index);
    const order=lookEntries.map(([,look],i)=>({field:look.field,n:rand(i)})).sort((a,b)=>a.n-b.n);
    const secondary=['rgbDrag','sliceTear','timeDisplace','echoTrail','freezeAmount','feedbackAmount','bendAmount'][Math.floor(rand(6)*7)];
    Object.assign(settings,defaultFx,{
      glitchSeed:seed,glitchAmount:1,glitchDensity:1,lookScale:(11+Math.floor(rand(7)*22))*.05,
      [order[0].field]:1,[order[1].field]:.18+Math.floor(rand(8)*35)/100,
      [secondary]:.15+Math.floor(rand(9)*35)/100
    });
    setPresetLabel('custom');scheduleThumbnails();previewMix();
  };
  function updateOutputButtons(){
    // Never bake a preview or save a frame with pending effects omitted.
    const waiting=state.fxPending;
    $('saveFrame').disabled=waiting;
    $('project').disabled=state.loading>0;
    cacheButton.disabled=$('export').disabled=waiting||state.loading>0;
  }
  // Only display attributes used by the current look or a scheduled effect.
  function updateAvailability(){
    const scheduled=new Set();
    for(const event of settings.events){
      if(event.type==='burst')GLITCH_FIELDS.forEach(key=>scheduled.add(key));
      else scheduled.add(EVENT_TYPES[event.type].field);
    }
    const active=key=>(!settings.eventsOnly&&settings[key]>0)||scheduled.has(key);
    const any=GLITCH_FIELDS.some(active);
    const running=any&&settings.glitchAmount>0&&settings.glitchDensity>0;
    const continuous=!settings.eventsOnly&&GLITCH_FIELDS.some(key=>settings[key]>0);
    const muted=settings.eventsOnly&&settings.events.length===0;
    if(running&&!fxRenderer)prepareEffects();
    state.fxPending=running&&!fxRenderer;
    $('fxBusy').hidden=!state.fxPending;
    $('fxBusy').textContent=fxError?'FX unavailable':'Preparing FX…';
    updateOutputButtons();
    const message=!fxRenderer?fxError||'Preparing effects. You can keep editing.':
      muted?'Add an event or turn off Events only.':
      any&&!settings.glitchAmount?'Raise Glitch amount to enable effects.':
      any&&!settings.glitchDensity?'Raise Glitch density to enable effects.':
      running&&!continuous?'Only scheduled events are active.':'';
    $('fxNotice').textContent=message;$('fxNotice').hidden=!message;
    $('fxState').textContent=running?(continuous?$('glitchPreset').selectedOptions[0]?.textContent:'Events'):'Off';
    $('fxState').classList.toggle('active',running);
    const count=settings.events.length;
    const events=count+' event'+(count===1?'':'s');
    $('fxSummary').textContent=count?(running?(continuous?'Mix + '+count:events):'Off · '+count):$('fxState').textContent;
    $('fxSummary').classList.toggle('active',running);
    $('fxTab').title=$('fxState').textContent+' · '+events+(message?' · '+message:'');
    $('glitchAmount').closest('label').hidden=!any;
    $('lookScale').closest('label').hidden=!running||!LOOK_FIELDS.some(active);
    $('fxSettings').hidden=!any;
    $('freezeLength').closest('label').hidden=settings.eventsOnly||!settings.freezeAmount;
    $('blockSize').closest('label').hidden=!['freezeAmount','timeDisplace','blockDamage','feedbackAmount'].some(active);
    $('glitchRhythm').closest('label').hidden=settings.eventsOnly||!GLITCH_FIELDS.some(k=>settings[k]>0&&!['freezeAmount','timeDisplace'].includes(k));
    $('glitchSeed').closest('.seed-row').hidden=settings.glitchRhythm!=='bursts'&&!['meltAmount','weaveAmount','glassAmount','sliceTear','rgbDrag','echoTrail','freezeAmount','timeDisplace','blockDamage','feedbackAmount'].some(active);
    $('lookMixer').hidden=$('motionMixer').hidden=settings.eventsOnly;
    $('eventsOnly').closest('label').hidden=!settings.eventsOnly&&!settings.events.length;
    $('setFocus').hidden=overlay.hidden&&!['inside','outside','paint','invert'].includes(settings.scope)&&!active('vortexAmount');
    $('maskSortField').hidden=settings.scope==='all'||!running;
    if(!running){
      settings.maskSort=true;
      $('maskSort').checked=true;
    }
    updateSortNotice();
  }
  function updateGlitchControls(){
    glitchFields.forEach(id=>{$(id).value=Math.round(settings[id]*100);$(`${id}Value`).textContent=`${Math.round(settings[id]*100)}%`;});
    $('blockSize').value=settings.blockSize;$('blockSizeValue').textContent=`${settings.blockSize} px`;
    $('glitchRhythm').value=settings.glitchRhythm;$('glitchSeed').value=settings.glitchSeed;
    $('eventsOnly').checked=settings.eventsOnly;
    $('scope').value=settings.scope;
    $('maskSort').checked=settings.maskSort;
    $('followPhoto').checked=settings.followPhoto;
    for(const id of [...glitchFields,'blockSize'])fillRange($(id));
    updateAvailability();
  }
  for(const id of [...glitchFields,'blockSize','glitchSeed']){
    $(id).addEventListener('pointerdown',rememberMix);
    $(id).addEventListener('keydown',event=>{if(!event.repeat&&event.key!=='Tab')rememberMix();});
  }
  glitchFields.forEach(id=>$(id).addEventListener('input',()=>{
    settings[id]=Number($(id).value)/100;
    if(id==='focusSize')positionFocus();
    else {
      if(GLITCH_FIELDS.includes(id)&&settings[id]>0&&settings.glitchAmount===0)settings.glitchAmount=1;
      setPresetLabel('custom');
    }
    previewMix();
  }));
  $('blockSize').oninput=()=>{settings.blockSize=Number($('blockSize').value);setPresetLabel('custom');previewMix();};
  let lastPreset=$('glitchPreset').value;
  $('glitchPreset').onchange=()=>applyPreset($('glitchPreset').value);
  $('glitchRhythm').onchange=()=>{rememberMix();settings.glitchRhythm=$('glitchRhythm').value;setPresetLabel('custom');previewMix();};
  $('glitchSeed').addEventListener('input',()=>{
    const value=Number($('glitchSeed').value);if(Number.isInteger(value)&&value>=1&&value<=9999){settings.glitchSeed=value;markEdits();scheduleThumbnails();render();}
  });
  $('glitchSeed').addEventListener('change',()=>{$('glitchSeed').value=settings.glitchSeed;});
  $('newSeed').onclick=()=>{rememberMix();settings.glitchSeed=settings.glitchSeed%9999+1;updateGlitchControls();scheduleThumbnails();render();};
  const overlay=$('focusOverlay'),handle=$('focusHandle');
  const paintLayer=$('paintLayer'),brushCursor=$('brushCursor');
  const maskSource=document.createElement('canvas'),maskContext=maskSource.getContext('2d');
  const guide=paintLayer.getContext('2d');
  let maskTexture=null,strokes=[],stroke=null,erase=false;
  const usesPaint=()=>settings.scope==='paint'||settings.scope==='invert';
  // Compare actual setting values, including loaded projects and undo. Avoid
  // comparing formatted DOM strings or scanning fields on playback frames.
  const trackedFields=[];
  for(const input of document.querySelectorAll('.control-section input, .control-section select')){
    const key=input.id==='sortKey'?'key':input.id;
    const row=input.closest('.slider-field,.select-field,.number-grid>label,.seed-row,.check-field');
    if(row&&Object.hasOwn(originalSettings,key))trackedFields.push({key,row});
  }
  let marksPending=false;
  function markEdits(){
    if(marksPending)return;
    marksPending=true;
    requestAnimationFrame(()=>{
      marksPending=false;
      for(const {key,row} of trackedFields){
        const field=key==='movement'&&gravity()&&state.two?'gravityPair':key;
        row.classList.toggle('modified',settings[field]!==originalSettings[field]);
      }
      $('seedDetails').classList.toggle('modified',!!settings.staggerSeed);
      $('ordering').classList.toggle('modified',!!(settings.key!=='brightness'||settings.descending||settings.mirror||settings.minLength||settings.gap||settings.variation||settings.sortSeed!==originalSettings.sortSeed));
      $('editCurve').classList.toggle('modified',settings.easing==='custom');
    });
  }
  function resizeMask(){
    if(maskTexture&&paintLayer.width===canvas.width&&paintLayer.height===canvas.height)return;
    if(maskTexture)gl.deleteTexture(maskTexture);
    paintLayer.width=maskSource.width=canvas.width;paintLayer.height=maskSource.height=canvas.height;
    maskTexture=texture(null,canvas.width,canvas.height);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    replayMask();
  }
  // Save normalized strokes, not frames. Repaint on a resize or an undo.
  function paintLine(item,a,b){
    const {width:w,height:h}=paintLayer;
    const diameter=Math.max(1,item.size*Math.min(w,h));
    const ctx=maskContext;
    ctx.globalCompositeOperation=item.erase?'destination-out':'source-over';
    ctx.fillStyle=ctx.strokeStyle='#82daff';
    ctx.lineWidth=diameter;ctx.lineCap='round';
    ctx.beginPath();
    if(!a){ctx.arc(b.x*w,b.y*h,diameter/2,0,Math.PI*2);ctx.fill();}
    else {ctx.moveTo(a.x*w,a.y*h);ctx.lineTo(b.x*w,b.y*h);ctx.stroke();}
  }
  function uploadMask(){
    clearPreviewCache();
    gl.bindTexture(gl.TEXTURE_2D,maskTexture);
    gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,maskSource);
    $('undoStroke').disabled=!strokes.length;
    $('clearMask').disabled=!strokes.length||strokes.at(-1).clear===true;
    if(!stroke)updateSortNotice();
  }
  function replayMask(){
    maskContext.clearRect(0,0,paintLayer.width,paintLayer.height);
    const start=strokes.findLastIndex(item=>item.clear)+1;
    for(const item of strokes.slice(start))item.points.forEach((point,i)=>paintLine(item,point.lift?null:item.points[i-1],point));
    uploadMask();
  }
  function setBrush(useEraser){
    erase=useEraser;
    for(const id of ['brush','eraser']){
      const selected=erase===(id==='eraser');
      $(id).classList.toggle('selected',selected);
      $(id).setAttribute('aria-pressed',String(selected));
    }
    editFocus(true);
  }
  $('brush').onclick=()=>setBrush(false);
  $('eraser').onclick=()=>setBrush(true);
  $('editMask').onclick=()=>editFocus(overlay.hidden);
  $('undoStroke').onclick=()=>{stroke=null;strokes.pop();replayMask();render();};
  $('clearMask').onclick=()=>{stroke=null;strokes.push({clear:true});replayMask();render();};
  $('maskSort').onchange=()=>{rememberMix();settings.maskSort=$('maskSort').checked;updateSortNotice();render();};
  $('followPhoto').onchange=()=>{
    rememberMix();
    settings.followPhoto=$('followPhoto').checked;
    markEdits();
    if(settings.followPhoto){
      playState(false);
      clearPeak();
      // Editing at a clean frame is easier than tracing a moving object.
      state.time=timeline(state.time,settings.duration,settings.hold,state.two).outgoing*(settings.duration+settings.hold);
      editFocus(true);
    }
    render();
  };
  function paintOffset(){
    if(!settings.followPhoto||stationary())return 0;
    const t=timeline(state.time,settings.duration,settings.hold,state.two).progress;
    return cubicEase(moveTime(t),settings.curve);
  }
  function positionPaint(){
    const y=paintOffset()*paintLayer.height;
    guide.clearRect(0,0,paintLayer.width,paintLayer.height);
    guide.drawImage(maskSource,0,y);
    if(y>0)guide.drawImage(maskSource,0,y-paintLayer.height);
  }
  $('brushSize').oninput=()=>{$('brushSizeValue').textContent=$('brushSize').value+'%';positionFocus();};
  function paintAt(event){
    const rect=overlay.getBoundingClientRect();
    const point={x:clamp((event.clientX-rect.left)/rect.width),y:clamp((event.clientY-rect.top)/rect.height)};
    brushCursor.hidden=false;brushCursor.style.left=point.x*100+'%';brushCursor.style.top=point.y*100+'%';
    if(!stroke||!overlay.hasPointerCapture(event.pointerId))return;
    const previous=stroke.points.at(-1);
    point.y-=paintOffset();
    if(point.y<0)point.y+=1;
    // Split a stroke crossing the seam so it cannot draw through the whole image.
    if(previous&&settings.followPhoto&&!stationary()&&Math.abs(point.y-previous.y)>.5)point.lift=true;
    paintLine(stroke,point.lift?null:previous,point);stroke.points.push(point);
    uploadMask();render();
  }
  const gravityOverlay=$('gravityOverlay'),points=[$('pullHandle'),$('pullHandleB')];
  const pointKeys=[['pullX','pullY'],['pullBX','pullBY']];
  function positionPoints(){
    if(gravityOverlay.hidden||!gravityOverlay.offsetParent)return;
    const box=focusBox(),parent=gravityOverlay.offsetParent.getBoundingClientRect();
    Object.assign(gravityOverlay.style,{left:(box.left-parent.left)+'px',top:(box.top-parent.top)+'px',width:box.width+'px',height:box.height+'px'});
    points[1].hidden=settings.attraction==='one';
    for(const [i,[x,y]] of pointKeys.entries()){
      points[i].style.left=settings[x]*100+'%';points[i].style.top=settings[y]*100+'%';
    }
  }
  function placePoints(on){
    if(on){
      stopPicking();editFocus(false);
      if(state.guide)showGuide(false);
      inspectSort();playState(false);render();
    }
    gravityOverlay.hidden=!on;
    $('placePull').textContent=on?'Done':'Place points';
    $('placePull').setAttribute('aria-pressed',String(on));
    updateCanvasTools();
    positionPoints();
  }
  function setPoint(i,x,y){
    const [a,b]=pointKeys[i];
    settings[a]=clamp(x);settings[b]=clamp(y);
    positionPoints();
  }
  let dragPoint=null;
  function dragPull(event){
    if(dragPoint===null||!gravityOverlay.hasPointerCapture(event.pointerId))return;
    const box=focusBox();
    setPoint(dragPoint,(event.clientX-box.left)/box.width,(event.clientY-box.top)/box.height);
  }
  gravityOverlay.onpointerdown=event=>{
    if(!event.isPrimary||event.button!==0||state.export)return;
    event.preventDefault();
    const box=focusBox();
    const distance=(x,y)=>Math.hypot(event.clientX-box.left-settings[x]*box.width,event.clientY-box.top-settings[y]*box.height);
    dragPoint=points.indexOf(event.target);
    if(dragPoint<0)dragPoint=settings.attraction!=='one'&&distance(...pointKeys[1])<distance(...pointKeys[0])?1:0;
    gravityOverlay.setPointerCapture(event.pointerId);
    dragPull(event);
  };
  gravityOverlay.onpointermove=dragPull;
  gravityOverlay.onlostpointercapture=()=>{
    if(dragPoint===null)return;
    dragPoint=null;commitSort();refreshSort(true);
  };
  points.forEach((button,i)=>button.onkeydown=event=>{
    const dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
    if(!dir)return;
    event.preventDefault();event.stopPropagation();
    const [x,y]=pointKeys[i],step=event.shiftKey ? .05 : .01;
    setPoint(i,settings[x]+step*dir[0],settings[y]+step*dir[1]);
    commitSort();refreshSort(true);
  });
  $('placePull').onclick=()=>placePoints(gravityOverlay.hidden);
  $('resetPull').onclick=()=>{
    for(const key of pointKeys.flat())settings[key]=defaults[key];
    commitSort();refreshSort(true);
  };
  $('attraction').onchange=()=>{
    settings.attraction=$('attraction').value;
    if(settings.attraction!=='one'&&settings.pullBX===settings.pullX&&settings.pullBY===settings.pullY){
      settings.pullBX=settings.pullX<.5 ? .75 : .25;
    }
    commitSort();refreshSort(true);placePoints(true);
  };
  for(const button of document.querySelectorAll('[data-behavior]')){
    button.onclick=()=>{
      const next=button.dataset.behavior;
      if(settings.gravityBehavior===next)return;
      if(state.guide)showGuide(false);
      settings.gravityBehavior=next;
      commitSort();refreshSort(true);
      if(next==='attract'&&settings.strength)placePoints(true);
    };
  }
  new ResizeObserver(positionPoints).observe(canvas);
  function focusBox(){
    const box=canvas.getBoundingClientRect();
    const fit=fittedRect(canvas.width,canvas.height,box.width,box.height);
    return {left:box.left+fit.left,top:box.top+fit.top,width:fit.width,height:fit.height};
  }
  function positionFocus(){
    const radial=settings.scope==='inside'||settings.scope==='outside';
    const painting=usesPaint();
    $('focusSettings').hidden=painting||(overlay.hidden&&!radial);
    $('followField').hidden=!painting||stationary();
    $('maskTools').hidden=!painting;
    $('editMask').textContent=overlay.hidden?'Edit':'Done';
    $('editMask').setAttribute('aria-pressed',String(!overlay.hidden));
    $('setFocus').textContent=overlay.hidden?(painting?'Mask':'Focus'):'Done';
    handle.hidden=painting;paintLayer.hidden=!painting;
    $('radiusField').hidden=!radial;
    $('finishFocus').hidden=overlay.hidden;
    $('focusPosition').textContent=Math.round(settings.focusX*100)+'% × '+Math.round(settings.focusY*100)+'%';
    if(overlay.hidden)return;
    if(!overlay.offsetParent)return;
    if(painting)positionPaint();
    const box=focusBox(),container=overlay.offsetParent,parent=container.getBoundingClientRect();
    Object.assign(overlay.style,{left:(box.left-parent.left-container.clientLeft)+'px',top:(box.top-parent.top-container.clientTop)+'px',width:box.width+'px',height:box.height+'px'});
    brushCursor.style.width=Math.min(box.width,box.height)*Number($('brushSize').value)/100+'px';
    handle.style.left=settings.focusX*100+'%';handle.style.top=settings.focusY*100+'%';
    handle.style.setProperty('--diameter',2*settings.focusSize*Math.min(box.width,box.height)+'px');
    handle.classList.toggle('radial',radial);
  }
  function editFocus(on){
    if(on)placePoints(false);
    if(on&&state.guide)showGuide(false);
    stroke=null;brushCursor.hidden=true;
    overlay.hidden=!on;$('setFocus').setAttribute('aria-pressed',String(on));
    positionFocus();updateAvailability();updateCanvasTools();
  }
  function updateCanvasTools(){
    const pulling=!gravityOverlay.hidden,editing=!overlay.hidden;
    const painting=editing&&usesPaint(),picking=state.picking!==null;
    const label=picking?'Pick color · '+(state.picking?'B':'A'):pulling?'Attraction points':
      painting?'Edit mask':editing?'Focus':state.guide==='changes'?'Visible changes':state.guide?'Eligible pixels':'';
    $('canvasTools').hidden=!label;
    $('canvasTools').classList.toggle('changes',state.guide==='changes');
    $('toolName').textContent=label;
    $('toolBrush').hidden=$('toolEraser').hidden=!painting;
    $('toolBrush').setAttribute('aria-pressed',String(!erase));
    $('toolEraser').setAttribute('aria-pressed',String(erase));
    $('toolReset').hidden=!pulling&&(!editing||painting);
    $('toolReset').textContent=pulling?'Reset points':'Center';
    $('finishTool').textContent=picking?'Cancel':'Done';
  }
  $('toolBrush').onclick=()=>setBrush(false);
  $('toolEraser').onclick=()=>setBrush(true);
  $('toolReset').onclick=()=>$(gravityOverlay.hidden?'centerFocus':'resetPull').click();
  $('finishTool').onclick=finishEditing;
  $('setFocus').onclick=()=>{
    if(overlay.hidden)openInspector('selectionTab','regionTab');
    if(overlay.hidden&&!usesPaint()&&!['inside','outside'].includes(settings.scope)&&!settings.vortexAmount){
      rememberMix();settings.scope='inside';previewMix();
    }
    editFocus(overlay.hidden);
  };
  $('finishFocus').onclick=()=>editFocus(false);
  $('centerFocus').onclick=()=>{rememberMix();settings.focusX=.5;settings.focusY=.5;positionFocus();render();};
  $('scope').onchange=()=>{
    rememberMix();settings.scope=$('scope').value;
    editFocus(usesPaint()||['inside','outside'].includes(settings.scope));
    if(state.guide){updateGlitchControls();render();}
    else previewMix();
  };
  function moveFocus(event){
    const box=focusBox();
    settings.focusX=clamp((event.clientX-box.left)/box.width);
    settings.focusY=clamp((event.clientY-box.top)/box.height);
    positionFocus();render();
  }
  overlay.onpointerdown=event=>{
    if(event.button!==0||state.export||!event.isPrimary)return;
    event.preventDefault();overlay.setPointerCapture(event.pointerId);
    if(usesPaint()){
      playState(false);stroke={erase,size:Number($('brushSize').value)/100,points:[]};
      strokes.push(stroke);paintAt(event);
    }else{rememberMix();handle.focus({preventScroll:true});moveFocus(event);}
  };
  overlay.onpointermove=event=>{
    if(!event.isPrimary||state.export)return;
    if(usesPaint())paintAt(event);
    else if(overlay.hasPointerCapture(event.pointerId))moveFocus(event);
  };
  overlay.onlostpointercapture=()=>{stroke=null;updateSortNotice();};
  overlay.onpointerleave=()=>{brushCursor.hidden=true;};
  handle.onkeydown=event=>{
    const direction={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
    if(!direction)return;
    event.preventDefault();if(!event.repeat)rememberMix();
    const step=event.shiftKey ? .05 : .01;
    settings.focusX=clamp(settings.focusX+direction[0]*step);
    settings.focusY=clamp(settings.focusY+direction[1]*step);
    positionFocus();render();
  };
  new ResizeObserver(positionFocus).observe(canvas);
  new ResizeObserver(positionFocus).observe(stage);
  function compare(on){
    if(!!state.comparing===on||state.export)return;
    state.comparing=on;state.last=performance.now();
    $('compare').setAttribute('aria-pressed',String(on));
    document.body.classList.toggle('comparing',on);
    render();
  }
  const compareButton=$('compare');
  compareButton.onpointerdown=event=>{
    if(event.button!==0)return;
    compareButton.setPointerCapture(event.pointerId);compare(true);
  };
  compareButton.onlostpointercapture=()=>compare(false);
  compareButton.onkeydown=event=>{if(['Space','Enter'].includes(event.code)){event.preventDefault();compare(true);}};
  compareButton.onkeyup=event=>{if(['Space','Enter'].includes(event.code))compare(false);};
  compareButton.onblur=()=>compare(false);
  window.addEventListener('blur',()=>compare(false));
  const eventInputIds=['eventStart','eventDuration'];
  const eventTrack=$('glitchTrack');let eventDrag=null;
  function selectedEvent(){return settings.events.find(event=>event.id===state.selectedEvent);}
  function updateEventEditor(skipInput){
    updateAvailability();
    $('eventCount').textContent=String(settings.events.length);
    $('addEvent').disabled=settings.events.length>=MAX_EVENTS;
    $('addEvent').title=settings.events.length>=MAX_EVENTS?`${MAX_EVENTS} event limit`:'';
    $('eventSelection').hidden=!settings.events.length;
    const event=selectedEvent();$('eventFields').hidden=!event;
    $('eventSelect').replaceChildren(...settings.events.map((item,i)=>{const option=document.createElement('option');option.value=item.id;option.textContent=`${i+1}. ${EVENT_TYPES[item.type].label}`;return option;}));
    if(!event)return;
    $('eventSelect').value=event.id;$('eventType').value=event.type;
    if(skipInput!=='eventStart')$('eventStart').value=Number((event.start*total()).toFixed(3));
    if(skipInput!=='eventDuration')$('eventDuration').value=Number((event.duration*total()).toFixed(3));
    $('eventStart').max=Number((total()-.05).toFixed(3));
    $('eventDuration').max=Number(((1-event.start)*total()).toFixed(3));
    $('eventStrength').value=Math.round(event.intensity*100);fillRange($('eventStrength'));$('eventStrengthValue').textContent=`${Math.round(event.intensity*100)}%`;
  }
  function layoutEvents(){
    if(!settings.events.length)return;
    const {lanes,rows}=eventLanes(settings.events,eventTrack.clientWidth);
    const spacing=22;
    eventTrack.style.height=(7+rows*spacing)+'px';
    $('eventPlayhead').style.height=(5+rows*spacing)+'px';
    const bars=eventTrack.querySelectorAll('[data-event-id]');
    bars.forEach((bar,i)=>{
      bar.style.left=lanes[i].left*100+'%';
      bar.style.top=(3+lanes[i].row*spacing)+'px';
      const width=settings.events[i].duration*eventTrack.clientWidth;
      const label=EVENT_TYPES[settings.events[i].type].label;
      bar.textContent=width>=label.length*6+6?label:width>=18?String(i+1):'';
    });
  }
  new ResizeObserver(layoutEvents).observe(eventTrack);
  function updateEventTrack(){
    eventTrack.hidden=!settings.events.length;
    eventTrack.querySelectorAll('[data-event-id]').forEach(bar=>{if(!settings.events.some(event=>event.id===bar.dataset.eventId))bar.remove();});
    settings.events.forEach(event=>{
      let bar=Array.from(eventTrack.children).find(child=>child.dataset.eventId===event.id);
      if(!bar){
        bar=document.createElement('button');bar.type='button';bar.className='event-block';bar.dataset.eventId=event.id;
        bar.onclick=()=>{if(eventDrag?.moved)return;selectEvent(event.id,true);};
        bar.onkeydown=key=>{
          if(!['ArrowLeft','ArrowRight'].includes(key.key)||state.export)return;
          key.preventDefault();key.stopPropagation();playState(false);
          event.start=clamp(event.start+(key.key==='ArrowRight'?1:-1)*(key.shiftKey ? .25 : 1/30)/total(),0,1-event.duration);
          state.selectedEvent=event.id;updateEventEditor();updateEventTrack();render();
        };
        eventTrack.append(bar);
      }
      bar.dataset.type=event.type;bar.style.width=`${event.duration*100}%`;
      bar.classList.toggle('selected',event.id===state.selectedEvent);
      const description=`${EVENT_TYPES[event.type].label}, ${(event.start*total()).toFixed(2)} s, duration ${(event.duration*total()).toFixed(2)} s`;
      bar.title=description;bar.setAttribute('aria-label',description);
    });
    layoutEvents();
  }
  function updateEventPlayhead(progress){
    $('eventPlayhead').style.left=`${clamp(state.time/total())*100}%`;
    eventTrack.querySelectorAll('[data-event-id]').forEach(bar=>{const event=settings.events.find(item=>item.id===bar.dataset.eventId);bar.classList.toggle('playing',progress>0&&progress<1&&eventEnvelope(state.time/total(),event)>0);});
  }
  function selectEvent(id,seek=false){
    clearPeak();state.selectedEvent=id;openInspector('fxTab','eventsTab');updateEventEditor();updateEventTrack();
    const inspector=$('experimental');
    const overflow=$('eventStart').getBoundingClientRect().bottom-inspector.getBoundingClientRect().bottom;
    if(overflow>0)inspector.scrollTop=overflow+12;
    const bar=eventTrack.querySelector('.selected');
    if(bar){
      const bottom=bar.offsetTop+bar.offsetHeight+3;
      if(bottom>eventTrack.scrollTop+eventTrack.clientHeight)eventTrack.scrollTop=bottom-eventTrack.clientHeight;
      else if(bar.offsetTop<eventTrack.scrollTop)eventTrack.scrollTop=bar.offsetTop-3;
    }
    if(seek){const event=selectedEvent();playState(false);state.time=(event.start+event.duration*.5)*total();render();}
  }
  $('addEvent').onclick=()=>{
    if(settings.events.length>=MAX_EVENTS)return;playState(false);
    const window=eventWindow(state.time,settings.duration,settings.hold,state.two);
    const event={id:`event-${++state.eventSerial}`,type:'freeze',...window,intensity:1};
    if(!settings.glitchAmount){settings.glitchAmount=1;setPresetLabel('custom');}
    if(!settings.glitchDensity)settings.glitchDensity=1;
    settings.events.push(event);updateGlitchControls();selectEvent(event.id,true);
  };
  $('eventsOnly').onchange=()=>{rememberMix();settings.eventsOnly=$('eventsOnly').checked;setPresetLabel('custom');updateGlitchControls();render();};
  $('eventSelect').onchange=()=>selectEvent($('eventSelect').value,true);
  $('eventType').onchange=()=>{const event=selectedEvent();if(event){event.type=$('eventType').value;updateEventEditor();updateEventTrack();render();}};
  $('eventStrength').oninput=()=>{const event=selectedEvent();if(event){event.intensity=Number($('eventStrength').value)/100;updateEventEditor();render();}};
  function updateEventTime(id,committed=false){
    const event=selectedEvent(),input=$(id);if(!event)return;
    const value=Number(input.value),maximum=Number(input.max),minimum=Number(input.min);
    if(input.value===''||!Number.isFinite(value)){if(committed)updateEventEditor();return;}
    if(!committed&&(value<minimum||value>maximum))return;
    const bounded=clamp(value,minimum,maximum)/total();
    if(id==='eventStart'){event.start=bounded;event.duration=Math.min(event.duration,1-event.start);}else event.duration=bounded;
    updateEventEditor(committed?undefined:id);updateEventTrack();render();
  }
  eventInputIds.forEach(id=>{$(id).oninput=()=>updateEventTime(id);$(id).onchange=()=>updateEventTime(id,true);});
  $('showEvent').onclick=()=>{if(selectedEvent())selectEvent(state.selectedEvent,true);};
  $('removeEvent').onclick=()=>{
    settings.events=settings.events.filter(event=>event.id!==state.selectedEvent);
    state.selectedEvent=settings.events[0]?.id||null;
    if(!settings.events.length)settings.eventsOnly=false;
    updateGlitchControls();updateEventEditor();updateEventTrack();render();
  };
  eventTrack.onpointerdown=event=>{
    if(state.export||event.button!==0)return;
    const bar=event.target.closest('[data-event-id]');if(!bar)return;
    const item=settings.events.find(candidate=>candidate.id===bar.dataset.eventId);
    playState(false);state.selectedEvent=item.id;updateEventEditor();updateEventTrack();
    event.preventDefault();bar.focus();bar.setPointerCapture(event.pointerId);
    eventDrag={id:item.id,pointer:event.pointerId,startX:event.clientX,start:item.start,width:eventTrack.getBoundingClientRect().width,moved:false};
  };
  eventTrack.onpointermove=event=>{
    if(!eventDrag||event.pointerId!==eventDrag.pointer)return;
    const item=settings.events.find(candidate=>candidate.id===eventDrag.id),delta=event.clientX-eventDrag.startX;
    eventDrag.moved=eventDrag.moved||Math.abs(delta)>3;
    if(!eventDrag.moved)return;
    item.start=clamp(eventDrag.start+delta/eventDrag.width,0,1-item.duration);
    updateEventEditor();updateEventTrack();render();
  };
  function finishEventDrag(event){
    if(!eventDrag||event.pointerId!==eventDrag.pointer)return;
    const moved=eventDrag.moved,id=eventDrag.id;eventDrag=null;
    if(event.target.hasPointerCapture?.(event.pointerId))event.target.releasePointerCapture(event.pointerId);
    if(moved)selectEvent(id,true);
  }
  eventTrack.onpointerup=finishEventDrag;eventTrack.onpointercancel=finishEventDrag;
  eventTrack.addEventListener('lostpointercapture',()=>{eventDrag=null;});
  document.addEventListener('keydown',event=>{
    if(event.defaultPrevented||state.export||buildingPreview||$('encoderSetup').open||$('exportDialog').open||projectDialog.open)return;
    if(state.picking!==null&&event.key!=='Escape'&&event.key!=='Tab')stopPicking();
    if(event.key==='Escape'){
      if(!$('algorithms').hidden){methodGallery(false);$('methodPicker').focus();}
      else if(state.picking!==null)stopPicking();
      else if(!gravityOverlay.hidden)placePoints(false);
      else if(!overlay.hidden)editFocus(false);
      else if(state.guide)showGuide(false);
      else if(state.peak)$('peak').click();
      return;
    }
    if((event.ctrlKey||event.metaKey)&&!event.altKey&&event.target.type!=='number'&&['z','y'].includes(event.key.toLowerCase())){
      event.preventDefault();$(event.shiftKey||event.key.toLowerCase()==='y'?'redoSort':'undoSort').click();return;
    }
    if(['INPUT','SELECT','TEXTAREA','BUTTON','SUMMARY'].includes(event.target.tagName))return;
    if(event.code==='Space'){event.preventDefault();$('play').click();}
    if(event.code==='ArrowRight'||event.code==='ArrowLeft'){event.preventDefault();clearPeak();playState(false);state.time=clamp(state.time+(event.code==='ArrowRight'?1:-1)/30,0,total());render();}
  });
  document.addEventListener('visibilitychange',()=>{state.last=performance.now();});
  function download(blob,name){const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
  // Variations share the currently loaded photos. Only one copy of each
  // required original is embedded when writing the project.
  const projectDialog=$('projectDialog');
  let variations=[], previousEdit=null, projectWasPlaying=false;
  function captureEdit(){
    return structuredClone({two:state.two,position:clamp(state.time/total()),preset:lastPreset,settings,strokes});
  }
  function captureSession(){
    return {current:captureEdit(),images:state.images.slice(),sources:state.sources.slice(),variations:variations.slice()};
  }
  function restoreSession({current,images,sources,variations:saved}){
    methodGallery(false);
    placePoints(false);
    cancelPreviewMaps();stopPicking();clearPeak();playState(false);compare(false);
    if(state.guide)showGuide(false);
    editFocus(false);
    const edit=structuredClone(current);
    // Only copy recognized fields into the live settings.
    for(const key of Object.keys(settings))settings[key]=edit.settings[key];
    strokes=edit.strokes;
    variations=saved.slice();
    state.two=edit.two;
    state.images=images.slice();state.sources=sources.slice();
    state.time=edit.position*total();
    state.selectedEvent=settings.events[0]?.id??null;
    state.eventSerial=Math.max(0,...settings.events.map(e=>Number(e.id.slice(6))));
    eventTrack.querySelectorAll('[data-event-id]').forEach(bar=>bar.remove());
    for(const [index,id] of ['source','next'].entries()){
      $(id+'Name').textContent=state.sources[index].name;
      thumbnail(state.images[index],id+'Thumb');
    }
    $('duration').value=settings.duration;$('hold').value=settings.hold;
    sortHistory.length=sortFuture.length=undoStack.length=0;
    committedSort=sortValues();updateHistory();$('undoLook').disabled=true;
    setPresetLabel(Object.hasOwn(glitchPresets,edit.preset)?edit.preset:'custom');
    updateModeFields();updateGlitchControls();updateEnvelope();updateSummary();
    refreshSort(false,true);
    refreshCurve();rebuildImages();replayMask();positionFocus();render();
    $('status').textContent='';
  }
  function swapSession(session){
    const before=captureSession();
    try{restoreSession(session);}
    catch(error){restoreSession(before);throw error;}
    previousEdit=before;
    projectWasPlaying=false;
    projectDialog.close();
  }
  function updateProject(){
    const pair=state.two||variations.some(edit=>edit.two);
    const names=state.sources.slice(0,pair?2:1).map(source=>source.name);
    $('projectSources').textContent='Includes '+names.join(' + ');
    $('recoverEdit').hidden=!previousEdit;
    $('addVariation').disabled=variations.length>=FlowEngine.MAX_VARIATIONS;
    $('variationName').placeholder='Variation '+(variations.length+1);
    $('variationList').replaceChildren(...variations.map((edit,index)=>{
      const row=document.createElement('div');
      const name=document.createElement('span');name.textContent=edit.name;
      const restore=document.createElement('button');restore.textContent='Restore';
      restore.onclick=()=>swapSession({...captureSession(),current:edit});
      const remove=document.createElement('button');remove.textContent='×';
      remove.setAttribute('aria-label','Remove '+edit.name);
      remove.onclick=()=>{
        previousEdit=captureSession();
        variations.splice(index,1);updateProject();
      };
      row.append(name,restore,remove);return row;
    }));
  }
  $('project').onclick=()=>{
    if(state.loading||state.export)return;
    projectWasPlaying=state.playing;
    playState(false);stopPicking();compare(false);flushMaps();
    $('projectStatus').textContent='';updateProject();projectDialog.showModal();
  };
  $('closeProject').onclick=()=>projectDialog.close();
  projectDialog.oncancel=e=>{if($('projectOptions').disabled)e.preventDefault();};
  projectDialog.onclose=()=>playState(projectWasPlaying);
  $('recoverEdit').onclick=()=>{if(previousEdit)swapSession(previousEdit);};
  $('addVariation').onclick=()=>{
    const input=$('variationName');
    const name=input.value.trim()||input.placeholder;
    variations.push({...captureEdit(),name});
    input.value='';updateProject();$('variationList').scrollTop=$('variationList').scrollHeight;
    $('projectStatus').textContent='';
  };
  $('variationName').onkeydown=e=>{if(e.key==='Enter')$('addVariation').click();};
  $('saveProject').onclick=()=>{
    try{
      const current=captureEdit();
      const pair=current.two||variations.some(edit=>edit.two);
      const file=FlowEngine.packProject(current,variations,state.sources.slice(0,pair?2:1));
      const name=state.sources[0].name.replace(/\.[^.]+$/,'').replace(/[^\p{L}\p{N} _-]/gu,'_').slice(0,90);
      download(file,(name||'Downstream')+'.downstream');
      projectDialog.close();
    }catch(error){$('projectStatus').textContent=error.message;}
  };
  $('openProject').onclick=()=>$('projectFile').click();
  $('projectFile').onchange=async event=>{
    const file=event.target.files[0];event.target.value='';
    if(!file)return;
    $('projectOptions').disabled=$('closeProject').disabled=true;
    $('projectStatus').textContent='Opening…';
    try{
      const session = await FlowEngine.unpackProject(file);
      if(session.sources.length===1)session.sources.push({name:'Sample B',file:null});
      // Decode both sources before replacing anything in the current edit.
      session.images=await Promise.all(session.sources.map((source,index)=>
        source.file?decodeImage(source.file):demo(!!index)));
      swapSession(session);
    }catch(error){
      $('projectStatus').textContent='Could not open project. '+(error.message.startsWith('Choose a Downstream')?error.message:'Check the file and version.');
    }finally{
      $('projectOptions').disabled=$('closeProject').disabled=false;
    }
  };
  $('saveFrame').onclick=()=>{
    stopPicking();flushMaps();
    const range=state.guide;state.guide=false;compare(false);
    drawFrame(timeline(state.time,settings.duration,settings.hold,state.two),settings);
    canvas.toBlob(blob=>{if(blob)download(blob,'downstream-frame.png');});
    state.guide=range;if(range||previewCache)render();
  };
  let resumeAfterDialog=false,encoderInfo=null,encoderCheck=0;
  const setup=$('encoderSetup');
  let setupInfo,setupBusy=false,resumeAfterSetup=false;
  const skipKey='downstream.skipEncoderSetup';
  function showSetup(info){
    if(setup.open)return;
    setupInfo=info;
    resumeAfterSetup=state.playing;
    playState(false);
    $('setupPackage').textContent='FFmpeg '+info.version+' · Windows x64 · 109 MiB · SHA-256 check';
    $('setupLink').href=info.source;
    $('setupFolder').textContent=info.directory;
    $('setupPath').textContent='tools/'+info.directory+'/bin/ffmpeg.exe';
    $('setupStatus').textContent=info.missing?'':info.error;
    $('manualSetup').open=!info.missing;
    setup.showModal();
  }
  function dismissSetup(){
    if(setupBusy)return;
    if(!setupInfo.available){
      try{localStorage.setItem(skipKey,setupInfo.version);}catch{}
    }
    setup.close();
    if(!$('exportDialog').open)playState(resumeAfterSetup);
  }
  setup.oncancel=event=>{event.preventDefault();dismissSetup();};
  $('skipEncoder').onclick=dismissSetup;
  $('setupExport').onclick=()=>showSetup(encoderInfo);
  async function configureEncoder(install){
    if(setupBusy)return;
    setupBusy=true;
    $('setupProgress').hidden=false;
    $('skipEncoder').disabled=$('installEncoder').disabled=$('checkEncoder').disabled=true;
    $('setupStatus').textContent=install?'Downloading and verifying FFmpeg…':'Verifying your local copy…';
    try{
      const response=await fetch(install?'/api/encoder/install':'/api/encoder/check',{
        method:'POST',headers:{'X-Export-Token':setupInfo.token}
      });
      const info=await response.json();
      if(!response.ok)throw new Error(info.error);
      if(!info.available)throw new Error(info.missing?'FFmpeg was not found. Check the folder path above.':info.error);
      setupInfo=info;
      try{localStorage.removeItem(skipKey);}catch{}
      if($('exportDialog').open){
        encoderInfo=info;
        $('setupExport').hidden=true;
        updateExportOptions();
      }
    }catch(error){
      $('setupStatus').textContent=error instanceof TypeError?'Cannot reach Downstream. Check the launcher and firewall.':error.message;
      $('manualSetup').open=true;
      $('setupStatus').scrollIntoView({block:'nearest'});
    }finally{
      setupBusy=false;
      $('setupProgress').hidden=true;
      $('skipEncoder').disabled=$('installEncoder').disabled=$('checkEncoder').disabled=false;
      if(setupInfo.available){
        dismissSetup();
        if(!$('exportDialog').open)$('status').textContent='FFmpeg verified. Animation exports are ready.';
      }
    }
  }
  $('installEncoder').onclick=()=>configureEncoder(true);
  $('checkEncoder').onclick=()=>configureEncoder(false);
  async function firstRunSetup(){
    try{
      const response=await fetch('/api/encoder');
      if(!response.ok)return;
      const info=await response.json();
      if(info.available||encoderCheck||document.querySelector('dialog[open]'))return;
      try{if(info.missing&&localStorage.getItem(skipKey)===info.version)return;}catch{}
      showSetup(info);
    }catch{ /* Export also checks the local server and offers setup. */ }
  }
  const pauseTask=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  // Keep GIF's smaller defaults and the user's video choices independent.
  const exportPrefs={
    video:{size:'original',fps:30,quality:'high'},
    gif:{size:'small',fps:20,quality:'high'}
  };
  let exportKind;
  function selectExportFormat(){
    const kind=$('exportFormat').value==='gif'?'gif':'video';
    if(kind===exportKind)return;
    exportKind=kind;
    $('gifAlphaField').hidden=kind!=='gif';
    const prefs=exportPrefs[kind];
    $('exportFps').replaceChildren(...FlowEngine.EXPORT_FPS[kind].map(rate=>new Option(rate+' fps',rate)));
    $('exportFps').value=prefs.fps;
    $('exportSize').value=prefs.size;
    $('exportQuality').value=prefs.quality;
    $('exportQuality').options[1].textContent=kind==='gif'?'Smaller':'Standard';
    $('exportQuality').title=kind==='gif'?'High uses 256 colors and dithering. Smaller uses 128 colors without dithering.':'';
  }
  function exportConfig(){
    const source=state.images[0],fps=Number($('exportFps').value),format=$('exportFormat').value;
    return {...exportDimensions(source.naturalWidth||source.width,source.naturalHeight||source.height,$('exportSize').value,format),
      fps,frames:Math.max(1,Math.round(total()*fps)),format,quality:$('exportQuality').value,
      transparent:format==='gif'&&$('gifAlpha').checked};
  }
  function checkRenderSize(config){
    const max=gl.getParameter(gl.MAX_TEXTURE_SIZE),view=gl.getParameter(gl.MAX_VIEWPORT_DIMS),renderbuffer=gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
    if(config.width>Math.min(max,view[0],renderbuffer,16384)||config.height>Math.min(max,view[1],renderbuffer,16384)||config.width*config.height>100000000)
      throw new Error('The original photo exceeds this GPU’s export size limit. Choose 3840 px or 1920 px.');
  }
  function updateExportOptions(){
    try {
      selectExportFormat();
      const c=exportConfig();
      exportPrefs[exportKind]={size:$('exportSize').value,fps:c.fps,quality:c.quality};
      $('startExport').textContent=`Export ${c.format.toUpperCase()}`;
      checkRenderSize(c);
      $('exportSpec').textContent=`${c.encodedWidth} × ${c.encodedHeight}  /  ${c.fps} fps  /  ${(c.frames/c.fps).toFixed(2)} s  /  ${c.frames} frames`;
      const source=state.images[0],w=source.naturalWidth||source.width,h=source.naturalHeight||source.height;
      const largeGif=c.format==='gif'&&c.width*c.height*c.frames>100000000;
      $('exportSizeHelp').textContent=`Source ${w} × ${h}.${state.two?' B is center-cropped.':''}`+
        (c.width!==c.encodedWidth||c.height!==c.encodedHeight?' Odd dimensions are padded by 1 px.':'')+
        (largeGif?' For a smaller GIF, lower the resolution or frame rate.':'');
      $('startExport').disabled=!encoderInfo?.available;
      if(encoderInfo?.available){$('exportStatus').textContent='Encoder ready';$('exportStatus').title=`FFmpeg ${encoderInfo.version} · executable hash verified`;}
    }catch(error){$('startExport').disabled=true;$('exportStatus').textContent=error.message;}
  }
  ['exportFormat','exportSize','exportFps','exportQuality'].forEach(id=>$(id).onchange=updateExportOptions);
  $('export').onclick=async()=>{
    if(state.loading||state.export)return;
    placePoints(false);stopPicking();compare(false);editFocus(false);
    resumeAfterDialog=state.playing;playState(false);encoderInfo=null;
    const check=++encoderCheck;
    $('setupExport').hidden=true;$('exportStatus').title='';
    $('exportProgress').hidden=true;$('exportStatus').textContent='Checking encoder…';
    updateExportOptions();$('exportDialog').showModal();
    try {
      const response=await fetch('/api/encoder');if(!response.ok)throw new Error('Encoder check failed.');
      const info=await response.json();if(check!==encoderCheck)return;encoderInfo=info;
      updateExportOptions();$('setupExport').hidden=info.available;
      if(!info.available)$('exportStatus').textContent=info.error;
    }catch(error){if(check===encoderCheck)$('exportStatus').textContent='Cannot reach the local encoder. Keep Start Downstream Dev.cmd running; if it is running, check the firewall.';}
  };
  function closeExport(){if(state.export){cancelRecording();return;}encoderCheck++;$('exportDialog').close();playState(resumeAfterDialog);}
  $('closeExport').onclick=closeExport;$('cancelExport').onclick=closeExport;
  $('exportDialog').addEventListener('cancel',event=>{event.preventDefault();closeExport();});
  function cancelRecording(message){const job=state.export;if(!job)return;job.cancelled=true;job.controller.abort();$('exportStatus').textContent=message||'Cancelling export…';}
  async function exportRequest(job,suffix,options={},abortable=true){
    const response=await fetch(`/api/exports${suffix}`,{...options,headers:{'X-Export-Token':job.token,...options.headers},signal:abortable?job.controller.signal:undefined});
    if(!response.ok){const error=await response.json();throw new Error(error.error||'The local export failed.');}
    return response;
  }
  // Reuse the worker's source ordering for the entire build. Transfer the
  // previous frame's buffer back to avoid allocating a full map every frame.
  function requestMap(job,worker,message,buffers){
    return new Promise((resolve,reject)=>{
      const signal=job.controller.signal;
      const finish=(error,map)=>{
        worker.onmessage=worker.onerror=null;
        signal.removeEventListener('abort',abort);
        error?reject(error):resolve(map);
      };
      const abort=()=>finish(new DOMException('Export cancelled','AbortError'));
      if(signal.aborted){abort();return;}
      signal.addEventListener('abort',abort,{once:true});
      worker.onmessage=event=>finish(event.data.error?new Error(event.data.error):null,workerResult(event.data));
      worker.onerror=()=>finish(new Error('Could not prepare full-resolution sorting. Try a smaller export size.'));
      try{worker.postMessage(message,buffers);}catch(error){finish(error);}
    });
  }
  function hasTransparency(pixels){
    for(let i=3;i<pixels.length;i+=4)if(pixels[i]!==255)return true;
    return false;
  }
  async function buildExportMap(job,data,config,options,guide){
    const worker=new Worker('sort-worker.js');
    const dynamic=animatedSort(options.algorithm);
    const pixels=data.data.buffer, buffers=[pixels];
    if(guide)buffers.push(guide.buffer);
    const amount=dynamic?peakAmount(options):undefined;
    try{
      const result=await requestMap(job,worker,{pixels,width:config.width,height:config.height,settings:options,guide,amount},buffers);
      if(!dynamic)return result;
      job.workers.push(worker);
      return {...result,worker,amount};
    }finally{
      if(!job.workers.includes(worker))worker.terminate();
    }
  }
  async function rankExportFrame(job){
    const frame=timeline(state.time,settings.duration,settings.hold,state.two);
    if(frame.progress===0)return;
    const amount=animatedAmount(frame.progress,settings);
    const entries=settings.algorithm==='gravity'?state.maps:[state.maps[frame.outgoing]];
    for(const entry of entries){
      if(amount===entry.amount)continue;
      const buffer=entry.buffer;
      const {map}=await requestMap(job,entry.worker,{amount,buffer},[buffer]);
      entry.buffer=map.buffer;
      uploadRanks(entry,amount,map);
    }
  }
  $('startExport').onclick=async()=>{
    if(state.export||!encoderInfo?.available)return;
    flushMaps();
    const config=exportConfig();
    const job={token:encoderInfo.token,id:null,cancelled:false,controller:new AbortController(),textures:[],workers:[],oldTime:state.time,
      previous:{frames:state.frames,maps:state.maps,width:canvas.width,height:canvas.height}};
    state.export=job;document.body.classList.add('exporting');
    $('exportOptions').disabled=true;$('startExport').disabled=true;$('cancelExport').textContent='Cancel export';
    $('exportProgress').hidden=false;$('exportProgress').value=0;
    try {
      checkRenderSize(config);
      const scale=Math.max(config.width,config.height)/Math.max(job.previous.width,job.previous.height);
      // Only the experimental effects scale with resolution. Sort width is in output pixels.
      const options=sortValues();
      const frames=[],maps=[];
      let sourceAlpha=false;
      for(let i=0;i<(state.two?2:1);i++){
        if(job.cancelled)throw new DOMException('Export cancelled','AbortError');
        $('exportStatus').textContent=`Preparing image ${i?'B':'A'}…`;
        await pauseTask(0);
        const data=fitImage(state.images[i],config.width,config.height);
        if(config.transparent&&!sourceAlpha)sourceAlpha=hasTransparency(data.data);
        const image=texture(data.data,config.width,config.height);job.textures.push(image);
        frames.push({texture:image,field:job.previous.frames[i].field});
        const guide=useOtherEdges()?fitImage(state.images[1-i],config.width,config.height).data:undefined;
        const {map,paths,worker,amount}=await buildExportMap(job,data,config,options,guide);
        if(job.cancelled)throw new DOMException('Export cancelled','AbortError');
        const sort=texture(map,config.width,config.height);job.textures.push(sort);
        const path=pathTexture(paths,config.width,config.height,options.algorithm);
        if(path)job.textures.push(path);
        maps.push({sort,path,algorithm:options.algorithm,worker,amount,buffer:worker?map.buffer:null});
      }
      // Opaque sources retain the compact frame-difference encoding.
      job.transparent=config.transparent=sourceAlpha;
      // Do not abort session creation: receive its ID so even a concurrent cancel can clean it up.
      const response=await exportRequest(job,'',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(config)},false);
      job.id=(await response.json()).id;
      if(job.cancelled)throw new DOMException('Export cancelled','AbortError');
      canvas.width=config.width;canvas.height=config.height;gl.viewport(0,0,config.width,config.height);
      if(gl.drawingBufferWidth!==config.width||gl.drawingBufferHeight!==config.height)throw new Error('The GPU could not create the requested full-size frame. Try a smaller size.');
      state.frames=frames;state.maps=maps;state.renderScale=scale;
      const pixels=new Uint8Array(config.width*config.height*4);
      for(let i=0;i<config.frames;i++){
        if(job.cancelled)throw new DOMException('Export cancelled','AbortError');
        state.time=i/config.frames*total();
        if(animatedSort(options.algorithm))await rankExportFrame(job);
        render();
        gl.readPixels(0,0,config.width,config.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
        if(gl.getError()!==gl.NO_ERROR||gl.isContextLost())throw new Error('The GPU could not render this frame. Try a smaller export size.');
        await exportRequest(job,`/${job.id}/frame/${i}`,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:pixels});
        $('exportProgress').value=(i+1)/config.frames*.9;
        $('exportStatus').textContent=`Rendering frame ${i+1} / ${config.frames}`;
      }
      await exportRequest(job,`/${job.id}/finish`,{method:'POST'});
      while(true){
        const status=await (await exportRequest(job,`/${job.id}`)).json();
        if(status.state==='failed')throw new Error(status.error);
        if(status.state==='ready')break;
        $('exportStatus').textContent=`Encoding frame ${status.encoded} / ${config.frames}`;
        await pauseTask(300);
      }
      const blob=await (await exportRequest(job,`/${job.id}/file`)).blob();
      if(job.cancelled)throw new DOMException('Export cancelled','AbortError');
      download(blob,`downstream-${config.encodedWidth}x${config.encodedHeight}-${config.fps}fps.${config.format}`);
      $('exportProgress').value=1;
      const size=blob.size<1024*1024?`${Math.ceil(blob.size/1024)} KB`:`${(blob.size/1024/1024).toFixed(1)} MB`;
      $('exportStatus').textContent=`Saved ${config.format.toUpperCase()} · ${size}`;
    }catch(error){
      $('exportStatus').textContent=job.cancelled?'Export cancelled.':`Export failed: ${error.message}${error instanceof TypeError?' Keep the launcher running and check the firewall.':''}`;
    }finally{
      if(job.id)await exportRequest(job,`/${job.id}`,{method:'DELETE'},false).catch(()=>{});
      job.workers.forEach(worker=>worker.terminate());
      job.textures.forEach(tex=>gl.deleteTexture(tex));
      releaseFlow();
      state.frames=job.previous.frames;state.maps=job.previous.maps;state.time=job.oldTime;state.renderScale=1;
      canvas.width=job.previous.width;canvas.height=job.previous.height;gl.viewport(0,0,canvas.width,canvas.height);
      state.export=null;sizePixelView();document.body.classList.remove('exporting');$('exportOptions').disabled=false;
      $('startExport').disabled=gl.isContextLost();$('cancelExport').textContent='Close';scheduleThumbnails();render();
    }
  };
  canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();playState(false);if(state.export)cancelRecording('Graphics context interrupted. Reload to continue.');$('status').textContent='The graphics context was interrupted. Reload the page to restart the renderer.';});
  state.images=[demo(false),demo(true)];
  thumbnail(state.images[0],'sourceThumb');thumbnail(state.images[1],'nextThumb');
  $('brushSize').addEventListener('input',()=>fillRange($('brushSize')));
  fillRange($('brushSize'));
  updateImageInfo();updateEnvelope();refreshSort(false);updateGlitchControls();refreshCurve();rebuildImages();
  try{sortRenderer=renderer(sortProgram);}
  catch(error){$('status').textContent=`Could not start the renderer: ${error.message}`;return;}
  updateSummary();render();playState(true);requestAnimationFrame(loop);
  firstRunSetup();
})();
