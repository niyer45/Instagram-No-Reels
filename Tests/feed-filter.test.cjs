const {test}=require('node:test');
const assert=require('node:assert/strict');
const {handle,official,profileHandle,code,classify,route,ingest,parse}=require('../Resources/FeedFilter.js');
const following=new Set(['alice']);
test('membership requires positive evidence and explicit negative overrides snapshot',()=>{
 assert.equal(classify({authors:['alice']},following),true);
 assert.equal(classify({authors:['alice']},new Set(),{author:'alice',following:true}),true);
 assert.equal(classify({authors:['alice']},following,{author:'alice',following:false}),false);
 assert.equal(classify({authors:['alice']},new Set()),false);
 assert.equal(classify({authors:['alice','bob']},following),true);
 assert.equal(classify({authors:[],caption:'alice'},following),false);
});
test('existing JSON media metadata distinguishes following from followers',()=>{
 const r=new Map();ingest({items:[{code:'ABC',user:{username:'alice',friendship_status:{following:true}},product_type:'feed',media_type:2},{shortcode:'DEF',owner:{username:'bob',edge_followed_by:{count:500}}}]},r);
 assert.equal(r.get('ABC').following,true);assert.equal(r.get('ABC').unknownVideo,false);assert.equal(r.get('DEF').following,null);
 ingest({item:{code:'ABC',user:{username:'alice',is_following:false}}},r);assert.equal(r.get('ABC').following,false);
});
test('ads nested injection, suggestions, Reels and unknown videos override following',()=>{
 for(const obj of [{is_ad:true},{product_type:'clips'},{media_type:2},{is_suggested:true}]){
  const r=new Map();ingest({code:'ABC',user:{username:'alice',is_following:true},...obj},r);
  assert.equal(classify({authors:['alice']},following,r.get('ABC')),false);
 }
 const r=new Map();ingest({ad_media:{code:'ABC',user:{username:'alice',is_following:true}}},r);assert.equal(r.get('ABC').bad,true);
 assert.equal(classify({authors:['alice'],video:true},following),false);
 assert.equal(classify({authors:['alice'],video:true},following,{author:'alice',following:true,unknownVideo:false}),true);
});
test('bounded parsing and exact official origins',()=>{
 assert.equal(parse('x'),false);assert.equal(parse(' '.repeat(1500001)),false);
 assert.equal(official('https://www.instagram.com/api/path'),true);
 for(const u of ['http://instagram.com/','https://evil.example/','https://instagram.com:8443/','https://u@instagram.com/'])assert.equal(official(u),false);
 assert.equal(profileHandle('/alice/'),'alice');assert.equal(profileHandle('/p/ABC/'),null);assert.equal(code('/p/ABC/'),'ABC');
});
test('original profile, inbox, stories and settings navigation preserved',()=>{
 for(const p of ['/alice/','/direct/inbox/','/stories/alice/','/accounts/edit/','/p/ABC/'])assert.notEqual(route(p),'blocked');
 for(const p of ['/reels/','/reel/ABC/','/tv/ABC/','/clips/'])assert.equal(route(p),'blocked');
});
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../Resources/FeedFilter.js'),'utf8');
function fixture({path='/',search='',clock=0,lang='en',rootPresent=true,mainPresent=true,password=false,articles=[],jsonScripts=[],fetchImpl=null,navLinks=[],loginLink=false,intersection=null}={}) {
  let observer,observerOptions;
  const events = {};
  const statuses = [];
  const attrs = new Map(lang ? [['lang',lang]] : []);
  const root = {getAttribute:k=>attrs.get(k)||null,setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k),appendChild:s=>{s.parentNode=root;root.styleText=s.textContent;}};
  const injected=[];
  const main = {injected,appendChild:n=>{n.parentNode=main;injected.push(n);return n;},querySelector:s=>s==='[data-instagram-caught-up]'?injected.find(n=>n.attrs?.has('data-instagram-caught-up'))||null:null,contains:a=>articles.includes(a) && !a.outside,querySelectorAll:()=>articles.filter(a=>a.div).map(a=>({getAttribute:()=>'/p/ABC/',hasAttribute:()=>false,querySelector:()=>null,closest:()=>null,parentElement:a.linkParent||a}))};
  for(const a of articles)if(a.div)a.parentElement=main;
  const document = {
    documentElement:rootPresent?root:null,
    createElement:()=>{const attrs=new Map();const n={textContent:'',parentNode:null,attrs,children:[],setAttribute:(k,v)=>attrs.set(k,String(v)),getAttribute:k=>attrs.has(k)?attrs.get(k):null,appendChild:c=>{n.children.push(c);return c;},remove:()=>{const i=injected.indexOf(n);if(i>=0)injected.splice(i,1);}};return n;},
    querySelector:s=>s==='main'?(mainPresent?main:null):s==='[data-instagram-caught-up]'?main.querySelector(s):s==='main a[href^="/accounts/login"]'?(loginLink?{}:null):s==='input[type="password"]'?(password?{}:null):null,
    querySelectorAll:s=>s==='article'?articles.filter(a=>!a.div):s==='script[type="application/json"]'?jsonScripts:s==='a[href]'?navLinks:s==='input[type="password"]'?(password?[{closest:()=>(password==='dialog'?{}:null)}]:[]):[],addEventListener:(k,f)=>events[k]=f
  };
  const location = {protocol:'https:',port:'',hostname:'www.instagram.com',pathname:path,search,origin:'https://www.instagram.com',href:'https://www.instagram.com'+path+search};
  const bridge={};const posted=[];
  const window = {__instagramBoot:{policy:{handles:['alice'],revision:1},storiesSlot:true},__instagram:{on:(k,f)=>{(bridge[k]=bridge[k]||[]).push(f);},post:(type,p)=>{posted.push({type,...p});if(type==='status')statuses.push(p);}},addEventListener:(k,f)=>events[k]=f};
  if(fetchImpl)window.fetch=fetchImpl;if(intersection)window.IntersectionObserver=intersection;window.top=window;
  let historyCalls=0,scrollCalls=0,now=clock;const timers=[];window.innerHeight=800;window.scrollBy=()=>{scrollCalls++;};const context = {window,document,location,URL,Set,Date:{now:()=>now,parse:s=>Date.parse(s)},setTimeout:fn=>{timers.push(fn);return timers.length;},Element:class {},queueMicrotask,MutationObserver:class {constructor(f){observer=f;}observe(_,o){observerOptions=o;}},history:{pushState(){historyCalls++;},replaceState(){historyCalls++;}}};
  vm.runInNewContext(source,context);
  return {document,root,attrs,statuses,posted,events,window,context,setPolicy:p=>bridge.policy.forEach(f=>f(p)),refresh:()=>bridge.refresh.forEach(f=>f()),historyCalls:()=>historyCalls,scrollCalls:()=>scrollCalls,runTimer:async()=>{now+=1500;const fn=timers.shift();if(fn)fn();await Promise.resolve();},mutate:async(records)=>{now+=1000;observer(records);await Promise.resolve();},advance:ms=>{now+=ms;},notify:records=>observer(records),observerOptions:()=>observerOptions,runTimers:()=>{while(timers.length)timers.shift()();},timers};
}
function post(author='alice',text='A photo') {
  const attributes = new Map();
  const p = {author,text,video:false,reel:false,header:true,outside:false,
    contains:a=>false,
    get textContent(){return this.text;},
    getAttribute:k=>attributes.get(k)||null,setAttribute:(k,v)=>attributes.set(k,v),
    querySelectorAll(s) {if(s==='span,a')return (this.labels||[]).map(t=>typeof t==='string'?{textContent:t,closest:()=>null}:{textContent:t.text,closest:()=>t.inComments?{}:null});if(s==='header,[data-testid="sponsored-label"],[aria-label="Sponsored"]')return this.disclosure?[{querySelectorAll:()=>[{textContent:this.disclosure}]}]:[];if(s==='a[href*="/reel/"],a[href*="/reels/"]')return [...(this.reel?['/reel/X/']:[]),...(this.reelLinks||[])].map(h=>({getAttribute:()=>h}));if(s==='a[href]'||s==='a[href*="/p/"]') return [{getAttribute:()=>'/p/ABC/'},{getAttribute:()=>'/p/ABC/'}];if(s==='h2 a[href],h3 a[href]'&&this.heading)return [{getAttribute:()=>'/'+this.author+'/',textContent:this.author,closest:()=>null}];return [];},
    querySelector(s) {
      if(s==='img,video,a[href*="/p/"]'||s==='img,video')return {};
      if(s==='header,h2,h3')return this.header||this.heading?{}:null;
      if(s==='header') return this.header?{querySelectorAll:()=>[{getAttribute:()=>'/'+this.author+'/',textContent:this.author,closest:()=>null}],contains:()=>true}:null;
      if(s==='video') return this.video?{}:null;
      if(s==='time[datetime]') return this.datetime?{getAttribute:k=>k==='datetime'?this.datetime:null}:null;
      if(s==='[aria-label="Reel"],[aria-label="Reels"],[aria-label="Clip"]') return this.reelGlyph?{}:null;
      return this.reel?{}:null;
    }};
  return p;
}

