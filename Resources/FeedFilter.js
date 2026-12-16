/* Local Instagram presentation filter. Observes existing responses; makes no requests. */
(function () {
'use strict';
const schemaSamples=[],paginationSignals=[];const START=typeof location!=='undefined'?new URL(location.href):null;
let includeOlder=!!START&&START.searchParams.has('variant')&&!['following','home'].includes(START.searchParams.get('variant'));
/** This document was loaded as Instagram's Following feed. It stays the Following feed if Instagram rewrites the URL to "/" (DIRECTION §2). */
const loadedAsFollowing=!!START&&START.pathname==='/'&&START.searchParams.get('variant')==='following';
/** Records ingested so far. Always increases (the record map is capped at 3000), so pagination never stalls on a full map. */
let ingested=0;
const LIMIT=1500000, records=new Map(), RESERVED=new Set(['accounts','direct','explore','reels','reel','p','stories','about','legal','challenge','developer','tv','clips','settings','notifications','create']);
function handle(v){if(typeof v!=='string')return null;v=v.trim().replace(/^@/,'').toLowerCase();return /^[a-z0-9._]{1,30}$/.test(v)&&!RESERVED.has(v)?v:null;}
function official(href){if(typeof href!=='string'||!href)return false;try{const u=new URL(href,'https://www.instagram.com');return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&['instagram.com','www.instagram.com'].includes(u.hostname);}catch(_){return false;}}
function profileHandle(href){if(!official(href))return null;const m=new URL(href,'https://www.instagram.com').pathname.match(/^\/([\w.]+)\/?$/);return m?handle(m[1]):null;}
function code(href){
 if(!official(href))return null;
 try{
  const parts=new URL(href,'https://www.instagram.com').pathname.split('/').filter(Boolean);
  const offset=parts[0]==='p'?0:handle(parts[0])&&parts[1]==='p'?1:-1;
  if(offset<0||!parts[offset+1]||! /^[\w-]+$/.test(parts[offset+1]))return null;
  const suffix=parts.slice(offset+2);
  if(!suffix.length||(suffix.length===1&&['liked_by','comments','embed'].includes(suffix[0]))||(suffix.length===2&&suffix[0]==='c'&&/^[\w-]+$/.test(suffix[1])))return parts[offset+1];
  return null;
 }catch(_){return null;}
}
// Sign-in routes only (same sets as classify in Bridge.js and RouteClassifier.swift): other /accounts/ pages such as
// /accounts/activity/ (Notifications), /accounts/edit/ and /accounts/password/change/ are signed-in pages.
const LOGIN_ROOTS=new Set(['challenge','checkpoint','two_factor','consent','oauth']),LOGIN_ACCOUNTS=new Set(['login','emailsignup','signup','password','onetap','logout','suspended','disabled']);
function loginRoute(p){const parts=String(p||'/').toLowerCase().split('/').filter(Boolean);if(parts[0]==='accounts')return LOGIN_ACCOUNTS.has(parts[1]||'')&&!(parts[1]==='password'&&parts[2]==='change');return LOGIN_ROOTS.has(parts[0]||'');}
/** Signed-in /accounts/ pages (settings, activity); their password fields (change password) are not Instagram's login. */
function accountPage(p){return /^\/accounts\//i.test(String(p||''))&&!loginRoute(p);}
/** Page mode. Only the Search tab (/explore/ and /explore/search/…) is "search"; hashtag, location, people and keyword-result
    pages are content pages ("other", same as classify in Bridge.js). /<user>/reel/<code>/ and /<user>/reels/ are Reels routes. */
function route(p){p=String(p||'/');if(/^\/(reels?|tv|clips)(\/|$)/.test(p))return 'blocked';
 const parts=p.split('/').filter(Boolean);if(parts.length>1&&handle(parts[0])&&/^(reels?|tv|clips)$/i.test(parts[1]))return 'blocked';
 if(loginRoute(p))return 'login';
 if(/^\/explore\/?$/i.test(p)||/^\/explore\/search(\/|$)/i.test(p)&&!/^\/explore\/search\/keyword(\/|$)/i.test(p))return 'search';
 return p==='/'?'feed':'other';}
function ingest(value,target=records){
 let visited=0;const seen=new Set();
 // `inherited`: why an ancestor marks this subtree: 'ad' (ad object or ad_media key), 'explicit' (an ancestor flagged
 // is_suggested/is_recommended) or 'key' (only a JSON key containing "suggested"/"recommend").
 function walk(x,depth,inherited=null){
  if(!x||typeof x!=='object'||depth>24||++visited>20000||seen.has(x))return;seen.add(x);
  const pagingKeys=['more_available','has_more','has_next_page','next_max_id','end_cursor'].filter(k=>Object.prototype.hasOwnProperty.call(x,k));
  if(pagingKeys.length&&paginationSignals.length<12)paginationSignals.push({keys:pagingKeys,more:typeof x.more_available==='boolean'?x.more_available:typeof x.has_next_page==='boolean'?x.has_next_page:typeof x.has_more==='boolean'?x.has_more:null,cursor:!!(x.next_max_id||x.end_cursor)});
  const intrinsic=x.is_ad===true||(x.ad_id!=null&&!['','0',0].includes(x.ad_id))||x.sponsored===true;
  const flagged=x.is_suggested===true||x.is_recommended===true;
  const placement=!!inherited||flagged;const keyOnly=inherited==='key'&&!flagged;
  const bad=intrinsic||placement;
  const user=x.user||x.owner;const author=handle(user?.username);const shortcode=typeof x.code==='string'?x.code:typeof x.shortcode==='string'?x.shortcode:null;
  if(shortcode&&/^[\w-]{1,100}$/.test(shortcode)&&author){
   if(schemaSamples.length<3){const friendship=user?.friendship_status||x.friendship_status;schemaSamples.push({mediaFields:Object.keys(x).slice(0,40),userFields:Object.keys(user).slice(0,30),friendshipFields:friendship&&typeof friendship==='object'?Object.keys(friendship).slice(0,20):[],followFieldTypes:{user_is_following:typeof user.is_following,owner_followed_by_viewer:typeof user.followed_by_viewer,root_is_following:typeof x.is_following,friendship_following:typeof friendship?.following}});}
   const fs=user?.friendship_status||x.friendship_status;
   const raw=typeof fs?.following==='boolean'?fs.following:typeof user?.is_following==='boolean'?user.is_following:typeof x.is_following==='boolean'?x.is_following:typeof user?.followed_by_viewer==='boolean'?user.followed_by_viewer:null;
   const old=target.get(shortcode);const product=x.product_type;const timestamp=Number(x.taken_at??x.taken_at_timestamp);const takenAt=Number.isFinite(timestamp)&&timestamp>0?timestamp:null;
   const item={takenAt:takenAt??old?.takenAt??null,author,following:raw,reel:product==='clips'||product==='reels',labelsVerified:x.is_ad===false&&x.is_suggested===false,productType:product,mediaType:x.media_type,intrinsic,placement,keyOnly:placement&&keyOnly,unknownVideo:x.media_type===2&&product!=='feed'&&product!=='igtv',bad};
   if(old&&old.author===author){item.following=raw===null?old.following:raw;item.productType=product===undefined?old.productType:product;item.mediaType=x.media_type===undefined?old.mediaType:x.media_type;
    item.unknownVideo=item.mediaType===2&&!['feed','igtv'].includes(item.productType);
    item.intrinsic ||=old.intrinsic;item.reel ||=old.reel;
    item.placement=placement?true:x.is_suggested===false||x.is_recommended===false?false:old.placement;
    item.keyOnly=placement?keyOnly&&(!old.placement||!!old.keyOnly):item.placement?!!old.keyOnly:false;
    item.bad=item.intrinsic||item.placement;}
   target.set(shortcode,item);ingested++;if(target.size>3000)target.delete(target.keys().next().value);
  }
  for(const [key,v]of Object.entries(x))if(v&&typeof v==='object'){
   const next=intrinsic||inherited==='ad'||/ad_media/i.test(key)?'ad':flagged?'explicit':inherited?inherited:/suggested|recommend/i.test(key)?'key':null;
   walk(v,depth+1,next);
  }
 }
 walk(value,0);return target;
}
function parse(text,target){
 if(typeof text!=='string'||text.length>LIMIT)return false;
 const cleaned=text.trim().replace(/^for\s*\(;;\);\s*/,'').replace(/^\)\]\}',?\s*/,'');
 try{ingest(JSON.parse(cleaned),target);return true;}catch(_){}
 let parsed=false;const lines=cleaned.split('\n');if(lines.length>2000)return false;
 for(const line of lines){if(!line.trim())continue;try{ingest(JSON.parse(line.trim().replace(/^for\s*\(;;\);\s*/,'')),target);parsed=true;}catch(_){}}
 return parsed;
}
function paginationTarget(x){return !!(x.underMain&&!x.inPost&&x.empty&&!x.media&&(x.tag==='DIV'||x.progress)&&x.height<=48&&x.bottom>=x.viewport-400&&x.top<=x.viewport+600);}
function shouldContinueScroll({mode,down,nearEnd,reachedCutoff}){return mode==='feed'&&down&&nearEnd&&reachedCutoff;}
function safeHeaderTitle(node){
 return ['SPAN','H1','H2','P'].includes(node.tagName)&&(node.children?.length??0)===0&&(node.textContent||'').trim()==='Following';
}
function caughtUp(items,now=Date.now()/1000){
 const eligible=items.filter(x=>x.following===true&&!x.bad&&!x.reel&&!x.unknownVideo);
 return eligible.some(x=>Number.isFinite(x.takenAt)&&x.takenAt<now-2*86400);
}
function tooOld(metadata,fallback=null){const t=metadata?.takenAt||fallback;return !includeOlder&&!!t&&t<Date.now()/1000-2*86400;}
/** Instagram's own Following feed (/?variant=following): membership is decided by Instagram, so only ads, suggestions and Reels are removed (plus the two-day window). */
/** `remembered`: the document was loaded as /?variant=following, so a later bare "/" (Instagram rewriting the URL) is still the Following feed. */
function onFollowingFeed(mode,href,remembered=false){try{if(mode!=='feed')return false;const u=new URL(href);const v=u.searchParams.get('variant');return v==='following'||remembered&&v===null;}catch(_){return false;}}
/** Whether a data record excludes its card. On the Following feed a record that is "suggested" only because a JSON key above it
    says so does not hide a post whose author the viewer follows; ads, explicit suggestion flags and unknown follow state still do. */
function recordBad(m,followingFeed=false){
 if(!m)return false;if(!followingFeed||!('placement' in m))return !!m.bad;
 return !!(m.intrinsic||m.placement&&!(m.keyOnly&&m.following===true));
}
function classify(f,allowed,metadata,browsing=false,followingFeed=false){
 if(followingFeed&&!browsing){
  // Show everything except ads, suggestions and Reels. No author, follow evidence or metadata needed; a video not marked as a Reel is a regular post.
  if(f.reel||f.promotional||f.suggested||recordBad(metadata,true)||metadata?.reel)return false;
  return !tooOld(metadata,f.takenAt);
 }
 // Profile and post pages (intentional browsing): only Reel and ad signals (and an explicit "Suggested" label) hide a card.
 if(browsing)return !(f.reel||f.promotional||f.suggested||metadata?.reel||(metadata&&('intrinsic' in metadata?metadata.intrinsic:metadata.bad)));
 if(f.ambiguousIdentity||f.reel||f.promotional||f.suggested||metadata?.bad||metadata?.reel||metadata?.unknownVideo)return false;
 const authors=[...new Set((f.authors||[]).map(handle).filter(Boolean))];
 if(!authors.length)return false;const author=metadata?metadata.author:authors[0];
 if(metadata&&!authors.includes(author))return false;
 if(metadata?.following===false)return false;
 if(f.video&&!metadata)return false;
 if(tooOld(metadata))return false;
 return metadata?.following===true||allowed.has(author);
}
if(typeof module!=='undefined'&&module.exports){module.exports={onFollowingFeed,handle,official,profileHandle,code,route,loginRoute,ingest,parse,classify,recordBad,caughtUp,safeHeaderTitle,shouldContinueScroll,paginationTarget,ingestCount:()=>ingested};return;}
if(window.top!==window||!official(location.href))return;
// Messages go through Resources/Bridge.js (window.__instagram); the policy arrives in the boot object and later via __instagram.policy().
const native=window.__instagram||null;let policy=window.__instagramBoot?.policy||null;
function post(type,payload){try{native?.post(type,payload);}catch(_){}}
const originalObservers=[];let OriginalIntersectionObserver=null,paginationObserver=null,paginationIntent=false,paginationBridges=0,paginationBatches=0,lastPaginationBatch=null;
if(typeof window.IntersectionObserver==='function'){
 const Original=window.IntersectionObserver;OriginalIntersectionObserver=Original;
 window.IntersectionObserver=class extends Original{
  constructor(callback,options){super(callback,options);this.originalCallback=callback;this.originalTargets=new Set();this.originalAdds=0;if(originalObservers.length<80)originalObservers.push(this);}
  observe(target){
   if(!originalObservers.includes(this)&&originalObservers.length<80)originalObservers.push(this);
   this.originalTargets.add(target);if(++this.originalAdds%32===0)pruneTargets(this);return super.observe(target);}
  unobserve(target){this.originalTargets.delete(target);return super.unobserve(target);}
  // A disconnected observer frees its slot and its strong references to (possibly detached) nodes.
  disconnect(){this.originalTargets.clear();const i=originalObservers.indexOf(this);if(i>=0)originalObservers.splice(i,1);return super.disconnect();}
 };
}
/** Drops targets that left the document: Instagram's virtualised feed unmounts them without unobserving. */
function pruneTargets(owner){for(const node of [...owner.originalTargets])if(node&&node.isConnected===false)owner.originalTargets.delete(node);}
let queued=false,lastStatus='',observer;
let lastScrollY=0;
const style=document.createElement('style');style.textContent='html[data-instagram-search-idle="yes"] [role="progressbar"],html[data-instagram-search-idle="yes"] [data-visualcompletion="loading-state"],html[data-instagram-search-idle="yes"] [aria-label="Loading..."],html[data-instagram-search-idle="yes"] [aria-label="Loading"]{display:none!important}body{overflow-anchor:none!important}[data-following-approved="no"]{visibility:hidden!important;pointer-events:none!important}[data-following-approved="no"][data-following-pending="no"]{display:block!important;visibility:hidden!important;height:1px!important;min-height:1px!important;max-height:1px!important;overflow:hidden!important;margin:0!important;padding:0!important;pointer-events:none!important}html[data-following-mode="blocked"] body{visibility:hidden!important}'
 // Reels links in every form on Instagram (relative or absolute): /reels…, /reel/<code>/, /<user>/reel/<code>/, /<user>/reels/, /tv/.
 // Music links stay; external sites (bio links) are never matched.
 +'a[href^="/reels"]:not([href^="/reels/audio/"]),a[href^="/reel/"],a[href^="/tv/"],a[href^="/"][href*="/reel/"]:not([href^="/explore/"]),a[href^="/"][href*="/reels/"]:not([href*="/reels/audio/"]):not([href^="/explore/"]),a[href*="instagram.com/"][href*="/reel/"]:not([href*="/explore/"]),a[href*="instagram.com/reels"]:not([href*="/reels/audio/"]),a[href*="instagram.com/tv/"],[data-instagram-reel-tile]{display:none!important}'
 // Music attribution (/reels/audio/<id>/) is kept as text but is not a link here: the audio page is a Reels page.
 +'a[href*="/reels/audio/"]{pointer-events:none!important;cursor:default!important}'
 +'html[data-following-mode="search"] a[href*="/p/"],html[data-following-mode="search"] a[href*="/reel/"],html[data-following-mode="search"] video,html[data-following-mode="search"] article,html[data-following-mode="search"] [data-instagram-search-media]{display:none!important}';
function attachStyle(){if(document.documentElement&&!style.parentNode)document.documentElement.appendChild(style);}
// Scans are batched to an animation frame at least SCAN_GAP ms after the previous scan. Explicit scans (policy, refresh,
// history changes) still run at once. A hidden document (pre-warmed Home) gets no animation frames, so a timer stands in.
const SCAN_GAP=150;let lastScanAt=-Infinity,scanGeneration=0,fullPending=false,scanCount=0;
function nextFrame(fn){
 const raf=window.requestAnimationFrame;if(typeof raf!=='function'){queueMicrotask(fn);return;}
 let done=false;const once=()=>{if(!done){done=true;fn();}};const hidden=document.visibilityState==='hidden';
 if(!hidden)raf.call(window,once);setTimeout(once,hidden?0:100);
}
function schedule(){
 if(queued)return;queued=true;const generation=++scanGeneration;
 const run=()=>{if(queued&&generation===scanGeneration)scan();};
 const wait=lastScanAt+SCAN_GAP-Date.now();
 if(wait>0)setTimeout(()=>nextFrame(run),wait);else nextFrame(run);
}
// Cards and JSON scripts touched by a mutation; their cached facts (and script text) are re-read on the next scan.
let factsCache=new WeakMap();const dirtyCards=new WeakSet(),dirtyScripts=new WeakSet();
// A mutation that adds post content (an article or a post link: a new batch, a virtualised card mounted again) is scanned
// before the next paint, as before the throttle: an unclassified card has no hiding default, so an ad, suggestion or Reel
// would otherwise show until the throttled scan. Other mutations stay throttled.
const POST_CONTENT='article,a[href*="/p/"]';
function addsPostContent(m){
 const added=m&&m.addedNodes;if(!added||!added.length)return false;
 for(const n of Array.from(added))if(n&&n.nodeType===1&&(n.matches?.(POST_CONTENT)||n.querySelector?.(POST_CONTENT)))return true;
 return false;
}
function scanBeforePaint(){scanGeneration++;queued=true;queueMicrotask(()=>{if(queued)scan();});}
function mutated(list){
 if(!Array.isArray(list)){fullPending=true;schedule();return;}
 let urgent=false;
 for(const m of list){if(!urgent&&addsPostContent(m))urgent=true;
  const t=m&&m.target;const el=t&&(t.nodeType===1?t:t.parentElement);if(!el)continue;
  if(el.tagName==='SCRIPT')dirtyScripts.add(el);
  const card=el.closest?.('[data-following-approved]');if(card)dirtyCards.add(card);}
 if(urgent)scanBeforePaint();else schedule();
}
function cardFacts(card,wide,full){
 const hit=factsCache.get(card);if(hit&&hit.wide===wide&&!full&&!dirtyCards.has(card))return hit.f;
 const f=facts(card,wide);factsCache.set(card,{wide,f});dirtyCards.delete(card);return f;
}
function acceptText(text){if(parse(text))schedule();}
// Observe only responses generated by Instagram itself. Return original fetch promptly.
if(typeof window.fetch==='function'){
 const original=window.fetch;
 window.fetch=function(...args){const promise=original.apply(this,args);promise.then(response=>{
  const href=response.url|| (typeof args[0]==='string'?args[0]:args[0]?.url);
  if(!official(href)||!(/json|javascript|text\/plain/i.test(response.headers?.get('content-type')||'')))return;
  const length=Number(response.headers?.get('content-length'));if(length>LIMIT)return;
  try{const clone=response.clone();if(clone.body?.getReader){(async()=>{const reader=clone.body.getReader();const chunks=[];let size=0;for(;;){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>LIMIT){await reader.cancel();return;}chunks.push(r.value);}const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}acceptText(new TextDecoder().decode(bytes));})().catch(()=>{});}else clone.text().then(acceptText).catch(()=>{});}catch(_){}
 },()=>{});return promise;};
}
if(window.XMLHttpRequest){const original=window.XMLHttpRequest.prototype.open;window.XMLHttpRequest.prototype.open=function(...args){
 const href=args[1];this.addEventListener('load',()=>{if(!official(this.responseURL||href))return;try{if(this.responseType==='json')ingest(this.response);else if(!this.responseType||this.responseType==='text')acceptText(this.responseText);schedule();}catch(_){}},{once:true});return original.apply(this,args);};}
