'use strict';
function drawWithin(layer,index,signal,milliseconds){
  checkPlaybackSignal(signal);
  return new Promise((resolve,reject)=>{
    const clear=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);};
    const cancel=()=>{clear();reject(new DOMException('录屏已关闭','AbortError'));};
    const timer=setTimeout(()=>{clear();reject(Error('读取所选帧超时'));},milliseconds);
    signal.addEventListener('abort',cancel,{once:true});
    layer.show(index).then(()=>{clear();resolve();},error=>{clear();reject(error);});
  });
}
window.openMotionAnimation=async function(meta,signal,onStatus=()=>{}){
  checkPlaybackSignal(signal);
  const hosts=recordingRoutes(meta.url);
  const canvas=document.createElement('canvas');
  canvas.width=meta.width;canvas.height=meta.height;canvas.setAttribute('aria-label','逐帧角色动画');
  const ctx=canvas.getContext('2d');
  const delays=Array.from(atob(meta.delays),c=>c.charCodeAt(0)*10);
  let ms=0;
  const points=delays.map(delay=>{const t=ms;ms+=delay;return t/1000;});
  let wanted=0;
  while(wanted+1<points.length&&points[wanted+1]<=(meta.window?.[0]||0)+0.000001)wanted++;
  let active=null,replacement=null,sequence=0;
  const draw=(layer)=>{
    const img=layer.element;
    ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
    canvas.dataset.definition=img.width===meta.width?'full':'preview';
    canvas.title=img.width===meta.width?'原始录屏画质':'快速预览';
  };
  async function openOnHost(host,index,budgetMs){
    const controller=new AbortController();
    const stop=()=>controller.abort();
    signal.addEventListener('abort',stop,{once:true});
    const close=()=>{signal.removeEventListener('abort',stop);stop();};
    let rejectAbort;
    const interrupted=new Promise((_,reject)=>{rejectAbort=()=>reject(new DOMException('录屏线路未就绪','AbortError'));});
    controller.signal.addEventListener('abort',rejectAbort,{once:true});
    const timer=setTimeout(stop,budgetMs);
    const high={...meta,url:recordingOnHost(meta.url,host),low:null};
    const smallWidth=Math.min(85,meta.width);
    const small=meta.low?{...meta,url:recordingOnHost(meta.low,host),width:smallWidth,height:Math.round(meta.height*smallWidth/meta.width),range:meta.lowRange||null,low:null}:null;
    const ready=async variant=>{
      checkPlaybackSignal(controller.signal);
      const layer=await makeMotionAnimation(variant,controller.signal);
      await layer.show(index);
      checkPlaybackSignal(controller.signal);
      return layer;
    };
    const slow=navigator.connection?.saveData||/2g/.test(navigator.connection?.effectiveType||'');
    let stagger;
    async function pick(){
      if(!small)return {layer:await ready(high)};
      if(slow)return {layer:await ready(small).catch(()=>ready(high))};
      if(!meta.lowRange)return {layer:await ready(high).catch(()=>ready(small))};
      const quick=ready(small);
      let full;
      const sharp=()=>full??=ready(high);
      const delayed=new Promise((resolve,reject)=>{stagger=setTimeout(()=>sharp().then(resolve,reject),250);});
      const layer=await Promise.race([quick.catch(sharp),delayed.catch(()=>quick)]);
      return {layer,promote:layer.element.width<meta.width?sharp:null};
    }
    try{
      checkPlaybackSignal(signal);
      const result=await Promise.race([pick(),interrupted]);
      checkPlaybackSignal(controller.signal);
      return {...result,host,close};
    }catch(error){close();throw error;}
    finally{clearTimeout(timer);clearTimeout(stagger);controller.signal.removeEventListener('abort',rejectAbort);}
  }
  async function connect(index,options){
    for(let n=0;n<options.length;n++){
      checkPlaybackSignal(signal);
      if(n>0||active)onStatus('正在切换录屏线路，保留当前帧…');
      try{
        const source=await openOnHost(options[n],index,n===options.length-1?13500:(meta.range?4500:6500));
        if(recordingHosts.includes(source.host))lastRecordingHost=source.host;
        return source;
      }catch{checkPlaybackSignal(signal);}
    }
    throw Error('当前网络未能读取这段逐帧录屏。');
  }
  function activate(source){
    active?.close();active=source;
    if(!source.promote)return;
    // Keep the current rendition usable until the sharper one actually draws
    // the selected frame, including when the viewer is paused.
    source.promote().then(layer=>{
      if(active!==source||signal.aborted)return;
      source.sharper=layer;
      player.show(wanted).catch(()=>{});
    }).catch(()=>{});
  }
  async function show(index){
    const render=++sequence;wanted=index;
    let source=active;
    const sharper=source.sharper;
    if(sharper){
      try{
        await drawWithin(sharper,index,signal,3500);
        if(signal.aborted||render!==sequence||active!==source)return;
        source.layer=sharper;source.sharper=null;
        draw(sharper);return;
      }catch{checkPlaybackSignal(signal);if(source.sharper===sharper)source.sharper=null;}
    }
    try{await drawWithin(source.layer,index,signal,7500);}
    catch(error){
      checkPlaybackSignal(signal);
      if(render!==sequence)return;
      if(!replacement){
        const others=hosts.filter(h=>h!==source.host);
        replacement=connect(index,others.length?others:[source.host]).then(activate).finally(()=>{replacement=null;});
      }
      await replacement;
      if(render!==sequence||signal.aborted)return;
      source=active;await drawWithin(source.layer,index,signal,9500);
      onStatus('已切换录屏线路，可继续逐帧查看。');
    }
    if(!signal.aborted&&render===sequence&&active===source)draw(source.layer);
  }
  const player={element:canvas,points,duration:ms/1000,show};
  const opened=await connect(wanted,hosts);
  activate(opened);draw(opened.layer);
  return player;
};
async function makeMotionAnimation(meta,signal){
  const canvas=document.createElement('canvas');
  canvas.width=meta.width;canvas.height=meta.height;
  canvas.dataset.definition='full';
  canvas.setAttribute('aria-label','逐帧角色动画');
  const ctx=canvas.getContext('2d');
  const fetchBytes=async (url,range)=>{
    const r=await fetch(url,{signal,credentials:'omit',headers:range?{Range:'bytes='+range.join('-')} : {}});
    if(!r.ok) throw Error('录屏源暂时没有响应');
    const b=new Uint8Array(await r.arrayBuffer());
    if(range&&(r.status!==206||b.length!==range[1]-range[0]+1)) throw Error('录屏源未返回指定帧');
    return b;
  };
  const head=(b,i=0)=>String.fromCharCode(...b.subarray(i,i+4));
  const combine=(...parts)=>{const b=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){b.set(p,at);at+=p.length;}return b;};
  const put32=(b,i,x)=>new DataView(b.buffer,b.byteOffset,b.byteLength).setUint32(i,x,true);
  const fixSize=b=>{put32(b,4,b.length-8);return b;};
  const decoders=new Set();
  signal.addEventListener('abort',()=>{for(const d of decoders){try{d.close();}catch{}}decoders.clear();},{once:true});
  async function makeDecoder(b){
    checkPlaybackSignal(signal);
    const webp=head(b)==='RIFF'&&head(b,8)==='WEBP';
    if(!webp&&head(b).slice(0,3)!=='GIF')throw Error('录屏格式无法识别');
    let canvasReader;
    const fallback=async i=>{
      if(!webp) await resource('vendor/gif-reader.js',true);
      checkPlaybackSignal(signal);
      if(!canvasReader)canvasReader=makeCanvasDecoder(b,webp);
      return canvasReader(i);
    };
    if(window.ImageDecoder){
      let d;
      try{
        d=new ImageDecoder({type:webp?'image/webp':'image/gif',data:b});
        await d.tracks.ready;checkPlaybackSignal(signal);decoders.add(d);
        return async i=>{
          if(d)try{return (await d.decode({frameIndex:i})).image;}
          catch{checkPlaybackSignal(signal);decoders.delete(d);d.close();d=null;}
          return fallback(i);
        };
      } catch(e){d?.close();checkPlaybackSignal(signal);}
    }
    return fallback;
  }
  function makeCanvasDecoder(b,webp){
    const screen=document.createElement('canvas');
    screen.width=webp?1+b[24]+(b[25]<<8)+(b[26]<<16):b[6]+(b[7]<<8);
    screen.height=webp?1+b[27]+(b[28]<<8)+(b[29]<<16):b[8]+(b[9]<<8);
    const c=screen.getContext('2d',{willReadFrequently:true}),w=screen.width,h=screen.height;
    const u24=(p)=>b[p]|(b[p+1]<<8)|(b[p+2]<<16);
    const le=new DataView(b.buffer,b.byteOffset,b.byteLength);
    const frames=[];let reader;
    if(webp){
      for(let p=12;p+8<=b.length;){
        const n=le.getUint32(p+4,true),end=p+8+n;
        if(end>b.length)throw Error('录屏帧数据不完整');
        if(head(b,p)==='ANMF'){
          const s=p+8,flags=b[s+15];
          frames.push({x:u24(s)*2,y:u24(s+3)*2,w:u24(s+6)+1,h:u24(s+9)+1,clear:!!(flags&2),dispose:flags&1?2:0,payload:b.subarray(s+16,end)});
        }
        p=end+(n%2);
      }
    }else{
      reader=new window.MotionGifReader(b);
      for(let i=0;i<reader.numFrames();i++){const f=reader.frameInfo(i);frames.push({x:f.x,y:f.y,w:f.width,h:f.height,dispose:f.disposal});}
    }
    const letters=(s)=>Uint8Array.from(s,ch=>ch.charCodeAt(0));
    async function webpPart(f){
      const vp=new Uint8Array(18);vp.set(letters('VP8X'));put32(vp,4,10);
      vp[8]=16;for(let k=0;k<3;k++){vp[12+k]=((f.w-1) >>> (8*k))&255;vp[15+k]=((f.h-1) >>> (8*k))&255;}
      const b=fixSize(combine(letters('RIFF    WEBP'),vp,f.payload));
      const blob=new Blob([b],{type:'image/webp'});
      if(window.createImageBitmap)try{return await createImageBitmap(blob);}catch{checkPlaybackSignal(signal);}
      const img=new Image(),url=URL.createObjectURL(blob);try{img.src=url;await img.decode();return img;}finally{URL.revokeObjectURL(url);}
    }
    let last=-1,backup;
    return async index=>{
      if(index<last){c.clearRect(0,0,w,h);last=-1;backup=null;}
      for(let j=last+1;j<=index;j++){
        checkPlaybackSignal(signal);
        const prior=frames[j-1],f=frames[j];
        if(prior?.dispose===2)c.clearRect(prior.x,prior.y,prior.w,prior.h);
        if(prior?.dispose===3&&backup)c.putImageData(backup,0,0);
        backup=f.dispose===3?c.getImageData(0,0,w,h):null;
        if(f.clear)c.clearRect(f.x,f.y,f.w,f.h);
        if(webp){const bitmap=await webpPart(f);c.drawImage(bitmap,f.x,f.y);bitmap.close?.();}
        else{const pixels=c.getImageData(0,0,w,h);reader.decodeAndBlitFrameRGBA(j,pixels.data);c.putImageData(pixels,0,0);}
        last=j;
      }
      return screen;
    };
  }
  async function wholeSource(url){
    if(!window.ImageDecoder)return makeDecoder(await fetchBytes(url));
    const res=await fetch(url,{signal,credentials:'omit'});
    if(!res.ok)throw Error('录屏源暂时没有响应');
    const type=(res.headers.get('Content-Type')||'').split(';')[0];
    if(!res.body||!['image/webp','image/gif'].includes(type))return makeDecoder(new Uint8Array(await res.arrayBuffer()));
    let decoder;
    try{
      decoder=new ImageDecoder({type,data:res.body});
      await decoder.tracks.ready;checkPlaybackSignal(signal);decoders.add(decoder);
      let fallback;
      return async i=>{
        if(decoder)try{return (await decoder.decode({frameIndex:i})).image;}
        catch{checkPlaybackSignal(signal);decoders.delete(decoder);decoder.close();decoder=null;}
        if(!fallback)fallback=makeDecoder(await fetchBytes(url));
        return (await fallback)(i);
      };
    }catch(e){decoder?.close();checkPlaybackSignal(signal);return makeDecoder(await fetchBytes(url));}
  }
  let full,tail,front,range=meta.range,origin=0;
  if(range){
    const [h,start,split,end,key]=range;
    try{
      const [prefix,piece]=await Promise.all([fetchBytes(meta.url,[0,h-1]),fetchBytes(meta.url,[start,split-1])]);
      if(head(prefix)!=='RIFF'||head(piece)!=='ANMF')throw Error('分段格式已改变');
      front=await makeDecoder(fixSize(combine(prefix,piece)));origin=key;
      if(end>split){
        tail=()=>full??=fetchBytes(meta.url,[split,end-1]).then(last=>{
          if(head(last)!=='ANMF')throw Error('分段格式已改变');
          return makeDecoder(fixSize(combine(prefix,piece,last)));
        });
      }
    } catch(e){checkPlaybackSignal(signal);range=null;origin=0;front=await wholeSource(meta.url);}
  }else front=await wholeSource(meta.url);
  let revision=0,displayed=-1,chain=Promise.resolve();
  return {element:canvas,async show(i){
    const request=++revision;
    const draw=async()=>{
      if(request!==revision||signal.aborted||displayed===i)return;
      let img;
      try{
        const decode=range&&i>range[5]&&tail?await tail():front;
        img=await decode(i-origin);
      }catch(error){
        checkPlaybackSignal(signal);
        if(!range)throw error;
        // A CDN can return valid chunks from a newer encoding whose offsets
        // no longer match the saved index. Decode its whole recording instead.
        range=null;origin=0;tail=null;
        front=await wholeSource(meta.url);img=await front(i);
      }
      if(!signal.aborted&&request===revision){ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);displayed=i;}
      img.close?.();
      if(range&&tail&&!full&&!signal.aborted)tail().catch(()=>{});
    };
    chain=chain.catch(()=>{}).then(draw);
    return chain;
  }};
}