test('actual DOM scan and observer revoke authors and video without membership evidence',async()=>{
 const a=post();const f=fixture({articles:[a]});assert.equal(a.getAttribute('data-following-approved'),'yes');
 a.author='bob';await f.mutate();assert.equal(a.getAttribute('data-following-approved'),'no');
 a.author='alice';a.video=true;await f.mutate();assert.equal(a.getAttribute('data-following-approved'),'no');
});
test('unknown attribution, ads and caption spoofs remain individually hidden',()=>{
 const a=post('bob','alice liked this');const b=post('alice','Sponsored');b.disclosure='Sponsored';const c=post();c.header=false;
 const f=fixture({articles:[a,b,c]});for(const p of [a,b,c])assert.equal(p.getAttribute('data-following-approved'),'no');
 assert.equal(f.attrs.get('data-following-mode'),'feed');
});
test('document-start root bootstrap and policy revocation',async()=>{
 const a=post();const f=fixture({rootPresent:false,articles:[a]});assert.equal(f.statuses.length,0);
 f.document.documentElement=f.root;await f.mutate();assert.equal(a.getAttribute('data-following-approved'),'yes');
 f.setPolicy({handles:[],revision:2});assert.equal(a.getAttribute('data-following-approved'),'no');assert.equal(f.statuses.at(-1).state,'needsFollowing');
});
test('initial application/json supplies automatic membership without imported list',()=>{
 const a=post();const f=fixture({articles:[a],jsonScripts:[{textContent:JSON.stringify({items:[{code:'ABC',user:{username:'alice',friendship_status:{following:true}}}]})}]});
 f.setPolicy({handles:[]});
 assert.equal(a.getAttribute('data-following-approved'),'yes');assert.equal(f.statuses.at(-1).metadataRecords,1);
});
test('fetch wrapper returns original promise and observes only official existing JSON',async()=>{
 const a=post();let calls=0;
 const response={url:'https://www.instagram.com/existing-response',headers:{get:k=>k==='content-type'?'application/json':null},clone:()=>({text:async()=>JSON.stringify({code:'ABC',user:{username:'alice',is_following:true}})})};
 const promise=Promise.resolve(response);
 const f=fixture({articles:[a],fetchImpl:()=>{calls++;return promise;}});f.setPolicy({handles:[]});f.advance(1000);// past the scan throttle
 assert.equal(a.getAttribute('data-following-approved'),'no');assert.equal(f.window.fetch('/existing-response'),promise);
 await Promise.resolve();await Promise.resolve();await Promise.resolve();await Promise.resolve();
 assert.equal(calls,1);assert.equal(a.getAttribute('data-following-approved'),'yes');
 assert.equal(f.statuses.at(-1).haveFollowing,true);
});
test('headerless heading attribution and modern div post candidates are recognized',()=>{
 const a=post();a.header=false;a.heading=true;a.div=true;
 const f=fixture({articles:[a]});assert.equal(a.getAttribute('data-following-approved'),'yes');assert.equal(f.statuses.at(-1).postCandidates,1);
});
test('membership-null metadata requests evidence, language hides only posts, inbox articles preserved',()=>{
 const a=post();const f=fixture({articles:[a],jsonScripts:[{textContent:JSON.stringify({code:'ABC',user:{username:'alice'}})}]});
 f.setPolicy({handles:[]});assert.equal(f.statuses.at(-1).reason,'following-unavailable');
 const b=post();const g=fixture({lang:'fr',articles:[b]});assert.equal(b.getAttribute('data-following-approved'),'no');assert.equal(g.attrs.get('data-following-mode'),'feed');assert.equal(g.statuses.at(-1).reason,'unsupported-language');
 const c=post();const h=fixture({path:'/direct/inbox/',articles:[c]});assert.equal(c.getAttribute('data-following-approved'),null);
});
test('fresh follow evidence replaces stale negative evidence and changed JSON scripts reparse',()=>{
 const r=new Map();ingest({code:'ABC',user:{username:'alice',is_following:false}},r);ingest({code:'ABC',user:{username:'alice',is_following:true}},r);assert.equal(r.get('ABC').following,true);
 const script={textContent:JSON.stringify({code:'ABC',user:{username:'alice',is_following:false}})};const a=post();const f=fixture({articles:[a],jsonScripts:[script]});assert.equal(a.getAttribute('data-following-approved'),'no');
 script.textContent=JSON.stringify({code:'ABC',user:{username:'alice',is_following:true}});f.refresh();assert.equal(a.getAttribute('data-following-approved'),'yes');
});
test('organic caption label words are not ad disclosures',()=>{
 const a=post('alice','I hate sponsored posts and advertisements. Suggested for you is annoying.');
 const f=fixture({articles:[a]});assert.equal(a.getAttribute('data-following-approved'),'yes');
 a.disclosure='Sponsored';f.refresh();assert.equal(a.getAttribute('data-following-approved'),'no');
});
test('profile grid tiles remain untouched while feed divs are filtered',()=>{
 const a=post();a.div=true;a.header=false;
 const f=fixture({path:'/alice/',articles:[a]});assert.equal(a.getAttribute('data-following-approved'),null);assert.equal(f.statuses.at(-1).postCandidates,0);
});
test('partial video records preserve known product and following, fresh following wins',()=>{
 const r=new Map();ingest({code:'ABC',product_type:'feed',media_type:2,user:{username:'alice',is_following:true}},r);
 ingest({code:'ABC',media_type:2,user:{username:'alice'}},r);assert.equal(r.get('ABC').unknownVideo,false);assert.equal(r.get('ABC').following,true);
 ingest({code:'ABC',user:{username:'alice',is_following:false}},r);assert.equal(r.get('ABC').following,false);
 ingest({code:'ABC',user:{username:'alice',is_following:true}},r);assert.equal(r.get('ABC').following,true);
});
test('GraphQL followed_by_viewer indicates membership, follows_viewer does not',()=>{
 const r=new Map();ingest({shortcode:'ABC',owner:{username:'alice',followed_by_viewer:true,follows_viewer:false}},r);assert.equal(r.get('ABC').following,true);
 ingest({shortcode:'DEF',owner:{username:'bob',follows_viewer:true}},r);assert.equal(r.get('DEF').following,null);
});
test('placement suggestion clears on explicit safe feed, intrinsic ads stay excluded, zero ad ID safe',()=>{
 const r=new Map();ingest({suggested_posts:[{code:'ABC',user:{username:'alice',is_following:true}}]},r);assert.equal(r.get('ABC').bad,true);
 ingest({code:'ABC',is_suggested:false,user:{username:'alice'}},r);assert.equal(r.get('ABC').bad,false);
 ingest({code:'ABC',is_ad:true,user:{username:'alice'}},r);ingest({code:'ABC',user:{username:'alice'}},r);assert.equal(r.get('ABC').bad,true);
 ingest({media_or_ad:{code:'DEF',ad_id:'0',user:{username:'bob',is_following:true}}},r);assert.equal(r.get('DEF').bad,false);
});
test('avatar in first attribution row does not disqualify followed author',()=>{
 const a=post();a.header=false;a.firstElementChild={querySelector:()=>null,querySelectorAll:()=>[{getAttribute:()=>'/alice/',textContent:'alice'}]};
 const f=fixture({articles:[a]});assert.equal(a.getAttribute('data-following-approved'),'yes');
});
test('div detection climbs past media caption links to validated author boundary',()=>{
 const card=post();card.div=true;card.heading=true;card.header=false;
 const inner=post('bob','caption');inner.header=false;inner.parentElement=card;card.linkParent=inner;card.contains=()=>true;
 const f=fixture({articles:[card]});assert.equal(card.getAttribute('data-following-approved'),'yes');assert.equal(f.statuses.at(-1).postCandidates,1);
});
test('bounded parser accepts anti-prefix JSON and newline incremental records',()=>{
 const r=new Map();assert.equal(parse('  for (;;);\n'+JSON.stringify({code:'ABC',user:{username:'alice',is_following:true}}),r),true);
 assert.equal(parse(JSON.stringify({code:'DEF',user:{username:'bob',is_following:false}})+'\n'+JSON.stringify({code:'GHI',user:{username:'carol'}}),r),true);
 assert.equal(r.get('ABC').following,true);assert.equal(r.get('DEF').following,false);assert.equal(r.get('GHI').following,null);
});
test('javascript MIME existing response ingests and diagnostics contain structure only',async()=>{
 const response={url:'https://www.instagram.com/existing-response',headers:{get:k=>k==='content-type'?'application/x-javascript':null},clone:()=>({text:async()=>JSON.stringify({code:'ABC',media_type:1,user:{username:'alice',is_following:true,friendship_status:{following:true}}})})};
 const a=post();const f=fixture({articles:[a],fetchImpl:()=>Promise.resolve(response)});f.window.fetch('/existing-response');
 await Promise.resolve();await Promise.resolve();await Promise.resolve();await Promise.resolve();
 const d=f.window.__instagramFilterDiagnostics();assert.equal(d.recordFollowingTrue,1);assert.equal(d.matchedRecords,1);
 assert.ok(d.schemas[0].userFields.includes('is_following'));
 const text=JSON.stringify(d);assert.equal(text.includes('alice'),false);assert.equal(text.includes('ABC'),false);assert.equal(text.includes('https:'),false);
});
test('username-prefixed post links match exact shortcode without accepting arbitrary suffixes or external URLs',()=>{
 assert.equal(code('/alice/p/ABC/'),'ABC');assert.equal(code('/alice/p/ABC/comments/'),'ABC');assert.equal(code('https://evil.example/alice/p/ABC/'),null);
 assert.equal(code('/accounts/p/ABC/'),null);
});
test('collaborator header allows metadata owner among attribution candidates only',()=>{
 assert.equal(classify({authors:['alice','bob']},new Set(),{author:'bob',following:true}),true);
 assert.equal(classify({authors:['alice','bob']},following,{author:'carol',following:true}),false);
 assert.equal(classify({authors:['alice','bob']},following,{author:'bob',following:false}),false);
});
test('nested modern attribution row with avatars and collaborators excludes later comment links',()=>{
 const a=post();a.header=false;
 const link=name=>({getAttribute:()=>'/'+name+'/',textContent:name});
 const row={tagName:'DIV',children:[],querySelector:()=>null,querySelectorAll:()=>[link('alice'),link('bob')]};
 const wrapper={tagName:'DIV',children:[row,{tagName:'DIV'},{tagName:'DIV'}],querySelector:()=>null,querySelectorAll:()=>[link('alice'),link('bob'),...Array.from({length:6},()=>link('carol'))]};
 a.children=[wrapper];a.firstElementChild=wrapper;
 const old=a.querySelectorAll;a.querySelectorAll=function(s){if(s==='a[href]')return [{getAttribute:()=>'/bob/p/ABC/'}];return old.call(this,s);};
 const f=fixture({articles:[a],jsonScripts:[{textContent:JSON.stringify({code:'ABC',user:{username:'bob',is_following:true}})}]});
 f.setPolicy({handles:[]});assert.equal(a.getAttribute('data-following-approved'),'yes');
});
test('public post identity subroutes map only recognized exact suffixes',()=>{
 for(const suffix of ['liked_by/','comments/','c/123/','embed/'])assert.equal(code('/p/ABC/'+suffix),'ABC');
 for(const suffix of ['unknown/','comments/123/','c/123/extra/'])assert.equal(code('/p/ABC/'+suffix),null);
 assert.equal(code('/bob/p/ABC/liked_by/'),'ABC');
});
test('subroute identity requires scoped attribution; captions and multiple post IDs cannot approve',()=>{
 const a=post();const prior=a.querySelectorAll;a.querySelectorAll=function(s){if(s==='a[href]')return [{getAttribute:()=>'/alice/p/ABC/liked_by/'}];return prior.call(this,s);};
 const f=fixture({articles:[a],jsonScripts:[{textContent:JSON.stringify({code:'ABC',user:{username:'alice',is_following:true}})}]});assert.equal(a.getAttribute('data-following-approved'),'yes');
 a.header=false;a.text='alice caption';f.refresh();assert.equal(a.getAttribute('data-following-approved'),'no');
 a.header=true;a.querySelectorAll=function(s){if(s==='a[href]')return [{getAttribute:()=>'/p/ABC/'},{getAttribute:()=>'/p/DEF/'}];return prior.call(this,s);};f.refresh();assert.equal(a.getAttribute('data-following-approved'),'no');
});
test('blocked SPA history destinations are rejected before navigation; other history preserved',()=>{
 const f=fixture();f.context.history.pushState({},'','/reels/');f.context.history.replaceState({},'','/clips/');assert.equal(f.historyCalls(),0);
 f.context.history.pushState({},'','/direct/inbox/');assert.equal(f.historyCalls(),1);
});
test('logged-out landing recognized by original login link without password field',()=>{
 const f=fixture({loginLink:true});assert.equal(f.statuses.at(-1).state,'login');assert.equal(f.statuses.at(-1).reason,'login');
});
test('Following hint uses only exact official site-provided root variant link',()=>{
 const link=href=>({getAttribute:()=>href});
 const f=fixture({navLinks:[link('/?variant=following&unwanted=private-value')]});const d=f.window.__instagramFilterDiagnostics();assert.equal(d.followingFeedAvailable,true);assert.equal(d.followingRoute,'/?variant=following');assert.equal(JSON.stringify(d).includes('private-value'),false);
 const g=fixture({navLinks:[link('https://evil.example/?variant=following'),link('/alice/?variant=following')]});assert.equal(g.window.__instagramFilterDiagnostics().followingFeedAvailable,false);
});
test('SECTION caption links never become author attribution',()=>{
 const a=post();a.header=false;const caption={tagName:'SECTION',children:[],querySelector:()=>null,querySelectorAll:()=>[{getAttribute:()=>'/alice/',textContent:'alice'}]};
 a.children=[caption];a.firstElementChild=caption;const f=fixture({articles:[a]});assert.equal(a.getAttribute('data-following-approved'),'no');
});
test('exact accessible Reels buttons blocked, caption words and unrelated buttons preserved',()=>{
 const f=fixture();let prevented=0;
 const button={getAttribute:()=> 'Reels'};const target=new f.context.Element();target.closest=s=>s==='button,[role="button"]'?button:null;
 f.events.click({target,preventDefault(){prevented++;},stopImmediatePropagation(){}});assert.equal(prevented,1);
 button.getAttribute=()=> 'Share sponsored reels discussion';f.events.click({target,preventDefault(){prevented++;},stopImmediatePropagation(){}});assert.equal(prevented,1);
});
test('feed filtering never scrolls the page automatically',async()=>{
 const f=fixture({articles:[post('bob')]});
 for(let i=0;i<8;i++)await f.runTimer();assert.equal(f.scrollCalls(),0);
 assert.ok(f.root.styleText.includes('overflow-anchor:none!important'));
});
test('intrinsically excluded Reels without membership do not report following-unavailable',()=>{
 const a=post();a.reel=true;const f=fixture({articles:[a]});f.setPolicy({handles:[]});
 assert.notEqual(f.statuses.at(-1).reason,'following-unavailable');assert.equal(a.getAttribute('data-following-approved'),'no');
});