/** Card facts. `wide` (the Following feed, where a card shows without matched metadata) adds structural signals:
    disclosure labels anywhere in the card outside comment lists, Reel glyph labels, and the card's own `time[datetime]`. */
function facts(article,wide=false){
 let links=[];const header=article.querySelector('header');
 if(header)links=[...header.querySelectorAll('a[href]')];
 else links=[...article.querySelectorAll('h2 a[href],h3 a[href]')].filter(a=>!a.closest('footer,[role="comment"],ul'));
 if(!links.length){
  // Modern markup: descend through wrappers to the first attribution branch.
  // A row may contain an avatar; the first sibling containing a post permalink
  // or substantial media establishes the boundary before caption/comments.
  let branch=article;for(let depth=0;depth<8;depth++){
   const children=[...(branch.children||[])];if(!children.length)break;
   const first=children[0];if(['LI','UL','FOOTER','SECTION'].includes(first.tagName))break;const firstLinks=[...first.querySelectorAll('a[href]')];
   const profileLinks=firstLinks.filter(a=>profileHandle(a.getAttribute('href'))===handle(a.textContent)&&profileHandle(a.getAttribute('href')));
   const hasPostLink=firstLinks.some(a=>code(a.getAttribute('href')));
   const hasComment=!!first.querySelector('li,ul,footer,section,[role="comment"]');
   if(profileLinks.length&&profileLinks.length<=4&&!hasPostLink&&!hasComment){links=profileLinks;break;}
   if(['LI','UL','FOOTER','SECTION'].includes(first.tagName))break;
   branch=first;
  }
  if(!links.length){const first=article.firstElementChild;if(first&&!['LI','UL','FOOTER','SECTION'].includes(first.tagName)&&!first.querySelector('a[href*="/p/"],video,li,ul,footer,section')){const rowLinks=[...first.querySelectorAll('a[href]')];if(rowLinks.length<=4)links=rowLinks;}}
 }
 const authors=links.filter(a=>profileHandle(a.getAttribute('href'))===handle(a.textContent)).map(a=>profileHandle(a.getAttribute('href'))).filter(Boolean);
 const labelRoots=[...article.querySelectorAll('header,[data-testid="sponsored-label"],[aria-label="Sponsored"]')];
 const labels=labelRoots.flatMap(n=>[...n.querySelectorAll('span,a')].map(x=>(x.textContent||'').trim().toLowerCase()));
 if(wide)for(const n of article.querySelectorAll('span,a'))if(!n.closest?.('ul,li,[role="comment"]'))labels.push((n.textContent||'').trim().toLowerCase());
 const promotional=labels.some(t=>['sponsored','paid partnership','advertisement'].includes(t));
 const suggested=labels.some(t=>['suggested for you','suggested post','recommended for you','because you follow'].includes(t)||wide&&['suggested posts','suggested reels'].includes(t));const identities=[...new Set([...article.querySelectorAll('a[href]')].map(a=>code(a.getAttribute('href'))).filter(Boolean))];const permalink=identities.length===1?identities[0]:null;
 let reelSignal=null;for(const a of article.querySelectorAll('a[href*="/reel/"],a[href*="/reels/"]')){const path=(a.getAttribute('href')||'').replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i,'').split(/[?#]/)[0];if(path.includes('/reel/')){reelSignal='permalink';break;}if(path.includes('/reels/')&&!path.startsWith('/reels/audio/'))reelSignal='reels-link';}if(!reelSignal&&wide&&article.querySelector('[aria-label="Reel"],[aria-label="Reels"],[aria-label="Clip"]'))reelSignal='glyph';const reel=reelSignal!==null;
 const time=wide?article.querySelector('time[datetime]'):null;const when=time?Date.parse(time.getAttribute('datetime')||'')/1000:NaN;
 return {authors,permalink,identities,ambiguousIdentity:identities.length>1,video:!!article.querySelector('video'),reel,reelSignal,promotional,suggested,takenAt:Number.isFinite(when)&&when>0?when:null};
}
/** The card's data record. On the Following feed a card with several post codes takes no single record, but any ad or Reel record among its codes still hides it. */
function cardRecord(f,followingFeed){
 if(f.permalink)return records.get(f.permalink)||null;
 if(!followingFeed||!f.identities?.length)return null;
 const found=f.identities.map(c=>records.get(c)).filter(Boolean);
 return found.some(x=>x.bad||x.reel)?{author:null,following:null,takenAt:null,bad:found.some(x=>x.bad),reel:found.some(x=>x.reel)}:null;
}
function candidates(){
 const main=document.querySelector('main');if(!main)return [];
 const found=new Set();
 for(const a of document.querySelectorAll('article'))if(main.contains(a)&&!(a.parentElement&&a.parentElement.closest('article'))&&a.querySelector('img,video,a[href*="/p/"]'))found.add(a);
 if(location.pathname!=='/'&&code(location.href)===null)return [...found];
 for(const link of main.querySelectorAll('a[href*="/p/"]')){
  if(!code(link.getAttribute('href')))continue;
  if(link.closest('article'))continue;
  // A card found before with an author, unchanged since, is reused without climbing again.
  const known=link.closest('[data-following-approved]');
  if(known&&known!==main&&main.contains(known)&&!dirtyCards.has(known)&&factsCache.get(known)?.f.authors.length>0){found.add(known);continue;}
  let node=link.parentElement;let depth=0;let fallback=node;
  while(node&&node!==main&&depth++<8){
   const codes=new Set([...node.querySelectorAll('a[href*="/p/"]')].map(a=>code(a.getAttribute('href'))).filter(Boolean));
   if(codes.size>1||node.querySelectorAll('header').length>1)break;
   if(node.querySelector('img,video'))fallback=node;
   if(node.querySelector('img,video')&&facts(node).authors.length>0){found.add(node);break;}
   node=node.parentElement;
  }
  if(![...found].some(a=>a.contains(link))&&fallback&&fallback!==main&&fallback.querySelector('img,video'))found.add(fallback);
 }
 return [...found].filter(a=>![...found].some(b=>b!==a&&b.contains(a)));
}
const parsedScripts=new WeakMap();
let lastSlotTop=null;
function publishStoriesSlot(){
 const slot=document.querySelector('[data-instagram-stories-slot]');if(!slot)return;
 const top=Math.round(slot.getBoundingClientRect().top+(window.scrollY||0));if(top===lastSlotTop)return;lastSlotTop=top;post('storiesSlot',{top});
}
let searchEngaged=false;
function searchInteraction(event){
 if(route(location.pathname)!=='search')return;
 const control=event.target?.closest?.('input,textarea,[role="combobox"],button,[role="button"]');if(!control)return;
 const label=(control.getAttribute?.('aria-label')||control.textContent||'').trim();
 if(/^(cancel|back)$/i.test(label)){searchEngaged=false;schedule();return;}
 if(control.matches?.('input,textarea,[role="combobox"]')||/search/i.test(label)&&(control.getBoundingClientRect?.().top??Infinity)<160){searchEngaged=true;renderSearchPlaceholder('search');}
}
let lastSearchIdle='';
function renderSearchPlaceholder(mode){
 if(mode!=='search')searchEngaged=false;
 const root=document.documentElement;
 const input=mode==='search'?document.querySelector('input[placeholder*="Search" i],input[aria-label*="Search" i],input[type="search"],[role="combobox"]'):null;
 const idle=mode==='search'&&location.pathname.replace(/\/$/,'')==='/explore'&&!searchEngaged&&!(input&&document.activeElement===input)&&!(input?.value||'').trim()&&!document.querySelector('[role="dialog"]');
 if(idle)root.setAttribute('data-instagram-search-idle','yes');else root.removeAttribute('data-instagram-search-idle');
 const bottom=input?.getBoundingClientRect?.().bottom;const top=idle?Math.round(Math.max(56,Number.isFinite(bottom)?bottom:56)):0;
 const key=idle+','+top;if(key!==lastSearchIdle){lastSearchIdle=key;post('searchIdle',{idle,top});}
}
function refreshPaginationObservers(){
 if(!paginationIntent||(paginationBatches>=4&&lastPaginationBatch!==ingested)||route(location.pathname)!=='feed'||!OriginalIntersectionObserver)return;
 const root=document.documentElement,viewport=window.innerHeight||0;
 if(!root||root.scrollHeight-(window.scrollY||0)-viewport>600)return;
 if(!paginationObserver)paginationObserver=new OriginalIntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting){for(const owner of originalObservers){
   if(!owner.originalTargets.has(entry.target)||owner.lastPaginationRecords===ingested||(paginationBatches>=4&&lastPaginationBatch!==ingested))continue;
   if(lastPaginationBatch!==ingested){lastPaginationBatch=ingested;paginationBatches++;}
   owner.lastPaginationRecords=ingested;paginationBridges++;owner.originalCallback.call(owner,[entry],owner);
  }}
 },{rootMargin:'0px 0px 300px 0px'});
 for(const owner of originalObservers){if(owner.lastPaginationRecords===ingested)continue;
  for(const node of [...owner.originalTargets]){
   if(node.isConnected===false){owner.originalTargets.delete(node);continue;}
   // Geometry first; ancestry and text only for small nodes near the viewport's end.
   const r=node.getBoundingClientRect();if(!(r.height<=48&&r.bottom>=viewport-400&&r.top<=viewport+600))continue;
   if(paginationTarget({tag:node.tagName,underMain:!!node.closest('main'),inPost:!!node.closest('article'),empty:!(node.textContent||'').trim(),media:!!node.querySelector('img,video'),progress:node.getAttribute('role')==='progressbar',height:r.height,top:r.top,bottom:r.bottom,viewport})){paginationObserver.unobserve(node);paginationObserver.observe(node);}
  }
 }
}
// Scroll, touchmove and wheel: only a downward move on the feed counts, at most every 100 ms, and the page height is read
// before anything that walks the DOM.
let lastIntentAt=-Infinity;
function continueOnIntent(down){
 if(!down||route(location.pathname)!=='feed')return;
 const t=Date.now();if(t-lastIntentAt<100)return;lastIntentAt=t;
 const y=window.scrollY||0,root=document.documentElement;
 const nearEnd=!!root&&root.scrollHeight-y-(window.innerHeight||0)<600;if(!nearEnd)return;
 paginationIntent=true;refreshPaginationObservers();
 const control=[...document.querySelectorAll('main a,main button,main [role="button"]')].find(n=>!n.hasAttribute('data-instagram-auto-older')&&!n.closest('article')&&/^(view|see) older posts$/i.test((n.textContent||'').trim()));if(control){control.setAttribute('data-instagram-auto-older','');includeOlder=true;control.click();return;}
 if(!includeOlder&&shouldContinueScroll({mode:'feed',down,nearEnd,reachedCutoff:!!document.querySelector('[data-instagram-caught-up]')})){includeOlder=true;scan();}
}
let touchY=null;
window.addEventListener('touchstart',event=>{paginationBridges=0;paginationBatches=0;lastPaginationBatch=null;paginationIntent=false;touchY=event.touches?.[0]?.clientY??null;},{passive:true});
window.addEventListener('touchmove',event=>{const y=event.touches?.[0]?.clientY;if(event.isTrusted&&typeof y==='number'&&touchY!==null)continueOnIntent(y<touchY);touchY=y??null;},{passive:true});
window.addEventListener('wheel',event=>{if(event.isTrusted)continueOnIntent(event.deltaY>0);},{passive:true});
window.addEventListener('scroll',event=>{
 const y=window.scrollY||0;if(event.isTrusted)continueOnIntent(y>lastScrollY);lastScrollY=y;
},{passive:true,capture:true});
// The Following feed's first page can hold only hidden cards (seen 2026-12-16: three Reels, each collapsed to 1 px).
// Instagram fetches the next page from a scroll event, and with nothing visible there is nothing to scroll, so the feed sat
// on Instagram's spinner and Home waited for its 8 s readiness fallback. While no card is shown and Instagram's loader is in
// the first viewport, a scroll event is dispatched (at most every 700 ms, 8 times per document) so Instagram's own
// pagination continues as it would for a person scrolling; it stops at the first shown card or the caught-up card.
let emptyNudges=0,lastNudge=-Infinity,nudgeTimer=0;
function nudgeEmptyFeed(shown){
 if(shown>0||emptyNudges>=8||document.querySelector('[data-instagram-caught-up]'))return;
 const t=Date.now();if(t-lastNudge<700){if(!nudgeTimer)nudgeTimer=setTimeout(()=>{nudgeTimer=0;scan();},700-(t-lastNudge)+10);return;}
 const viewport=window.innerHeight||0;
 const loader=[...document.querySelectorAll('main [role="progressbar"],main [data-visualcompletion="loading-state"],main svg[aria-label^="Loading"]')].some(node=>{const r=node.getBoundingClientRect();return r.height>0&&r.top<viewport&&r.bottom>0;});
 if(!loader)return;
 lastNudge=t;emptyNudges++;
 try{window.dispatchEvent(new Event('scroll'));}catch(_){}
 // No mutation may follow if the page did not load anything: look again.
 if(!nudgeTimer)nudgeTimer=setTimeout(()=>{nudgeTimer=0;scan();},750);
}
/** Pages that can hold posts: the feed, Search, post and profile pages, and hashtag/location/people/keyword pages. Elsewhere
    (inbox, threads, settings, notifications) a scan only keeps the mode, login and status current. */
