'use strict';

const $ = (id) => document.getElementById(id);
const games = new Map(motionLibrary.games.map((game) => [game.id, game]));
const albums = new Map(motionLibrary.albums.map((album) => [album.id, album]));
const channelClips = window.dislyteChannel || [];
const featuredClips = [...motionLibrary.clips, ...channelClips];
const heroClip=channelClips.find(clip=>clip.id==='dy-drumstick')||motionLibrary.clips[0];
for(const clip of channelClips){
  if(clip.frameSource) motionSources.keys[clip.id]='channel';
  if(clip.hosted) motionSources.hosted.push(clip.id);
}
let albumRows = [];
const allItems = new Map(featuredClips.map((item) => [item.id, item]));
const requests=new Map();
function resource(url,script=false) {
  if(!requests.has(url)) {
    const job=script ? new Promise((resolve,reject)=>{
      const s=document.createElement('script');s.src=url+'?v=dislyte-1';
      s.onload=resolve;s.onerror=()=>{s.remove();reject(Error('文件加载失败'));};document.head.append(s);
    }) : fetch(url).then(r=>{if(!r.ok) throw Error('文件加载失败');return r.json();});
    requests.set(url,job.catch(e=>{requests.delete(url);throw e;}));
  }
  return requests.get(url);
}
async function loadAlbums(){
  if(albumRows.length) return;
  const entries=await resource('catalog.json');
  if(albumRows.length) return;
  albumRows=motionLibrary.albums.flatMap((album) => entries[album.id].map((entry) => ({
  id:entry.id, g:album.g, sourceId:album.id, p:entry.p, bv:entry.bv || album.bv, c:entry.c,
  l:entry.l, s:entry.s ?? 0, e:entry.e ?? entry.l, title:entry.n, by:entry.by || album.by,
  note:entry.note || album.desc, tags:entry.tags, album:true
  })));
  for(const item of albumRows) allItems.set(item.id,item);
}
const otherCuts = new Map(motionLibrary.cutPairs.flatMap(([a,b]) => [[a,b],[b,a]]));
const nearIds = new Set([...motionLibrary.related,...channelClips.filter(item=>item.near).map(item=>item.id)]);
const categories = [
  ['全部','全部动作','all',''],
  ['待机','站姿待机','idle','站立 等待 呼吸 idle'],
  ['重心','重心转移','weight','叉腰 侧站 转身 换重心 倾斜 weight shift'],
  ['手部','手势眼神','gesture','眼神 视线 手指 手腕 手部 gesture'],
  ['道具','道具互动','prop','道具 装备 小物 乐器 prop'],
  ['亮相','角色亮相','intro','入场 出场 登场 选人 角色选择 intro entrance'],
  ['步法','走步落脚','steps','走路 脚步 点步 跳步 落脚 walk footwork'],
  ['舞蹈','节拍舞步','dance','舞步 节奏 律动 跳舞 dance'],
  ['表情','表情表演','acting','情绪 神态 个性 演技 表演 emote acting'],
  ['胜利','胜利收势','victory','庆祝 结尾 定格 胜利 victory celebration'],
  ['技能','技能演出','ability','释放 技能 蓄力 变形 ability showcase']
];
const categoryLabels = new Map(categories.map(([key,name]) => [key,name]));
const categoryTerms = new Map(categories.map(([key,name,slug,words]) => [key,[name,slug,words].join(' ')]));
const modes = {clips:'精选片段', channel:'众神派对 · 官方频道动作库', albums:'合集索引', saved:'我的收藏'};
const storageKey = 'motion-room-favorites-v1';
let favorites = new Set();
try {
  const value = JSON.parse(localStorage.getItem(storageKey) || '[]');
  if (Array.isArray(value)) favorites = new Set(value.filter((id) => typeof id==='string' && (allItems.has(id)||id.startsWith('album-'))));
} catch {}
const state = {mode:'clips', game:'all', source:'all', tag:'全部', near:false, direct:false, hosted:false, query:'', limit:24};
const searchIndex=new Map();
let results = [];
let queue = [];
let current = null;
let returnFocus = null;