test('caught-up requires dated eligible older feed content, never missing data or Reels',()=>{
 const {caughtUp}=require('../Resources/FeedFilter.js');const now=2000000;
 assert.equal(caughtUp([],now),false);
 assert.equal(caughtUp([{following:true,takenAt:now-86400}],now),false);
 assert.equal(caughtUp([{following:true,takenAt:now-3*86400,reel:true}],now),false);
 assert.equal(caughtUp([{following:false,takenAt:now-3*86400}],now),false);
 assert.equal(caughtUp([{following:true,takenAt:now-3*86400}],now),true);
});

test('header customization accepts only leaf title text and never a page container',()=>{
 const {safeHeaderTitle}=require('../Resources/FeedFilter.js');
 assert.equal(safeHeaderTitle({tagName:'DIV',children:[],textContent:'Following'}),false);
 assert.equal(safeHeaderTitle({tagName:'SPAN',children:[{}],textContent:'Following'}),false);
 assert.equal(safeHeaderTitle({tagName:'SPAN',children:[],textContent:'Following'}),true);
 assert.equal(safeHeaderTitle({tagName:'SPAN',children:[],textContent:'Some Following caption'}),false);
});

test('unresolved cards retain layout until authoritative membership arrives',async()=>{
 const a=post('bob');const script={textContent:'{}'};const f=fixture({articles:[a],jsonScripts:[script]});
 assert.equal(a.getAttribute('data-following-approved'),'no');assert.equal(a.getAttribute('data-following-pending'),'yes');
 script.textContent=JSON.stringify({code:'ABC',user:{username:'bob',is_following:false},media_type:1});await f.mutate();
 assert.equal(a.getAttribute('data-following-approved'),'no');assert.equal(a.getAttribute('data-following-pending'),'no');
});

