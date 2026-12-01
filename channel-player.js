'use strict';
// Load the official API only when a visitor chooses the original film.
let youtubeApi;
function officialPlayerAPI(){
  if(window.YT?.Player)return Promise.resolve(window.YT);
  if(!youtubeApi)youtubeApi=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    const prior=window.onYouTubeIframeAPIReady;
    const cleanup=()=>{clearTimeout(timer);window.onYouTubeIframeAPIReady=prior;};
    const fail=()=>{cleanup();script.remove();reject(Error('官方播放器未响应'));};
    const timer=setTimeout(fail,12000);
    window.onYouTubeIframeAPIReady=()=>{cleanup();resolve(window.YT);if(prior)prior();};
    script.onerror=fail;script.src='https://www.youtube.com/iframe_api';document.head.append(script);
  }).catch(error=>{youtubeApi=null;throw error;});
  return youtubeApi;
}
window.openChannelShot=(item,box,signal,status,onFailure)=>{
  const frame=document.createElement('iframe');
  const url=new URL('https://www.youtube.com/embed/'+item.channel.yt);
  const query={autoplay:1,mute:1,playsinline:1,rel:0,enablejsapi:1,start:Math.floor(item.s),end:Math.ceil(item.e)};
  if(location.protocol!=='file:')query.origin=location.origin;
  Object.entries(query).forEach(([key,value])=>url.searchParams.set(key,value));
  frame.title=item.channel.title+' · Dislyte 官方频道';frame.src=url.href;
  frame.allow='autoplay; fullscreen; encrypted-media; picture-in-picture';frame.allowFullscreen=true;
  frame.referrerPolicy='strict-origin-when-cross-origin';
  box.replaceChildren(frame);
  let player,interval,unusable=false,ready=false,restarting=false;
  const timeout=setTimeout(()=>{if(!ready)fail();},14500);
  function fail(){
    if(signal.aborted||unusable)return;
    unusable=true;clearTimeout(timeout);clearInterval(interval);onFailure();
  }
  function restart(){
    if(!player||signal.aborted||unusable||restarting)return;
    restarting=true;
    player.seekTo(item.s,true);player.playVideo();
  }
  signal.addEventListener('abort',()=>{
    clearTimeout(timeout);clearInterval(interval);
    try{player?.destroy();}catch{}
    frame.remove();
  },{once:true});
  officialPlayerAPI().then(YT=>{
    if(signal.aborted||unusable)return;
    player=new YT.Player(frame,{events:{
      onReady:event=>{
        if(signal.aborted||unusable)return;
        ready=true;clearTimeout(timeout);
        const p=event.target;p.mute();
        p.loadVideoById({videoId:item.channel.yt,startSeconds:item.s,endSeconds:item.e});
        status('当前区间会循环播放，可在官方播放器的设置里选慢速。');
        interval=setInterval(()=>{
          if(p.getPlayerState()!==YT.PlayerState.PLAYING)return;
          const t=p.getCurrentTime();
          if(t<item.e-0.08)restarting=false;
          if(t>=item.e)restart();
        },160);
      },
      onStateChange:event=>{if(event.data===YT.PlayerState.ENDED)restart();},
      onError:fail
    }});
  }).catch(()=>{if(!signal.aborted)status('正在连接官方播放器。');});
};