function el(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}
function action(label, className, onClick) {
  const node = el('button', className, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}
function time(seconds) {
  const hundredths=Math.round(seconds*100);
  const minutes=Math.floor(hundredths/6000);
  const whole=Math.floor(hundredths/100)%60;
  const fraction=String(hundredths%100).padStart(2,'0').replace(/0+$/,'');
  return String(minutes).padStart(2,'0')+':'+String(whole).padStart(2,'0')+(fraction?'.'+fraction:'');
}
function range(item) { return time(item.s) + '–' + time(item.e); }
function whole(item) { return item.album && item.s===0 && item.e===item.l; }
function label(item) { return item.album ? item.title : item.char + ' · ' + item.title; }
function queryText(item) {
  if(searchIndex.has(item.id)) return searchIndex.get(item.id);
  const game = games.get(item.g);
  const source=albums.get(item.sourceId);
  const value=[game.game,game.en,game.alias,source?.name,item.title,item.char,item.en,item.note,item.view,
    item.channel?.series,item.channel?.title,...item.tags,...item.tags.map((tag)=>categoryTerms.get(tag)),item.p?'P'+item.p:''].filter(Boolean).join(' ').toLowerCase();
  searchIndex.set(item.id,value);
  return value;
}
function savedButton(item) {
  const selected = favorites.has(item.id);
  const node = action(selected ? '★':'☆', 'star-btn' + (selected ? ' saved' : ''), () => toggleFavorite(item));
  node.dataset.favorite = item.id;
  node.setAttribute('aria-label',(selected ? '取消收藏' : '收藏') + label(item));
  node.setAttribute('aria-pressed', String(selected));
  node.title = selected ? '取消收藏':'收藏';
  return node;
}
function toggleFavorite(item) {
  const selected = !favorites.has(item.id);
  if (selected) favorites.add(item.id); else favorites.delete(item.id);
  try { localStorage.setItem(storageKey, JSON.stringify([...favorites])); } catch {}
  $('announce').textContent = (selected ? '已收藏' : '已取消收藏') + label(item);
  $('saved-count').textContent = favorites.size;
  if (state.mode === 'saved') render();
  else document.querySelectorAll('[data-favorite]').forEach((node) => {
    if (node.dataset.favorite !== item.id) return;
    node.classList.toggle('saved',selected);
    node.textContent = selected ? '★':'☆';
    node.setAttribute('aria-pressed',String(selected));
    node.title = selected ? '取消收藏':'收藏';
    node.setAttribute('aria-label',node.title + label(item));
  });
  if (current) updateViewerStar();
}
function updateViewerStar() {
  const yes = favorites.has(current.id);
  const button = $('viewer-star');
  button.textContent = yes ? '★ 已收藏':'☆ 收藏';
  button.classList.toggle('saved',yes);
  button.setAttribute('aria-pressed',String(yes));
}
let modeSequence=0;
async function selectMode(mode, scroll = true) {
  const seq=++modeSequence;
  state.mode=mode; state.game='all'; state.source='all'; state.tag='全部'; state.near=false; state.direct=false;state.hosted=false;state.query=''; state.limit=24;
  $('search').value='';
  document.querySelectorAll('[data-mode]').forEach((node) => {
    const active = node.dataset.mode === mode;
    node.classList.toggle('active',active);
    if (active) node.setAttribute('aria-current','page'); else node.removeAttribute('aria-current');
  });
  document.querySelector('.feature').hidden = mode !== 'clips';
  $('library').style.marginTop = mode === 'clips' ? '' : '30px';
  if((mode==='albums'||(mode==='saved'&&[...favorites].some(id=>id.startsWith('album-'))))&&!albumRows.length){
    $('library-heading').textContent=modes[mode];$('results').textContent='正在打开索引…';
    try{await loadAlbums();}catch{if(seq===modeSequence) $('results').replaceChildren(action('重新加载索引','related-button',()=>selectMode(mode)));return;}
    if(seq!==modeSequence) return;
  }
  render();
  if (scroll) $('library').scrollIntoView({block:'start'});
}
function applyFilters() {
  state.limit=24;
  render();
}
function renderFilters(available) {
  const isAlbum = state.mode === 'albums';
  const controls=$('tag-filters');
  const counts=new Map(categories.map(([key])=>[key,0]));
  for (const item of available) for (const tag of item.tags) counts.set(tag, counts.get(tag)+1);
  controls.replaceChildren(...categories.filter(([tag])=>tag==='全部'||state.tag===tag||counts.get(tag)||(state.mode!=='channel'&&tag!=='技能')).map(([tag,name]) => {
    const total=tag==='全部'?available.length:counts.get(tag);
    const b=action(name,'',() => {state.tag=tag; applyFilters();});
    b.dataset.tag=tag;
    b.append(el('span','tag-count',String(total)));
    b.classList.toggle('active',state.tag === tag);
    b.setAttribute('aria-pressed', String(state.tag === tag));
    b.disabled=!total && tag!=='全部' && state.tag!==tag;
    return b;
  }));
  $('game-filter').value=state.game;
  $('game-choice').hidden=state.mode==='channel';
  $('series-choice').hidden=state.mode!=='channel';
  $('series-filter').value=state.source;
  $('album-choice').hidden=!isAlbum;
  if (isAlbum) {
    const matching=motionLibrary.albums.filter((a)=>state.game==='all'||a.g===state.game);
    const select=$('album-filter');
    select.replaceChildren(new Option('全部合集','all'),...matching.map((a)=>new Option(games.get(a.g).game+' · '+a.name+' ('+a.count+')',a.id)));
    select.value=state.source;
  }
  $('near-filter').hidden=state.mode!=='clips'&&state.mode!=='channel';
  $('near-filter').setAttribute('aria-pressed',String(state.near));
  $('direct-filter').hidden=state.mode==='channel'&&channelClips.every(item=>item.frameSource);
  $('hosted-filter').hidden=state.mode==='channel'&&channelClips.every(item=>item.hosted);
  $('direct-filter').setAttribute('aria-pressed',String(state.direct));
  $('hosted-filter').setAttribute('aria-pressed',String(state.hosted));
  $('reset').hidden=!(state.query || state.game!=='all' || state.source!=='all' || state.tag!=='全部' || state.near || state.direct || state.hosted);
}
function playButton(item) {
  const btn=action('', 'time-btn', () => openViewer(item,results));
  btn.setAttribute('aria-label', '站内预览' + label(item));
  const icon=el('i','play-icon');
  icon.setAttribute('aria-hidden','true');
  const direct=motionSources.keys[item.id];
  const preview=direct ? (motionSources.hosted.includes(item.id)?(item.channel?'站内逐帧':'本站录屏'):'逐帧预览') : (item.channel?'原片预览':whole(item)?time(item.l):range(item));
  btn.append(icon, el('span','',preview));
  if(direct) btn.classList.add('native-btn');
  return btn;
}
function makeRow(item) {
  const game=games.get(item.g);
  const row=el('article',item.album?'catalog-row':'motion-row');
  const main=action('', 'row-main', () => openViewer(item,results));
  main.setAttribute('aria-label', '预览' + label(item));
  const names=el('span','');
  if (item.album) {
    main.append(el('span','part','P'+String(item.p).padStart(2,'0')));
    names.append(el('strong','',item.title),el('small','',game.game+' · '+albums.get(item.sourceId).name+' / '+item.tags.map((tag)=>categoryLabels.get(tag)).join(' · ')));
  } else {
    const play=el('span',item.thumb?'shot-thumb':'sigil g-'+item.g);
    play.setAttribute('aria-hidden','true');
    if(item.thumb){
      const thumb=el('img');thumb.src=item.thumb;thumb.alt='';thumb.loading='lazy';thumb.decoding='async';play.append(thumb);
    }else play.append(el('i','play-icon'));
    main.append(play);
    names.append(el('strong','',item.char+' · '+item.title),el('small','',item.channel?item.en+'  /  '+item.channel.series:game.game+'  /  '+item.en));
  }
  main.append(names);
  row.append(main);
  if (!item.album) {
    const notes=el('div','row-gist',item.tags.map((tag)=>categoryLabels.get(tag)).join(' · '));
    notes.append(el('span','row-caption',item.view));
    row.append(notes);
  }
  const actions=el('div','row-actions');
  actions.append(playButton(item),savedButton(item));
  row.append(actions);
  return row;
}
function render() {
  const base = state.mode==='clips' ? featuredClips : state.mode==='channel' ? channelClips : state.mode==='albums' ? albumRows : [...favorites].map((id) => allItems.get(id)).filter(Boolean);
  const terms = state.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const available = base.filter((item) => (
    (state.game==='all' || state.game===item.g) &&
    (state.source==='all' || state.source===(state.mode==='channel'?item.channel.series:item.sourceId)) &&
    (!state.near || nearIds.has(item.id)) &&
    (!state.direct || !!motionSources.keys[item.id]) &&
    (!state.hosted || motionSources.hosted.includes(item.id)) &&
    (!terms.length || terms.every((term) => queryText(item).includes(term)))
  ));
  results=state.tag==='全部'?available:available.filter((item)=>item.tags.includes(state.tag));
  $('library-heading').textContent=modes[state.mode];
  $('scope-note').textContent=state.mode==='channel' ? channelClips.length+' 段站内录屏。按动作筛选或搜索角色名，打开片段后用 ← → 逐帧查看。' :
    state.mode==='clips' ? (state.near?'按雅娜的单侧站姿、手部道具和街头律动挑选。':featuredClips.length+' 段角色表演。选「可逐帧」拆动作，选「本站录屏」直接看站内托管的片段。') :
    state.mode==='albums' ? motionLibrary.albums.length+' 组合集与主题选集，共 '+albumRows.length+' 条录像索引。可按动作、游戏或合集筛选。' : '你在这个浏览器里保存的动作和录像。';
  $('saved-count').textContent=favorites.size;
  $('result-summary').textContent=state.mode==='albums' ? results.length+' 条录像' : results.length+' 段动作';
  $('results').replaceChildren(...results.slice(0,state.limit).map(makeRow));
  if (!results.length) {
    const empty=el('div','empty');
    const noSaves=state.mode==='saved' && !favorites.size;
    empty.append(el('strong','',noSaves ? '还没有收藏的动作' : '没有找到匹配的动作'),
      el('span','',noSaves ? '点动作旁边的 ☆，下次就能在这里找到。':'可以试试角色名，或重置筛选。'));
    $('results').append(empty);
  }
  $('load-more').hidden=state.limit>=results.length;
  if (!$('load-more').hidden) $('load-more').textContent='再显示 '+Math.min(24,results.length-state.limit)+' 条';
  renderFilters(available);
}
function playerURL(item,start) {
  const url=new URL('https://player.bilibili.com/player.html');
  const params={bvid:item.bv,cid:item.c,p:item.p,t:start,autoplay:1,danmaku:0,isOutside:'true'};
  for (const [key,value] of Object.entries(params)) url.searchParams.set(key,value);
  return url.href;
}
function mountArchive() {
  const frame=el('iframe','');
  frame.title='视频预览 · '+label(current);
  frame.allow='autoplay; fullscreen; encrypted-media; picture-in-picture';
  frame.allowFullscreen=true;
  frame.referrerPolicy='strict-origin-when-cross-origin';
  frame.src=playerURL(current,current.channel?.biliStart??current.s);
  $('player-box').replaceChildren(frame);
}
let viewSequence=0;
function warmPlayer(id){
  const group=motionSources.keys[id];
  return Promise.all([resource('frame-player.js',true),group?resource('direct-'+group+'.json'):null]);
}
async function mountPlayer() {
  const seq=++viewSequence;
  const item=current;
  window.motionPlayer?.close();
  $('frame-deck').hidden=true;
  $('frame-notice').textContent='';$('license').hidden=true;$('take-source').hidden=true;$('channel-source').hidden=true;
  const splash=el('div','stage-message','正在打开录屏…');
  if(item.id==='jeanne'){const poster=el('img','stage-poster');poster.src='jeanne.webp';poster.alt='';splash.prepend(poster);}
  $('player-box').replaceChildren(splash);
  try{
    const [,data]=await warmPlayer(item.id);
    if(seq!==viewSequence||!$('viewer').open) return;
    const record=data?.[item.id];
    window.motionPlayer.open(item,record,mountArchive);
  }catch{
    if(seq!==viewSequence) return;
    $('player-box').replaceChildren(action('重新加载播放器','related-button',mountPlayer));
    if(item.bv) $('player-box').append(action('打开原合集预览','related-button',mountArchive));
  }
}
function viewItem(item) {
  current=item;
  const game=games.get(item.g);
  const qIndex=queue.findIndex((entry) => entry.id===item.id);
  $('viewer-kicker').textContent=game.game+'   /   '+(item.album?albums.get(item.sourceId).name:item.en);
  $('viewer-title').textContent=label(item);
  $('viewer-range').textContent=(whole(item)?'整段 ':'参考区间 ')+range(item);
  $('viewer-view').textContent=(item.album?'P'+item.p:item.view)+' · '+item.tags.map((tag)=>categoryLabels.get(tag)).join(' / ');
  $('viewer-note').textContent=item.note;
  $('viewer-credit').textContent=item.by;
  $('source').hidden=true;
  $('previous').disabled=qIndex<=0;
  $('next').disabled=qIndex<0 || qIndex>=queue.length-1;
  $('other-cut').hidden=!otherCuts.has(item.id);
  $('other-cut').textContent=item.album?'看游戏内录屏':'看角色介绍片';
  $('share-fallback').hidden=true;
  $('share-clip').textContent='复制片段链接';
  updateViewerStar();
  mountPlayer();
}
function openViewer(item,sourceItems) {
  queue=[...sourceItems];
  if (!$('viewer').open) {
    returnFocus=document.activeElement;
    $('viewer').showModal();
    document.body.classList.add('viewer-open');
  }
  viewItem(item);
}
function move(offset) {
  const next=queue[queue.findIndex((entry)=>entry.id===current.id)+offset];
  if (next) viewItem(next);
}
async function switchCut() {
  const original=current;
  if(!allItems.has(otherCuts.get(current.id))) {try{await loadAlbums();}catch{return;}}
  if(!current||current!==original)return;
  const other=allItems.get(otherCuts.get(current.id));
  if(!other) return;
  if(!queue.includes(other)) queue.splice(queue.indexOf(current)+1,0,other);
  viewItem(other);
}
function showRelated(scroll=true) {
  selectMode('clips',false);
  state.near=true;
  applyFilters();
  if(scroll) $('library').scrollIntoView({block:'start'});
}
async function shareCurrent() {
  const id=current.id;
  const url=new URL('#clip/'+id,location.protocol==='file:'?motionLibrary.publicUrl+'/':location.href).href;
  const input=$('share-fallback');
  input.value=url;
  input.hidden=false;
  try {
    await navigator.clipboard.writeText(url);
    if(current?.id!==id) return;
    input.hidden=true;
    $('share-clip').textContent='链接已复制';
  } catch {
    if(current?.id===id) {input.focus();input.select();}
  }
}
for(const series of new Set(channelClips.map(item=>item.channel.series))) $('series-filter').append(new Option(series,series));
$('series-filter').prepend(new Option('全部官方系列','all'));
for (const game of motionLibrary.games) $('game-filter').append(new Option(game.game,game.id));
$('game-filter').prepend(new Option('全部游戏','all'));
$('navigation').addEventListener('click',(event)=>{
  const button=event.target.closest('[data-mode]');if(!button)return;
  const mode=button.dataset.mode;
  history.replaceState(null,'','#'+(mode==='channel'?'dislyte':mode));selectMode(mode);
});
document.querySelector('.brand').addEventListener('click',(event)=>{event.preventDefault();history.replaceState(null,'','#top');selectMode('clips',false);window.scrollTo({top:0,behavior:'smooth'});});
$('search').addEventListener('input',()=>{state.query=$('search').value;applyFilters();});
$('game-filter').addEventListener('change',()=>{state.game=$('game-filter').value;state.source='all';applyFilters();});
$('album-filter').addEventListener('change',()=>{state.source=$('album-filter').value;applyFilters();});
$('series-filter').addEventListener('change',()=>{state.source=$('series-filter').value;applyFilters();});
$('near-filter').addEventListener('click',()=>{state.near=!state.near;applyFilters();});
$('direct-filter').addEventListener('click',()=>{state.direct=!state.direct;if(!state.direct)state.hosted=false;applyFilters();});
$('hosted-filter').addEventListener('click',()=>{state.hosted=!state.hosted;applyFilters();});
if(heroClip.channel)document.querySelector('.feature-time').textContent=range(heroClip);
for (const name of ['pointerenter','focus','touchstart']) $('hero-play').addEventListener(name,()=>{warmPlayer(heroClip.id).catch(()=>{});},{once:true,passive:true});
$('hero-related').addEventListener('click',()=>showRelated());
$('load-more').addEventListener('click',()=>{state.limit+=24;render();});
$('reset').addEventListener('click',()=>selectMode(state.mode,false));
$('hero-play').addEventListener('click',()=>openViewer(heroClip,heroClip.channel?channelClips:motionLibrary.clips));
$('viewer-star').addEventListener('click',()=>toggleFavorite(current));
$('replay').addEventListener('click',()=>window.motionPlayer?.replay()||mountPlayer());
$('other-cut').addEventListener('click',switchCut);
$('share-clip').addEventListener('click',shareCurrent);
$('previous').addEventListener('click',()=>move(-1));
$('next').addEventListener('click',()=>move(1));
$('close-viewer').addEventListener('click',()=>$('viewer').close());
$('viewer').addEventListener('click',(event)=>{if(event.target!==$('viewer')) return; const r=$('viewer').getBoundingClientRect(); if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom) $('viewer').close();});
$('viewer').addEventListener('close',()=>{if($('viewer').open)return;++viewSequence;window.motionPlayer?.close();$('player-box').replaceChildren();document.body.classList.remove('viewer-open');current=null; if(returnFocus && returnFocus.isConnected) returnFocus.focus({preventScroll:true});});
document.addEventListener('keydown',(event)=>{if(event.key==='/' && !event.ctrlKey && !event.altKey && !event.metaKey && !$('viewer').open && !['INPUT','SELECT','TEXTAREA'].includes(document.activeElement.tagName)){event.preventDefault();$('search').focus();}});
async function followLink() {
  const [kind,key]=location.hash.slice(1).split('/');
  if(kind==='dislyte'){
    await selectMode('channel',false);
    const tag=categories.find(([, ,slug])=>slug===key);
    if(tag){state.tag=tag[0];applyFilters();}
    return;
  }
  if(['clips','albums','saved','top'].includes(kind)){await selectMode(kind==='top'?'clips':kind,false);return;}
  if(kind==='native'||kind==='hosted'){
    selectMode('clips',false);state.direct=kind==='native';state.hosted=kind==='hosted';applyFilters();$('library').scrollIntoView();return;
  }
  if (kind==='like-jeanne') {showRelated();return;}
  if (kind==='type') {
    const cat=categories.find(([, ,slug])=>slug===key);
    if(cat) {selectMode('clips',false);state.tag=cat[0];applyFilters();$('library').scrollIntoView();}
  }
  if (kind==='collection' && albums.has(key)) {
    await selectMode('albums',false);if(state.mode!=='albums')return;state.game=albums.get(key).g;state.source=key;applyFilters();$('library').scrollIntoView();
  }
  if(kind==='clip' && key?.startsWith('album-') && !allItems.has(key)) {try{await loadAlbums();}catch{return;}if(location.hash!=='#clip/'+key)return;}
  if (kind==='clip' && allItems.has(key)) {
    const item=allItems.get(key);
    if(item.channel)await selectMode('channel',false);
    openViewer(item,item.album?albumRows:item.channel?channelClips:featuredClips);
  }
}
selectMode('clips',false);
followLink();
window.addEventListener('hashchange',followLink);