test('intentional profile and post browsing permits unfollowed-self and older photos while Reels stay blocked',()=>{
 assert.equal(classify({authors:['me']},new Set(),{author:'me',following:false,takenAt:1},true),true);
 assert.equal(classify({authors:['me'],reel:true},new Set(),{author:'me',following:false},true),false);
 assert.equal(classify({authors:['me']},new Set(),{author:'me',following:false},false),false);
});

test('Home click from profile always navigates to the Following feed',()=>{
 const f=fixture({path:'/me/'});let assigned=null,prevented=0;f.context.location.assign=url=>assigned=url;
 const a={href:'https://www.instagram.com/'};const target=new f.context.Element();target.closest=selector=>selector==='a[href]'?a:null;
 f.events.click({target,preventDefault(){prevented++},stopImmediatePropagation(){}});
 assert.equal(assigned,'https://www.instagram.com/?variant=following');assert.equal(prevented,1);
});

test('search is restored but its media grid is suppressed and Reels stay blocked',()=>{
 assert.equal(route('/explore/'),'search');assert.equal(route('/explore/search/'),'search');
 const f=fixture({path:'/explore/'});assert.equal(f.attrs.get('data-following-mode'),'search');
 assert.ok(f.root.styleText.includes('data-instagram-search-media'));
 assert.equal(route('/reels/'),'blocked');
});
test('continuous older feed loads only on user downward scrolling near its cutoff',()=>{
 const {shouldContinueScroll}=require('../Resources/FeedFilter.js');
 assert.equal(shouldContinueScroll({mode:'feed',down:true,nearEnd:true,reachedCutoff:true}),true);
 for(const x of [{mode:'search'},{down:false},{nearEnd:false},{reachedCutoff:false}])assert.equal(shouldContinueScroll({mode:'feed',down:true,nearEnd:true,reachedCutoff:true,...x}),false);
});

test('search hides a post tile while leaving account search results untouched',()=>{
 const marks=new Map();const tile={querySelector:()=>null,setAttribute:(k,v)=>marks.set(k,v)};
 const media={getAttribute:()=>'/p/ABC/',closest:()=>null,parentElement:tile};
 const accountMarks=new Map();const account={getAttribute:()=>'/alice/',closest:()=>null,parentElement:{querySelector:()=>null,setAttribute:(k,v)=>accountMarks.set(k,v)}};
 fixture({path:'/explore/',navLinks:[media,account]});assert.equal(marks.has('data-instagram-search-media'),true);assert.equal(accountMarks.size,0);
});

test('Home interception does not overwrite Instagram older-feed links',()=>{
 const f=fixture({path:'/?variant=following'});let assigned=null,prevented=0;f.context.location.assign=url=>assigned=url;
 const target=new f.context.Element();target.closest=s=>s==='a[href]'?{href:'https://www.instagram.com/?variant=past_posts'}:null;
 f.events.click({target,preventDefault(){prevented++},stopImmediatePropagation(){}});assert.equal(assigned,null);assert.equal(prevented,0);
});

test('pagination assist is limited to small empty end sentinels outside posts',()=>{
 const {paginationTarget}=require('../Resources/FeedFilter.js');const x={tag:'DIV',underMain:true,inPost:false,empty:true,media:false,height:0,top:730,bottom:730,viewport:778};
 assert.equal(paginationTarget(x),true);
 for(const change of [{underMain:false},{inPost:true},{media:true},{empty:false},{height:124},{top:2000,bottom:2000},{tag:'IMG'}])assert.equal(paginationTarget({...x,...change}),false);
});


test('Search media markers are cleared when navigating to Profile and Home',async()=>{
 const marks=new Map();const tile={querySelector:()=>null,setAttribute:(k,v)=>marks.set(k,v),removeAttribute:k=>marks.delete(k)};
 const media={getAttribute:()=>'/p/ABC/',closest:()=>null,parentElement:tile};
 const f=fixture({path:'/explore/',navLinks:[media]});
 assert.equal(marks.has('data-instagram-search-media'),true);
 const original=f.document.querySelectorAll.bind(f.document);
 f.document.querySelectorAll=selector=>selector==='[data-instagram-search-media]'?(marks.has('data-instagram-search-media')?[tile]:[]):original(selector);
 for(const path of ['/alice/','/']){
  f.context.location.pathname=path;f.context.location.href='https://www.instagram.com'+path;
  await f.mutate();assert.equal(marks.has('data-instagram-search-media'),false);
 }
});


test('Search reports idle to native only while idle and clears it for focus, queries, dialogs and other routes',async()=>{
 const f=fixture({path:'/explore/'});const input={value:'',getBoundingClientRect:()=>({bottom:56.4})};
 const original=f.document.querySelector.bind(f.document);let dialog=null;
 f.document.querySelector=selector=>selector.startsWith('input[placeholder')?input:selector==='[role="dialog"]'?dialog:original(selector);
 const idle=()=>f.posted.filter(m=>m.type==='searchIdle').at(-1);
 await f.mutate();assert.deepEqual(idle(),{type:'searchIdle',idle:true,top:56});assert.equal(f.attrs.get('data-instagram-search-idle'),'yes');
 f.document.activeElement=input;await f.mutate();assert.equal(idle().idle,false);
 f.document.activeElement=null;await f.mutate();assert.equal(idle().idle,true);
 input.value='alice';await f.mutate();assert.equal(idle().idle,false);assert.equal(f.attrs.has('data-instagram-search-idle'),false);
 input.value='';dialog={};await f.mutate();assert.equal(idle().idle,false);dialog=null;await f.mutate();assert.equal(idle().idle,true);
 const count=f.posted.filter(m=>m.type==='searchIdle').length;await f.mutate();assert.equal(f.posted.filter(m=>m.type==='searchIdle').length,count);
 input.closest=()=>input;input.matches=()=>true;f.events.focusin({target:input});assert.equal(idle().idle,false);await f.mutate();assert.equal(idle().idle,false);
 f.context.location.pathname='/alice/';f.context.location.href='https://www.instagram.com/alice/';await f.mutate();assert.equal(idle().idle,false);assert.equal(f.attrs.has('data-instagram-search-idle'),false);
});

test('filter status and the controls entry travel as typed bridge messages without page colours',async()=>{
 const f=fixture({articles:[post()]});const status=f.posted.filter(m=>m.type==='status').at(-1);
 assert.equal(status.state,'filtered');assert.equal(status.shown,1);assert.equal('backgroundRGB' in status,false);
 let appended=null;const menu={textContent:'Settings',querySelector:()=>null,appendChild:n=>appended=n};
 const original=f.document.querySelectorAll;f.document.querySelectorAll=s=>s==='[role="menu"]'?[menu]:original(s);
 f.document.createElement=()=>({setAttribute(){},textContent:''});await f.mutate();
 assert.equal(appended.textContent,'Following filter settings');appended.onclick();assert.deepEqual(f.posted.at(-1),{type:'openControls'});
});

test('Following feed keeps the stories spacer sized by native CSS and reports its document position',async()=>{
 const a=post();a.div=true;const f=fixture({path:'/',articles:[a]});
 f.context.location.search='?variant=following';f.context.location.href='https://www.instagram.com/?variant=following';
 let slot=null;const main=a.parentElement;
 main.insertBefore=(node,before)=>{assert.equal(before,a);slot=node;};
 f.document.createElement=()=>({attrs:new Map(),style:{},setAttribute(k,v){this.attrs.set(k,v);},getBoundingClientRect:()=>({top:44})});
 const original=f.document.querySelector.bind(f.document);
 f.document.querySelector=s=>s==='[data-instagram-stories-slot]'?slot:original(s);
 f.window.scrollY=100;await f.mutate();
 assert.ok(slot.attrs.has('data-instagram-stories-slot'));assert.equal(slot.style.height,'var(--native-stories-height,0px)');
 assert.deepEqual(f.posted.filter(m=>m.type==='storiesSlot'),[{type:'storiesSlot',top:144}]);
 await f.mutate();assert.equal(f.posted.filter(m=>m.type==='storiesSlot').length,1);
});