function contentPage(mode){return mode==='feed'||mode==='search'||code(location.href)!==null||profileHandle(location.href)!==null||mode==='other'&&/^\/explore\//i.test(location.pathname);}
/** Grid tiles (profile, post and explore content pages) whose record or glyph says Reel are hidden (`data-instagram-reel-tile`). */
function markReelTiles(){
 const main=document.querySelector('main');if(!main)return;
 for(const link of main.querySelectorAll('a[href*="/p/"]')){
  if(link.hasAttribute('data-instagram-reel-tile'))continue;const c=code(link.getAttribute('href'));if(!c||!link.querySelector('img,video'))continue;
  if(records.get(c)?.reel||link.querySelector('svg[aria-label="Reel"],svg[aria-label="Reels"],svg[aria-label="Clip"]'))link.setAttribute('data-instagram-reel-tile','');
 }
}
let recordCounts=null;
function countRecords(){
 if(recordCounts&&recordCounts.at===ingested&&recordCounts.size===records.size)return recordCounts;
 let t=0,f=0,u=0;for(const x of records.values()){if(x.following===true)t++;else if(x.following===false)f++;else if(x.following===null)u++;}
 return recordCounts={at:ingested,size:records.size,t,f,u};
}
/** A password field means login unless it is inside a dialog (Instagram's "Add account" sheet on a signed-in page). */
function loginPasswordField(){for(const input of document.querySelectorAll('input[type="password"]'))if(!input.closest?.('[role="dialog"]'))return true;return false;}
function scan(full=false){queued=false;full=full===true||fullPending;fullPending=false;lastScanAt=Date.now();scanCount++;attachStyle();
 const root=document.documentElement;if(!root)return;const mode=route(location.pathname);const followingFeed=onFollowingFeed(mode,location.href,loadedAsFollowing);if(mode!=='search')for(const node of document.querySelectorAll('[data-instagram-search-media]'))node.removeAttribute('data-instagram-search-media');if(root.getAttribute('data-following-mode')!==mode)root.setAttribute('data-following-mode',mode);renderSearchPlaceholder(mode);
 const content=contentPage(mode);
 // JSON scripts: new ones are parsed; a changed one is re-read only after a mutation touched it or on a full scan.
 if(content)for(const script of document.querySelectorAll('script[type="application/json"]')){
  if(parsedScripts.has(script)&&!full&&!dirtyScripts.has(script))continue;dirtyScripts.delete(script);
  const text=script.textContent;if(text.length<=LIMIT&&parsedScripts.get(script)!==text){parsedScripts.set(script,text);parse(text);}
 }
 const allowed=new Set(Array.isArray(policy?.handles)?policy.handles.map(handle).filter(Boolean):[]);
 const postContext=mode==='feed'||code(location.href)!==null||profileHandle(location.href)!==null&&mode!=='login';
 const articles=postContext?candidates():[];
 if(mode==='search'){for(const link of document.querySelectorAll('a[href]')){if(!code(link.getAttribute('href'))&&!/\/reels?\//.test(link.getAttribute('href')||''))continue;const tile=link.closest('article')||link.parentElement;if(tile&&!tile.querySelector('input,[role="combobox"]'))tile.setAttribute('data-instagram-search-media','');}}
 else if(content&&mode!=='feed')markReelTiles();
 let shown=0,hidden=0,missing=false,unknown=false,language=false,cardWithAuthor=0;const dated=[];
 const english=/^en(?:-|$)/.test((root.getAttribute('lang')||'en').toLowerCase());
 // Preserve profile grids, stories and settings. Filter actual post articles only.
 for(const article of articles){const f=cardFacts(article,followingFeed,full);
  // Profile and post pages: an article holding more than 3 post codes is a grid or related-posts wrapper, not a post; left alone.
  if(mode!=='feed'&&f.identities.length>3){if(article.getAttribute('data-following-approved')!==null){article.removeAttribute?.('data-following-approved');article.removeAttribute?.('data-following-pending');}continue;}
  if(f.authors.length===1)cardWithAuthor++;
  const metadata=cardRecord(f,followingFeed);
  // Disclosure labels are read in English only; the evidence-based (non-Following) feed hides cards it cannot read. The Following feed and browsing pages rely on metadata and structure.
  const unsupportedLanguage=mode==='feed'&&!followingFeed&&!english&&!metadata?.labelsVerified;
  const approved=!unsupportedLanguage&&classify(f,allowed,metadata,mode!=='feed',followingFeed);language ||=unsupportedLanguage;unknown ||=mode==='feed'&&!followingFeed&&(f.authors.length===0||f.ambiguousIdentity);const value=approved?'yes':'no';const pending=!followingFeed&&!approved&&(!metadata||f.authors.length===0)&&!f.reel&&!f.promotional&&!f.suggested;if(followingFeed)dated.push({card:article,following:true,bad:!!(f.promotional||f.suggested||recordBad(metadata,true)),reel:!!(f.reel||metadata?.reel),unknownVideo:false,takenAt:metadata?.takenAt||f.takenAt});const pendingValue=pending?'yes':'no';if(article.getAttribute('data-following-pending')!==pendingValue)article.setAttribute('data-following-pending',pendingValue);if(article.getAttribute('data-following-approved')!==value)article.setAttribute('data-following-approved',value);if(approved)shown++;else{hidden++;if(!followingFeed&&!f.reel&&!f.promotional&&!f.suggested&&!f.ambiguousIdentity&&!metadata?.bad&&!metadata?.reel&&!metadata?.unknownVideo&&!(f.video&&!metadata)&&f.authors.length>0&&(!metadata||f.authors.includes(metadata.author))&&metadata?.following!==true&&metadata?.following!==false&&allowed.size===0)missing=true;}}
 if(!includeOlder&&followingFeed&&caughtUp(dated)){
  const main=document.querySelector('main');
  if(main&&!main.querySelector('[data-instagram-caught-up]')){
   const banner=document.createElement('section');banner.setAttribute('data-instagram-caught-up','');banner.setAttribute('role','status');
   const icon=document.createElement('div');icon.setAttribute('data-part','icon');icon.setAttribute('aria-hidden','true');
   const title=document.createElement('h2');title.setAttribute('data-part','title');title.textContent="You're all caught up";
   const detail=document.createElement('p');detail.setAttribute('data-part','detail');detail.textContent="You've seen all new posts from the past 2 days.";
   const older=document.createElement('button');older.setAttribute('data-part','older');older.textContent='View older posts';older.onclick=()=>{includeOlder=true;banner.setAttribute('data-older-shown','');older.remove?.();scan();};
   banner.appendChild(icon);banner.appendChild(title);banner.appendChild(detail);banner.appendChild(older);
   // The card goes before the first post older than the window, so the older posts revealed later appear below it and it stays put.
   const cutoff=Date.now()/1000-2*86400;const first=dated.find(x=>!x.bad&&!x.reel&&Number.isFinite(x.takenAt)&&x.takenAt<cutoff)?.card;
   const parent=first&&(first.parentElement||first.parentNode);
   if(parent&&typeof parent.insertBefore==='function'&&main.contains(parent))parent.insertBefore(banner,first);else main.appendChild(banner);
  }
 }
 if(followingFeed&&window.__instagramBoot?.storiesSlot===true){
  const first=articles[0];let slot=document.querySelector('[data-instagram-stories-slot]');
  if(first&&!slot){const main=document.querySelector('main');let branch=first;while(branch.parentElement&&branch.parentElement!==main)branch=branch.parentElement;if(branch.parentElement===main){slot=document.createElement('div');slot.setAttribute('data-instagram-stories-slot','');main.insertBefore(slot,branch);}}
  if(slot){const height='var(--native-stories-height,0px)';if(slot.style.height!==height)slot.style.height=height;publishStoriesSlot();}
 }
 const counts=countRecords();
 const login=mode==='login'||!accountPage(location.pathname)&&loginPasswordField()||(!articles.length&&!records.size&&!!document.querySelector('main a[href^="/accounts/login"]'));
 const reason=mode==='blocked'?'blocked-route':login?'login':language?'unsupported-language':missing?'following-unavailable':unknown?'unrecognized-posts':!articles.length?(mode==='feed'?'no-posts':'filtered'):'filtered';
 const state=login?'login':missing?'needsFollowing':mode==='blocked'||language||unknown||(mode==='feed'&&!articles.length)?'unsupported':'filtered';
 const followingFeedAvailable=[...document.querySelectorAll('a[href*="variant=following"]')].some(a=>{try{const u=new URL(a.getAttribute('href'),location.href);return official(u.href)&&u.pathname==='/'&&u.searchParams.get('variant')==='following';}catch(_){return false;}});
 const payload={homeFeed:mode==='feed',state,followingFeedAvailable,shown,hidden,reason,recordTrue:counts.t,recordFalse:counts.f,recordUnknown:counts.u,cardWithAuthor,metadataRecords:records.size,haveFollowing:allowed.size>0||counts.t>0,postCandidates:articles.length,articleCount:document.querySelectorAll('article').length,headerCount:document.querySelectorAll('article header').length,h2Count:document.querySelectorAll('main h2').length,permalinkCount:document.querySelectorAll('main a[href*="/p/"]').length};
 refreshPaginationObservers();
 if(mode==='feed'&&followingFeed)nudgeEmptyFeed(shown);
 const key=JSON.stringify(payload);if(key!==lastStatus){lastStatus=key;post('status',payload);}
 // Place optional controls inside the original settings menu only.
 for(const menu of document.querySelectorAll('[role="menu"]'))if(/\b(settings|your activity)\b/i.test(menu.textContent||'')&&!menu.querySelector('[data-following-controls]')){const button=document.createElement('button');button.textContent='Following filter settings';button.setAttribute('data-following-controls','yes');button.onclick=()=>post('openControls',{});menu.appendChild(button);}
}

window.__instagramFilterDiagnostics=function(){
 const cards=candidates().slice(0,3);const followingFeed=onFollowingFeed(route(location.pathname),location.href,loadedAsFollowing);const allowed=new Set((policy?.handles||[]).map(handle).filter(Boolean));const values=[...records.values()];
 function profileCount(n){return [...n.querySelectorAll('a[href]')].filter(a=>profileHandle(a.getAttribute('href'))===handle(a.textContent)&&profileHandle(a.getAttribute('href'))!==null).length;}
 function relativePath(a,card){const path=[];let node=a;while(node&&node!==card&&path.length<8){const parent=node.parentElement;if(!parent)break;path.unshift((node.tagName||'node')+':'+Array.prototype.indexOf.call(parent.children,node));node=parent;}return path.join('/');}
 const followingLinks=[...document.querySelectorAll('a[href]')].filter(a=>{try{const u=new URL(a.getAttribute('href'),location.href);return official(u.href)&&u.pathname==='/'&&u.searchParams.get('variant')==='following';}catch(_){return false;}});
 const followingLabels=[...document.querySelectorAll('nav a,nav button,header a,header button')].filter(a=>!a.closest('article')&&(a.textContent||'').trim()==='Following');
 return {paginationBridges,intersectionTargets:originalObservers.flatMap(o=>[...o.originalTargets].map(n=>{const r=n.getBoundingClientRect();return {tag:n.tagName,underMain:!!n.closest('main'),height:r.height,top:r.top,bottom:r.bottom,media:!!n.querySelector('img,video'),empty:!(n.textContent||'').trim(),progress:n.getAttribute('role')==='progressbar'};})).slice(-20),pagingSignals:paginationSignals,documentHeight:document.documentElement.scrollHeight||0,viewportHeight:window.innerHeight||0,windowScrollY:window.scrollY||0,scrollContainers:typeof getComputedStyle==='function'?[...document.querySelectorAll('main,main div')].slice(0,500).filter(n=>n.scrollHeight>n.clientHeight+100&&['auto','scroll'].includes(getComputedStyle(n).overflowY)).slice(0,5).map(n=>({tag:n.tagName,height:n.clientHeight,contentHeight:n.scrollHeight,top:n.scrollTop})):[],loadControls:[...document.querySelectorAll('main a,main button,main [role="button"]')].filter(n=>/^(view older posts|see older posts|load more|load more posts|see more posts)$/i.test((n.textContent||'').trim())).map(n=>({kind:(n.textContent||'').trim().toLowerCase(),disabled:!!n.disabled||n.getAttribute('aria-disabled')==='true'})),olderEnabled:includeOlder,datedRecords:values.filter(x=>x.takenAt).length,olderControls:document.querySelectorAll('[data-instagram-auto-older]').length,defaultFollowing:new URL(location.href).searchParams.get("variant")==="following",followingFeedAvailable:followingLinks.length>0,followingRoute:followingLinks.length?'/?variant=following':null,followingNavigationLabels:followingLabels.length,followingSelectedLabels:followingLabels.filter(a=>a.getAttribute('aria-current')==='page'||a.getAttribute('aria-selected')==='true').length,recordFollowingTrue:values.filter(x=>x.following===true).length,recordFollowingFalse:values.filter(x=>x.following===false).length,recordFollowingUnknown:values.filter(x=>x.following===null).length,matchedRecords:cards.filter(a=>records.has(facts(a).permalink)).length,codeMatches:cards.filter(a=>!!facts(a).permalink).length,attributionCandidates:cards.map(a=>facts(a).authors.length),permalinkPathShapes:[...document.querySelectorAll('main a[href*="/p/"]')].slice(0,8).map(a=>{const segments=new URL(a.getAttribute('href'),location.href).pathname.split('/').filter(Boolean);const index=segments.indexOf('p');const suffix=segments[index+2];return {segmentCount:segments.length,suffixKind:!suffix?'none':['liked_by','comments','c','embed'].includes(suffix)?suffix:'unknown',shape:segments.map((s,i)=>s==='p'?'p':i===0&&segments[1]==='p'?'username':'opaque').join('/')};}),cardsWithSingleAuthor:cards.filter(a=>facts(a).authors.length===1).length,
 cards:cards.map(card=>{const f=facts(card,followingFeed);const m=records.get(f.permalink);const cm=followingFeed?cardRecord(f,true):m;const authors=[...new Set(f.authors)];const reelSignal=f.reelSignal||(cm?.reel?'record':null);const reason=f.promotional||f.suggested||recordBad(cm,followingFeed)?'blocked-ad':f.reel||cm?.reel?'blocked-reel':followingFeed?(classify(f,allowed,cm,false,true)?'approved':'older-than-window'):!authors.length||f.ambiguousIdentity?'unknown-author':m&&!authors.includes(m.author)?'metadata-author-mismatch':m?.following===false?'not-followed':m?.unknownVideo||f.video&&!m?'unknown-video':classify(f,allowed,m)?'approved':tooOld(m)?'older-than-window':'following-unavailable';return {matched:!!m,reelSignal,authorCount:authors.length,metadataFollow:typeof m?.following==='boolean'?m.following:null,reason,mediaType:m?.mediaType===1?'photo':m?.mediaType===2?'video':m?.mediaType===8?'carousel':'unknown',productType:['feed','clips','reels','igtv'].includes(m?.productType)?m.productType:'unknown',children:[...(card.children||[])].slice(0,12).map(child=>({tagName:child.tagName,childCount:(child.children||[]).length,media:!!child.querySelector('img,video'),matchingProfileAnchors:profileCount(child)})),profileAnchorPaths:[...card.querySelectorAll('a[href]')].filter(a=>profileHandle(a.getAttribute('href'))===handle(a.textContent)&&profileHandle(a.getAttribute('href'))!==null).slice(0,5).map(a=>relativePath(a,card))};}),schemas:schemaSamples};
};

// Added and removed nodes, link targets and labels. Text edits and image sources are not observed (typing, timestamps, lazy images).
observer=new MutationObserver(mutated);observer.observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['href','aria-label']});

// Typing and focus matter only to Search's idle state; elsewhere (DM composer, comments) they never start a scan.
function searchSchedule(){if(route(location.pathname)==='search')schedule();}
document.addEventListener('input',searchSchedule,true);document.addEventListener('pointerdown',searchInteraction,true);document.addEventListener('focusin',event=>{searchInteraction(event);searchSchedule();},true);document.addEventListener('focusout',searchSchedule,true);
native?.on('policy',value=>{policy=value;scan(true);});native?.on('refresh',()=>scan(true));window.addEventListener('popstate',()=>scan(true));
// DEBUG `nav-blocked` capture: Bridge.js reduces the link to its shape; nothing else leaves the page.
function reportBlocked(url,decision){try{if(window.__instagram&&typeof window.__instagram.blocked==='function')window.__instagram.blocked(url,decision);}catch(_){}}
// Blocked routes never enter history; other page changes are handed to native by Bridge.js.
for(const name of ['pushState','replaceState']){const original=history[name];history[name]=function(...args){if(args[2]!=null){try{const u=new URL(args[2],location.href);if(official(u.href)&&route(u.pathname)==='blocked'){reportBlocked(u.href,'feed-pushstate');return;}}catch(_){}}const result=original.apply(this,args);scan();return result;};}
document.addEventListener('click',event=>{searchInteraction(event);const target=event.target instanceof Element?event.target:null;const button=target?target.closest('button,[role="button"]'):null;if(button&&['Reels'].includes(button.getAttribute('aria-label'))){reportBlocked('','reels-button');event.preventDefault();event.stopImmediatePropagation();return;}const a=target?target.closest('a[href]'):null;if(!a)return;
 // An SVG <a> has an object href; its attribute is the string.
 const href=typeof a.href==='string'?a.href:a.getAttribute?.('href');let url;try{url=new URL(href,location.href);}catch(_){return;}
 if(official(url.href)&&url.pathname==='/'&&(!url.searchParams.has('variant')||url.searchParams.get('variant')==='home')){event.preventDefault();event.stopImmediatePropagation();location.assign('https://www.instagram.com/?variant=following');return;}
 if(route(url.pathname)==='blocked'){event.preventDefault();event.stopImmediatePropagation();}},true);
scan();
})();
