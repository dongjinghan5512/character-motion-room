'use strict';
window.motionPlayer=(()=>{
  const box=$('player-box'),deck=$('frame-deck'),seek=$('frame-seek'),notice=$('frame-notice');
  const slider=$('frame-rate'),playButton=$('frame-play'),walkButton=$('frame-walk');
  let item,record,archive,session,mode,source,first,last,frame,playMode='',rate=1,loop=true;
  let raf=0,callback=0,revision=0,drawSequence=0,originClock=0,originTime=0;
  let capture=null,pendingCapture=0,local=null;
  const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
  function indexAt(t,points){
    let lo=0,hi=points.length;
    while(lo<hi){const m=(lo+hi)>>>1;if(points[m]<=t+0.000001)lo=m+1;else hi=m;}
    return Math.max(0,lo-1);
  }
  function ui(){
    if(!source)return;
    const count=last-first+1,n=frame-first+1;
    $('frame-count').textContent='第 '+n+' / '+count+' 帧';
    $('frame-seconds').textContent=source.points[frame].toFixed(3)+' s';
    seek.value=String(frame-first);seek.setAttribute('aria-valuetext','第 '+n+' 帧');
    $('frame-prev').disabled=frame<=first;$('frame-next').disabled=frame>=last;
    playButton.textContent=playMode?'暂停':'播放';
    playButton.setAttribute('aria-label',playMode?'暂停并停在当前帧':'播放');
    walkButton.setAttribute('aria-pressed',String(playMode==='walk'));
    $('frame-loop').setAttribute('aria-pressed',String(loop));
  }
  function halt(){
    ++revision;playMode='';cancelAnimationFrame(raf);raf=0;
    if(callback&&source?.video?.cancelVideoFrameCallback)source.video.cancelVideoFrameCallback(callback);
    callback=0;
    if(source?.video)source.video.pause();
    ui();
  }
  function stopSource(){
    halt();++drawSequence;session?.abort();session=null;
    source=null;deck.hidden=true;
  }
  function stopCapture(){
    ++pendingCapture;
    const c=capture;capture=null;
    if(c){c.rec.onstop=null;c.rec.ondataavailable=null;if(c.rec.state!=='inactive')c.rec.stop();for(const tr of c.stream.getTracks())tr.stop();}
    $('capture-stop').hidden=true;
    $('capture-start').hidden=!navigator.mediaDevices?.getDisplayMedia||!window.MediaRecorder;
  }
  function close(){
    stopCapture();stopSource();
    if(local)URL.revokeObjectURL(local.url);
    item=null;record=null;local=null;mode='';notice.textContent='';
    $('capture-save').hidden=true;$('capture-save').removeAttribute('href');
    $('local-file').value='';
  }
  function sourceCredit(by,url,lic){
    $('viewer-credit').textContent=by;
    const link=$('source');link.hidden=!url;if(url)link.href=url;
    const license=$('license');license.hidden=!lic;if(lic)license.href=lic;
  }
  function showArchive(){
    if(!item?.bv)return;
    stopSource();mode='archive';archive();
    $('viewer-range').textContent='原合集 '+range(item);$('viewer-note').textContent=item.note;$('viewer-title').textContent=label(item);
    sourceCredit(item.by+' · 哔哩哔哩 P'+item.p,'https://www.bilibili.com/video/'+item.bv+'/?p='+item.p+'&t='+item.s);
    $('take-source').hidden=!record&&!local;$('take-source').textContent=local?'返回本地录屏':'返回逐帧录屏';
    notice.textContent='原合集使用平台播放器。打开自己的录屏后，可以在这里逐帧查看。';
  }
  function fail(error){
    if(!item||session?.signal.aborted)return;
    stopSource();mode='failed';
    const pane=el('div','stage-message');
    pane.append(el('span','',error?.message||'这段录屏暂时无法打开'),action('重试录屏','related-button',()=>start(local||record,!!local)));
    if(item.bv)pane.append(action('打开原合集','related-button',showArchive));
    box.replaceChildren(pane);
    notice.textContent='也可以直接打开本地 MP4 或 WebM。';
  }
  function waitFor(v,event,signal,ready){
    if(signal.aborted)return Promise.reject(new DOMException('Aborted','AbortError'));
    if(ready?.())return Promise.resolve();
    return new Promise((resolve,reject)=>{
      function cleanup(){v.removeEventListener(event,done);v.removeEventListener('error',bad);signal.removeEventListener('abort',aborted);clearTimeout(timer);}
      function done(){cleanup();resolve();}
      function bad(){cleanup();reject(Error('浏览器无法解码这段录屏'));}
      function aborted(){cleanup();reject(new DOMException('Aborted','AbortError'));}
      const timer=setTimeout(()=>{cleanup();reject(Error('录屏载入超时'));},22000);
      v.addEventListener(event,done,{once:true});v.addEventListener('error',bad,{once:true});signal.addEventListener('abort',aborted,{once:true});
    });
  }
  async function videoSource(meta,isLocal,signal){
    const video=el('video','');
    video.muted=true;video.defaultMuted=true;video.playsInline=true;video.preload='auto';video.disablePictureInPicture=false;
    if(!isLocal&&/^https:/i.test(meta.url)) video.crossOrigin='anonymous';
    video.setAttribute('aria-label','角色动作录屏');
    let url=meta.mp4&&!video.canPlayType(meta.type)?meta.mp4:meta.url;
    if(!isLocal&&url.startsWith('media/')){
      const response=await fetch(url,{signal});
      if(!response.ok)throw Error('本站录屏暂时没有响应');
      const body=await response.blob();signal.throwIfAborted();
      url=URL.createObjectURL(body);
      signal.addEventListener('abort',()=>URL.revokeObjectURL(url),{once:true});
    }
    video.src=url;
    const metadata=waitFor(video,'loadeddata',signal,()=>video.readyState>=2);
    metadata.catch(()=>{});
    const release=()=>{video.pause();video.removeAttribute('src');video.load();};
    signal.addEventListener('abort',release,{once:true});
    let points,duration,indexed;
    if(isLocal){
      await resource('vendor/file-index.js',true);signal.throwIfAborted();
      indexed=await window.readMotionFile(meta.blob,signal);({points,duration}=indexed);
    }else{
      duration=meta.duration;
      if(meta.ptsUs)points=meta.ptsUs.map(n=>n/1e6);
      else{const [n,d]=String(meta.fps).split('/').map(Number);points=Array.from({length:meta.count},(_,i)=>(meta.start||0)+i*(d||1)/n);}
    }
    try{await metadata;}catch(e){
      signal.throwIfAborted();
      if(isLocal){const decoder=await indexed.decoder();if(decoder){release();return decoder;}}
      if(meta.mp4&&url!==meta.mp4){video.src=meta.mp4;await waitFor(video,'loadeddata',signal,()=>video.readyState>=2);}
      else throw e;
    }
    const seekable=video.seekable;
    if(!seekable.length||seekable.end(seekable.length-1)<Math.min(duration*0.5,0.2)||!Number.isFinite(video.duration)){
      if(isLocal){
        const decoded=await indexed.decoder();
        if(decoded){release();return decoded;}
      }else{
        const res=await fetch(video.currentSrc||url,{signal,credentials:'omit'});
        if(!res.ok)throw Error('无法读取完整录屏');
        const bytes=await res.blob();signal.throwIfAborted();const blobURL=URL.createObjectURL(bytes);
        signal.addEventListener('abort',()=>URL.revokeObjectURL(blobURL),{once:true});
        video.src=blobURL;await waitFor(video,'loadeddata',signal,()=>video.readyState>=2);
      }
    }
    const end=Number.isFinite(video.duration)?Math.min(video.duration,duration):duration;
    const at=i=>{
      const left=points[i],right=Math.min(points[i+1]??end,end);
      return Math.max(0,left+(right>left?(right-left)*0.45:0));
    };
    return {element:video,video,points,duration:end,show:async i=>{
      const t=at(i);
      if(!video.seeking&&Math.abs(video.currentTime-t)<0.00004&&video.readyState>=2)return;
      video.currentTime=t;
      await waitFor(video,'seeked',signal,()=>!video.seeking&&video.readyState>=2);
    }};
  }
  function trimTimeline(meta){
    const pts=source.points;
    first=meta.window?indexAt(meta.window[0],pts):0;
    last=meta.window?indexAt(meta.window[1]-0.00001,pts):pts.length-1;
    last=clamp(last,first,pts.length-1);frame=first;
    seek.max=String(last-first);
    $('viewer-range').textContent=(mode==='local'?'本地录屏 ':'录屏区间 ')+time(pts[first])+'–'+time(pts[last+1]??source.duration);
  }
  async function start(meta,isLocal=false){
    if(!meta)return;
    stopSource();session=new AbortController();
    const signal=session.signal;mode=isLocal?'local':'native';
    notice.textContent='';
    $('take-source').hidden=isLocal?(!record&&!item.bv):!item.bv;
    $('take-source').textContent=isLocal?(record?'返回游戏录屏':'返回原合集'):'查看原合集';
    const splash=el('div','stage-message','正在读取录屏…');
    if(meta.poster||item.id==='jeanne'){const img=el('img','stage-poster');img.alt='';img.src=meta.poster||'jeanne.webp';splash.prepend(img);}
    box.replaceChildren(splash);
    sourceCredit(meta.by||'本地文件 · 仅在此设备播放',meta.page,meta.license);
    if(!isLocal&&meta.nativeTitle)$('viewer-title').textContent=meta.nativeTitle;
    try {
      let track;
      if(meta.type==='image'){
        await resource('frame-images.js',true);signal.throwIfAborted();
        track=await window.openMotionAnimation(meta,signal);
      }else track=await videoSource(meta,isLocal,signal);
      signal.throwIfAborted();source=track;trimTimeline(meta);
      await track.show(first);signal.throwIfAborted();
      box.replaceChildren(track.element);
      deck.hidden=false;slider.value=String(rate);ui();
      if(track.video){
        track.video.addEventListener('ended',()=>{if(playMode==='play')atEnd();},{signal});
        track.video.addEventListener('error',()=>{if(!signal.aborted)fail(Error('录屏连接中断'));},{signal});
      }
      notice.textContent=meta.note||'← → 单帧移动，空格播放或暂停。';
      if(!isLocal&&meta.note&&['ow','fortnite'].includes(item.g))
        $('viewer-note').textContent='观察「'+item.title+'」的起势、停顿和收势。当前录像的角色外观与原合集可能不同。';
      if(!matchMedia('(prefers-reduced-motion: reduce)').matches)play('play');
    }catch(e){if(!signal.aborted)fail(e);}
  }
  function open(next,meta,archiveFn){
    close();item=next;record=meta;archive=archiveFn;
    if(record)start(record);else showArchive();
  }
  async function paint(i){
    const s=source,seq=++drawSequence,signal=session.signal;
    frame=clamp(i,first,last);ui();
    try{await s.show(frame);}catch(e){if(seq===drawSequence&&!signal.aborted)fail(e);}
  }
  function manual(i){
    if(!source)return;
    halt();paint(i);
  }
  function atEnd(){
    if(!source)return;
    if(!loop){manual(last);return;}
    const was=playMode;
    halt(); const rev=revision;
    paint(first).then(()=>{if(revision===rev&&source)play(was||'play');});
  }
  function play(how){
    if(!source)return;
    halt();
    if(first===last)return;
    if(frame>=last&&last>first){
      const rev=revision;paint(first).then(()=>{if(rev===revision&&source)play(how);});return;
    }
    playMode=how;const rev=revision;
    const s=source;
    if(how==='play'&&s.video){
      const v=s.video;
      v.playbackRate=rate;
      v.play().catch(()=>{if(revision===rev)halt();});
      const sync=(now,info)=>{
        if(rev!==revision)return;
        const i=indexAt(info?.mediaTime??v.currentTime,s.points);
        if(i>last){atEnd();return;}
        if(frame!==i){frame=clamp(i,first,last);ui();}
        if(v.requestVideoFrameCallback)callback=v.requestVideoFrameCallback(sync);
        else raf=requestAnimationFrame(sync);
      };
      if(v.requestVideoFrameCallback)callback=v.requestVideoFrameCallback(sync);else raf=requestAnimationFrame(sync);
    }else{
      originClock=performance.now();originTime=s.points[frame];
      let waiting=false;
      const tick=now=>{
        if(rev!==revision)return;
        let target=frame;
        if(how==='walk'){
          if(now-originClock>=475){target=frame+1;originClock=now;}
        }else{
          const t=originTime+(now-originClock)/1000*rate;
          if(t>=(s.points[last+1]??s.duration)){atEnd();return;}
          target=indexAt(t,s.points);
        }
        if(target>last){atEnd();return;}
        if(target!==frame&&!waiting){
          waiting=true;
          paint(target).finally(()=>{waiting=false;});
        }
        raf=requestAnimationFrame(tick);
      };
      raf=requestAnimationFrame(tick);
    }
    ui();
  }
  function toggle(){
    if(!source)return;
    if(playMode){
      const n=source.video&&playMode==='play'&&!source.video.requestVideoFrameCallback?clamp(indexAt(source.video.currentTime,source.points),first,last):frame;
      manual(n);
    }else play('play');
  }
  function replay(){
    if(source){halt();const rev=revision;const s=source;paint(first).then(()=>{if(s===source&&rev===revision)play('play');});return true;}
    if(mode==='archive'){archive();return true;}
    return false;
  }
  function useLocal(blob,name,save=false){
    if(!item||!blob.size)return;
    stopSource();
    if(local)URL.revokeObjectURL(local.url);
    local={blob,url:URL.createObjectURL(blob),type:blob.type||'video/webm',by:'本机录屏 · '+name,note:'文件仅在此设备播放。← → 单帧移动，空格播放或暂停。'};
    $('capture-save').hidden=!save;
    if(save){$('capture-save').href=local.url;$('capture-save').download=name;}
    start(local,true);
  }
  async function captureGame(){
    const ticket=++pendingCapture,atItem=item;
    notice.textContent='请选择要录制的游戏窗口，完成后点「停止并逐帧查看」。';
    let stream;
    try{
      stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:{ideal:30}},audio:false});
      if(ticket!==pendingCapture||item!==atItem){for(const tr of stream.getTracks())tr.stop();return;}
      const type=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/mp4'].find(t=>MediaRecorder.isTypeSupported(t));
      const rec=new MediaRecorder(stream,type?{mimeType:type}:{}),chunks=[];
      capture={rec,stream};
      rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      rec.onstop=()=>{
        if(capture?.rec!==rec)return;
        capture=null;for(const tr of stream.getTracks())tr.stop();
        $('capture-stop').hidden=true;$('capture-start').hidden=false;
        const blob=new Blob(chunks,{type:rec.mimeType});
        if(blob.size)useLocal(blob,'动作录屏.'+(blob.type.includes('mp4')?'mp4':'webm'),true);
        else notice.textContent='没有录到画面，可以重新选择窗口。';
      };
      stream.getVideoTracks()[0].addEventListener('ended',()=>{if(rec.state!=='inactive')rec.stop();},{once:true});
      rec.start(400);$('capture-start').hidden=true;$('capture-stop').hidden=false;
      notice.textContent='正在录制所选窗口，只保存在本机。';
    }catch(e){stream?.getTracks().forEach(t=>t.stop());if(ticket===pendingCapture)notice.textContent=e.name==='NotAllowedError'?'已取消或浏览器未允许录制。':'浏览器无法录制此窗口，可打开已有视频。';}
  }
  $('frame-prev').onclick=()=>manual(frame-1);$('frame-next').onclick=()=>manual(frame+1);
  playButton.onclick=toggle;walkButton.onclick=()=>playMode==='walk'?manual(frame):play('walk');
  seek.addEventListener('input',()=>manual(Number(seek.value)+first));
  $('frame-loop').onclick=()=>{loop=!loop;ui();};
  slider.onchange=()=>{rate=Number(slider.value);if(playMode==='play')play('play');};
  $('take-source').onclick=()=>{if(mode==='local'&&record)start(record);else if(mode==='archive')start(local||record,!!local);else showArchive();};
  $('local-open').onclick=()=>$('local-file').click();
  $('local-file').onchange=()=>{const f=$('local-file').files[0];if(f)useLocal(f,f.name);$('local-file').value='';};
  $('capture-start').onclick=captureGame;
  $('capture-stop').onclick=()=>{if(capture?.rec.state==='recording')capture.rec.stop();};
  document.addEventListener('keydown',e=>{
    if(!source||deck.hidden||!$('viewer').open||e.altKey||e.ctrlKey||e.metaKey||['SELECT','TEXTAREA'].includes(e.target.tagName)||e.target.tagName==='INPUT'&&e.target!==seek)return;
    if(e.key==='ArrowLeft'||e.key===','){e.preventDefault();manual(frame-1);}
    if(e.key==='ArrowRight'||e.key==='.'){e.preventDefault();manual(frame+1);}
    if(e.code==='Space'){e.preventDefault();if(!e.repeat)toggle();}
  });
  return {open,close,replay};
})();