test('only sign-in routes are login; Notifications, settings and change password are not',()=>{
 for(const p of ['/accounts/login/','/accounts/emailsignup/','/accounts/signup/phone/','/accounts/password/reset/','/accounts/onetap/','/accounts/logout/','/challenge/abc/','/checkpoint/','/consent/','/oauth/authorize/','/two_factor/','/Accounts/Login/'])assert.equal(route(p),'login',p);
 for(const p of ['/accounts/activity/','/accounts/edit/','/accounts/settings/','/accounts/password/change/','/accounts/privacy_and_security/','/accountsx/'])assert.notEqual(route(p),'login',p);
});
test('FeedFilter login routes match the shared route table (Bridge.js and RouteClassifier.swift)',()=>{
 const {loginRoute}=require('../Resources/FeedFilter.js');
 const table=JSON.parse(fs.readFileSync(require.resolve('./route-fixtures.json'),'utf8'));
 let checked=0;
 for(const [path,kind] of table.classify){const p=new URL(path,'https://www.instagram.com').pathname;assert.equal(loginRoute(p),kind==='login',path);checked++;}
 assert.ok(checked>40);
});
test('Notifications and settings pages report their status without login, change password included',()=>{
 for(const path of ['/accounts/activity/','/accounts/edit/'])assert.notEqual(fixture({path}).statuses.at(-1).state,'login',path);
 assert.notEqual(fixture({path:'/accounts/password/change/',password:true}).statuses.at(-1).state,'login');
 assert.equal(fixture({path:'/accounts/password/reset/',password:true}).statuses.at(-1).state,'login');
 assert.equal(fixture({path:'/accounts/login/'}).statuses.at(-1).state,'login');
 assert.equal(fixture({path:'/alice/',password:true}).statuses.at(-1).state,'login');
});

// Following-feed policy: Instagram decides membership; only ads, suggestions, Reels and the two-day window hide a card.
const FOLLOWING='?variant=following';
const rec=(extra={})=>JSON.stringify({code:'ABC',user:{username:'alice'},...extra});
test('Following feed shows cards with no metadata, no author and no follow evidence',()=>{
 assert.equal(classify({authors:['bob']},new Set(),null,false,true),true);
 assert.equal(classify({authors:[]},new Set(),null,false,true),true);
 assert.equal(classify({authors:['alice','bob'],ambiguousIdentity:true},new Set(),null,false,true),true);
 assert.equal(classify({authors:['alice']},new Set(),{author:'carol',following:null},false,true),true);
 const a=post('bob');const f=fixture({search:FOLLOWING,articles:[a]});f.setPolicy({handles:[]});
 assert.equal(a.getAttribute('data-following-approved'),'yes');
 const b=post();b.header=false;fixture({search:FOLLOWING,articles:[b]});assert.equal(b.getAttribute('data-following-approved'),'yes');
});
test('Following feed shows video cards with no metadata and unknownVideo metadata',()=>{
 assert.equal(classify({authors:['alice'],video:true},new Set(),null,false,true),true);
 const r=new Map();ingest({code:'ABC',user:{username:'alice'},media_type:2,product_type:'something'},r);assert.equal(r.get('ABC').unknownVideo,true);
 assert.equal(classify({authors:['alice'],video:true},new Set(),r.get('ABC'),false,true),true);
 const a=post('bob');a.video=true;fixture({search:FOLLOWING,articles:[a]});assert.equal(a.getAttribute('data-following-approved'),'yes');
});
test('Following feed shows explicit following:false metadata (Instagram already decided membership); home variant hides it',()=>{
 const m={author:'alice',following:false};
 assert.equal(classify({authors:['alice']},new Set(['alice']),m,false,true),true);
 assert.equal(classify({authors:['alice']},new Set(['alice']),m,false,false),false);
 const a=post();fixture({search:FOLLOWING,articles:[a],jsonScripts:[{textContent:rec({is_following:false})}]});assert.equal(a.getAttribute('data-following-approved'),'yes');
});
test('Following feed still hides ads, suggested posts and Reels',()=>{
 for(const f of [{reel:true},{promotional:true},{suggested:true}])assert.equal(classify({authors:['alice'],...f},new Set(['alice']),{author:'alice',following:true},false,true),false);
 for(const obj of [{is_ad:true},{is_suggested:true},{product_type:'clips'},{product_type:'reels'},{ad_id:'123'}]){
  const r=new Map();ingest({code:'ABC',user:{username:'alice',is_following:true},...obj},r);
  assert.equal(classify({authors:['alice']},new Set(['alice']),r.get('ABC'),false,true),false,JSON.stringify(obj));
 }
 const r=new Map();ingest({ad_media:{code:'ABC',user:{username:'alice'}}},r);assert.equal(classify({authors:['alice']},new Set(),r.get('ABC'),false,true),false);
 const reel=post();reel.reel=true;const ad=post();ad.disclosure='Sponsored';const sug=post();sug.disclosure='Suggested for you';
 const f=fixture({search:FOLLOWING,articles:[reel,ad,sug]});
 for(const p of [reel,ad,sug])assert.equal(p.getAttribute('data-following-approved'),'no');
 assert.equal(f.statuses.at(-1).shown,0);
});
test('home variant and other feeds keep the evidence requirement',()=>{
 for(const search of ['','?variant=home']){
  const a=post('bob');const b=post();b.video=true;const c=post();
  const f=fixture({search,articles:[a,b,c]});
  assert.equal(a.getAttribute('data-following-approved'),'no');assert.equal(b.getAttribute('data-following-approved'),'no');assert.equal(c.getAttribute('data-following-approved'),'yes');
  f.setPolicy({handles:[]});assert.equal(f.statuses.at(-1).state,'needsFollowing');
 }
 assert.equal(classify({authors:['bob']},new Set(['alice']),null,false,false),false);
 assert.equal(classify({authors:['alice'],video:true},new Set(['alice']),null,false,false),false);
});
test('Following feed reports filtered, never needsFollowing or following-unavailable',()=>{
 const a=post('bob');const b=post();const f=fixture({search:FOLLOWING,articles:[a,b],jsonScripts:[{textContent:rec()}]});
 f.setPolicy({handles:[]});
 const s=f.statuses.at(-1);assert.equal(s.state,'filtered');assert.equal(s.reason,'filtered');assert.equal(s.shown,2);
 const c=post();c.header=false;const g=fixture({search:FOLLOWING,articles:[c]});assert.equal(g.statuses.at(-1).state,'filtered');assert.notEqual(g.statuses.at(-1).reason,'unrecognized-posts');
 const r=post();r.reel=true;const h=fixture({search:FOLLOWING,articles:[r]});h.setPolicy({handles:[]});assert.equal(h.statuses.at(-1).state,'filtered');
});
test('two-day window still hides old posts on the Following feed and diagnostics label it older-than-window',()=>{
 const now=Date.now()/1000;
 assert.equal(classify({authors:['alice']},new Set(),{author:'alice',following:true,takenAt:now-3*86400},false,true),false);
 assert.equal(classify({authors:['alice']},new Set(),{author:'alice',following:true,takenAt:now-3600},false,true),true);
 const old=post(),fresh=post();// following:false: Instagram decides membership here, so an explicit negative still dates the card
 const f=fixture({search:FOLLOWING,clock:1e12,articles:[old],jsonScripts:[{textContent:rec({taken_at:1,is_following:false})}]});
 assert.equal(old.getAttribute('data-following-approved'),'no');
 assert.equal(f.window.__instagramFilterDiagnostics().cards[0].reason,'older-than-window');
 const g=fixture({search:FOLLOWING,clock:1e12,articles:[fresh],jsonScripts:[{textContent:rec({taken_at:1e9-60})}]});
 assert.equal(fresh.getAttribute('data-following-approved'),'yes');assert.equal(g.window.__instagramFilterDiagnostics().cards[0].reason,'approved');
});
test('diagnostics card reasons on the Following feed: approved, blocked-ad, blocked-reel',()=>{
 const a=post('bob');const f=fixture({search:FOLLOWING,articles:[a]});assert.equal(f.window.__instagramFilterDiagnostics().cards[0].reason,'approved');
 const r=post();r.reel=true;assert.equal(fixture({search:FOLLOWING,articles:[r]}).window.__instagramFilterDiagnostics().cards[0].reason,'blocked-reel');
 const d=post();d.disclosure='Sponsored';assert.equal(fixture({search:FOLLOWING,articles:[d]}).window.__instagramFilterDiagnostics().cards[0].reason,'blocked-ad');
 const h=post('bob');assert.equal(fixture({articles:[h]}).window.__instagramFilterDiagnostics().cards[0].reason,'following-unavailable');
});

