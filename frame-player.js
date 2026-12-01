'use strict';
function checkPlaybackSignal(signal){
  if(signal.aborted)throw new DOMException('录屏已关闭','AbortError');
}
const recordingHosts=['static.wikia.nocookie.net','vignette.wikia.nocookie.net','images.wikia.nocookie.net'];
let lastRecordingHost='';
function recordingRoutes(url){
  const origin=new URL(url).hostname;
  return recordingHosts.includes(origin)?[...new Set([lastRecordingHost||origin,...recordingHosts])]:[origin];
}
function recordingOnHost(url,host){
  const target=new URL(url);
  if(recordingHosts.includes(target.hostname))target.hostname=host;
  return target.href;
}
window.motionPlayer=(()=>{
  const box=$('player-box'),deck=$('frame-deck'),seek=$('frame-seek'),notice=$('frame-notice');
  const slider=$('frame-rate'),playButton=$('frame-play'),walkButton=$('frame-walk');
  let item,record,archive,session,mode,source,first,last,frame,playMode='',rate=1,loop=true;
  let raf=0,callback=0,revision=0,drawSequence=0,originClock=0,originTime=0;
  let capture=null,pendingCapture=0,local=null,archiveReturn=null;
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
    box.classList.remove('vertical-shot');
  }
  function channelButton(){
    const button=$('channel-source');
    button.hidden=!item?.channel?.yt||(mode==='channel'&&!record);
    button.textContent=mode==='channel'?'返回逐帧片段':'播放官方原片';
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
    item=null;record=null;local=null;archiveReturn=null;mode='';notice.textContent='';
    channelButton();
    $('capture-save').hidden=true;$('capture-save').removeAttribute('href');
    $('local-file').value='';
  }
  function sourceCredit(by,url,lic){
    $('viewer-credit').textContent=by;
    const link=$('source');link.hidden=!url;if(url)link.href=url;
    const license=$('license');license.hidden=!lic;if(lic)license.href=lic;
  }
  function showArchive(reason=''){
    if(!item?.bv)return;
    stopSource();mode='archive';archive();
    const start=item.channel?.biliStart??item.s;
    $('viewer-range').textContent=item.channel?'国内版起点 '+time(start):'原合集 '+range(item);$('viewer-note').textContent=item.note;$('viewer-title').textContent=label(item);
    sourceCredit((item.channel?.biliBy||item.by)+' · 哔哩哔哩 P'+item.p,'https://www.bilibili.com/video/'+item.bv+'/?p='+item.p+'&t='+start);
    channelButton();
    archiveReturn=reason?record:(local||record);
    $('take-source').hidden=!archiveReturn;$('take-source').textContent=reason?'重试逐帧录屏':local?'返回本地录屏':'返回逐帧录屏';
    notice.textContent=reason||'原合集使用平台播放器。打开自己的录屏后，可以在这里逐帧查看。';
  }
  async function showChannel(reason=''){
    if(!item?.channel?.yt)return;
    stopSource();session=new AbortController();mode='channel';channelButton();
    const signal=session.signal,clip=item;
    $('take-source').hidden=!clip.bv;$('take-source').textContent='切换国内版';
    $('viewer-title').textContent=label(clip);$('viewer-note').textContent=clip.note;
    $('viewer-range').textContent='官方原片 '+range(clip);
    sourceCredit('Dislyte 官方频道 · '+clip.channel.title,'https://www.youtube.com/watch?v='+clip.channel.yt+'&t='+Math.floor(clip.s)+'s');
    box.replaceChildren(el('div','stage-message','正在连接官方播放器…'));
    notice.textContent=reason||'官方原片可在播放器内调整速度。';
    try{
      await resource('channel-player.js',true);checkPlaybackSignal(signal);
      window.openChannelShot(clip,box,signal,message=>{if(!signal.aborted)notice.textContent=message;},()=>{
        if(signal.aborted)return;
        if(clip.bv)showArchive('官方播放器连接失败，已切换到同一角色短片的国内版。');
        else{
          box.replaceChildren(el('div','stage-message','当前网络无法连接官方播放器。'));
          notice.textContent=record?'点「返回逐帧片段」可继续看站内录像。':'可点「从起点重看」重新连接官方播放器。';
        }
      });
    }catch{if(!signal.aborted){if(clip.bv)showArchive();else notice.textContent='播放器未载入，可点「从起点重看」重试。';}}
  }
  async function continuousImage(meta){
    // An image can still play in browsers which cannot decode the source
    // frame-by-frame. Keep the original credit and label the full timeline.
    stopSource();session=new AbortController();mode='continuous';
    const signal=session.signal,img=new Image();
    img.className='continuous-image';img.alt=label(item)+' · 连续预览';
    signal.addEventListener('abort',()=>img.removeAttribute('src'),{once:true});
    notice.textContent='正在尝试直接播放完整录屏…';
    $('take-source').hidden=false;$('take-source').textContent='重试逐帧录屏';
    try{
      img.src=meta.low||meta.url;
      await waitFor(img,'load',signal,()=>img.complete&&img.naturalWidth>0,4500);
      checkPlaybackSignal(signal);box.replaceChildren(img);
      $('viewer-range').textContent='完整录屏 · 连续预览';
      notice.textContent='正在连续播放完整录屏。点「重试逐帧录屏」可返回单帧查看。';
    }catch{if(!signal.aborted)showArchive('当前网络未能读取独立录屏，已切换到站内原合集。可点「重试逐帧录屏」再试。');}
  }
  function fail(error){
    if(!item||session?.signal.aborted)return;
    const failedLocal=mode==='local',meta=failedLocal?local:record;
    if(!failedLocal&&item.bv){
      if(meta?.type==='image')continuousImage(meta);
      else showArchive('独立录屏暂时无法播放，已切换到站内原合集。可点「重试逐帧录屏」再试。');
      return;
    }
    if(!failedLocal&&item.channel?.yt){showChannel('逐帧片段暂时无法读取，正在连接官方原片。');return;}
    stopSource();mode='failed';
    const pane=el('div','stage-message');
    const detail=error?.message;
    const message=detail&&/[\u3400-\u9fff]/.test(detail)?detail:
      failedLocal?'浏览器无法读取这段本地录屏。可换一段 MP4 或 WebM。':'录屏未加载成功，请重试。';
    pane.append(el('span','',message),action('重试录屏','related-button',()=>start(meta,failedLocal)));
    if(item.bv)pane.append(action('打开原合集','related-button',showArchive));
    box.replaceChildren(pane);
    notice.textContent='也可以直接打开本地 MP4 或 WebM。';
  }
  function waitFor(v,event,signal,ready,timeout=22000){
    if(signal.aborted)return Promise.reject(new DOMException('Aborted','AbortError'));
    if(ready?.())return Promise.resolve();
    return new Promise((resolve,reject)=>{
      function cleanup(){v.removeEventListener(event,done);v.removeEventListener('error',bad);signal.removeEventListener('abort',aborted);clearTimeout(timer);}
      function done(){cleanup();resolve();}
      function bad(){cleanup();reject(Error('浏览器无法解码这段录屏'));}
      function aborted(){cleanup();reject(new DOMException('Aborted','AbortError'));}
      const timer=setTimeout(()=>{cleanup();reject(Error('录屏载入超时'));},timeout);
      v.addEventListener(event,done,{once:true});v.addEventListener('error',bad,{once:true});signal.addEventListener('abort',aborted,{once:true});
    });
  }
  async function videoSource(meta,isLocal,signal){
    const video=el('video','');
    video.muted=true;video.defaultMuted=true;video.playsInline=true;video.preload='auto';video.disablePictureInPicture=false;
    video.setAttribute('aria-label','角色动作录屏');
    let url=meta.mp4&&!video.canPlayType(meta.type)?meta.mp4:meta.url;
    const hosted=!isLocal&&url.startsWith('media/');
    async function blobSource(src){
      const response=await fetch(src,{signal});
      if(!response.ok)throw Error('本站录屏暂时没有响应');
      const body=await response.blob();checkPlaybackSignal(signal);
      const result=URL.createObjectURL(body);
      signal.addEventListener('abort',()=>URL.revokeObjectURL(result),{once:true});
      return result;
    }
    if(hosted&&!meta.progressive)url=await blobSource(url);
    const release=()=>{video.pause();video.removeAttribute('src');video.load();};
    signal.addEventListener('abort',release,{once:true});
    async function loadVideo(){
      const remote=!isLocal&&/^https:/i.test(url);
      if(hosted&&meta.progressive){
        video.src=url;
        try{await waitFor(video,'loadeddata',signal,()=>video.readyState>=2,8500);return;}
        catch{checkPlaybackSignal(signal);url=await blobSource(url);}
      }
      if(!remote){video.src=url;await waitFor(video,'loadeddata',signal,()=>video.readyState>=2);return;}
      const candidates=recordingRoutes(url).map(host=>recordingOnHost(url,host));
      if(meta.mp4&&!candidates.includes(meta.mp4))candidates.push(meta.mp4);
      // Native playback and frame seeking do not require canvas access. If
      // anonymous CORS playback is refused, let the media element try directly.
      const attempts=candidates.map(src=>({src,cors:true}));
      attempts.push({src:candidates[0],cors:false});
      for(const [index,attempt] of attempts.entries()){
        checkPlaybackSignal(signal);
        if(index)notice.textContent='正在尝试备用录屏线路…';
        if(attempt.cors)video.crossOrigin='anonymous';else video.removeAttribute('crossorigin');
        video.src=attempt.src;
        try{
          await waitFor(video,'loadeddata',signal,null,index===attempts.length-1?9000:6500);
          const host=new URL(attempt.src).hostname;
          if(recordingHosts.includes(host))lastRecordingHost=host;
          return;
        }catch{checkPlaybackSignal(signal);}
      }
      throw Error('当前网络未能读取这段独立录屏。');
    }
    const metadata=loadVideo();
    metadata.catch(()=>{});
    let points,duration,indexed;
    if(isLocal){
      await resource('vendor/file-index.js',true);checkPlaybackSignal(signal);
      indexed=await window.readMotionFile(meta.blob,signal);({points,duration}=indexed);
    }else{
      duration=meta.duration;
      if(meta.ptsUs)points=meta.ptsUs.map(n=>n/1e6);
      else{const [n,d]=String(meta.fps).split('/').map(Number);points=Array.from({length:meta.count},(_,i)=>(meta.start||0)+i*(d||1)/n);}
    }
    try{await metadata;}catch(e){
      checkPlaybackSignal(signal);
      if(isLocal){const decoder=await indexed.decoder();if(decoder){release();return decoder;}}
      throw e;
    }
    const seekable=video.seekable;
    if(!seekable.length||seekable.end(seekable.length-1)<Math.min(duration*0.5,0.2)||!Number.isFinite(video.duration)){
      if(isLocal){
        const decoded=await indexed.decoder();
        if(decoded){release();return decoded;}
      }else{
        const res=await fetch(video.currentSrc||url,{signal,credentials:'omit'});
        if(!res.ok)throw Error('无法读取完整录屏');
        const bytes=await res.blob();checkPlaybackSignal(signal);const blobURL=URL.createObjectURL(bytes);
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
    $('viewer-range').textContent=item.channel&&mode==='native'?'官方原片 '+range(item)+' · 本段 '+(source.duration-pts[first]).toFixed(2)+' 秒':
      (mode==='local'?'本地录屏 ':'录屏区间 ')+time(pts[first])+'–'+time(pts[last+1]??source.duration);
  }
  async function start(meta,isLocal=false){
    if(!meta)return;
    stopSource();session=new AbortController();
    const signal=session.signal;mode=isLocal?'local':'native';
    channelButton();
    notice.textContent='';
    $('take-source').hidden=isLocal?(!record&&!item.bv):!item.bv;
    $('take-source').textContent=isLocal?(record?'返回游戏录屏':'返回原合集'):(item.channel?'切换国内版':'查看原合集');
    const splash=el('div','stage-message','正在读取录屏…');
    if(meta.poster||item.id==='jeanne'){const img=el('img','stage-poster');img.alt='';img.src=meta.poster||'jeanne.webp';splash.prepend(img);}
    box.replaceChildren(splash);
    sourceCredit(meta.by||'本地文件 · 仅在此设备播放',meta.page,meta.license);
    if(!isLocal&&meta.nativeTitle)$('viewer-title').textContent=meta.nativeTitle;
    try {
      let track;
      if(meta.type==='image'){
        await resource('frame-images.js',true);checkPlaybackSignal(signal);
        track=await window.openMotionAnimation(meta,signal,message=>{if(!signal.aborted)notice.textContent=message;});
      }else track=await videoSource(meta,isLocal,signal);
      checkPlaybackSignal(signal);source=track;trimTimeline(meta);
      await track.show(first);checkPlaybackSignal(signal);
      if(track.video)box.classList.toggle('vertical-shot',track.video.videoHeight>track.video.videoWidth);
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
    if(record)start(record);else if(item.channel?.yt)showChannel();else showArchive();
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
    if(mode==='channel'){showChannel();return true;}
    if(mode==='continuous'&&record){continuousImage(record);return true;}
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
  $('take-source').onclick=()=>{if((mode==='local'||mode==='continuous')&&record)start(record);else if(mode==='archive'&&archiveReturn)start(archiveReturn,archiveReturn===local);else showArchive();};
  $('channel-source').onclick=()=>{if(mode==='channel'&&record)start(record);else showChannel();};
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
