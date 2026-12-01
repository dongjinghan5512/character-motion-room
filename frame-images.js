'use strict';
window.openMotionAnimation=async function(meta,signal){
  const slow=navigator.connection?.saveData||/2g/.test(navigator.connection?.effectiveType||'');
  if(slow&&meta.low&&!meta.lowRange)return makeMotionAnimation({...meta,url:meta.low,range:null,low:null},signal);
  if(!meta.lowRange||!meta.low)return makeMotionAnimation(meta,signal);
  const quick={...meta,url:meta.low,width:85,height:184,range:meta.lowRange,low:null};
  if(slow)return makeMotionAnimation(quick,signal);
  let high;
  const sharp=()=>high??=makeMotionAnimation(meta,signal);
  let timer;
  const delayed=new Promise((resolve,reject)=>{
    timer=setTimeout(()=>{if(!signal.aborted)sharp().then(resolve,reject);else reject(new DOMException('Aborted','AbortError'));},250);
  });
  let layer;
  try{layer=await Promise.any([makeMotionAnimation(quick,signal),delayed]);}finally{clearTimeout(timer);}
  if(layer.element.width===meta.width)return layer;
  const canvas=document.createElement('canvas');canvas.width=meta.width;canvas.height=meta.height;
  canvas.setAttribute('aria-label','逐帧角色动画');
  const ctx=canvas.getContext('2d');let latest=0,selected=-1,upgrading=false;
  const draw=(img)=>{
    ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
    canvas.dataset.definition=img.width===meta.width?'full':'preview';
    canvas.title=img.width===meta.width?'原始录屏画质':'快速预览，正在读取原始画质';
  };
  const player={element:canvas,points:layer.points,duration:layer.duration,async show(i){
    const n=++latest;selected=i;const pick=layer;
    await pick.show(i);
    if(n!==latest||signal.aborted||pick!==layer)return;
    draw(pick.element);
    if(!upgrading&&pick.element.width!==meta.width){
      upgrading=true;
      sharp().then(async next=>{
        if(signal.aborted)return;
        layer=next;
        if(selected>=0)await player.show(selected);
      }).catch(()=>{});
    }
  }};
  return player;
};
async function makeMotionAnimation(meta,signal){
  const canvas=document.createElement('canvas');
  canvas.width=meta.width;canvas.height=meta.height;
  canvas.dataset.definition='full';
  canvas.setAttribute('aria-label','逐帧角色动画');
  const ctx=canvas.getContext('2d');
  const delays=Array.from(atob(meta.delays),c=>c.charCodeAt(0)*10);
  let clock=0;
  const points=delays.map(d=>{const start=clock;clock+=d;return start/1000;});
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
  async function makeDecoder(b){
    signal.throwIfAborted();
    const webp=head(b)==='RIFF'&&head(b,8)==='WEBP';
    if(!webp&&head(b).slice(0,3)!=='GIF')throw Error('录屏格式无法识别');
    if(window.ImageDecoder){
      let d;
      try{
        d=new ImageDecoder({type:webp?'image/webp':'image/gif',data:b});
        await d.tracks.ready;signal.throwIfAborted();decoders.add(d);
        return async i=>{const {image}=await d.decode({frameIndex:i});return image;};
      } catch(e){d?.close();signal.throwIfAborted();}
    }
    if(!webp) await resource('vendor/gif-reader.js',true);
    return makeCanvasDecoder(b,webp);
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
      if(window.createImageBitmap) return createImageBitmap(blob);
      const img=new Image(),url=URL.createObjectURL(blob);try{img.src=url;await img.decode();return img;}finally{URL.revokeObjectURL(url);}
    }
    let last=-1,backup;
    return async index=>{
      if(index<last){c.clearRect(0,0,w,h);last=-1;backup=null;}
      for(let j=last+1;j<=index;j++){
        signal.throwIfAborted();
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
      await decoder.tracks.ready;signal.throwIfAborted();decoders.add(decoder);
      return async i=>(await decoder.decode({frameIndex:i})).image;
    }catch(e){decoder?.close();signal.throwIfAborted();return makeDecoder(await fetchBytes(url));}
  }
  let full,tail,front,range=meta.range,quick=meta.low,origin=0;
  const fullDecoder=()=>full??=(async()=>{
    try{return await wholeSource(meta.url);}
    catch(e){
      if(!quick||signal.aborted)throw e;
      return await wholeSource(quick);
    }
  })();
  if(range){
    const [h,start,split,end,key,target]=range;
    try{
      const [prefix,piece]=await Promise.all([fetchBytes(meta.url,[0,h-1]),fetchBytes(meta.url,[start,split-1])]);
      if(head(prefix)!=='RIFF'||head(piece)!=='ANMF')throw Error('分段格式已改变');
      front=await makeDecoder(fixSize(combine(prefix,piece)));origin=key;
      if(end>split){
        tail=()=>full??=fetchBytes(meta.url,[split,end-1]).then(last=>{
          if(head(last)!=='ANMF')throw Error('分段格式已改变');
          return makeDecoder(fixSize(combine(prefix,piece,last)));
        }).catch(async e=>{
          signal.throwIfAborted();
          const decode=await makeDecoder(await fetchBytes(meta.url));
          return i=>decode(i+key);
        });
      }
    } catch(e){signal.throwIfAborted();range=null;origin=0;front=await fullDecoder();}
  }else front=await fullDecoder();
  let revision=0,chain=Promise.resolve();
  signal.addEventListener('abort',()=>{for(const d of decoders){try{d.close();}catch{}}decoders.clear();},{once:true});
  return {element:canvas,points,duration:clock/1000,async show(i){
    const request=++revision;
    const draw=async()=>{
      if(request!==revision||signal.aborted)return;
      const decode=range&&i>range[5]&&tail?await tail():front;
      const img=await decode(i-origin);
      if(!signal.aborted&&request===revision){ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);}
      img.close?.();
      if(range&&tail&&!full&&!signal.aborted)tail().catch(()=>{});
    };
    chain=chain.catch(()=>{}).then(draw);
    return chain;
  }};
}