// Following-feed structural signals: a card shows there without matched metadata, so the card itself must carry ad, Reel and age evidence.
test('Following feed hides a headerless card whose disclosure label sits outside a header; comment text and home variant are unaffected',()=>{
 const ad=post();ad.header=false;ad.labels=['alice','Sponsored'];const sug=post();sug.header=false;sug.labels=['Suggested posts'];
 const comment=post();comment.header=false;comment.labels=[{text:'Sponsored',inComments:true}];const caption=post();caption.header=false;caption.labels=['I hate sponsored posts'];
 const f=fixture({search:FOLLOWING,articles:[ad,sug,comment,caption]});
 assert.equal(ad.getAttribute('data-following-approved'),'no');assert.equal(sug.getAttribute('data-following-approved'),'no');
 assert.equal(comment.getAttribute('data-following-approved'),'yes');assert.equal(caption.getAttribute('data-following-approved'),'yes');
 assert.equal(f.window.__instagramFilterDiagnostics().cards[0].reason,'blocked-ad');
 const home=post();home.labels=['Suggested posts'];fixture({articles:[home]});assert.equal(home.getAttribute('data-following-approved'),'yes');// non-Following feeds read header labels only, as before
});
test('Following feed hides an unmatched /p/ video card that carries a Reel glyph; a plain unmatched video still shows',()=>{
 for(const label of ['Reel','Reels','Clip']){
  const r=post();r.video=true;r.reelGlyph=label;const f=fixture({search:FOLLOWING,articles:[r]});
  assert.equal(r.getAttribute('data-following-approved'),'no');assert.equal(r.getAttribute('data-following-pending'),'no');
  assert.equal(f.window.__instagramFilterDiagnostics().cards[0].reason,'blocked-reel');
 }
 const v=post();v.video=true;fixture({search:FOLLOWING,articles:[v]});assert.equal(v.getAttribute('data-following-approved'),'yes');
});
test('Following feed hides a card with several post codes when any of their records is an ad or a Reel',()=>{
 const two=()=>{const a=post();const prior=a.querySelectorAll;a.querySelectorAll=function(s){if(s==='a[href]')return [{getAttribute:()=>'/p/ABC/'},{getAttribute:()=>'/p/DEF/'}];return prior.call(this,s);};return a;};
 const clean=two();fixture({search:FOLLOWING,articles:[clean],jsonScripts:[{textContent:JSON.stringify([{code:'ABC',user:{username:'alice'}},{code:'DEF',user:{username:'bob'}}])}]});
 assert.equal(clean.getAttribute('data-following-approved'),'yes');
 for(const bad of [{product_type:'clips'},{is_ad:true}]){
  const a=two();const f=fixture({search:FOLLOWING,articles:[a],jsonScripts:[{textContent:JSON.stringify([{code:'ABC',user:{username:'alice'}},{code:'DEF',user:{username:'bob'},...bad}])}]});
  assert.equal(a.getAttribute('data-following-approved'),'no',JSON.stringify(bad));
  assert.equal(f.window.__instagramFilterDiagnostics().cards[0].reason,bad.is_ad?'blocked-ad':'blocked-reel');
 }
});
test('Following feed applies the two-day window to unmatched cards from their own time element and shows the caught-up card',()=>{
 const old=post();old.datetime='2001-09-06T01:46:40.000Z';const fresh=post();fresh.datetime='2001-09-09T01:00:00.000Z';
 const f=fixture({search:FOLLOWING,clock:1e12,articles:[fresh,old]});// now = 2001-09-09T01:46:40Z
 assert.equal(fresh.getAttribute('data-following-approved'),'yes');
 assert.equal(old.getAttribute('data-following-approved'),'no');assert.equal(old.getAttribute('data-following-pending'),'no');
 assert.equal(f.window.__instagramFilterDiagnostics().cards[1].reason,'older-than-window');
 const banner=f.document.querySelector('[data-instagram-caught-up]');assert.ok(banner);
 banner.children.find(n=>n.getAttribute('data-part')==='older').onclick();
 // Older posts are revealed below the card, which stays where it is with its button gone.
 assert.equal(old.getAttribute('data-following-approved'),'yes');assert.equal(f.document.querySelector('[data-instagram-caught-up]'),banner);assert.equal(banner.getAttribute('data-older-shown'),'');
 const undated=post();const g=fixture({search:FOLLOWING,clock:1e12,articles:[undated]});
 assert.equal(undated.getAttribute('data-following-approved'),'yes');assert.equal(g.document.querySelector('[data-instagram-caught-up]'),null);
 const bad=post();bad.datetime='not a date';fixture({search:FOLLOWING,clock:1e12,articles:[bad]});assert.equal(bad.getAttribute('data-following-approved'),'yes');
 const home=post();home.datetime='2001-09-06T01:46:40.000Z';const h=fixture({clock:1e12,articles:[home]});// non-Following feeds keep the metadata-only cutoff
 assert.equal(home.getAttribute('data-following-approved'),'yes');assert.equal(h.document.querySelector('[data-instagram-caught-up]'),null);
});

function followingCard(links,extra={}){const a=post();a.reelLinks=links;Object.assign(a,extra);return a;}
function followingDiag(a){const f=fixture({search:'?variant=following',articles:[a]});const d=f.window.__instagramFilterDiagnostics();return {f,card:d.cards[0]};}
test('Following-feed photo with music audio link is shown, not mistaken for a Reel',()=>{
 const a=followingCard(['/reels/audio/123/']);const {f,card}=followingDiag(a);
 assert.equal(a.getAttribute('data-following-approved'),'yes');assert.equal(card.reelSignal,null);assert.notEqual(card.reason,'blocked-reel');
 assert.equal(/a\[href\^="\/reels"\]:not\(\[href\^="\/reels\/audio\/"\]\)/.test(f.root.styleText),true);
});
test('Following-feed card with Reel permalink stays hidden and reports permalink',()=>{
 const a=followingCard(['/reel/ABC/']);const {card}=followingDiag(a);
 assert.equal(a.getAttribute('data-following-approved'),'no');assert.equal(card.reelSignal,'permalink');assert.equal(card.reason,'blocked-reel');
});
test('Following-feed card with /reels/ nav link stays hidden and reports reels-link; audio plus reels still hidden',()=>{
 const a=followingCard(['/reels/']);const {card}=followingDiag(a);
 assert.equal(a.getAttribute('data-following-approved'),'no');assert.equal(card.reelSignal,'reels-link');
 const b=followingCard(['/reels/audio/9/','/reels/']);assert.equal(followingDiag(b).card.reelSignal,'reels-link');assert.equal(b.getAttribute('data-following-approved'),'no');
});
test('reelSignal reports glyph, and null for ordinary cards',()=>{
 const g=followingCard([],{reelGlyph:true});assert.equal(followingDiag(g).card.reelSignal,'glyph');assert.equal(g.getAttribute('data-following-approved'),'no');
 assert.equal(followingDiag(followingCard([])).card.reelSignal,null);
});

