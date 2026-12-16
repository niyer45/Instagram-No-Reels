/* Native bridge for the Instagram shell.
   Reports routes, readiness, theme, the signed-in avatar and Stories tray geometry
   through one message handler ("instagram") and hands every navigation that changes
   page to the native Router. Observes the page only; never reads credentials or cookies.
   Native -> page: window.__instagram.policy(json), .refresh(), .layout(values). */
(function () {
'use strict';
const HOSTS=['instagram.com','www.instagram.com'];
const BLOCKED=new Set(['reel','reels','tv','clips']);
const LOGIN_ROOTS=new Set(['challenge','checkpoint','two_factor','consent','oauth']);
const LOGIN_ACCOUNTS=new Set(['login','emailsignup','signup','password','onetap','logout','suspended','disabled']);
const OTHER_ROOTS=new Set(['about','legal','privacy','terms','developer','web','emails','session','press','api','graphql','ajax','static','_u']);
const PROFILE_TABS=new Set(['tagged','saved','feed']);
const EXPLORE_PAGES=new Set(['tags','locations','people']);
const FLOW_KINDS=new Set(['login','stories','create']);
const HANDLE=/^[a-z0-9._]{1,30}$/;
const SEARCH_STABLE_FRAMES=24,READY_STABLE_FRAMES=6,FALLBACK_MS={home:8000,default:4000},GIVE_UP_MS=25000;

function official(href){if(typeof href!=='string'||!href)return false;try{const u=new URL(href,'https://www.instagram.com');return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&HOSTS.includes(u.hostname);}catch(_){return false;}}
function normal(parts){return '/'+parts.join('/').toLowerCase()+'/';}
/** Classifies a path into a page kind and an identity (same table as Sources/Navigation/RouteClassifier.swift; both check Tests/route-fixtures.json). */
function classify(pathname){
 const parts=String(pathname||'/').split('/').filter(Boolean);
 if(!parts.length)return {kind:'home',identity:''};
 const first=parts[0].toLowerCase(),second=(parts[1]||'').toLowerCase();
 const other={kind:'other',identity:normal(parts)};
 if(BLOCKED.has(first))return {kind:'blocked',identity:''};
 // Hashtag, location, people and keyword-result pages are content pages of their own, not the Search tab.
 if(first==='explore')return EXPLORE_PAGES.has(second)||second==='search'&&(parts[2]||'').toLowerCase()==='keyword'?other:{kind:'search',identity:''};
 if(first==='stories')return {kind:'stories',identity:''};
 if(first==='create')return {kind:'create',identity:''};
 if(first==='direct'){if(second==='t'&&parts[2])return {kind:'thread',identity:parts[2]};if(!second||second==='inbox')return {kind:'inbox',identity:''};return other;}
 // /accounts/password/change/ is a signed-in settings page; /accounts/password/reset/ is login.
 if(first==='accounts'){if(LOGIN_ACCOUNTS.has(second)&&!(second==='password'&&(parts[2]||'').toLowerCase()==='change'))return {kind:'login',identity:''};if(second==='activity')return {kind:'activity',identity:''};return {kind:'settings',identity:normal(parts)};}
 if(LOGIN_ROOTS.has(first))return {kind:'login',identity:''};
 if(first==='notifications')return {kind:'activity',identity:''};
 if(first==='settings')return {kind:'settings',identity:normal(parts)};
 const offset=first==='p'?1:second==='p'&&HANDLE.test(first)?2:0;
 if(offset){
  const code=parts[offset];if(!code||!/^[\w-]{1,100}$/.test(code))return other;
  const rest=(parts[offset+1]||'').toLowerCase();
  if(!rest)return {kind:'post',identity:code};
  if(rest==='comments'||rest==='c')return {kind:'comments',identity:code};
  if(rest==='liked_by')return {kind:'likes',identity:code};
  return other;
 }
 if(OTHER_ROOTS.has(first)||!HANDLE.test(first))return other;
 if(parts.length===1)return {kind:'profile',identity:first};
 if(BLOCKED.has(second))return {kind:'blocked',identity:''};
 if(PROFILE_TABS.has(second)&&parts.length===2)return {kind:'profile',identity:first};
 return other;
}
/** Decides how a navigation from the current page is performed: stay (in page), native (Router), block, or pass (native policy decides). */
function decide(currentHref,targetHref,role='page'){
 let target;try{target=new URL(targetHref,currentHref);}catch(_){return 'pass';}
 if(!official(target.href))return 'pass';
 const t=classify(target.pathname);if(t.kind==='blocked')return 'block';
 // The tray never hands login redirects to native: they would replace the Home root (the tray shows itself).
 if(role==='tray')return t.kind==='stories'||t.kind==='home'?'stay':t.kind==='login'?'block':'native';
 let current;try{current=new URL(currentHref);}catch(_){return 'native';}
 const c=classify(current.pathname);
 if(c.kind!==t.kind)return 'native';
 if(FLOW_KINDS.has(c.kind))return 'stay';
 return c.identity===t.identity?'stay':'native';
}
/** Whether a page of this kind shows meaningful content, from a DOM probe. */
function readiness(kind,probe){
 if(probe.loginForm)return true;
 if(probe.complete&&probe.elapsed>=(FALLBACK_MS[kind]||FALLBACK_MS.default))return true;
 switch(kind){
  case 'home':return probe.approvedPosts>0||probe.caughtUp;
  case 'search':return probe.searchStable;
  // The inbox has no <main> (seen 2026-12-16), so the default rule only ever passed through the fallback timer: thread
  // rows (full-width buttons with a picture, or thread links) in the first viewport mean the list is on screen.
  case 'inbox':return probe.inboxRows>0||probe.mainContent&&!probe.loading;
  // Threads have no <main> either (seen 2026-12-16: ready only through the 4 s fallback, 2.9 s after first paint): the
  // composer on screen with no loader left in the first viewport means the conversation is there.
  case 'thread':return probe.threadComposer&&!probe.pageLoading||probe.mainContent&&!probe.loading;
  case 'profile':return probe.profileHeader&&!probe.loading;
  case 'post':case 'comments':case 'likes':return (probe.articles>0||probe.mainMedia)&&!probe.loading;
  case 'login':return probe.complete;
  case 'stories':case 'create':return probe.mainMedia||probe.complete;
  default:return probe.mainContent&&!probe.loading;
 }
}
/** Stable key for a theme colour, or null for transparent / unparsable values. */
function opaqueRGB(value){const m=String(value||'').match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/);return m&&(!m[4]||Number(m[4])===1)?m.slice(1,4).map(Number):null;}
/** First opaque surface colour in a top-down list of nodes under a point. Before a node's own background, a child that
    covers the point (`isSurface`) with `pointer-events:none` is checked: elementsFromPoint skips such layers, and Meta's
    login page paints its grey surface with one. */
function surfaceRGB(nodes,styleOf,isSurface){
 const listed=new Set(nodes);
 for(const node of nodes){if(!node)continue;
  for(const child of Array.from(node.children||[]).slice(0,32)){
   if(listed.has(child)||!isSurface(child))continue;const css=styleOf(child);
   if(css.pointerEvents!=='none'||css.display==='none'||css.visibility==='hidden'||css.opacity==='0')continue;
   const rgb=opaqueRGB(css.backgroundColor);if(rgb)return rgb;}
  const rgb=opaqueRGB(styleOf(node).backgroundColor);if(rgb)return rgb;}
 return null;
}
/** SVG path data for a wordmark shape element (path, polygon, polyline or rect); null when unusable. */
function shapePath(tag,attr){
 tag=String(tag||'').toLowerCase();
 if(tag==='path')return attr('d')||null;
 if(tag==='polygon'||tag==='polyline'){const n=String(attr('points')||'').trim().split(/[\s,]+/).map(Number);if(n.length<4||n.length%2||n.some(x=>!Number.isFinite(x)))return null;
  let d='M'+n[0]+' '+n[1];for(let i=2;i<n.length;i+=2)d+='L'+n[i]+' '+n[i+1];return tag==='polygon'?d+'Z':d;}
 if(tag==='rect'){const [x,y,w,h]=['x','y','width','height'].map(k=>Number(attr(k)||0));if(!(w>0&&h>0)||![x,y].every(Number.isFinite))return null;return 'M'+x+' '+y+'H'+(x+w)+'V'+(y+h)+'H'+x+'Z';}
 return null;
}
/** Avatar URLs must be Instagram CDN images. */
function avatarURL(src){try{const u=new URL(src);return u.protocol==='https:'&&/(^|\.)(cdninstagram\.com|fbcdn\.net)$/.test(u.hostname)?u.href:null;}catch(_){return null;}}
/** Route words that may appear in a link shape; every other path segment is reduced to a placeholder. */
const ROUTE_VOCAB=new Set(['p','reel','reels','tv','stories','highlights','direct','t','inbox','new','requests','explore','tags','locations','people','search','keyword','accounts','activity','edit','login','onetap','emailsignup','signup','password','change','reset','privacy_and_security','settings','notifications','tagged','saved','followers','following','liked_by','comments','c','audio','about','legal','privacy','terms','web','lite','create','style','details','challenge','your_activity','interactions','u','_u','profile','two_factor','checkpoint','story','select']);
const VARIANT_VALUES=new Set(['following','home','past_posts','favorites']);
/** Reduces a link to its shape (DEBUG outline): route words kept, handles, codes, ids and query values replaced. Never returns user content. */
function hrefShape(href){
 if(typeof href!=='string')return null;const raw=href.trim();if(!raw)return null;
 if(raw[0]==='#')return '#';
 const scheme=raw.match(/^([a-z][a-z0-9+.-]*):/i);
 if(scheme){const s=scheme[1].toLowerCase();if(s==='javascript')return '<script>';if(s!=='http'&&s!=='https')return '<scheme>';}
 let u;try{u=new URL(raw,'https://www.instagram.com/');}catch(_){return '<external>';}
 if(!official(u.href))return '<external>';
 const parts=u.pathname.split('/').filter(Boolean),out=[];
 parts.forEach((seg,i)=>{const s=seg.toLowerCase(),prev=i?parts[i-1].toLowerCase():'';
  out.push(i===0?(ROUTE_VOCAB.has(s)?s:'<user>'):prev==='p'||prev==='reel'||prev==='tv'?'<code>':prev==='stories'&&s!=='highlights'&&s!=='create'?'<user>':prev==='tags'?'<tag>':/^\d+$/.test(s)?'<id>':ROUTE_VOCAB.has(s)?s:'<x>');});
 const query=[];u.searchParams.forEach((v,k)=>query.push(k+'='+(k==='variant'&&VARIANT_VALUES.has(v)?v:'<v>')));
 return '/'+(out.length?out.join('/')+'/':'')+(query.length?'?'+query.join('&'):'');
}
const SAFE_LABELS=new Set(['Back','Home','Search','Explore','Reels','Messenger','Messages','Direct','Notifications','Activity Feed','New post','Create','Instagram','Close','Loading','Options','More','More options','Settings','Like','Unlike','Comment','Share','Share Post','Save','Remove','Down chevron icon','Chevron','Following','For you','Favorites','Stories','Carousel','Next','Previous','Go back','Play','Pause','Audio','Tags','Verified','Sponsored','Add to story','Add to your story','Add post to your story','Your story','Copy link','Share to...','Send','Cancel','Share to','WhatsApp','Facebook','X','Threads','Email','Embed','Download','Report','Not interested','Unfollow','Go to post','About this account']);
/** An aria-label if it is a known fixed UI label, else `<other>` (labels often carry usernames); null when absent. */
function safeLabel(label){if(label==null||label==='')return null;return SAFE_LABELS.has(label)?label:'<other>';}
const OUTLINE_SKIP=new Set(['script','style','link','meta','noscript','template']);
const OUTLINE_UI=new Set(['Following','For you','Favorites','Add to story','Add to your story','Add post to your story','Your story','Copy link','Share to...','Share','Send','Cancel','Close','Post','Reels','Share to','Messenger','WhatsApp','Facebook','X','Threads','Email','Embed','Download','Save','Report','Not interested','Unfollow','Go to post','About this account']);
const OUTLINE_DATA=['data-native-','data-following-','data-instagram-'];
/** Structure-only outline of a DOM tree (DEBUG diagnostics): tags, roles, allowlisted labels, our own data-* names,
    positions, rects and link shapes. Reads no other attribute and outputs no text. `env.indexes` (a Map) receives node -> index. */
function outlineTree(body,env){
 const {styleOf,rectOf,maxNodes=400,maxDepth=12,indexes}=env,nodes=[];let truncated=false;
 const kinds=new Map();
 function kindOf(node){if(kinds.has(node))return kinds.get(node);const tag=String(node.tagName||'').toLowerCase();let k=tag==='img'?1:tag==='video'?2:tag==='article'?4:0;
  for(const c of Array.from(node.children||[]))k|=kindOf(c);kinds.set(node,k);return k;}
 function visit(node,depth){
  const tag=String(node.tagName||'').toLowerCase();if(OUTLINE_SKIP.has(tag))return;
  if(nodes.length>=maxNodes){truncated=true;return;}
  const children=Array.from(node.children||[]),css=styleOf(node)||{},e={i:nodes.length,d:depth,tag};
  const role=node.getAttribute('role');if(role)e.role=String(role).slice(0,24);
  const aria=safeLabel(node.getAttribute('aria-label'));if(aria!==null)e.aria=aria;
  const data=Array.from(node.getAttributeNames?node.getAttributeNames():[]).filter(n=>OUTLINE_DATA.some(p=>n.startsWith(p)));if(data.length)e.data=data;
  const hidden=node.getAttribute('data-native-hidden');if(hidden)e.hidden=hidden;
  e.pos=css.position;if(css.position==='fixed'||css.position==='sticky'){e.top=css.top;e.z=css.zIndex;}
  if(css.display==='none'||css.visibility==='hidden'||css.opacity==='0')e.vis=0;
  if(css.opacity!==undefined&&css.opacity!=='1')e.opacity=css.opacity;
  const r=rectOf(node)||{};e.rect=[r.x,r.y,r.width,r.height].map(v=>Math.round(Number(v)||0));
  const k=kindOf(node),has=(k&1?'i':'')+(k&2?'v':'')+(k&4?'a':'');if(has)e.has=has;
  e.n=children.length;
  if(tag==='a')e.href=hrefShape(node.getAttribute('href'));
  if(!children.length){const t=node.textContent;if(typeof t==='string'&&t.length<=40){const s=t.trim();if(s.length<=24&&OUTLINE_UI.has(s))e.ui=s;}}
  if(indexes)indexes.set(node,e.i);
  nodes.push(e);
  if(tag==='svg'||depth>=maxDepth)return;
  for(const c of children){if(truncated)return;visit(c,depth+1);}
 }
 if(body)visit(body,0);
 return {nodes,truncated};
}
/** Marked elements of the outline (null when absent). `indexOf(node)` gives the outline index or -1. */
function outlineMarks(doc,indexOf,env){
 const sel={topBar:'[data-native-hidden="header"]',topBarShown:'[data-native-top-bar]',bottomNav:'[data-native-hidden="tabbar"]',headerSpacer:'[data-native-header-spacer]',storiesSlot:'[data-instagram-stories-slot]',followingBar:'[data-native-hidden="following-bar"]',storiesRow:'[data-native-stories-row]'},marks={};
 for(const k of Object.keys(sel)){const node=doc.querySelector(sel[k]);if(!node){marks[k]=null;continue;}
  const css=env.styleOf(node)||{},r=env.rectOf(node)||{};
  marks[k]={i:indexOf(node),tag:String(node.tagName||'').toLowerCase(),pos:css.position,rect:[r.x,r.y,r.width,r.height].map(v=>Math.round(Number(v)||0))};}
 return marks;
}
/** Extra DEBUG outline sections: `main` (outline rooted at <main>) and `bars` (nav/header/navigation and fixed/sticky elements, small subtrees).
    `bodyTree`/`bodyIndexes` come from the body outline made with the same env. Same sanitizer, so no text, no raw URLs. */
function outlineSections(doc,env,bodyTree,bodyIndexes){
 const mainNode=doc.querySelector('main'),mainIndexes=new Map();
 const mainTree=mainNode?outlineTree(mainNode,{...env,indexes:mainIndexes,maxNodes:400,maxDepth:12}):null;
 const picked=new Map(),add=(node,kind)=>{if(picked.size<12&&!picked.has(node))picked.set(node,kind);};
 for(const node of doc.querySelectorAll('nav,header,[role="navigation"]')){
  if(node.closest&&node.closest('article'))continue;
  add(node,String(node.tagName||'').toLowerCase()==='header'?'header':'nav');
 }
 const fromOutline=(tree,indexes)=>{if(!tree||!indexes)return;
  for(const [node,i] of indexes){const e=tree.nodes[i];if(e&&(e.pos==='fixed'||e.pos==='sticky'))add(node,e.pos);}};
 fromOutline(bodyTree,bodyIndexes);fromOutline(mainTree,mainIndexes);
 const bars=[];
 for(const [node,kind] of picked){
  const css=env.styleOf(node)||{},r=env.rectOf(node)||{},hidden=node.getAttribute('data-native-hidden');
  bars.push({kind,rect:[r.x,r.y,r.width,r.height].map(v=>Math.round(Number(v)||0)),pos:css.position,hidden:hidden||null,
   nodes:outlineTree(node,{...env,indexes:undefined,maxNodes:60,maxDepth:6}).nodes});
 }
 // The Search field box (marked by tabScanSearch): a deeper subtree so every label, input, overlay and button in it is visible.
 const fieldNode=doc.querySelector('[data-native-search-field]');
 let searchField=null;
 if(fieldNode){const r=env.rectOf(fieldNode)||{};
  searchField={rect:[r.x,r.y,r.width,r.height].map(v=>Math.round(Number(v)||0)),nodes:outlineTree(fieldNode,{...env,indexes:undefined,maxNodes:80,maxDepth:6}).nodes};}
 // The topmost dialog (DEBUG `dialog-open` capture): share sheet, story composer, menus. Structure only, same sanitizer.
 let dialog=null;
 const dialogs=Array.from(doc.querySelectorAll('[role="dialog"]')),dialogNode=dialogs.length?dialogs[dialogs.length-1]:null;
 if(dialogNode){const r=env.rectOf(dialogNode)||{};dialog={count:dialogs.length,rect:[r.x,r.y,r.width,r.height].map(v=>Math.round(Number(v)||0)),nodes:outlineTree(dialogNode,{...env,indexes:undefined,maxNodes:200,maxDepth:14}).nodes};}
 return {main:mainTree,bars,searchField,dialog};
}
/** Numbers of a colour value (DEBUG outline palette): "0, 0, 0", "rgb(12, 16, 20)", "#0c1014" -> [r,g,b(,a)]; null otherwise.
    Numbers only, so a capture can confirm the dark palette without carrying any page text. */
function paletteNumbers(value){
 const s=String(value==null?'':value).trim();if(!s)return null;
 const hex=s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
 if(hex){const h=hex[1].length===3?hex[1].split('').map(c=>c+c).join(''):hex[1];return [0,2,4].map(i=>parseInt(h.slice(i,i+2),16));}
 const n=s.match(/-?\d+(?:\.\d+)?/g);return n&&n.length>=3&&n.length<=4?n.map(Number):null;
}
/** Computed Instagram palette variables and the body background, as numbers (DEBUG outline). */
function pagePalette(css){
 const v=k=>paletteNumbers(css&&typeof css.getPropertyValue==='function'?css.getPropertyValue(k):null);
 return {primary:v('--ig-primary-background'),secondary:v('--ig-secondary-background'),elevated:v('--ig-elevated-background'),body:paletteNumbers(css&&css.backgroundColor)};
}
if(typeof module!=='undefined'&&module.exports){module.exports={classify,decide,readiness,official,opaqueRGB,surfaceRGB,avatarURL,shapePath,hrefShape,safeLabel,outlineTree,outlineMarks,outlineSections,paletteNumbers,pagePalette};return;}
if(window.top!==window||!official(location.href))return;

const boot=window.__instagramBoot||{};const role=boot.role==='tray'?'tray':'page';
const started=typeof performance!=='undefined'&&performance.now?performance.now():Date.now();
function now(){return typeof performance!=='undefined'&&performance.now?performance.now():Date.now();}
function post(type,payload){try{window.webkit.messageHandlers.instagram.postMessage(Object.assign({},payload||{},{type}));}catch(_){}}
const listeners={policy:[],refresh:[]};let policy=boot.policy||null;
let layout={headerHeight:boot.headerHeight||0,storiesHeight:boot.storiesHeight||0,hideChrome:!!boot.hideChrome,refreshing:!!boot.refreshing};
// Refresh: native sets `refreshing` while a reload is held behind a snapshot, so the reloading document stays invisible
// (NativeSkin.css). If native never clears it, the document reveals itself after REFRESH_FAILSAFE_MS.
const REFRESH_FAILSAFE_MS=25000;let refreshTimer=null;
function armRefreshFailsafe(){if(refreshTimer!==null||!layout.refreshing)return;refreshTimer=setTimeout(()=>{refreshTimer=null;layout.refreshing=false;applyLayout();},REFRESH_FAILSAFE_MS);}
function setAttr(root,name,value){if(value===null){if(root.getAttribute(name)!==null&&root.removeAttribute)root.removeAttribute(name);}else if(root.getAttribute(name)!==value)root.setAttribute(name,value);}
function applyLayout(){const root=document.documentElement;if(!root)return false;
 root.style.setProperty('--native-header-height',(Number(layout.headerHeight)||0)+'px');
 root.style.setProperty('--native-stories-height',(Number(layout.storiesHeight)||0)+'px');
 if(root.getAttribute('data-native-chrome')!==(layout.hideChrome?'hidden':'web'))root.setAttribute('data-native-chrome',layout.hideChrome?'hidden':'web');
 if(root.getAttribute('data-native-role')!==role)root.setAttribute('data-native-role',role);
 setAttr(root,'data-native-refreshing',layout.refreshing?'':null);
 if(!layout.refreshing&&refreshTimer!==null){clearTimeout(refreshTimer);refreshTimer=null;}
 if(role==='page')setAttr(root,'data-native-stories',boot.storiesSlot===true&&Number(layout.storiesHeight)>0?'tray':null);
 return true;}
window.__instagram=Object.freeze({
 policy(value){let p=value;if(typeof p==='string'){try{p=JSON.parse(p);}catch(_){return;}}if(!p||typeof p!=='object')return;policy=p;for(const f of listeners.policy){try{f(p);}catch(_){}}},
 refresh(){for(const f of listeners.refresh){try{f();}catch(_){}}},
 layout(values){if(values&&typeof values==='object'){for(const k of ['headerHeight','storiesHeight'])if(Number.isFinite(values[k]))layout[k]=Math.max(0,Math.min(400,values[k]));if(typeof values.hideChrome==='boolean')layout.hideChrome=values.hideChrome;if(typeof values.refreshing==='boolean'){layout.refreshing=values.refreshing;armRefreshFailsafe();}}applyLayout();},
 on(name,f){if(listeners[name]&&typeof f==='function')listeners[name].push(f);},
 /** DEBUG diagnostics: sanitized structure of the page (see outlineTree); null in the tray. */
 outline(){if(role!=='page')return null;
  try{const root=document.documentElement,css=getComputedStyle.bind(window),env={styleOf:n=>css(n),rectOf:n=>n.getBoundingClientRect(),indexes:new Map()};
   const tree=outlineTree(document.body,env),sections=outlineSections(document,env,tree,env.indexes),prop=k=>root.style.getPropertyValue(k),q=hrefShape('/'+location.search)||'';
   return {route:{kind:classify(location.pathname).kind,search:q.includes('?')?q.slice(q.indexOf('?')):''},viewport:{w:window.innerWidth,h:window.innerHeight},scroll:{x:Math.round(window.scrollX),y:Math.round(window.scrollY)},documentHeight:Math.round(root.scrollHeight),
    layout:{headerHeight:prop('--native-header-height'),storiesHeight:prop('--native-stories-height'),chrome:root.getAttribute('data-native-chrome'),page:root.getAttribute('data-native-page'),stories:root.getAttribute('data-native-stories'),refreshing:root.getAttribute('data-native-refreshing')!==null},
    palette:document.body?pagePalette(css(document.body)):null,
    marks:outlineMarks(document,n=>env.indexes.has(n)?env.indexes.get(n):-1,env),outline:tree.nodes,truncated:tree.truncated,main:sections.main,bars:sections.bars,searchField:sections.searchField,dialog:sections.dialog};
  }catch(_){return {error:'exception'};}},
 post,
 /** Reports a dropped navigation for the DEBUG `nav-blocked` capture (FeedFilter calls it too). */
 blocked(url,decision){reportBlocked(url,decision);},
 /** Open dialogs: 0 none, 1 open, 2 covering (native polls it while a dialog is open; see dialogState below). */
 dialogState(){try{return role==='page'?dialogState():0;}catch(_){return 0;}},
 /** Native header button tapped: clicks the web control it stands for (reportHeaderActions). */
 headerAction(id){try{return role==='page'&&clickHeaderAction(id);}catch(_){return false;}},
 /** DEBUG page timing (numbers only): navigation milestones and our readiness, ms since this document's time origin. */
 timing(){try{const nav=typeof performance!=='undefined'&&performance.getEntriesByType?performance.getEntriesByType('navigation')[0]:null;
  const paint=typeof performance!=='undefined'&&performance.getEntriesByType?performance.getEntriesByType('paint').find(e=>e.name==='first-contentful-paint'):null;
  const r=v=>typeof v==='number'&&isFinite(v)?Math.round(v):null;
  return {origin:r(typeof performance!=='undefined'?performance.timeOrigin:null),responseStart:r(nav&&nav.responseStart),responseEnd:r(nav&&nav.responseEnd),domInteractive:r(nav&&nav.domInteractive),domContentLoaded:r(nav&&nav.domContentLoadedEventEnd),load:r(nav&&nav.loadEventEnd),fcp:r(paint&&paint.startTime),firstTrue:readyTiming.firstTrue,ready:readyTiming.ready,fallback:readyTiming.fallback,scanMs:Math.round(readyTiming.scanMs),scans:readyTiming.scans,kind:readyKind||null};}catch(_){return null;}},
 /** Native back on an open in-place panel (scanPanel): clicks Instagram's own back control. */
 closePanel(){try{return role==='page'&&closePanel();}catch(_){return false;}},
 get currentPolicy(){return policy;}
});
applyLayout();armRefreshFailsafe();

// Routes: report every document and history change; hand page changes to native.
let lastRoute='',webTitle='';
function postRoute(){if(reverting)return;const title=(webTitle||String(document.title||'').replace(/(^|\s*[•|]\s*)Instagram.*$/,'')).trim().slice(0,80);
 const key=location.pathname+'\n'+location.search+'\n'+title;if(key===lastRoute)return;lastRoute=key;post('route',{path:location.pathname,search:location.search,title});}
// DEBUG `nav-blocked` capture trigger only (native ignores it in release): a navigation was dropped on a Home or post page.
// Sends the link's shape (route words kept; handles, codes, ids and query values replaced) and an enumerated decision, never the URL.
const BLOCK_DECISIONS=new Set(['bridge-block','feed-pushstate','reels-button']);
function reportBlocked(url,decision){
 if(role!=='page'||!BLOCK_DECISIONS.has(decision))return;
 const kind=classify(location.pathname).kind;if(kind!=='home'&&kind!=='post')return;
 let shape='<none>';try{if(url)shape=hrefShape(new URL(String(url),location.href).href)||'<none>';}catch(_){}
 post('navBlocked',{shape,decision});
}
// The same page posted again within NAV_REPEAT_MS is cancelled without a second `navigate`: Instagram's router can
// repeat its pushState (for example after the restore popstate below), which would otherwise push the page twice.
const NAV_REPEAT_MS=1000;let lastNavURL='',lastNavAt=-Infinity;
function intercept(url){const decision=decide(location.href,url,role);
 if(decision==='native'){try{const target=new URL(url,location.href).href,t=now();
  if(target!==lastNavURL||t-lastNavAt>=NAV_REPEAT_MS){lastNavURL=target;lastNavAt=t;post('navigate',{url:target});}}catch(_){}return true;}
 if(decision==='block')reportBlocked(url,'bridge-block');
 return decision==='block';}
// Dialogs and menus (share sheet, a post's "…" menu). A link in one that leads to a native push leaves it open under the
// pushed page, so it is closed after `navigate`: its Close control (an aria-label "Close" or a control reading Close /
// Cancel), else an Escape key event. The outermost dialog is closed (a menu can sit inside a dialog).
const DIALOG_SEL='[role="dialog"],[role="menu"],[aria-modal="true"]';
function outerDialog(node){let dialog=node&&node.closest?node.closest(DIALOG_SEL):null;
 for(let depth=0;dialog&&depth<6;depth++){const up=dialog.parentElement&&dialog.parentElement.closest?dialog.parentElement.closest(DIALOG_SEL):null;if(!up)break;dialog=up;}
 return dialog;}
function dialogCloseControl(dialog){
 const icon=dialog.querySelector('svg[aria-label="Close"],button[aria-label="Close"],[role="button"][aria-label="Close"]');
 const control=icon&&icon.closest?icon.closest('button,[role="button"]'):null;if(control)return control;
 return Array.from(dialog.querySelectorAll('button,[role="button"]')).find(b=>/^(close|cancel)$/i.test(tabText(b)))||null;}
function closeDialog(dialog){
 if(!dialog||dialog.isConnected===false)return 'gone';
 const control=dialogCloseControl(dialog);
 if(control&&typeof control.click==='function'){control.click();return 'clicked';}
 let event;const init={key:'Escape',code:'Escape',keyCode:27,which:27,bubbles:true,cancelable:true};
 try{event=new KeyboardEvent('keydown',init);}catch(_){try{event=new Event('keydown',{bubbles:true,cancelable:true});Object.assign(event,{key:'Escape',code:'Escape'});}catch(_){return 'none';}}
 try{dialog.dispatchEvent(event);}catch(_){}return 'escape';}
function closeDialogSoon(dialog){if(dialog)setTimeout(()=>{try{closeDialog(dialog);}catch(_){}},0);}
// Instagram's router can render the next page in place around a history change that is cancelled here, or open it as an
// overlay dialog. The route content (main, its first child other than our own inserted nodes, header and first article;
// on Home only main and its first child, because the feed's header and first article change as it scrolls) and the set
// of open dialogs are compared with the state at the user's last touch (or at the cancel); if the content changed or a
// new dialog opened, a popstate for the unchanged location makes Instagram's router render this page again.
const OWN_NODES='[data-instagram-stories-slot],[data-instagram-caught-up]';
let touchSignature=null,touchAt=-1e9,touchDialog=null;
function firstContentChild(main){let child=main.firstElementChild;for(let i=0;child&&i<8&&child.matches&&child.matches(OWN_NODES);i++)child=child.nextElementSibling;return child||null;}
function routeSignature(){
 const main=document.querySelector('main')||document.querySelector('[role="main"]');
 const dialogs=Array.from(document.querySelectorAll('[role="dialog"],[aria-modal="true"]'));
 if(!main)return {nodes:[null],dialogs};
 const home=classify(location.pathname).kind==='home';
 return {nodes:home?[main,firstContentChild(main)]:[main,firstContentChild(main),main.querySelector('header'),main.querySelector('article')],dialogs};}
function sameSignature(a,b){return a.nodes.length===b.nodes.length&&a.nodes.every((node,i)=>node===b.nodes[i])&&b.dialogs.every(d=>a.dialogs.includes(d));}
function restoreAfterCancel(){
 const recent=now()-touchAt<2000,baseline=touchSignature&&recent?touchSignature:routeSignature();const state=history.state;
 const frame=f=>typeof requestAnimationFrame==='function'?requestAnimationFrame(f):setTimeout(f,16);
 frame(()=>frame(()=>{if(sameSignature(baseline,routeSignature()))return;let event;
  try{event=new PopStateEvent('popstate',{state});}catch(_){try{event=new Event('popstate');}catch(_){return;}}
  try{window.dispatchEvent(event);}catch(_){}}));}
// A script push (pushState) that native performs is not cancelled on pages: Instagram's router has already moved its own
// state to the target when it calls pushState, and it ignores a popstate for a location it never left (seen on the
// simulator, 2026-12-15: the Home root rendered the comments page in place 150 ms after the cancel and the restore
// popstate changed nothing). So the entry is pushed for real and taken back at once with history.back(): the router
// gets a genuine back traversal to its own previous entry and renders this page again. Route reports, the web title and
// chrome scans are held while the entry is being taken back (`reverting`), so native never sees the target route.
// replaceState (no entry to go back to), the tray, and pages without history.back keep the cancel + restore path.
// At most REVERT_LIMIT take-backs in 2 s (a router that pushes again after every back would otherwise loop); past it the
// push is cancelled as before.
const REVERT_TIMEOUT_MS=3000,REVERT_LIMIT=3,nativeHistory={pushState:history.pushState,replaceState:history.replaceState};
let reverting=null,revertTimes=[];
function endRevert(){if(!reverting)return;clearTimeout(reverting.timer);reverting=null;afterRouteChange();onMutation();}
function revertPush(args){
 const t=now();revertTimes=revertTimes.filter(x=>t-x<2000);
 if(role!=='page'||typeof history.back!=='function'||revertTimes.length>=REVERT_LIMIT)return false;
 revertTimes.push(t);
 try{
  // A second push before the first was taken back replaces the pending entry, so one back still returns here.
  if(reverting){nativeHistory.replaceState.apply(history,args);return true;}
  const origin=location.href;nativeHistory.pushState.apply(history,args);
  if(location.href===origin)return true;
  reverting={origin,timer:setTimeout(endRevert,REVERT_TIMEOUT_MS)};
 }catch(_){return false;}
 setTimeout(()=>{if(reverting&&location.href!==reverting.origin){try{history.back();}catch(_){endRevert();}}else endRevert();},0);
 return true;}
for(const name of ['pushState','replaceState']){const original=history[name];history[name]=function(...args){
 if(args[2]!=null&&intercept(args[2])){
  const native=decide(location.href,args[2],role)==='native';
  // A native push started from a control in a dialog (a menu button that routes in script): close that dialog too.
  if(touchDialog&&now()-touchAt<2000&&native){closeDialogSoon(touchDialog);touchDialog=null;}
  if(name==='pushState'&&native&&revertPush(args))return;
  restoreAfterCancel();return;}
 const result=original.apply(this,args);afterRouteChange();return result;};}
window.addEventListener('popstate',()=>{if(reverting){if(location.href===reverting.origin)endRevert();return;}afterRouteChange();});
// A new touch is a new intent: the same page tapped again (after a back swipe, say) is never taken for Instagram's repeated
// push. Duplicate taps are dropped natively (Router: same page on top, or a push in flight).
for(const type of ['pointerdown','touchstart'])window.addEventListener(type,event=>{touchSignature=routeSignature();touchAt=now();touchDialog=outerDialog(event&&event.target);lastNavURL='';},{capture:true,passive:true});
// Links are decided in the window's capturing phase, before any Instagram handler (React listens on its root) can route.
window.addEventListener('click',event=>{
 if(event.defaultPrevented||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
 const link=event.target&&event.target.closest?event.target.closest('a[href]'):null;if(!link)return;
 const href=link.getAttribute('href');if(!href||href.startsWith('#')||/^javascript:/i.test(href))return;
 // An SVG <a> has an SVGAnimatedString `href`, not a string: resolve the attribute instead.
 const url=typeof link.href==='string'&&link.href?link.href:href;
 if(intercept(url)){event.preventDefault();event.stopImmediatePropagation();
  if(decide(location.href,url,role)==='native'){closeDialogSoon(outerDialog(link));touchDialog=null;}}
},true);
// A new page's title comes from its own header: the previous page's heading is forgotten when the path changes in page.
let titlePath=location.pathname;
function afterRouteChange(){if(location.pathname!==titlePath){titlePath=location.pathname;webTitle='';}barFails=0;postRoute();if(role==='tray')updateViewer();}

// Readiness: per-kind probes held for a few frames; a fallback reveals settled pages.
// readyTiming (ms on the page clock): when the probe last turned true, when `ready` was sent, and whether only the
// fallback timer made it true. Read by native's DEBUG page timing through __instagram.timing(); numbers only.
const readyTiming={firstTrue:null,ready:null,fallback:false,scanMs:0,scans:0};
let readySent=false,readyKind='',readyFrames=0,searchControl=null,searchKey='',searchFrames=0,frameQueued=false;
function visible(node){if(!node||!node.getBoundingClientRect)return false;const r=node.getBoundingClientRect();if(!(r.width>0&&r.height>0))return false;if(typeof getComputedStyle!=='function')return true;const css=getComputedStyle(node);return css.display!=='none'&&css.visibility!=='hidden'&&css.opacity!=='0';}
function probeSearch(complete){
 const control=document.querySelector('input[placeholder*="Search" i],input[aria-label*="Search" i],input[type="search"],[role="combobox"]');
 // Interactive is enough (seen 2026-12-16: `complete` came 0.7 s after the field was on screen).
 const ok=complete&&visible(control);const r=ok?control.getBoundingClientRect():null;
 const key=ok?[r.top,r.left,r.width,r.height].map(Math.round).join(','):'';
 searchFrames=ok&&control===searchControl&&key===searchKey?searchFrames+1:0;searchControl=control;searchKey=key;
 return searchFrames>=SEARCH_STABLE_FRAMES;
}
/** Inbox rows on screen: thread links, or full-width role=button rows 40-120 px tall holding a picture, in the first viewport. */
function inboxRowCount(){
 const width=window.innerWidth||0,height=window.innerHeight||0;let count=0;
 for(const row of document.querySelectorAll('a[href*="/direct/t/"],[role="button"]')){
  if(count>=1)break;
  if(row.tagName.toLowerCase()!=='a'&&!row.querySelector('img'))continue;
  const r=row.getBoundingClientRect();
  if(r.width>=width*0.7&&r.height>=40&&r.height<=120&&r.top>=0&&r.top<height)count++;
 }
 return count;
}
/** The page's main region: `main`, else `[role="main"]` (inbox, thread and settings pages may have no <main>). */
function mainRegion(){return document.querySelector('main')||document.querySelector('[role="main"]');}
/** Whether a node overlaps the document's first viewport (a load-more spinner further down does not hold readiness). */
function inFirstViewport(node){const r=node.getBoundingClientRect();const y=Number(window.scrollY)||0,h=window.innerHeight||0;
 const top=r.top+y;return top<h&&top+(r.height||0)>0;}
function probe(kind){
 const main=mainRegion();const complete=document.readyState==='complete';
 const loading=!!main&&[...main.querySelectorAll('[role="progressbar"],[data-visualcompletion="loading-state"],svg[aria-label^="Loading"]')].some(n=>visible(n)&&inFirstViewport(n));
 const mainMedia=!!main&&!!main.querySelector('img,video');
 return {complete,elapsed:now()-started,loading,mainMedia,
  loginForm:loginFields(kind)||loggedOutLanding(kind),
  approvedPosts:kind==='home'?homeFeedShown():0,
  caughtUp:!!document.querySelector('[data-instagram-caught-up]'),
  articles:main?main.querySelectorAll('article').length:0,
  profileHeader:!!document.querySelector('main header img,main header h1,main header h2'),
  mainContent:!!main&&(mainMedia||(main.textContent||'').trim().length>0),
  searchStable:kind==='search'?probeSearch(document.readyState!=='loading'):false,
  inboxRows:kind==='inbox'?inboxRowCount():0,
  threadComposer:kind==='thread'&&[...document.querySelectorAll('[role="textbox"],textarea')].some(visible),
  pageLoading:kind==='thread'&&[...document.querySelectorAll('[role="progressbar"],[data-visualcompletion="loading-state"],svg[aria-label^="Loading"]')].some(n=>visible(n)&&inFirstViewport(n))};
}
// Login content. Password fields and login links inside dialogs and menus never count (Instagram's "Add account" and
// "Switch accounts" dialogs on a signed-in page hold both), and outside a login route a signal counts only while the
// page shows no signed-in chrome (an inbox link or the signed-in avatar in the web tab bar).
function outsideDialog(node){return !(node&&node.closest&&node.closest(DIALOG_SEL));}
function anyOutsideDialog(selector){return Array.from(document.querySelectorAll(selector)).some(outsideDialog);}
function signedInChrome(){
 if(lastAvatar)return true;
 return !!document.querySelector('a[href="/direct/inbox/"],a[href^="/direct/inbox/?"],a[href="https://www.instagram.com/direct/inbox/"]');
}
function loginSignal(kind,found){return found&&(kind==='login'||!signedInChrome());}
function loginFields(kind){return loginSignal(kind,anyOutsideDialog('input[type="password"],input[name="username"]'));}
// Instagram's logged-out landing: placeholder /u/ tab links, a "Log in" button, or a login link without posts.
function loggedOutLanding(kind){
 if(document.querySelector('a[href="/u/profile/"],a[href="/u/direct/"]'))return true;
 if(anyOutsideDialog('a[href^="/accounts/login"],a[href^="https://www.instagram.com/accounts/login"]')&&!document.querySelector('article')&&loginSignal(kind,true))return true;
 return loginSignal(kind,[...document.querySelectorAll('button,[role="button"]')].some(b=>/^log in$/i.test((b.textContent||'').trim())&&outsideDialog(b)));
}
function checkReady(){
 frameQueued=false;if(readySent||role!=='page')return;
 const kind=classify(location.pathname).kind;
 const state=probe(kind);
 const ok=readiness(kind,state);
 if(ok){readyFrames++;if(readyTiming.firstTrue===null){readyTiming.firstTrue=Math.round(now());readyTiming.fallback=!readiness(kind,{...state,elapsed:0});}}else{readyFrames=0;readyTiming.firstTrue=null;}
 // Login content reports kind "login" whatever the route, so native hides page chrome over it.
 if(readyFrames>=READY_STABLE_FRAMES||(kind==='search'&&readyFrames>0)){readySent=true;readyKind=state.loginForm&&kind!=='settings'?'login':kind;
  // The theme goes first so native colours its surfaces before revealing; sampleTheme re-samples later too.
  readyTiming.ready=Math.round(now());sampleTheme();post('ready',{kind:readyKind});return;}
 if(now()-started<GIVE_UP_MS)queueFrame();
}
function queueFrame(){if(frameQueued)return;frameQueued=true;nextFrame(checkReady);}
/** The next animation frame, or 50 ms later while the document is hidden: a page pre-loaded out of sight (a tab root
    loading before its first visit) gets no animation frames, so its readiness and chrome scans would otherwise wait until
    it is shown (2026-12-16: Search revealed 2 s after its tab was opened although its content had loaded long before). */
function nextFrame(f){
 if(typeof requestAnimationFrame!=='function'||typeof document!=='undefined'&&document.visibilityState==='hidden')return setTimeout(f,typeof requestAnimationFrame==='function'?50:16);
 return requestAnimationFrame(f);}

// Theme: mirror the page surface to native surfaces. Sampled (elementsFromPoint plus computed styles) only at readiness
// and on the first DOM change after a route change, each followed by delayed re-samples (stylesheets can restyle the
// page after first paint without DOM mutations); never on ordinary DOM changes, so scrolling content cannot become the
// theme. Content nodes (inside main or [role=main], posts, approved feed cards) are not page surfaces and are skipped,
// except on login content, whose grey surface layer may sit anywhere (DOM-NOTES Theme).
const THEME_RESAMPLE_MS=[300,1000,2500];
let lastTheme='',themeRoute='';
function routeKey(){return location.pathname+location.search;}
function contentNode(node){
 if(!node||!node.closest)return false;
 if(node.closest('article,[data-following-approved]'))return true;
 const parent=node.parentElement;return !!(parent&&parent.closest&&parent.closest('main,[role="main"]'));}
function postTheme(){if(typeof getComputedStyle!=='function')return;themeRoute=routeKey();
 // The visible full-width surface at the top of the viewport (it meets the native status bar), then body/html.
 // elementsFromPoint returns the whole stack, including fixed background layers that are not ancestors.
 const width=window.innerWidth||0,login=readyKind==='login'||classify(location.pathname).kind==='login';
 const surface=node=>login||!contentNode(node);
 const stack=typeof document.elementsFromPoint==='function'?document.elementsFromPoint(width/2,2):[];
 const nodes=stack.filter(node=>{const r=node.getBoundingClientRect?node.getBoundingClientRect():null;return r&&r.width>=width*0.9&&surface(node);}).slice(0,16);
 const covers=node=>{const r=node.getBoundingClientRect?node.getBoundingClientRect():null;return !!r&&r.width>=width*0.9&&r.top<=2&&r.bottom>2&&surface(node);};
 const rgb=surfaceRGB([...nodes,document.body,document.documentElement],node=>getComputedStyle(node),covers);
 if(rgb){const key=rgb.join(',');if(key!==lastTheme){lastTheme=key;post('theme',{backgroundRGB:rgb});}}}
/** Samples now and after each THEME_RESAMPLE_MS delay. */
function sampleTheme(){postTheme();for(const delay of THEME_RESAMPLE_MS)setTimeout(postTheme,delay);}
function requestTheme(){if(readySent&&routeKey()!==themeRoute)sampleTheme();}

// Web chrome: mark Instagram's tab bar, top bar and app banners so NativeSkin.css hides them.
function pathOf(a){try{const u=new URL(a.getAttribute('href'),location.href);return official(u.href)?u.pathname:null;}catch(_){return null;}}
/** Whether a node sits inside a dialog (share sheet, story composer, menu): the page's own chrome never lives there, so a dialog's
    full-width header (Back / title) or link must not be taken for the top bar or tab bar and hidden. */
function inDialog(node){return !!(node&&node.closest&&node.closest('[role="dialog"],[aria-modal="true"]'));}
/** Whether a subtree holds a rendered text entry (a comment or message composer): an input (not hidden, file, checkbox
    or radio), textarea, contenteditable, form or textbox with a non-zero rect that is displayed. Hidden or zero-size
    fields (Instagram keeps display:none forms in some bars) do not count. */
const COMPOSER_SEL='input,textarea,[contenteditable],form,[role="textbox"]';
function holdsComposer(node){
 if(!node||typeof node.querySelectorAll!=='function')return false;
 for(const el of node.querySelectorAll(COMPOSER_SEL)){
  const type=String(el.getAttribute('type')||'').toLowerCase();
  if(String(el.tagName).toLowerCase()==='input'&&(type==='hidden'||type==='file'||type==='checkbox'||type==='radio'))continue;
  if(el.getAttribute('contenteditable')==='false')continue;
  if(visible(el))return true;
 }
 return false;
}
/** Layout-free check for a marked (display:none) tab bar: a textarea, editable or textbox that Instagram itself does not
    hide (no display:none / visibility:hidden up to the bar). Plain inputs are left out here, so the zero-size hidden
    inputs some bars carry cannot unmark the bar on one scan and let the climb mark it again on the next. */
function markedHoldsComposer(bar){
 if(typeof bar.querySelectorAll!=='function'||typeof getComputedStyle!=='function')return false;
 for(const el of bar.querySelectorAll('textarea,[contenteditable="true"],[contenteditable=""],[role="textbox"]')){
  let shown=true;for(let node=el;node&&node!==bar;node=node.parentElement){const css=getComputedStyle(node);if(css.display==='none'||css.visibility==='hidden'){shown=false;break;}}
  if(shown)return true;}
 return false;
}
function findTabBar(){
 const marked=document.querySelector('[data-native-hidden="tabbar"]');
 // A composer rendered into the marked wrapper later: unmark it and climb again (the climb then stops below it).
 if(marked){if(!markedHoldsComposer(marked))return marked;marked.removeAttribute('data-native-hidden');}
 const height=window.innerHeight||0;
 for(const seed of document.querySelectorAll('a[href="/explore/"],a[href="https://www.instagram.com/explore/"]')){
  if(inDialog(seed))continue;
  // The outermost bar-sized wrapper, so the bar's own border and background go too. The climb stops at a wrapper that
  // also holds a composer ("Add a comment…" sharing a fixed bottom wrapper with the nav): only the nav subtree is marked.
  let best=null,node=seed.parentElement;
  for(let depth=0;node&&depth<8&&node!==document.body;depth++,node=node.parentElement){
   if(node.querySelector('main,article')||holdsComposer(node))break;
   const r=node.getBoundingClientRect();
   if(!(r.height>0&&r.height<130&&r.top>height*0.6))continue;
   if([...node.querySelectorAll('a[href]')].map(pathOf).includes('/'))best=node;
  }
  if(best)return best;
 }
 return null;
}
const TOP_BAR_MARKED='[data-native-hidden="header"],[data-native-top-bar]';
function findTopBar(kind){
 const marked=document.querySelector(TOP_BAR_MARKED);if(marked)return marked;
 const width=window.innerWidth||0;
 // A thread's header holds the contact's story ring link: on threads a story link does not stop the climb.
 const stop='main,article,input,textarea,[role="combobox"]'+(kind==='thread'?'':',a[href^="/stories/"]');
 for(const seed of document.querySelectorAll('svg[aria-label="Instagram"],svg[aria-label="Back"],[aria-label="Back"]')){
  if(inDialog(seed))continue;
  let best=null,node=seed.parentElement;
  for(let depth=0;node&&depth<8&&node!==document.body;depth++,node=node.parentElement){
   if(node.querySelector(stop))break;
   const r=node.getBoundingClientRect();
   if(r.top<=2&&r.width>=width*0.9&&r.height>=30&&r.height<=90)best=node;
  }
  if(best)return best;
 }
 return null;
}
/* Top bar actions (A2). A pushed page's native header has only a back chevron and a title, so a web top bar that also
   holds actions (New message "Chat"/"Next", a thread's call and info buttons, another profile's "…" menu, a settings
   "Done") is not hidden whole. Plans:
   - hide:    no action besides back and title, or a bar whose actions native replaces (the Home wordmark header, the
              inbox header, the own-profile bar without a back control) -> data-native-hidden="header" (as before);
   - partial: data-native-top-bar="partial" on the bar; every branch that holds no action (back control, title, avatar)
              gets data-native-top-bar-hidden; each action gets data-native-top-bar-action. The bar stays in place
              (its spacer is kept) as a transparent strip, the hidden branches keep their layout so the actions stay
              where Instagram put them (the right-hand side);
   - kept:    data-native-top-bar="kept", the whole bar stays visible: its structure is ambiguous (no back control
              found among its controls, or more than TOP_BAR_MAX_ACTIONS actions).
   NativeSkin.css styles the partial plan from these attributes (transparent bar that ignores taps, hidden branches
   keep their layout, actions take taps); this script sets no inline styles. */
const TOP_BAR_CONTROLS='a[href],button,[role="button"],[role="link"]';
const TOP_BAR_BACK='[aria-label="Back"],[aria-label="Go back"],[aria-label="Close"]';
const TOP_BAR_BACK_LABEL=/^(back|go back|close)$/i;
const TOP_BAR_MAX_ACTIONS=4;
function isBackControl(control){
 return TOP_BAR_BACK_LABEL.test(control.getAttribute('aria-label')||'')||!!control.querySelector(TOP_BAR_BACK);}
function isTitleControl(control){
 if(control.querySelector('h1,h2,[role="heading"]'))return true;
 // A thread's contact link (profile) and story ring link are part of the title block.
 if(String(control.tagName).toLowerCase()!=='a')return false;
 const path=pathOf(control),kind=path?classify(path).kind:'';return kind==='profile'||kind==='stories';}
function topBarPlan(bar,kind){
 if(typeof bar.querySelectorAll!=='function'||kind==='home'||kind==='inbox'||bar.querySelector('svg[aria-label="Instagram"]'))return {mode:'hide'};
 // Rendered by Instagram: no display:none / visibility:hidden between the control and the bar. Rects are not used,
 // because a bar this code already hid (display:none) is re-planned on later scans.
 // Inside a branch we hid ourselves (the skin's visibility:hidden, inherited), only display counts.
 const rendered=control=>{if(typeof getComputedStyle!=='function')return true;
  const ours=!!(control.closest&&control.closest('[data-native-top-bar-hidden]'));
  for(let node=control;node&&node!==bar;node=node.parentElement){
   const css=getComputedStyle(node);if(css.display==='none'||(!ours&&css.visibility==='hidden'))return false;}
  return true;};
 const all=Array.from(bar.querySelectorAll(TOP_BAR_CONTROLS)).filter(rendered);
 const controls=all.filter(c=>!all.some(o=>o!==c&&o.contains(c)));
 const back=controls.filter(isBackControl),actions=controls.filter(c=>!back.includes(c)&&!isTitleControl(c));
 if(!actions.length)return {mode:'hide'};
 // The own-profile bar (settings/options, the username switcher, Threads, New post) has no back control: native's Profile
 // header replaces all of it (its chevron calls the switcher). Seen on the simulator, 2026-12-15: it was planned `kept`
 // and showed under the native header. Another profile's bar has a back control and stays partial (its "…" action).
 if(kind==='profile'&&!back.length&&Array.from(bar.querySelectorAll('svg[aria-label]')).some(svg=>TAB_TOP_BAR_SEED.test(svg.getAttribute('aria-label')||'')))return {mode:'hide'};
 // Controls are outermost, so an action never wraps the back control or the heading (those are back / title controls).
 if(!back.length||actions.length>TOP_BAR_MAX_ACTIONS)return {mode:'kept'};
 const hidden=[];
 (function collect(node){for(const child of Array.from(node.children||[])){
  if(actions.includes(child))continue;
  if(actions.some(a=>child.contains(a)))collect(child);else hidden.push(child);}})(bar);
 return {mode:'partial',hidden,actions};
}
/** Removes partial/kept marks from a bar and its descendants. */
function clearTopBar(bar){
 if(!bar)return;
 if(bar.getAttribute('data-native-top-bar')!==null)bar.removeAttribute('data-native-top-bar');
 setTopBarWrappers(bar,false);
 if(typeof bar.querySelectorAll!=='function')return;
 for(const node of bar.querySelectorAll('[data-native-top-bar-hidden]'))node.removeAttribute('data-native-top-bar-hidden');
 for(const node of bar.querySelectorAll('[data-native-top-bar-action]'))node.removeAttribute('data-native-top-bar-action');
 for(const node of bar.querySelectorAll('[data-native-action]'))node.removeAttribute('data-native-action');
}
/* Header actions (native header buttons). A partial bar whose every action is one native knows (fixed labels only, see
   headerActionKind) is hidden whole, `data-native-top-bar="native"`, and its actions are reported to native as
   `headerActions {actions:[{id,kind,disabled}]}`; native draws them in its header and a tap calls
   __instagram.headerAction(id), which clicks the web control (a display:none control still takes a scripted click).
   Seen 2026-12-15: a thread's bar is an in-flow 61 px block (8 px padding wrapper) holding the contact link and an
   "Conversation information" button; New message's is a 44 px row with a "Next" text button. A bar with any action native
   does not know stays partial (visible actions in a see-through strip), as before. */
const HEADER_ACTION_LABELS=[[/^(conversation information|thread details|details|info|information)$/i,'info'],[/^(audio call|call|voice call|start (an )?audio call)$/i,'audioCall'],[/^(video call|start (a )?video call)$/i,'videoCall'],[/^(options|more|more options)$/i,'more']];
const HEADER_ACTION_TEXT=new Map([['chat','chat'],['next','next'],['done','done'],['save','save']]);
/** The fixed kind of a header action control, or null (never any page text beyond these words). */
function headerActionKind(control){
 const labels=[control.getAttribute('aria-label')||'',...Array.from(control.querySelectorAll('[aria-label]')).map(n=>n.getAttribute('aria-label')||'')];
 for(const label of labels)for(const [pattern,kind] of HEADER_ACTION_LABELS)if(pattern.test(label.trim()))return kind;
 if(control.querySelector('svg,img'))return null;
 return HEADER_ACTION_TEXT.get(String(control.textContent||'').replace(/\s+/g,' ').trim().toLowerCase())||null;
}
let headerActionSeq=0;
function markHeaderAction(control){if(!control.getAttribute('data-native-action'))control.setAttribute('data-native-action','h'+(++headerActionSeq));}
/** The bar's single-child wrappers (≤ 3 levels, never body or a node holding main) are hidden with a native bar, so their
    padding (8 px on threads) goes too. */
function setTopBarWrappers(bar,on){
 let node=bar.parentElement;
 for(let depth=0;node&&depth<3&&node!==document.body&&node!==document.documentElement;depth++,node=node.parentElement){
  if(node.children.length!==1||node.querySelector('main,[role="main"],textarea,[contenteditable="true"]'))break;
  if(on)tabSet(node,'data-native-top-bar-wrapper');else tabUnset(node,'data-native-top-bar-wrapper');
 }
}
/** Applies the bar's plan; re-planned on every scan so a bar whose actions render late switches plan. Returns the plan mode. */
function applyTopBar(bar,kind){
 const plan=topBarPlan(bar,kind);
 if(plan.mode==='hide'){clearTopBar(bar);if(bar.getAttribute('data-native-hidden')!=='header')bar.setAttribute('data-native-hidden','header');return plan.mode;}
 if(bar.getAttribute('data-native-hidden')==='header')bar.removeAttribute('data-native-hidden');
 if(plan.mode==='kept'){clearTopBar(bar);bar.setAttribute('data-native-top-bar','kept');return plan.mode;}
 if(plan.actions.every(action=>headerActionKind(action))){
  // Every action has a native button: the whole bar goes; its controls stay in the DOM for scripted clicks.
  for(const node of bar.querySelectorAll('[data-native-top-bar-hidden]'))node.removeAttribute('data-native-top-bar-hidden');
  for(const node of bar.querySelectorAll('[data-native-top-bar-action]'))node.removeAttribute('data-native-top-bar-action');
  for(const node of bar.querySelectorAll('[data-native-action]'))if(!plan.actions.includes(node))node.removeAttribute('data-native-action');
  for(const action of plan.actions)markHeaderAction(action);
  tabSet(bar,'data-native-top-bar','native');setTopBarWrappers(bar,true);
  return 'native';
 }
 setTopBarWrappers(bar,false);
 for(const node of bar.querySelectorAll('[data-native-action]'))node.removeAttribute('data-native-action');
 if(bar.getAttribute('data-native-top-bar')!=='partial')bar.setAttribute('data-native-top-bar','partial');
 for(const node of bar.querySelectorAll('[data-native-top-bar-hidden]'))if(!plan.hidden.includes(node))node.removeAttribute('data-native-top-bar-hidden');
 for(const node of bar.querySelectorAll('[data-native-top-bar-action]'))if(!plan.actions.includes(node))node.removeAttribute('data-native-top-bar-action');
 for(const node of plan.hidden)tabSet(node,'data-native-top-bar-hidden');
 for(const node of plan.actions)tabSet(node,'data-native-top-bar-action');
 return plan.mode;
}
// App banners. The text test reads every link and button, so a full scan runs at most every BANNER_INTERVAL_MS (one
// trailing scan picks up a skipped change), and controls already read with non-empty text are not read again.
const BANNER_TEXT=/^(open( in)? (the )?app|use the app|get the app|open instagram)$/i,BANNER_INTERVAL_MS=1000;
let bannerAt=-Infinity,bannerTimer=0;const bannerChecked=new WeakSet();
function findBanners(){
 const found=[];
 for(const control of document.querySelectorAll('a,button,[role="button"]')){
  if(bannerChecked.has(control))continue;
  const text=(control.textContent||'').trim();
  if(!BANNER_TEXT.test(text)){if(text)bannerChecked.add(control);continue;}
  let node=control;
  for(let depth=0;node&&depth<6&&node!==document.body;depth++,node=node.parentElement){
   if(node.querySelector('main,article,input[type="password"]'))break;
   const position=typeof getComputedStyle==='function'?getComputedStyle(node).position:'';
   if(position==='fixed'||position==='sticky'){found.push(node);break;}
  }
 }
 return found;
}
function runBanners(){bannerAt=now();for(const banner of findBanners())if(!banner.hasAttribute('data-native-hidden'))banner.setAttribute('data-native-hidden','banner');}
function scanBanners(){
 const t=now();
 if(t>bannerAt&&t-bannerAt<BANNER_INTERVAL_MS){
  if(!bannerTimer){let fired=false;const id=setTimeout(()=>{fired=true;bannerTimer=0;runBanners();},BANNER_INTERVAL_MS-(t-bannerAt)+1);if(!fired)bannerTimer=id||-1;}
  return;}
 runBanners();
}

// Following-feed web bar (Home only): the variant's top bar has no wordmark or Back icon, so findTopBar misses it. It shows
// when the native header collapses (scroll) and in the pull-to-refresh gap. Seeds on the "Following" label, then on
// whatever fixed/sticky full-width bar sits at the viewport top. Marked "following-bar" (not "header", which would stop
// findTopBar from finding the wordmark header). Selector notes: docs/DOM-NOTES.md.
const BAR_STOP='main,article,[role="combobox"],a[href^="/stories/"],a[href^="https://www.instagram.com/stories/"],[data-following-approved],[data-instagram-stories-slot],img,video';
const BAR_SKIP='article,[data-following-approved],[role="dialog"],[role="menu"],[aria-modal="true"],[data-native-hidden]';
let followingBar=null,lastBarSearch=-Infinity,lastBarProbe=-Infinity,barTimer=0,barFails=0;
// Search throttle: 300 ms, backing off to 2 s after five searches in a row found nothing (reset on a route change).
function barInterval(){return barFails<5?300:Math.min(2000,300*2**(barFails-4));}
/** Subtrees outside <main> (the label seed never matches inside the feed, so the search skips its many spans and divs). */
function barLabelRoots(){
 const main=document.querySelector('main');if(!main||!document.body)return [document];
 const roots=[];
 (function visit(node,depth){for(const child of Array.from(node.children||[])){
  if(child===main)continue;if(child.contains(main)){if(depth<24)visit(child,depth+1);}else roots.push(child);}})(document.body,0);
 return roots;
}
// A subtree blocks the Following-bar match when it holds a stop element or a RENDERED text field (hidden / zero-size inputs,
// e.g. the display:none forms inside the observed bar, do not block).
function barBlocked(node){
 if(node.querySelector(BAR_STOP))return true;
 for(const el of node.querySelectorAll('input,textarea')){
  const type=String(el.getAttribute('type')||'').toLowerCase();
  if(el.tagName.toLowerCase()==='input'&&(type==='hidden'||type==='file'||type==='checkbox'||type==='radio'))continue;
  const r=el.getBoundingClientRect();if(!(r.width>0&&r.height>0))continue;
  const cs=getComputedStyle(el);if(cs.display==='none'||cs.visibility==='hidden')continue;
  return true;
 }
 return false;
}
function isHome(){return classify(location.pathname).kind==='home';}
function barScrollY(){return Number(window.scrollY)||Number(window.pageYOffset)||0;}
function barQualifies(node,fixedOnly){
 if(!node||node===document.body||node===document.documentElement||node.hasAttribute('data-native-hidden')||node.hasAttribute('data-native-story-tray'))return false;
 const r=node.getBoundingClientRect(),width=window.innerWidth||0,limit=(Number(layout.headerHeight)||0)+64;
 if(!(r.width>=width*0.9&&r.height>=30&&r.height<=90))return false;
 const viewportTop=r.top>=-2&&r.top<=limit,documentTop=r.top+barScrollY()>=-2&&r.top+barScrollY()<=limit;
 if(fixedOnly){if(!viewportTop)return false;const p=getComputedStyle(node).position;if(p!=='fixed'&&p!=='sticky')return false;}
 else if(!viewportTop&&!documentTop)return false;
 return true;
}
function markFollowingBar(node){
 const r=node.getBoundingClientRect();
 node.setAttribute('data-native-bar-height',String(Math.round(r.height)));
 node.setAttribute('data-native-hidden','following-bar');
 followingBar=node;return node;
}
function findFollowingBarByPoint(){
 if(typeof document.elementsFromPoint!=='function')return null;
 const width=window.innerWidth||0;
 for(const y of [2,20]){
  let stack;try{stack=document.elementsFromPoint(width/2,y)||[];}catch(_){stack=[];}
  for(const el of stack){
   // A sticky header inside a dialog or menu (or a post) is never the feed's bar.
   if(el.closest&&el.closest(BAR_SKIP))continue;
   let node=el;
   for(let depth=0;node&&depth<8&&node!==document.body&&node!==document.documentElement;depth++,node=node.parentElement){
    if(barBlocked(node))break;
    if(barQualifies(node,true))return node;
   }
  }
 }
 return null;
}
const NAV_SEL='nav,[role="navigation"]';
function navPrecedesMain(nav){
 for(let sib=nav.nextElementSibling;sib;sib=sib.nextElementSibling){if(String(sib.tagName).toLowerCase()==='main'||sib.querySelector('main'))return true;}
 return false;
}
function navOk(nav){return !nav.closest(BAR_SKIP)&&!barBlocked(nav)&&navPrecedesMain(nav)&&barQualifies(nav,false);}
// The in-flow nav placeholder (45 px) that wraps the fixed bar must be the marked node, else it stays as a blank strip.
function upgradeToNav(node){
 if(!node||String(node.tagName).toLowerCase()==='nav')return node;
 let nav=node.parentElement;
 for(let depth=0;nav&&depth<8&&nav!==document.body&&nav!==document.documentElement;depth++,nav=nav.parentElement){
  if(nav.matches(NAV_SEL)&&navOk(nav)){
   node.removeAttribute('data-native-hidden');node.removeAttribute('data-native-bar-height');
   return markFollowingBar(nav);
  }
 }
 return node;
}
function findFollowingBar(){
 if(!layout.hideChrome||typeof getComputedStyle!=='function')return null;
 if(followingBar&&followingBar.isConnected&&followingBar.getAttribute('data-native-hidden')==='following-bar')return followingBar=upgradeToNav(followingBar);
 followingBar=null;
 const marked=document.querySelector('[data-native-hidden="following-bar"]');if(marked){followingBar=upgradeToNav(marked);return followingBar;}
 // Structural nav seed first: an in-flow nav above the feed (observed: section > nav 402x45 before main, wrapping the fixed bar).
 for(const nav of document.querySelectorAll(NAV_SEL)){
  if(navOk(nav))return markFollowingBar(nav);
 }
 const seeds=[],LABEL_SEL='span,h1,h2,p,div,[aria-label="Following"]';
 for(const root of barLabelRoots())for(const el of [...(root.matches&&root.matches(LABEL_SEL)?[root]:[]),...root.querySelectorAll(LABEL_SEL)]){
  if(el.getAttribute('aria-label')==='Following'){seeds.push(el);continue;}
  if(el.children&&el.children.length===0&&(el.textContent||'').trim()==='Following')seeds.push(el);
 }
 for(const seed of seeds){
  if(seed.closest(BAR_SKIP))continue;
  let best=null,node=seed;
  for(let depth=0;node&&depth<=8&&node!==document.body&&node!==document.documentElement;depth++,node=node.parentElement){
   if(barBlocked(node))break;
   if(barQualifies(node,false))best=node;
  }
  if(best)return markFollowingBar(upgradeToNav(best));
 }
 const byPoint=findFollowingBarByPoint();
 return byPoint?markFollowingBar(upgradeToNav(byPoint)):null;
}
function scanFollowingBar(){
 if(!layout.hideChrome||!isHome())return;
 if(followingBar&&followingBar.isConnected&&followingBar.getAttribute('data-native-hidden')==='following-bar'){followingBar=upgradeToNav(followingBar);return;}
 const t=now(),interval=barInterval();
 if(t>lastBarSearch&&t-lastBarSearch<interval){
  if(!barTimer)barTimer=setTimeout(()=>{barTimer=0;scanFollowingBar();},Math.max(0,interval-(t-lastBarSearch))+1);
  return;
 }
 lastBarSearch=t;
 barFails=findFollowingBar()?0:barFails+1;
}
function probeFollowingBar(){
 if(!layout.hideChrome||!isHome()||(followingBar&&followingBar.isConnected))return;
 const t=now();if(t>lastBarProbe&&t-lastBarProbe<100)return;lastBarProbe=t;
 const node=findFollowingBarByPoint();if(node)markFollowingBar(node);
}

// Instagram's own stories row inside the feed document (Home page role): marked so NativeSkin.css hides it while the native
// tray is active (html[data-native-stories="tray"]). Items are story links/buttons outside cards; the row is the outermost
// ancestor (<= 7 up) that is 40-190 px tall, wide, holds >= 2 items and no post, card, slot or main. Selector notes: docs/DOM-NOTES.md.
const STORY_ITEMS='a[href^="/stories/"],a[href^="https://www.instagram.com/stories/"],button[aria-label*="story" i],[role="button"][aria-label*="story" i]';
const STORY_ITEM_SKIP='article,[data-following-approved],[data-native-hidden],[role="dialog"],[role="menu"],[aria-modal="true"]';
// A share sheet or composer that is not marked as a dialog still floats: items under a fixed-position ancestor are never the feed's row.
// A fixed ancestor that also contains the feed (main or an article) is a scroll container, not an overlay, so it does not count; the walk stops at main.
function inFixedOverlay(item){
 if(typeof getComputedStyle!=='function')return false;
 let node=item.parentElement;
 for(let depth=0;node&&depth<12&&node!==document.body&&node!==document.documentElement;depth++,node=node.parentElement){
  if(node.tagName==='MAIN')return false;
  if(getComputedStyle(node).position==='fixed'&&!node.querySelector('main, article'))return true;
 }
 return false;
}
const STORY_ROW_EXCLUDE='article,a[href*="/p/"],[data-following-approved],[data-instagram-stories-slot],main';
function scanStoriesRow(){
 if(role!=='page'||!isHome())return;
 for(const old of document.querySelectorAll('[data-native-stories-row]'))
  if(!old.isConnected||old.querySelector(STORY_ROW_EXCLUDE))old.removeAttribute('data-native-stories-row');
 if(document.querySelector('[data-native-stories-row]'))return;
 const items=[...document.querySelectorAll(STORY_ITEMS)].filter(i=>!i.closest(STORY_ITEM_SKIP)&&!inFixedOverlay(i));
 if(items.length<2)return;
 const width=window.innerWidth||0,found=[];
 for(const item of items){
  let best=null,node=item.parentElement;
  for(let depth=0;node&&depth<7&&node!==document.body&&node!==document.documentElement;depth++,node=node.parentElement){
   const r=node.getBoundingClientRect();
   if(r.height>=40&&r.height<=190&&r.width>=width*0.6&&items.filter(i=>node.contains(i)).length>=2&&!node.querySelector(STORY_ROW_EXCLUDE))best=node;
  }
  if(best&&!found.includes(best))found.push(best);
 }
 for(const row of found)if(!found.some(o=>o!==row&&o.contains(row)))row.setAttribute('data-native-stories-row','');
}
// DEBUG `dialog-open` capture trigger only (native ignores it in release): a [role="dialog"] appeared on a Home or post page
// (share sheet, story composer, menus). At most one message per 2 s; a dialog skipped by the throttle is picked up by a later scan.
const DIALOG_THROTTLE_MS=2000;
let lastDialogPost=-Infinity;const seenDialogs=new WeakSet();
/** Open dialogs for native (0 none, 1 open, 2 open and covering the top of the web view or filling it). Each rendered
    dialog is classified once, before any skin rule moves it, as `data-native-dialog="cover"` (its top reaches the native
    header's height, or it is at least 90 % of the viewport tall: sheets, full-screen dialogs) or `"popover"` (a post's
    "…" menu under its button). Home's skin moves only covering dialogs below its header, and Home hides its header only
    for them (seen 2026-12-15: the "…" popover sat 44 px below its button and the header disappeared). */
function dialogState(){
 let state=0;const top=Number(layout.headerHeight)||0,height=window.innerHeight||0;
 for(const dialog of document.querySelectorAll('[role="dialog"]')){
  if(dialog.closest('[data-native-hidden]'))continue;
  let kind=dialog.getAttribute('data-native-dialog');
  if(!kind){const r=dialog.getBoundingClientRect();if(!(r.width>0&&r.height>0)){state=Math.max(state,1);continue;}
   kind=r.top<top+1||r.height>=height*0.9?'cover':'popover';dialog.setAttribute('data-native-dialog',kind);}
  state=Math.max(state,kind==='cover'?2:1);
 }
 return state;
}
function scanDialogs(){
 if(role!=='page')return;
 const kind=classify(location.pathname).kind;if(kind!=='home'&&kind!=='post')return;
 if(document.querySelector('[role="dialog"]:not([data-native-dialog])'))dialogState();
 for(const dialog of document.querySelectorAll('[role="dialog"]')){
  if(seenDialogs.has(dialog))continue;
  const t=now();if(t-lastDialogPost<DIALOG_THROTTLE_MS)return;
  seenDialogs.add(dialog);lastDialogPost=t;post('dialogOpen');return;
 }
}
// Desktop-style round arrow buttons over carousels (feed and thread posts) and the inbox notes row. Swiping already
// pages them, as in the native app. Seen 2026-12-15: `button[aria-label="Next"]` (and "Go back" for the previous item),
// position absolute, icon only, inside the scroller's wrapper. A labelled control with text ("Next" in a composer bar), a
// non-absolute one, or one in a top bar or dialog is never matched.
const ARROW_SEL='button[aria-label="Next"],button[aria-label="Go back"],button[aria-label="Previous"],[role="button"][aria-label="Next"],[role="button"][aria-label="Go back"],[role="button"][aria-label="Previous"]';
function scanCarouselArrows(){
 if(!layout.hideChrome||typeof getComputedStyle!=='function')return;
 for(const control of document.querySelectorAll(ARROW_SEL)){
  if(control.hasAttribute('data-native-hidden')||tabText(control)||control.closest(TOP_BAR_MARKED+',[role="dialog"],[aria-modal="true"]'))continue;
  if(getComputedStyle(control).position!=='absolute')continue;
  control.setAttribute('data-native-hidden','carousel-arrow');
 }
}
let lastAvatar='';
function scanChrome(){
 const kind=classify(location.pathname).kind;
 const tabBar=findTabBar();
 if(tabBar){
  if(tabBar.getAttribute('data-native-hidden')!=='tabbar')tabBar.setAttribute('data-native-hidden','tabbar');
  for(const link of tabBar.querySelectorAll('a[href]')){
   const path=pathOf(link);const route=path?classify(path):null;const image=link.querySelector('img');
   if(route&&route.kind==='profile'&&image){const url=avatarURL(image.currentSrc||image.src);const key=url?route.identity+' '+url:'';
    if(url&&key!==lastAvatar){lastAvatar=key;post('avatar',{url,username:route.identity});}break;}
  }
 }
 if(layout.hideChrome&&!FLOW_KINDS.has(kind)){
  const header=findTopBar(kind);
  if(header){applyTopBar(header,kind);
   const heading=header.querySelector('h1,h2,[role="heading"]');const text=(heading&&heading.textContent||'').trim();
   if(text&&text.length<=80&&text!==webTitle){webTitle=text;postRoute();}}
  scanFollowingBar();
 }else for(const bar of document.querySelectorAll('[data-native-top-bar]'))clearTopBar(bar); // web chrome shown: no partial/kept marks stay behind
 scanBanners();
 if(!FLOW_KINDS.has(kind))scanCarouselArrows();
 scanStoriesRow();
 scanDialogs();
}

/** Instagram's top bar is position:fixed and the element right after it reserves the bar's height with padding-top
    (60 px seen on profiles), so hiding the bar alone leaves a blank strip. That sibling is marked and the skin zeroes
    its padding while the bar stays hidden, also once the page turns out to be logged-out content and web chrome is
    shown again. Only 30–120 px paddings count, so ordinary content spacing is left alone. Runs after scanTabs, which
    hides the own-profile top bar, so that bar's spacer collapses in the same pass. */
function markHeaderSpacers(){
 if(typeof getComputedStyle!=='function')return;
 for(const hidden of document.querySelectorAll('[data-native-hidden="header"],[data-native-top-bar="native"]')){
  const spacer=hidden.nextElementSibling;
  if(!spacer||spacer.hasAttribute('data-native-header-spacer')||getComputedStyle(hidden).position!=='fixed')continue;
  const padding=parseFloat(getComputedStyle(spacer).paddingTop)||0;
  if(padding>=30&&padding<=120)spacer.setAttribute('data-native-header-spacer','');
 }
 for(const bar of document.querySelectorAll('[data-native-hidden="following-bar"]')){
  const position=getComputedStyle(bar).position,fixed=position==='fixed';
  const spacer=bar.nextElementSibling;
  if(fixed&&spacer&&!spacer.hasAttribute('data-native-header-spacer')){
   const padding=parseFloat(getComputedStyle(spacer).paddingTop)||0;
   if(padding>=30&&padding<=120)spacer.setAttribute('data-native-header-spacer','');
  }
  if(!fixed&&position!=='sticky')continue;
  const height=Number(bar.getAttribute('data-native-bar-height'))||0;if(!height)continue;
  for(const sibling of [bar.nextElementSibling,bar.previousElementSibling]){
   if(!sibling||sibling.hasAttribute('data-native-hidden')||sibling.hasAttribute('data-native-header-spacer'))continue;
   if(sibling.children&&sibling.children.length)continue;
   if((sibling.textContent||'').trim())continue;
   if(Math.abs(sibling.getBoundingClientRect().height-height)<=2)sibling.setAttribute('data-native-hidden','following-spacer');
  }
 }
}

// Stories tray role: show only the tray, report its size and the story viewer state.
let trayStyle=null,lastViewer=null,lastTray='',lastWordmark='';const confirmed=new WeakSet();
function updateViewer(){
 const open=location.pathname.startsWith('/stories/');if(trayStyle)trayStyle.disabled=open;
 if(open!==lastViewer){lastViewer=open;post('storyViewer',{open});}
 if(!open)return;
 for(const dialog of document.querySelectorAll('[role="dialog"]')){
  if(confirmed.has(dialog)||!/view.*story.*signed.in|signed.in.*view.*story/i.test(dialog.textContent||''))continue;
  const button=[...dialog.querySelectorAll('button,[role="button"]')].find(b=>/^(view story|view|continue)$/i.test((b.textContent||'').trim()));
  if(button){confirmed.add(dialog);button.click();}
 }
}
function scanTray(){
 if(!document.documentElement)return;
 updateViewer();if(lastViewer)return;
 if(!trayStyle){trayStyle=document.createElement('style');trayStyle.textContent='body{visibility:hidden!important;overflow:hidden!important}[data-native-story-tray]{visibility:visible!important;position:fixed!important;top:0!important;left:0!important;width:100%!important;z-index:2147483647!important}';}
 if(!trayStyle.parentNode)document.documentElement.appendChild(trayStyle);
 const items=[...document.querySelectorAll('a[href^="/stories/"],button[aria-label*="story" i],[role="button"][aria-label*="story" i]')];
 let tray=null;const width=window.innerWidth||0;
 for(const item of items){let node=item;for(let depth=0;node&&depth<7;depth++,node=node.parentElement){
  const r=node.getBoundingClientRect();
  if(r.height>=40&&r.height<=190&&r.width>=width*0.6&&!node.querySelector('article,a[href*="/p/"],svg[aria-label="Instagram"]'))tray=node;}}
 if(tray){
  for(const old of document.querySelectorAll('[data-native-story-tray]'))if(old!==tray)old.removeAttribute('data-native-story-tray');
  if(!tray.hasAttribute('data-native-story-tray'))tray.setAttribute('data-native-story-tray','');
  const key=Math.ceil(tray.getBoundingClientRect().height)+','+items.length;
  if(key!==lastTray){lastTray=key;post('storiesTray',{height:Math.ceil(tray.getBoundingClientRect().height),items:items.length});}
 }
 const wordmark=document.querySelector('svg[aria-label="Instagram"]');
 if(wordmark){const paths=[...wordmark.querySelectorAll('path,polygon,polyline,rect')].slice(0,12).map(p=>({d:shapePath(p.tagName,k=>p.getAttribute(k))||'',evenOdd:(p.getAttribute('fill-rule')||p.getAttribute('clip-rule'))==='evenodd'})).filter(p=>p.d&&p.d.length<=20000);
  const viewBox=wordmark.getAttribute('viewBox')||'';const key=viewBox+paths.length+(paths[0]?paths[0].d.length:0);
  if(paths.length&&viewBox&&key!==lastWordmark){lastWordmark=key;post('wordmark',{viewBox,paths});}}
}

// --- Home ---
/** Home readiness: the number of approved posts that are laid out, or 0 while the first post
    card in the feed (the top of Home) is still unresolved, since FeedFilter keeps unresolved
    cards' space but hides them and revealing then would show a blank feed top. Cards FeedFilter
    collapsed (not approved, not pending) are skipped. */
function homeFeedShown(){
 const cards=[...document.querySelectorAll('[data-following-approved]')].filter(c=>!(c.getAttribute('data-following-approved')==='no'&&c.getAttribute('data-following-pending')==='no'));
 if(!cards.length||cards[0].getAttribute('data-following-approved')!=='yes')return 0;
 return cards.filter(c=>{if(c.getAttribute('data-following-approved')!=='yes')return false;const r=c.getBoundingClientRect?c.getBoundingClientRect():null;return !!r&&r.height>0;}).length;
}
/** Closes Instagram's story viewer in the tray web view with its own Close control, else
    history.back(). Native calls it for the downward and edge swipes. Returns what it did. */
function closeStoryViewer(){
 if(!location.pathname.startsWith('/stories/'))return 'closed';
 const icon=document.querySelector('svg[aria-label="Close"]');
 const control=icon&&icon.closest?icon.closest('button,[role="button"],a[href]'):null;
 if(control&&typeof control.click==='function'){control.click();return 'clicked';}
 history.back();return 'back';
}
if(role==='tray')window.__instagramTray=Object.freeze({closeViewer:closeStoryViewer});
// --- end Home ---

// --- Tabs ---
// Search, Notifications and Profile (Phase 2C). Marks Instagram's DOM with data-native-* attributes that
// NativeSkin.css styles (sections Search / Notifications / Profile), adds the native-style Search Cancel
// control, hides app-install prompts, and gives native window.__instagramTabs (switchAccount, unread,
// cancelSearch, hasSearchField). Structural selectors only; each one and its fallback is in docs/DOM-NOTES.md.
const TAB_SEARCH='input[placeholder*="Search" i],input[aria-label*="Search" i],input[type="search"]';
const TAB_APP_TEXT=/see (the )?full (profile|post|photo|video|reel)s? in the app|use the app to see more|get the full experience|(open|continue|view) (this )?in (the )?(instagram )?app|(use|get|download) the (instagram )?app/i;
const TAB_APP_CONTROL=/^(open instagram|open( in)? (the )?app|use the app|get the app|download( the)? app|switch to the app)$/i;
const TAB_PROFILE_BUTTON=/^(edit profile|share profile|follow|follow back|following|requested|message|contact|email|call|view archive|ad tools|professional dashboard|subscribe)$/i;
const TAB_FOLLOW_PRIMARY=/^(follow|follow back)$/i;
const TAB_COUNT=/^[\d.,]+\s*[kmb]?\s+(posts?|followers?|following)$/i;
const TAB_TOP_BAR_SEED=/^(settings|options|new post|new|create|discover people|threads|switch accounts?|down chevron icon|chevron)$/i;
function tabSet(node,name,value=''){if(node&&node.getAttribute&&node.getAttribute(name)!==value)node.setAttribute(name,value);}
function tabUnset(node,name){if(node&&node.hasAttribute&&node.hasAttribute(name))node.removeAttribute(name);}
function tabText(node){return String(node&&node.textContent||'').replace(/\s+/g,' ').trim();}
function tabRect(node){return node&&node.getBoundingClientRect?node.getBoundingClientRect():{top:0,left:0,width:0,height:0,bottom:0};}
function tabPosition(node){return typeof getComputedStyle==='function'?getComputedStyle(node).position:'';}
/** The profile handle a link opens (`/alice/` -> alice), or null. */
function tabHandle(link){const href=link&&link.getAttribute&&link.getAttribute('href');if(!href)return null;
 try{const u=new URL(href,'https://www.instagram.com');if(!HOSTS.includes(u.hostname))return null;const parts=u.pathname.split('/').filter(Boolean);const r=classify(u.pathname);return r.kind==='profile'&&parts.length===1?r.identity:null;}catch(_){return null;}}
/** Scales an avatar block to `target` px with CSS zoom (keeps Instagram's nested fixed-size wrappers and story ring in proportion). */
function tabZoom(wrapper,img,target){
 let base=Number(wrapper.getAttribute('data-native-zoom-base'));
 if(!(base>0)){const w=tabRect(img).width;if(!(w>0))return;base=Math.round(w*10)/10;wrapper.setAttribute('data-native-zoom-base',String(base));}
 if(Math.abs(target-base)<1)return;const zoom=(target/base).toFixed(4);
 if(wrapper.style&&wrapper.style.zoom!==zoom)wrapper.style.zoom=zoom;}
/** The outermost ancestor of an image (≤ 4 levels, below `stop`) no larger than 1.4× it: the avatar block with its ring. */
function tabAvatarBlock(img,stop){const size=tabRect(img).width;let block=null,node=img.parentElement;
 for(let depth=0;node&&depth<4&&node!==stop;depth++,node=node.parentElement){const r=tabRect(node);if(size>0&&r.width<=size*1.4&&r.height<=size*1.4)block=node;else break;}
 return block;}
function tabPageKind(){const kind=classify(location.pathname).kind;const root=document.documentElement;if(root&&root.getAttribute('data-native-page')!==kind)root.setAttribute('data-native-page',kind);return kind;}

// Search: native field skin, Cancel (appears on focus or text; clears and blurs), result rows.
let tabSearchInput=null;
function tabSearchActive(){const input=tabSearchInput;
 const active=!!input&&input.isConnected!==false&&(document.activeElement===input||!!String(input.value||'').trim());
 const root=document.documentElement;
 if(active)tabSet(root,'data-native-search-active','yes');else tabUnset(root,'data-native-search-active');
 return active;}
function tabSetValue(input,value){
 // React tracks the instance's value; the prototype setter plus an input event updates its state.
 const proto=Object.getPrototypeOf(input);const descriptor=proto&&Object.getOwnPropertyDescriptor(proto,'value');
 if(descriptor&&descriptor.set)descriptor.set.call(input,value);else input.value=value;
 try{input.dispatchEvent(new Event('input',{bubbles:true}));}catch(_){}}
function tabCancelSearch(event){
 if(event){event.preventDefault();event.stopPropagation();}
 const input=tabSearchInput;
 if(input){if(String(input.value||''))tabSetValue(input,'');if(input.blur)input.blur();}
 const own=document.querySelector('[data-native-hidden="search-cancel"]');if(own&&own.click)own.click();
 tabSearchActive();}
function tabScanSearch(){
 const input=document.querySelector(TAB_SEARCH);tabSearchInput=input||null;
 if(!input){tabSearchActive();return;}
 tabSet(input,'data-native-search-input');
 // The rounded field: the outermost ancestor (≤ 5 levels) 28–52 px tall, narrower than the viewport, holding only this input.
 const width=window.innerWidth||0;let field=null,node=input.parentElement;
 for(let depth=0;node&&depth<5&&node!==document.body;depth++,node=node.parentElement){
  if(node.querySelectorAll('input,textarea').length!==1)break;
  const r=tabRect(node);if(r.height>=28&&r.height<=52&&r.width<=width-16)field=node;
 }
 let cancel=null;
 if(field){
  tabSet(field,'data-native-search-field');
  // Instagram can draw its own "Search" label over the field as well as the input placeholder: one label only.
  // The placeholder stays (ours to guarantee); the overlay text is marked and hidden by the skin.
  let overlay=false;
  for(const node of field.querySelectorAll('span,div,label')){
   if(node===input||node.querySelector('*')||tabText(node).toLowerCase()!=='search')continue;
   tabSet(node,'data-native-search-label');overlay=true;
  }
  if(overlay&&!input.getAttribute('placeholder'))input.setAttribute('placeholder','Search');
  const row=field.parentElement;
  if(row&&row!==document.body&&!row.querySelector('main,article')){
   tabSet(row,'data-native-search-row');
   for(const child of Array.from(row.children||[]))if(child.hasAttribute&&child.hasAttribute('data-native-search-cancel'))cancel=child;
   if(!cancel){cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';cancel.setAttribute('data-native-search-cancel','');
    cancel.addEventListener('click',tabCancelSearch);row.insertBefore(cancel,field.nextSibling);}
  }
 }
 // Instagram's own Cancel near the top is replaced by ours (ours clicks it, so its state resets too).
 if(cancel)for(const control of document.querySelectorAll('button,[role="button"]')){
  if(control===cancel||!/^cancel$/i.test(tabText(control)))continue;
  if(control.getAttribute('data-native-hidden')!=='search-cancel'&&tabRect(control).top>160)continue;
  tabSet(control,'data-native-hidden','search-cancel');
 }
 // Result rows: profile links with a picture; the text equal to the handle is the username, the next text the full name.
 for(const link of document.querySelectorAll('a[href]')){
  const handle=tabHandle(link);const img=handle&&link.querySelector('img');if(!img||link.contains(input)||link.closest('[data-native-hidden]'))continue;
  tabSet(link,'data-native-search-result');
  const avatar=tabAvatarBlock(img,link);if(avatar){tabSet(avatar,'data-native-search-avatar');tabZoom(avatar,img,44);}
  let named=false;
  for(const text of link.querySelectorAll('span,div')){
   if(text.querySelector('span,div,img'))continue;const value=tabText(text);if(!value)continue;
   if(!named&&value.toLowerCase()===handle){tabSet(text,'data-native-search-username');named=true;}
   else if(named){tabSet(text,'data-native-search-secondary');break;}
  }
 }
 tabSearchActive();
}
if(role==='page'){
 for(const type of ['focusin','focusout','input'])document.addEventListener(type,()=>{if(tabSearchInput)setTimeout(tabSearchActive,0);},true);
 // DEBUG outline capture trigger only (native ignores it in release): the search field gained focus.
 document.addEventListener('focusin',event=>{if(tabSearchInput&&event&&event.target===tabSearchInput)post('searchFocus');},true);
 // Dragging the results dismisses the keyboard, like native Search (the query and Cancel stay).
 let touchY=null;
 document.addEventListener('touchstart',event=>{touchY=event.touches&&event.touches[0]?event.touches[0].clientY:null;},{passive:true,capture:true});
 document.addEventListener('touchmove',event=>{const input=tabSearchInput;
  if(touchY==null||!input||document.activeElement!==input||!event.touches||!event.touches[0])return;
  if(Math.abs(event.touches[0].clientY-touchY)>10&&!(event.target&&event.target.closest&&event.target.closest('[data-native-search-row]'))){touchY=null;if(input.blur)input.blur();}
 },{passive:true,capture:true});
}

// Notifications: activity rows (avatar, username, time, trailing thumbnail or Follow button).
function tabScanActivity(){
 const main=document.querySelector('main')||document.body;if(!main)return;const width=window.innerWidth||0;
 for(const link of main.querySelectorAll('a[href]')){
  if(link.hasAttribute('data-native-activity-avatar'))continue;
  const img=link.querySelector('img');if(!img||!tabHandle(link)||link.closest('[data-native-hidden]'))continue;
  // The row: the nearest full-width ancestor 40–150 px tall.
  let row=null,node=link.parentElement;
  for(let depth=0;node&&depth<7&&node!==main;depth++,node=node.parentElement){
   if(node.querySelector('article'))break;const r=tabRect(node);
   if(r.width>=width*0.85&&r.height>=40&&r.height<=150){row=node;break;}
  }
  if(!row)continue;
  tabSet(row,'data-native-activity-row');tabSet(link,'data-native-activity-avatar');
  // Zoom the avatar block only: the link itself when it is avatar-sized, else the picture's own block (a link that
  // wraps the whole row must not scale the row).
  const size=tabRect(img).width,box=tabRect(link);
  const block=size>0&&box.width<=size*1.4&&box.height<=size*1.4?link:tabAvatarBlock(img,link)||img;
  tabZoom(block,img,44);
  for(const other of row.querySelectorAll('a[href]')){if(other===link)continue;
   if(/\/(p|reel)\//.test(other.getAttribute('href')||'')&&other.querySelector('img'))tabSet(other,'data-native-activity-thumb');
   else if(tabHandle(other)&&!other.querySelector('img'))tabSet(other,'data-native-activity-user');}
  for(const button of row.querySelectorAll('button,[role="button"]')){const text=tabText(button);
   if(TAB_PROFILE_BUTTON.test(text)&&!(button.parentElement&&button.parentElement.closest('[data-native-follow-button]')))tabSet(button,'data-native-follow-button',TAB_FOLLOW_PRIMARY.test(text)?'primary':'secondary');}
 }
}
/** Instagram's unread-activity indicator on its notifications link (hidden web header): a label or a red dot. */
function tabUnread(){
 for(const link of document.querySelectorAll('a[href*="/accounts/activity"],a[href^="/notifications"],a[href^="https://www.instagram.com/notifications"]')){
  const labels=[link,...link.querySelectorAll('[aria-label]')].map(n=>n.getAttribute('aria-label')||'').join(' ')+' '+tabText(link);
  if(/\b(unread|new notifications?|\d+\s+notifications?)\b/i.test(labels))return true;
  if(typeof getComputedStyle==='function')for(const node of Array.from(link.querySelectorAll('div,span')).slice(0,40)){
   const rgb=opaqueRGB(getComputedStyle(node).backgroundColor);if(rgb&&rgb[0]>=200&&rgb[1]<=90&&rgb[2]<=110)return true;}
 }
 return false;
}

/** Profile buttons that each sit in their own wrapper (C9). The row is the buttons' nearest common ancestor, marked
    data-native-profile-button-row only when every child of it is a plain wrapper chain (one element child per level)
    down to exactly one profile button. Buttons that are direct siblings need no mark: NativeSkin.css matches them. */
function tabMarkButtonRow(scope){
 const buttons=Array.from(scope.querySelectorAll('[data-native-profile-button]'));if(buttons.length<2)return;
 let row=buttons[0].parentElement;
 while(row&&row!==scope&&!buttons.every(b=>row.contains(b)))row=row.parentElement;
 if(!row||!buttons.every(b=>row.contains(b)))return;
 const kids=Array.from(row.children||[]);
 if(kids.length<2||kids.some(kid=>kid.hasAttribute('data-native-profile-button')))return;
 const wrapped=kids.every(kid=>{let node=kid;
  while(node&&!node.hasAttribute('data-native-profile-button')){const children=node.children||[];if(children.length!==1)return false;node=children[0];}
  return !!node;});
 if(wrapped)tabSet(row,'data-native-profile-button-row');
}
// Profile (own and other profiles alike, by page kind): header, buttons, counts, tab strip without Reels, grid.
let tabSwitcher=null;
// Another profile's picture is "<name>'s profile picture"; the own profile's is "Change profile photo" (seen 2026-12-15:
// the own-profile header was never marked, so its avatar, counts and buttons kept Instagram's style).
const PROFILE_PICTURE='img[alt*="profile picture" i],img[alt*="profile photo" i]';
function tabScanProfile(){
 let header=null;
 for(const candidate of document.querySelectorAll('header'))if(candidate.querySelector(PROFILE_PICTURE)&&candidate.querySelector('h1,h2')){header=candidate;break;}
 if(header){
  tabSet(header,'data-native-profile-header');
  const img=header.querySelector(PROFILE_PICTURE);const avatar=tabAvatarBlock(img,header);
  if(avatar){tabSet(avatar,'data-native-profile-avatar');tabZoom(avatar,img,90);}
  // The own profile ("Change profile photo") shows Instagram's "Note…" bubble as an in-flow button above the avatar
  // (seen 2026-12-15: a 74×31 role=button sibling of the avatar's wrapper, pushing the avatar 31 px down). Hidden there
  // only; the avatar column then starts at the top and the counts, centred on it, follow.
  if(avatar&&/profile photo/i.test(img.getAttribute('alt')||'')){
   let node=avatar;
   for(let depth=0;node&&node!==header&&depth<6;depth++,node=node.parentElement){
    const prev=node.previousElementSibling;
    if(prev&&!prev.querySelector('img,video')&&(prev.matches('[role="button"]')||prev.querySelector('[role="button"]'))&&tabText(prev).length<=80){tabSet(prev,'data-native-profile-note');break;}
   }
  }
  const scope=header.parentElement||header;
  for(const control of scope.querySelectorAll('button,a,[role="button"]')){const text=tabText(control);
   if(text.length>30||!TAB_PROFILE_BUTTON.test(text)||control.closest('[role="dialog"],[role="tablist"]'))continue;
   if(control.parentElement&&control.parentElement.closest('[data-native-profile-button]'))continue;
   tabSet(control,'data-native-profile-button',TAB_FOLLOW_PRIMARY.test(text)?'primary':'secondary');}
  tabMarkButtonRow(scope);
  for(const node of header.querySelectorAll('a,li,span')){
   if(!TAB_COUNT.test(tabText(node)))continue;
   if(Array.from(node.children||[]).some(child=>TAB_COUNT.test(tabText(child))))continue;
   tabSet(node,'data-native-profile-count');}
  // The username row above the counts repeats the native header's title (with the verified badge): the name block is
  // hidden; a control in the same row (another profile's "…" Options button) stays where it is. The climb from the
  // heading stops below any ancestor that also holds a control, a picture or the counts (marked above, or text that
  // reads like them), so only the name and its badge go. A row left with nothing else is hidden too.
  const name=header.querySelector('h2')||header.querySelector('h1');
  if(name&&!name.closest('[data-native-profile-avatar]')){
   const link=name.closest('a');let block=link&&header.contains(link)?link:name;
   const stops=parent=>parent===header||!!parent.querySelector('button,[role="button"],img,[data-native-profile-count]')||/\b(posts?|followers?|following)\b/i.test(tabText(parent));
   while(block.parentElement&&!stops(block.parentElement))block=block.parentElement;
   // Another profile's "…" (the row's only other child, an Options control) moves to the native header: the whole row
   // is hidden and the control reported as a header action (headerActionKind 'more').
   const row=block.parentElement,others=row&&row!==header?Array.from(row.children).filter(child=>child!==block):[];
   // Its only text may be the glyph's own <title> ("Options").
   const textOutsideIcons=node=>Array.from(node.querySelectorAll('svg')).reduce((text,svg)=>text.replace(tabText(svg),''),tabText(node)).trim();
   const more=layout.hideChrome&&others.length===1&&!textOutsideIcons(others[0])?(others[0].matches('button,[role="button"]')?others[0]:others[0].querySelector('button,[role="button"]')):null;
   const hideRow=!!more&&headerActionKind(more)==='more';
   // Re-planned on every scan: a mark set before the counts rendered may have climbed too far.
   for(const old of header.querySelectorAll('[data-native-profile-title]'))if(old!==block&&!(hideRow&&old===row))old.removeAttribute('data-native-profile-title');
   for(const old of header.querySelectorAll('[data-native-action]'))if(!(hideRow&&old===more))old.removeAttribute('data-native-action');
   tabSet(block,'data-native-profile-title');
   if(hideRow){tabSet(row,'data-native-profile-title','row');markHeaderAction(more);}
  }
 }
 for(const list of document.querySelectorAll('[role="tablist"]')){
  const tabs=Array.from(list.querySelectorAll('a,[role="tab"]'));if(tabs.length<2||tabs.length>6)continue;
  tabSet(list,'data-native-profile-tabs');
  for(const tab of tabs){
   const reels=!!tab.querySelector('svg[aria-label="Reels"]')||/\/reels\/?(\?|$)/.test(tab.getAttribute('href')||'')||/^reels$/i.test(tab.getAttribute('aria-label')||tabText(tab));
   const slot=tab.parentElement&&tab.parentElement!==list&&tab.parentElement.children.length===1?tab.parentElement:tab;
   if(reels)tabSet(slot,'data-native-hidden','reels-tab');else{tabSet(slot,'data-native-profile-tab',tab.getAttribute('aria-selected')==='true'?'selected':'');}
  }
 }
 for(const tile of document.querySelectorAll('a[href]')){
  if(tile.hasAttribute('data-native-grid-tile'))continue;
  const href=tile.getAttribute('href')||'';if(!/\/(p|reel)\/|applink\.instagram\.com/.test(href)||!tile.querySelector('img'))continue;
  if(tile.closest('header,[role="dialog"],[data-native-hidden]'))continue;
  const cell=tile.parentElement,row=cell&&cell.parentElement;if(!row)continue;
  const cells=Array.from(row.children||[]).filter(child=>child.querySelector&&child.querySelector('a[href] img'));if(cells.length<2||cells.length>4)continue;
  tabSet(tile,'data-native-grid-tile');tabSet(cell,'data-native-grid-cell');tabSet(row,'data-native-grid-row');tabSet(row.parentElement,'data-native-grid');
  // The aspect box: a padding-based ratio element inside the tile (set to 3:4 portrait by the skin).
  for(const box of tile.querySelectorAll('div')){const css=typeof getComputedStyle==='function'?getComputedStyle(box):null;
   if(css&&/%$|[1-9]/.test(css.paddingBottom||'')&&parseFloat(css.height)===0){tabSet(box,'data-native-grid-ratio');break;}
   if(/padding-bottom:\s*[\d.]+%/.test(box.getAttribute('style')||'')){tabSet(box,'data-native-grid-ratio');break;}}
 }
 // Reel cells are hidden and a grid holding one reflows as a 3-column CSS grid (NativeSkin.css). Marked here rather than
 // matched with :has() in the skin: on the simulator (2026-12-15) WebKit applied the :has() rules to the rows and cells
 // but never restyled the grid container itself, which kept Instagram's inline `display: flex; flex-direction: column`,
 // so every tile took the full width. Re-checked on every scan (FeedFilter marks Reel tiles after the grid renders).
 for(const cell of document.querySelectorAll('[data-native-grid-cell]')){
  const reel=!!cell.querySelector('[data-instagram-reel-tile],a[href*="/reel/"]');
  if(reel)tabSet(cell,'data-native-grid-cell','reel');else if(cell.getAttribute('data-native-grid-cell')==='reel')tabSet(cell,'data-native-grid-cell','');}
 for(const grid of document.querySelectorAll('[data-native-grid]')){
  if(grid.querySelector('[data-native-grid-cell="reel"]'))tabSet(grid,'data-native-grid','reels');
  else if(grid.getAttribute('data-native-grid')==='reels')tabSet(grid,'data-native-grid','');}
}
/** Own-profile web top bar (settings, New post, username switcher): hidden like other web headers; remembers the switcher. */
function tabScanProfileTopBar(){
 if(!layout.hideChrome)return;const width=window.innerWidth||0;
 for(const seed of document.querySelectorAll('svg[aria-label]')){
  if(!TAB_TOP_BAR_SEED.test(seed.getAttribute('aria-label')||''))continue;
  // A bar scanChrome kept visible or partly visible (another profile's Back + "…" bar) is never hidden whole here.
  if(seed.closest('[data-native-profile-header],[role="dialog"],main header,[data-native-top-bar]'))continue;
  let best=null,node=seed.parentElement;
  for(let depth=0;node&&depth<8&&node!==document.body;depth++,node=node.parentElement){
   if(node.querySelector('main,article,input,[role="tablist"],'+PROFILE_PICTURE+',[data-native-profile-header],[data-native-top-bar]'))break;
   const r=tabRect(node);if(r.top<=2&&r.width>=width*0.9&&r.height>=30&&r.height<=90)best=node;
  }
  if(best){tabSet(best,'data-native-hidden','header');break;}
 }
 const bar=document.querySelector('[data-native-hidden="header"]');tabSwitcher=null;
 if(bar)for(const control of bar.querySelectorAll('button,a,[role="button"]')){
  if(control.querySelector('svg[aria-label*="chevron" i],svg[aria-label*="switch account" i]')||/switch account/i.test(control.getAttribute('aria-label')||'')){tabSwitcher=control;break;}}
}

// App-install prompts: the logged-out "See full profile in the app" dialog and the sign-up footer.
// Dialogs with inputs, forms or long text are never touched (login challenges, confirmations).
function tabIsAppPrompt(dialog){
 if(dialog.querySelector('input,textarea,select,form,[contenteditable]'))return false;
 const text=tabText(dialog);if(text.length>400||!TAB_APP_TEXT.test(text))return false;
 if(dialog.querySelector('a[href*="applink.instagram.com"],a[href*="apps.apple.com"],a[href^="itms"]'))return true;
 return Array.from(dialog.querySelectorAll('a,button,[role="button"],[role="link"]')).some(control=>TAB_APP_CONTROL.test(tabText(control)));
}
function tabScanPrompts(){
 for(const dialog of document.querySelectorAll('[role="dialog"]')){
  if(dialog.closest('[data-native-hidden]')||!tabIsAppPrompt(dialog))continue;
  // The dialog's overlay layer: the outermost fixed or tabindex=-1 ancestor that is not page content.
  let overlay=dialog,node=dialog.parentElement;
  for(let depth=0;node&&depth<6&&node!==document.body;depth++,node=node.parentElement){
   if(node.querySelector('main,article,[role="tablist"],header'))break;
   if(tabPosition(node)==='fixed'||node.getAttribute('tabindex')==='-1')overlay=node;
  }
  tabSet(overlay,'data-native-hidden','app-dialog');tabSet(document.documentElement,'data-native-app-dialog','hidden');
 }
 for(const link of document.querySelectorAll('a[href^="/accounts/signup"],a[href^="https://www.instagram.com/accounts/signup"]')){
  if(!/^sign up( for instagram)?$/i.test(tabText(link))||link.closest('[data-native-hidden],[role="dialog"]'))continue;
  let node=link.parentElement;
  for(let depth=0;node&&depth<8&&node!==document.body;depth++,node=node.parentElement){
   if(node.querySelector('main,article,input,img,[role="tablist"],header'))break;
   const position=tabPosition(node);
   if(['fixed','sticky','absolute'].includes(position)&&/get the full experience/i.test(tabText(node))){tabSet(node,'data-native-hidden','signup-banner');break;}
  }
 }
}
function scanTabs(){
 if(role!=='page')return;
 try{const kind=tabPageKind();tabScanPrompts();
  if(kind==='search')tabScanSearch();else if(kind==='activity')tabScanActivity();else if(kind==='profile'){tabScanProfile();tabScanProfileTopBar();}
  else if(kind==='inbox')tabInboxQueue();
 }catch(_){}
}
if(role==='page')window.__instagramTabs=Object.freeze({
 switchAccount(){const control=tabSwitcher&&tabSwitcher.isConnected!==false?tabSwitcher:null;if(!control||!control.click)return false;control.click();return true;},
 unread(){try{return tabUnread();}catch(_){return false;}},
 cancelSearch(){tabCancelSearch();return true;},
 hasSearchField(){return !!document.querySelector(TAB_SEARCH);}
});
// Messages inbox (message notifications): thread rows -> `inboxState {threads:[{id,unread,name}]}` for native.
// Runs on the visible Messages tab and in the hidden background-refresh web view (which never reaches `ready`
// reliably, so it depends on the document being complete, not on readiness). Unread signals, in order, with
// fallbacks in docs/DOM-NOTES.md: an "unread" label, a small solid blue dot, a bold preview line.
const INBOX_INTERVAL_MS=1000,INBOX_MAX_THREADS=50,INBOX_NAME_MAX=80,INBOX_LEAF_LIMIT=40;
const INBOX_UNREAD_LABEL=/\bunread\b/i;
let inboxAt=-Infinity,inboxQueued=false,inboxKey='';
/** The thread id a row link opens (`/direct/t/<id>/`), or null. */
function inboxThreadID(link){const href=link&&link.getAttribute&&link.getAttribute('href');if(!href)return null;
 try{const u=new URL(href,'https://www.instagram.com');if(!HOSTS.includes(u.hostname))return null;
  const m=u.pathname.match(/^\/direct\/t\/([A-Za-z0-9_.-]{1,64})\/?$/);return m?m[1]:null;}catch(_){return null;}}
/** Text-bearing leaf elements of a row in document order (no icons, scripts or styles). */
function inboxLeaves(row){
 const out=[];const nodes=(row.children&&row.children.length)?Array.from(row.querySelectorAll('*')):[row];
 for(const node of nodes){if(out.length>=INBOX_LEAF_LIMIT)break;
  if((node.children&&node.children.length>0)||/^(svg|img|script|style|path)$/i.test(node.tagName||''))continue;
  if(tabText(node))out.push(node);}
 return out;}
/** The row of a thread link: the link itself when it holds the text, else the nearest ancestor holding only this thread link. */
function inboxRow(link){
 let row=link;
 for(let depth=0;depth<5&&inboxLeaves(row).length===0&&row.parentElement&&row.parentElement!==document.body;depth++){
  const parent=row.parentElement;if(Array.from(parent.querySelectorAll('a[href*="/direct/t/"]')).length>1)break;row=parent;}
 return row;}
function inboxWeight(node){const w=typeof getComputedStyle==='function'?String(getComputedStyle(node).fontWeight||''):'';
 return /^bold/i.test(w)?700:(parseInt(w,10)||0);}
function inboxUnread(row,leaves){
 // 1. An explicit label: aria-label/title containing "unread" on the row or any descendant, or a leaf reading just "Unread".
 for(const node of [row,...Array.from(row.querySelectorAll('[aria-label],[title]'))]){
  if(INBOX_UNREAD_LABEL.test((node.getAttribute('aria-label')||'')+' '+(node.getAttribute('title')||'')))return true;}
 if(leaves.some(leaf=>/^(\d+\s+)?unread( messages?)?$/i.test(tabText(leaf))))return true;
 // 2. A small solid blue dot (Instagram blue, about 8 px) with no children.
 if(typeof getComputedStyle==='function')for(const node of row.querySelectorAll('div,span,i')){
  if(node.children&&node.children.length>0)continue;const r=tabRect(node);
  if(r.width<4||r.width>16||r.height<4||r.height>16||Math.abs(r.width-r.height)>2)continue;
  const rgb=opaqueRGB(getComputedStyle(node).backgroundColor);if(rgb&&rgb[2]>=200&&rgb[2]>rgb[0]+60&&rgb[2]>rgb[1])return true;}
 // 3. A bold preview line: the second text leaf (after the title) at weight 600 or more.
 return leaves.length>=2&&inboxWeight(leaves[1])>=600;}
/** Thread rows of the inbox in order: first row per thread id, at most INBOX_MAX_THREADS. */
function tabScanInbox(){
 const threads=[],seen=new Set();
 for(const link of document.querySelectorAll('a[href*="/direct/t/"]')){
  if(threads.length>=INBOX_MAX_THREADS)break;
  const id=inboxThreadID(link);if(!id||seen.has(id)||link.closest('[data-native-hidden]'))continue;seen.add(id);
  const row=inboxRow(link),leaves=inboxLeaves(row);
  threads.push({id,unread:inboxUnread(row,leaves),name:Array.from(leaves.length?tabText(leaves[0]):'').slice(0,INBOX_NAME_MAX).join('').trim()});
 }
 return threads;}
function tabPostInbox(){
 inboxAt=now();if(role!=='page'||classify(location.pathname).kind!=='inbox')return;
 if(!(readySent||document.readyState==='complete'))return;
 const threads=tabScanInbox();if(!threads.length)return;
 const key=JSON.stringify(threads);if(key===inboxKey)return;inboxKey=key;post('inboxState',{threads});}
/** Throttled to one scan per INBOX_INTERVAL_MS; leaving the inbox forgets the last state so re-entering reports again. */
function tabInboxQueue(){
 if(role!=='page')return;
 if(classify(location.pathname).kind!=='inbox'){inboxKey='';return;}
 if(inboxQueued)return;
 const wait=inboxAt+INBOX_INTERVAL_MS-now();
 if(wait<=0){tabPostInbox();return;}
 inboxQueued=true;setTimeout(()=>{inboxQueued=false;tabPostInbox();},wait);}
// Its own observer: the shared chrome scan runs from requestAnimationFrame, which a hidden web view may not get.
// `load` too: rows rendered before the document completes would otherwise wait for a later mutation.
if(role==='page'&&typeof MutationObserver==='function')new MutationObserver(tabInboxQueue).observe(document,{childList:true,subtree:true});
if(role==='page')window.addEventListener('load',tabInboxQueue);
// --- end Tabs ---

/* In-place panels (thread Details). The thread's (i) opens Instagram's Details panel without a route change (seen
   2026-12-15: an absolute overlay over the conversation whose 61 px header row holds a role=button with a "Back" glyph
   and the title "Details"). Its header is hidden (`data-native-hidden="panel-header"`), its back control marked
   `data-native-panel-back`, and native is told `panel {open, title}` (title from PANEL_TITLES only, else null): the native
   header then reads the title, hides its actions, and its back chevron / back swipe call __instagram.closePanel(), which
   clicks Instagram's own back control. Thread pages only. */
const PANEL_TITLES=new Map([['details','details'],['nicknames','nicknames'],['themes','themes'],['members','members']]);
function findPanel(){
 for(const glyph of document.querySelectorAll('svg[aria-label="Back"]')){
  if(glyph.closest(TOP_BAR_MARKED+',[data-native-top-bar-wrapper],[role="dialog"],[aria-modal="true"]'))continue;
  const control=glyph.closest('[role="button"],button');const row=control&&control.parentElement;if(!row||row===document.body)continue;
  const marked=!!row.closest('[data-native-hidden="panel-header"]');
  if(!marked){const box=control.getBoundingClientRect();if(!(box.width>0&&box.height>0))continue;}
  const leaf=Array.from(row.querySelectorAll('span,div,h1,h2,h3')).find(node=>!node.children.length&&!control.contains(node)&&tabText(node));
  if(!leaf)continue;
  // The header: the row and its single-child wrappers up to 90 px tall (the thread panel's 61 px padding wrapper).
  let header=row;
  for(let depth=0;depth<3&&header.parentElement&&header.parentElement!==document.body&&header.parentElement.children.length===1;depth++){
   const parent=header.parentElement;if(!marked&&parent.getBoundingClientRect().height>90)break;header=parent;}
  return {header,control,title:PANEL_TITLES.get(tabText(leaf).toLowerCase())||null};
 }
 return null;
}
let lastPanel='{"open":false,"title":null}';
function scanPanel(){
 if(role!=='page')return;
 const panel=layout.hideChrome&&classify(location.pathname).kind==='thread'?findPanel():null;
 for(const old of document.querySelectorAll('[data-native-hidden="panel-header"]'))if(!panel||old!==panel.header)old.removeAttribute('data-native-hidden');
 for(const old of document.querySelectorAll('[data-native-panel-back]'))if(!panel||old!==panel.control)old.removeAttribute('data-native-panel-back');
 if(panel){tabSet(panel.header,'data-native-hidden','panel-header');tabSet(panel.control,'data-native-panel-back');}
 const state={open:!!panel,title:panel?panel.title:null},key=JSON.stringify(state);
 if(key!==lastPanel){lastPanel=key;post('panel',state);}
}
function closePanel(){
 const control=document.querySelector('[data-native-panel-back]');if(!control||typeof control.click!=='function')return false;
 control.click();return true;
}
/** Reports the page's header actions to native when they change (fixed kinds and our own ids only). */
let lastHeaderActions='';
function reportHeaderActions(){
 if(role!=='page')return;
 const actions=layout.hideChrome?Array.from(document.querySelectorAll('[data-native-action]'))
  .filter(node=>node.closest('[data-native-top-bar="native"],[data-native-profile-title="row"]'))
  .map(node=>({id:node.getAttribute('data-native-action'),kind:headerActionKind(node),disabled:node.getAttribute('aria-disabled')==='true'||node.disabled===true}))
  .filter(action=>action.kind).slice(0,4):[];
 const key=JSON.stringify(actions);if(key===lastHeaderActions)return;lastHeaderActions=key;post('headerActions',{actions});
}
/** Clicks the web control behind a native header button; false when it is gone. */
function clickHeaderAction(id){
 if(!/^h\d{1,6}$/.test(String(id)))return false;
 const control=document.querySelector('[data-native-action="'+id+'"]');if(!control||typeof control.click!=='function')return false;
 control.click();return true;
}
let chromeQueued=false;
function onMutation(){
 if(role==='tray'){scanTray();return;}
 if(followingBar&&layout.hideChrome&&(!followingBar.isConnected||followingBar.getAttribute('data-native-hidden')!=='following-bar')&&isHome()){followingBar=null;findFollowingBar();}
 queueFrame();
 if(!chromeQueued){chromeQueued=true;const run=()=>{chromeQueued=false;if(reverting)return;const t0=now();applyLayout();scanChrome();scanTabs();markHeaderSpacers();scanPanel();reportHeaderActions();requestTheme();postRoute();if(!readySent){readyTiming.scanMs+=now()-t0;readyTiming.scans++;}};
  // After `ready` a hidden page waits for its next real frame (no background scanning of a tab the user left).
  if(readySent&&typeof requestAnimationFrame==='function')requestAnimationFrame(run);else nextFrame(run);}
}
new MutationObserver(onMutation).observe(document,{childList:true,subtree:true});
document.addEventListener('DOMContentLoaded',onMutation);
window.addEventListener('load',onMutation);
if(role==='page')window.addEventListener('scroll',probeFollowingBar,{passive:true});
postRoute();onMutation();
})();