// --- Web-layer audit, package D (FeedFilter) and B2 ---
const ff=require('../Resources/FeedFilter.js');
const withLinks=(a,hrefs)=>{const prior=a.querySelectorAll;a.querySelectorAll=function(s){if(s==='a[href]'||s==='a[href*="/p/"]')return hrefs.map(h=>({getAttribute:()=>h}));return prior.call(this,s);};return a;};
test('D1: only /explore/ and /explore/search/ are Search; hashtag, location, people and keyword pages are content pages',()=>{
 for(const p of ['/explore/','/explore','/explore/search/','/explore/search/results/'])assert.equal(route(p),'search',p);
 for(const p of ['/explore/tags/cats/','/explore/locations/123/paris/','/explore/people/','/explore/search/keyword/'])assert.equal(route(p),'other',p);
 const f=fixture({path:'/explore/tags/cats/'});assert.equal(f.attrs.get('data-following-mode'),'other');// audit scratch: was "search", which hid every post
});
test('D1: a hashtag page keeps its post tiles and hides only Reel tiles',async()=>{
 const tile=(href,extra={})=>{const marks=new Map();return {marks,getAttribute:k=>k==='href'?href:marks.get(k)??null,hasAttribute:k=>marks.has(k),setAttribute:(k,v)=>marks.set(k,v),closest:()=>null,querySelector:s=>s==='img,video'?{}:extra.glyph&&s.includes('Clip')?{}:null};};
 const photo=tile('/p/PHOTO/'),reel=tile('/p/REEL1/'),glyph=tile('/p/GLYPH/',{glyph:true});
 const f=fixture({path:'/explore/tags/cats/',jsonScripts:[{textContent:JSON.stringify([{code:'PHOTO',user:{username:'bob'},product_type:'feed'},{code:'REEL1',user:{username:'bob'},product_type:'clips'}])}]});
 f.document.querySelector('main').querySelectorAll=()=>[photo,reel,glyph];await f.mutate();
 assert.equal(photo.marks.has('data-instagram-reel-tile'),false);assert.equal(photo.marks.has('data-instagram-search-media'),false);
 assert.equal(reel.marks.has('data-instagram-reel-tile'),true);assert.equal(glyph.marks.has('data-instagram-reel-tile'),true);
 assert.match(f.root.styleText,/,\[data-instagram-reel-tile\]\{display:none!important\}/);
});
test('D5: a profile article holding many post codes is left alone; a post page article linking other posts shows',()=>{
 // Audit scratch: a grid wrapped in <article> (3+ codes, no header) was hidden, so the profile went blank.
 const grid=withLinks(post(),['/p/A1/','/p/B2/','/p/C3/','/p/D4/']);grid.header=false;grid.text='';
 const f=fixture({path:'/alice/',articles:[grid]});assert.equal(grid.getAttribute('data-following-approved'),null);assert.notEqual(f.statuses.at(-1).reason,'unrecognized-posts');
 const three=withLinks(post(),['/p/A1/','/p/B2/','/p/C3/']);three.header=false;fixture({path:'/alice/',articles:[three]});assert.equal(three.getAttribute('data-following-approved'),'yes');
 const page=withLinks(post('bob'),['/p/ABC/','/p/DEF/']);fixture({path:'/p/ABC/',articles:[page]});assert.equal(page.getAttribute('data-following-approved'),'yes');
});
test('D5: profile and post pages hide only Reel and ad signals',()=>{
 assert.equal(classify({authors:[],ambiguousIdentity:true},new Set(),null,true),true);
 assert.equal(classify({authors:['bob'],video:true},new Set(),{author:'bob',following:false,unknownVideo:true,placement:true,intrinsic:false,bad:true},true),true);
 assert.equal(classify({authors:['bob']},new Set(),{author:'bob',intrinsic:true,placement:false,bad:true},true),false);
 for(const f of [{reel:true},{promotional:true},{suggested:true}])assert.equal(classify({authors:['bob'],...f},new Set(),null,true),false);
 assert.equal(classify({authors:['bob']},new Set(),{author:'bob',reel:true},true),false);
 const reel=post('bob');reel.reel=true;fixture({path:'/p/ABC/',articles:[reel]});assert.equal(reel.getAttribute('data-following-approved'),'no');
 const r=new Map();ingest({suggested_posts:[{code:'ABC',user:{username:'bob'}}]},r);
 const keyed=post('bob');fixture({path:'/p/ABC/',articles:[keyed],jsonScripts:[{textContent:JSON.stringify({suggested_posts:[{code:'ABC',user:{username:'bob'}}]})}]});assert.equal(keyed.getAttribute('data-following-approved'),'yes');
});
test('D6: new-format and absolute Reel links are blocked routes and hidden links; music links are kept but inert (B2)',()=>{
 for(const p of ['/alice/reel/ABC/','/alice/reels/','/alice/tv/X/','/reel/ABC/'])assert.equal(route(p),'blocked',p);
 for(const p of ['/alice/','/alice/tagged/','/explore/tags/reel/','/accounts/reels/'])assert.notEqual(route(p),'blocked',p);
 const f=fixture({path:'/alice/'});const css=f.root.styleText;
 for(const rule of ['a[href^="/"][href*="/reel/"]:not([href^="/explore/"])','a[href*="instagram.com/"][href*="/reel/"]','a[href*="instagram.com/reels"]:not([href*="/reels/audio/"])','a[href*="instagram.com/tv/"]','a[href^="/"][href*="/reels/"]:not([href*="/reels/audio/"])'])assert.ok(css.includes(rule),rule);
 assert.ok(css.includes('a[href*="/reels/audio/"]{pointer-events:none!important;cursor:default!important}'));
 let prevented=0;const target=new f.context.Element();target.closest=s=>s==='a[href]'?{href:'https://www.instagram.com/alice/reel/ABC/'}:null;
 f.events.click({target,preventDefault(){prevented++;},stopImmediatePropagation(){}});assert.equal(prevented,1);
 const svgLink={href:{baseVal:'/alice/reel/ABC/'},getAttribute:()=>'/alice/reel/ABC/'};target.closest=s=>s==='a[href]'?svgLink:null;
 f.events.click({target,preventDefault(){prevented++;},stopImmediatePropagation(){}});assert.equal(prevented,2);
});
test('D7: the ingest counter keeps rising after the record map reaches its 3000 cap',()=>{
 const r=new Map();const before=ff.ingestCount();ingest({items:Array.from({length:3100},(_,i)=>({code:'C'+i,user:{username:'u'+(i%50)}}))},r);
 assert.equal(r.size,3000);assert.equal(ff.ingestCount()-before,3100);
});
test('D8: observer targets that left the document are pruned, and a disconnected observer drops its targets',()=>{
 class IO{constructor(){} observe(){} unobserve(){} disconnect(){}}
 const f=fixture({intersection:IO});const node=(connected)=>({isConnected:connected,tagName:'DIV',getBoundingClientRect:()=>({height:0,top:0,bottom:0}),closest:()=>null,querySelector:()=>null,getAttribute:()=>null,textContent:''});
 const o=new f.window.IntersectionObserver(()=>{});for(let i=0;i<31;i++)o.observe(node(false));o.observe(node(true));
 assert.equal(o.originalTargets.size,1);assert.equal(f.window.__instagramFilterDiagnostics().intersectionTargets.length,1);
 o.disconnect();assert.equal(f.window.__instagramFilterDiagnostics().intersectionTargets.length,0);
});
test('D9: a non-English page no longer hides every Following-feed card; the evidence-based feed keeps the gate',()=>{
 const a=post();fixture({search:FOLLOWING,lang:'de',articles:[a]});assert.equal(a.getAttribute('data-following-approved'),'yes');// audit scratch: was "no"
 const ad=post();ad.disclosure='Sponsored';fixture({search:FOLLOWING,lang:'de',articles:[ad]});assert.equal(ad.getAttribute('data-following-approved'),'no');
 const r=post();fixture({search:FOLLOWING,lang:'de',articles:[r],jsonScripts:[{textContent:rec({product_type:'clips'})}]});assert.equal(r.getAttribute('data-following-approved'),'no');
 const b=post();fixture({lang:'de',articles:[b]});assert.equal(b.getAttribute('data-following-approved'),'no');
 const p=post('bob');fixture({path:'/p/ABC/',lang:'de',articles:[p]});assert.equal(p.getAttribute('data-following-approved'),'yes');
});
test('D9: a "suggested" JSON key alone does not hide a followed author on the Following feed; flags, ads and labels still do',()=>{
 const one=(json)=>{const r=new Map();ingest(json,r);return r.get('ABC');};
 const keyed=one({suggested_posts:[{code:'ABC',user:{username:'alice',is_following:true}}]});
 assert.equal(keyed.keyOnly,true);assert.equal(ff.recordBad(keyed,true),false);assert.equal(ff.recordBad(keyed,false),true);
 assert.equal(ff.recordBad(one({suggested_posts:[{code:'ABC',user:{username:'alice'}}]}),true),true);// unknown follow state stays hidden
 assert.equal(ff.recordBad(one({suggested_posts:[{code:'ABC',is_suggested:true,user:{username:'alice',is_following:true}}]}),true),true);
 assert.equal(ff.recordBad(one({suggestions:{is_recommended:true,items:[{code:'ABC',user:{username:'alice',is_following:true}}]}}),true),true);
 assert.equal(ff.recordBad(one({ad_media:{suggested:{code:'ABC',user:{username:'alice',is_following:true}}}}),true),true);
 const a=post();fixture({search:FOLLOWING,articles:[a],jsonScripts:[{textContent:JSON.stringify({suggested_posts:[{code:'ABC',user:{username:'alice',is_following:true}}]})}]});
 assert.equal(a.getAttribute('data-following-approved'),'yes');
 const l=post();l.disclosure='Suggested for you';fixture({search:FOLLOWING,articles:[l],jsonScripts:[{textContent:JSON.stringify({suggested_posts:[{code:'ABC',user:{username:'alice',is_following:true}}]})}]});
 assert.equal(l.getAttribute('data-following-approved'),'no');
});
test('D9: a document loaded as the Following feed stays the Following feed when Instagram rewrites the URL to /',async()=>{
 const a=post('bob');const f=fixture({search:FOLLOWING,articles:[a]});f.setPolicy({handles:[]});assert.equal(a.getAttribute('data-following-approved'),'yes');
 f.context.location.search='';f.context.location.href='https://www.instagram.com/';await f.mutate();
 assert.equal(a.getAttribute('data-following-approved'),'yes');assert.equal(f.statuses.at(-1).state,'filtered');
 f.context.location.search='?variant=home';f.context.location.href='https://www.instagram.com/?variant=home';await f.mutate();assert.equal(a.getAttribute('data-following-approved'),'no');
 const b=post('bob');const g=fixture({articles:[b]});g.setPolicy({handles:[]});assert.equal(b.getAttribute('data-following-approved'),'no');// loaded at "/": evidence rule
 assert.equal(ff.onFollowingFeed('feed','https://www.instagram.com/',true),true);assert.equal(ff.onFollowingFeed('feed','https://www.instagram.com/',false),false);assert.equal(ff.onFollowingFeed('feed','https://www.instagram.com/?variant=home',true),false);
});
test('D10: a password field inside a dialog (Add account) is not login; one on the page is',()=>{
 assert.notEqual(fixture({path:'/alice/',password:'dialog'}).statuses.at(-1).state,'login');
 assert.equal(fixture({path:'/alice/',password:true}).statuses.at(-1).state,'login');
});
test('D4: the caught-up card goes before the first older post and stays there when older posts are revealed',()=>{
 const fresh=post();fresh.datetime='2001-09-09T01:00:00.000Z';const old=post();old.datetime='2001-09-06T01:46:40.000Z';const older=post();older.datetime='2001-09-05T01:00:00.000Z';
 const list={children:[fresh,old,older],closest:()=>null,insertBefore(n,ref){this.children.splice(this.children.indexOf(ref),0,n);inserted.push(n);return n;}};const inserted=[];
 for(const p of [fresh,old,older])p.parentElement=list;
 const articles=[fresh];const f=fixture({search:FOLLOWING,clock:1e12,articles});
 const main=f.document.querySelector('main');main.contains=n=>n===list||articles.includes(n);main.querySelector=s=>s==='[data-instagram-caught-up]'?inserted[0]||main.injected[0]||null:null;
 articles.push(old,older);f.refresh();
 assert.equal(inserted.length,1);assert.equal(main.injected.length,0);assert.deepEqual(list.children.indexOf(inserted[0]),1);
 inserted[0].children.find(n=>n.getAttribute('data-part')==='older').onclick();
 assert.equal(list.children.indexOf(inserted[0]),1);assert.equal(old.getAttribute('data-following-approved'),'yes');assert.equal(older.getAttribute('data-following-approved'),'yes');assert.equal(inserted.length,1);
});
test('D2: mutation bursts collapse into one scan at least 150 ms after the last; typing outside Search starts none',async()=>{
 const a=post();const f=fixture({articles:[a]});let scans=0;const original=f.document.querySelectorAll;f.document.querySelectorAll=s=>{if(s==='[role="menu"]')scans++;return original(s);};
 const opts=f.observerOptions();assert.equal(opts.characterData,undefined);assert.equal(JSON.stringify(opts.attributeFilter),'["href","aria-label"]');
 const outside=[{target:{nodeType:1,tagName:'DIV',closest:()=>null}}];
 for(let i=0;i<50;i++)f.notify(outside);await Promise.resolve();
 assert.equal(scans,0);assert.equal(f.timers.length,1);// within 150 ms of the load scan: one timer for the whole burst
 f.advance(200);f.runTimers();await Promise.resolve();assert.equal(scans,1);
 for(let i=0;i<50;i++)f.events.input({});f.advance(1000);f.runTimers();await Promise.resolve();assert.equal(scans,1);// keystrokes on the feed never scan
});
test('a mutation that adds post content is scanned before the next paint, even within the throttle window',async()=>{
 const a=post();const f=fixture({search:FOLLOWING,articles:[a]});let scans=0;const original=f.document.querySelectorAll;f.document.querySelectorAll=s=>{if(s==='[role="menu"]')scans++;return original(s);};
 const card={nodeType:1,matches:s=>s.includes('article'),querySelector:()=>null};
 const link={nodeType:1,matches:()=>false,querySelector:s=>s.includes('/p/')?{}:null};
 const text={nodeType:3};
 f.notify([{target:{nodeType:1,tagName:'DIV',closest:()=>null},addedNodes:[text,card]}]);await Promise.resolve();
 assert.equal(scans,1);assert.equal(f.timers.length,0);// no 150 ms wait: classified in the same microtask checkpoint
 f.notify([{target:{nodeType:1,tagName:'DIV',closest:()=>null},addedNodes:[{nodeType:1,matches:()=>false,querySelector:()=>null}]}]);
 f.notify([{target:{nodeType:1,tagName:'DIV',closest:()=>null},addedNodes:[link]}]);await Promise.resolve();
 assert.equal(scans,2);f.runTimers();await Promise.resolve();assert.equal(scans,2);// the throttled run queued before it is cancelled
});
test('D2: a card is re-read only after a mutation inside it (or a full scan); JSON scripts only when touched',async()=>{
 const a=post();let reads=0;const q=a.querySelector;a.querySelector=function(s){if(s==='header')reads++;return q.call(this,s);};
 const script={textContent:JSON.stringify({code:'ABC',user:{username:'alice',is_following:false}}),tagName:'SCRIPT',nodeType:1,closest:()=>null};
 const f=fixture({articles:[a],jsonScripts:[script]});assert.equal(a.getAttribute('data-following-approved'),'no');const base=reads;
 await f.mutate([{target:{nodeType:1,tagName:'DIV',closest:()=>null}}]);assert.equal(reads,base);
 await f.mutate([{target:{nodeType:3,parentElement:{nodeType:1,tagName:'SPAN',closest:()=>a}}}]);assert.equal(reads,base+1);
 script.textContent=JSON.stringify({code:'ABC',user:{username:'alice',is_following:true}});
 await f.mutate([{target:{nodeType:1,tagName:'DIV',closest:()=>null}}]);assert.equal(a.getAttribute('data-following-approved'),'no');// untouched script not re-read
 await f.mutate([{target:script}]);assert.equal(a.getAttribute('data-following-approved'),'yes');
 f.refresh();assert.equal(reads,base+2);// native refresh re-reads every card
});

test('a Following feed showing nothing nudges Instagram pagination with scroll events while its loader is on screen',async()=>{
 const reel=post();reel.reel=true;const f=fixture({path:'/',articles:[reel]});
 f.context.location.search='?variant=following';f.context.location.href='https://www.instagram.com/?variant=following';
 const scrolls=[];f.window.dispatchEvent=e=>{scrolls.push(e.type);return true;};f.context.Event=class{constructor(type){this.type=type;}};
 const loader={getBoundingClientRect:()=>({top:219,bottom:251,height:32})};
 const original=f.document.querySelectorAll.bind(f.document);
 f.document.querySelectorAll=s=>s.includes('[role="progressbar"]')?[loader]:original(s);
 await f.mutate();
 assert.deepEqual(scrolls,['scroll'],'one nudge while nothing is shown');
 await f.mutate();assert.equal(scrolls.length,2,'again after 700 ms');
 for(let i=0;i<12;i++)await f.mutate();
 assert.equal(scrolls.length,8,'at most 8 per document');
 // A shown card, or no loader on screen, never nudges.
 const g=fixture({path:'/',articles:[post()]});g.context.location.search='?variant=following';g.context.location.href='https://www.instagram.com/?variant=following';
 const gs=[];g.window.dispatchEvent=e=>{gs.push(e.type);return true;};g.context.Event=f.context.Event;
 const go=g.document.querySelectorAll.bind(g.document);g.document.querySelectorAll=s=>s.includes('[role="progressbar"]')?[loader]:go(s);
 await g.mutate();assert.equal(gs.length,0);
});
