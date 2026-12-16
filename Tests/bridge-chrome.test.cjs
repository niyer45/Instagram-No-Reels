// Web chrome detection of Resources/Bridge.js on pushed pages (tab bar vs composer, top bar actions, readiness, login
// content, banners, activity avatars), run against the fake DOM in fake-dom.cjs.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {h,bridgePage}=require('./fake-dom.cjs');
const source=fs.readFileSync(path.join(__dirname,'../Resources/Bridge.js'),'utf8');
const skin=fs.readFileSync(path.join(__dirname,'../Resources/NativeSkin.css'),'utf8');
const page=(pathname,build,opts)=>bridgePage(source,pathname,build,opts);
const mark=el=>el.getAttribute('data-native-hidden');
const rect=(top,left,width,height)=>({rect:{top,left,width,height}});

// --- A1: the comment composer shares a fixed bottom wrapper with the web tab bar ---
function bottomWrapper(composer){
 return (body,api)=>{
  body.appendChild(h('main',{},[h('div',{},[],{text:'comments',...rect(44,0,390,600)})],rect(0,0,390,700)));
  const nav=h('div',{},[h('a',{href:'/'}),h('a',{href:'/explore/'}),h('a',{href:'/direct/inbox/'})],rect(784,0,390,50));
  const bottom=h('div',{},[composer,nav],{...rect(734,0,390,100),css:{position:'fixed'}});
  body.appendChild(bottom);Object.assign(api,{bottom,composer,nav});
 };
}
test('a bottom wrapper holding the comment composer is not the tab bar: only the nav subtree is marked',()=>{
 for(const field of [()=>h('textarea',{},[],rect(740,0,300,36)),()=>h('input',{type:'text'},[],rect(740,0,300,36)),
  ()=>h('div',{contenteditable:'true'},[],rect(740,0,300,36)),()=>h('div',{role:'textbox'},[],rect(740,0,300,36))]){
  const p=page('/p/ABC/comments/',bottomWrapper(h('form',{},[field()],rect(734,0,390,50))));
  assert.equal(mark(p.bottom),null,'the wrapper with the composer stays');
  assert.equal(mark(p.composer),null);
  assert.equal(mark(p.nav),'tabbar','the nav alone is hidden');
 }
 // A bare form (no field) counts too; a hidden form or zero-size input does not block the wrapper.
 const form=page('/p/ABC/',bottomWrapper(h('form',{},[],rect(734,0,390,50))));assert.equal(mark(form.nav),'tabbar');assert.equal(mark(form.bottom),null);
 const hidden=page('/p/ABC/',bottomWrapper(h('div',{},[h('form',{},[h('input',{type:'text'})],{css:{display:'none'}})],rect(734,0,390,50))));
 assert.equal(mark(hidden.bottom),'tabbar','hidden fields do not stop the climb');
});
test('a composer rendered later into the marked bottom wrapper unmarks it; only the nav stays hidden',()=>{
 const p=page('/p/ABC/',bottomWrapper(h('div',{},[],rect(734,0,390,50))));
 assert.equal(mark(p.bottom),'tabbar');
 // The re-check of the marked (display:none) wrapper uses no rects; once unmarked the wrapper lays out again, so the
 // climb sees the textarea's rect (a real browser reflows on getBoundingClientRect).
 p.composer.appendChild(h('textarea',{},[],rect(740,0,300,36)));p.scan();
 assert.equal(mark(p.bottom),null);assert.equal(mark(p.nav),'tabbar');
 p.scan();assert.equal(mark(p.bottom),null,'stable: the wrapper is not marked again');
 // A display:none textarea inside the marked bar does not unmark it.
 const q=page('/p/ABC/',bottomWrapper(h('div',{},[],rect(734,0,390,50))));
 q.composer.appendChild(h('div',{},[h('textarea')],{css:{display:'none'}}));q.scan();assert.equal(mark(q.bottom),'tabbar');
});

// --- A2: web top bars keep their actions ---
const backButton=()=>h('div',{role:'button'},[h('svg',{'aria-label':'Back'},[],rect(10,8,24,24))],rect(6,4,32,32));
function topBar(children){return h('div',{},children,{...rect(0,0,390,44),css:{position:'fixed'}});}
function withBar(children,extra=()=>{}){
 return (body,api)=>{
  const bar=topBar(children());const spacer=h('div',{},[h('main',{},[],{text:'x',...rect(44,0,390,700)})],{...rect(0,0,390,760),css:{paddingTop:'44px'}});
  body.appendChild(bar);body.appendChild(spacer);api.bar=bar;api.spacer=spacer;extra(body,api);
 };
}
const actionOf=p=>p.html.querySelectorAll('[data-native-top-bar-action]');
const hiddenOf=p=>p.html.querySelectorAll('[data-native-top-bar-hidden]');

const headerActions=p=>JSON.parse(JSON.stringify((p.of('headerActions').at(-1)||{actions:[]}).actions));
test('New message: "Chat" moves to the native header; the bar is hidden whole and its strip collapses',()=>{
 const p=page('/direct/new/',withBar(()=>[backButton(),h('h1',{},[],{text:'New message',...rect(10,140,110,24)}),h('div',{role:'button'},[],{text:'Chat',...rect(8,330,50,28)})]));
 const chat=p.bar.children[2];
 assert.equal(mark(p.bar),null);assert.equal(p.bar.getAttribute('data-native-top-bar'),'native');
 assert.equal(actionOf(p).length,0);assert.equal(hiddenOf(p).length,0);
 assert.deepEqual(headerActions(p),[{id:chat.getAttribute('data-native-action'),kind:'chat',disabled:false}]);
 assert.equal(p.window.__instagram.headerAction(chat.getAttribute('data-native-action')),true);assert.equal(chat.clicked,1);
 assert.equal(p.window.__instagram.headerAction('h999'),false);assert.equal(p.window.__instagram.headerAction('x"]'),false);
 // NativeSkin.css styles the marks; the script sets no inline styles.
 for(const node of [p.bar,...p.bar.descendants()])assert.deepEqual(Object.keys(node.style).filter(k=>k!=='priorities'&&typeof node.style[k]!=='function'),[],'no inline styles');
 assert.equal(p.spacer.getAttribute('data-native-header-spacer'),'','the reserved strip collapses');
 assert.equal(p.of('route').at(-1).title,'New message','the native header still gets the title');
});
test('a bar with an action native has no button for stays partial: back and title hidden, the action visible',()=>{
 const p=page('/direct/new/',withBar(()=>[backButton(),h('h1',{},[],{text:'New message',...rect(10,140,110,24)}),h('div',{role:'button'},[],{text:'Edit',...rect(8,330,50,28)})]));
 assert.equal(p.bar.getAttribute('data-native-top-bar'),'partial');
 assert.deepEqual(actionOf(p),[p.bar.children[2]]);assert.deepEqual(hiddenOf(p),[p.bar.children[0],p.bar.children[1]]);
 assert.equal(p.spacer.getAttribute('data-native-header-spacer'),null,'the strip keeps its reserved height');
 assert.deepEqual(headerActions(p),[]);
});

test('thread: call and info buttons move to the native header in order; the bar is hidden whole',()=>{
 const p=page('/direct/t/123/',withBar(()=>[
  h('a',{href:'/direct/inbox/'},[h('svg',{'aria-label':'Back'})],rect(6,4,32,32)),
  h('div',{},[h('a',{href:'/stories/bob/'},[h('img',{alt:'x'},[],rect(6,44,32,32))],rect(6,44,32,32)),h('a',{href:'/bob/'},[h('span',{},[],{text:'Bob'})],rect(10,84,120,24))],rect(4,40,180,36)),
  h('div',{},[h('div',{role:'button','aria-label':'Audio call'},[h('svg',{})],rect(8,270,28,28)),h('div',{role:'button','aria-label':'Video call'},[h('svg',{})],rect(8,310,28,28)),h('div',{role:'button'},[h('svg',{'aria-label':'Conversation information'})],rect(8,350,28,28))],rect(4,260,130,36)),
 ]));
 assert.equal(mark(p.bar),null);assert.equal(p.bar.getAttribute('data-native-top-bar'),'native');
 assert.deepEqual(headerActions(p).map(a=>a.kind),['audioCall','videoCall','info']);
 const info=p.bar.children[2].children[2];
 assert.equal(p.window.__instagram.headerAction(info.getAttribute('data-native-action')),true);assert.equal(info.clicked,1);
 p.scan();p.scan();assert.equal(p.of('headerActions').length,1,'reported once while unchanged');
});

test('another profile bar with "…": the action moves to the native header, and the Tabs region does not hide that bar as the own-profile bar',()=>{
 const p=page('/bob/',withBar(()=>[backButton(),h('h2',{},[],{text:'bob',...rect(10,150,60,24)}),h('div',{role:'button'},[h('svg',{'aria-label':'Options'})],rect(8,350,28,28))]));
 assert.equal(mark(p.bar),null);
 assert.equal(p.bar.getAttribute('data-native-top-bar'),'native');
 assert.deepEqual(headerActions(p).map(a=>a.kind),['more']);
 p.scan();p.scan();
 assert.equal(mark(p.bar),null,'stable over later scans');
 assert.equal(p.window.__instagramTabs.switchAccount(),false);
});

test('bars without actions, the Home wordmark bar and the own-profile bar are still hidden whole',()=>{
 const post=page('/p/ABC/',withBar(()=>[backButton(),h('h1',{},[],{text:'Post',...rect(10,170,40,24)})]));
 assert.equal(mark(post.bar),'header');assert.equal(post.bar.getAttribute('data-native-top-bar'),null);
 assert.equal(post.spacer.getAttribute('data-native-header-spacer'),'');
 const home=page('/',withBar(()=>[h('svg',{'aria-label':'Instagram'},[],rect(8,16,100,28)),h('a',{href:'/notifications/'},[h('svg',{'aria-label':'Notifications'})],rect(8,350,28,28))]));
 assert.equal(mark(home.bar),'header');
 const own=page('/me/',withBar(()=>[h('div',{role:'button'},[h('svg',{'aria-label':'Settings'})],rect(8,8,28,28)),h('div',{role:'button'},[h('span',{},[],{text:'me'}),h('svg',{'aria-label':'Down chevron icon'})],rect(8,140,100,28))]));
 assert.equal(mark(own.bar),'header','no back control: the own-profile bar (native header replaces its actions)');
});

test('an ambiguous bar stays visible whole rather than hiding controls',()=>{
 // No back control among the controls (a bare Back glyph): kept whole.
 const bare=page('/accounts/edit/',withBar(()=>[h('svg',{'aria-label':'Back'},[],rect(10,8,24,24)),h('h1',{},[],{text:'Edit profile'}),h('div',{role:'button'},[],{text:'Done',...rect(8,340,40,28)})]));
 assert.equal(mark(bare.bar),null);assert.equal(bare.bar.getAttribute('data-native-top-bar'),'kept');
 // A control holding the heading is the title control, not an action.
 const wrap=page('/accounts/edit/',withBar(()=>[backButton(),h('div',{role:'button'},[h('h1',{},[],{text:'Edit profile'}),h('span',{},[],{text:'Done'})],rect(4,60,320,36)),h('div',{role:'button'},[],{text:'Edit',...rect(8,340,40,28)})]));
 // The heading is inside a control, so that control is the title; the remaining "Edit" (no native button) is a plain action: partial.
 assert.equal(wrap.bar.getAttribute('data-native-top-bar'),'partial');
 // Too many actions.
 const many=page('/accounts/edit/',withBar(()=>[backButton(),...[1,2,3,4,5].map(i=>h('div',{role:'button'},[h('svg',{})],rect(8,100+i*40,28,28)))]));
 assert.equal(mark(many.bar),null);assert.equal(many.bar.getAttribute('data-native-top-bar'),'kept');
 assert.equal(hiddenOf(many).length,0);
 // An action that wraps the back control.
 const nested=page('/accounts/edit/',withBar(()=>[h('div',{role:'button'},[h('div',{},[h('svg',{'aria-label':'Back'})],rect(8,8,28,28)),h('span',{},[],{text:'Done'})],rect(4,4,382,36)),h('div',{role:'button'},[],{text:'Edit',...rect(8,340,40,28)})]));
 assert.equal(nested.bar.getAttribute('data-native-top-bar'),'partial','the outer back-labelled control is the back control');
});

test('a bar whose action renders late switches from hidden to native; web chrome shown clears the marks and the actions',()=>{
 const p=page('/direct/new/',withBar(()=>[backButton(),h('h1',{},[],{text:'New message',...rect(10,140,110,24)})]));
 assert.equal(mark(p.bar),'header');
 const chat=h('div',{role:'button','aria-disabled':'true'},[],{text:'Chat',...rect(8,330,50,28)});p.bar.appendChild(chat);p.scan();
 assert.equal(mark(p.bar),null);assert.equal(p.bar.getAttribute('data-native-top-bar'),'native');
 assert.deepEqual(headerActions(p).map(a=>[a.kind,a.disabled]),[['chat',true]]);
 p.window.__instagram.layout({hideChrome:false});p.scan();
 assert.equal(p.bar.getAttribute('data-native-top-bar'),null);assert.equal(chat.getAttribute('data-native-action'),null);assert.deepEqual(headerActions(p),[]);
});

test('NativeSkin.css styles the partial top bar marks, only while web chrome is hidden',()=>{
 const rule=sel=>{const m=skin.match(new RegExp('html\\[data-native-chrome="hidden"\\] '+sel.replace(/[[\]"]/g,'\\$&')+' \\{([^}]*)\\}'));return m&&m[1];};
 assert.match(rule('[data-native-top-bar="partial"]')||'',/background-color: transparent !important;.*pointer-events: none !important/);
 assert.match(rule('[data-native-top-bar-hidden]')||'',/visibility: hidden !important/);
 assert.match(rule('[data-native-top-bar-action]')||'',/pointer-events: auto !important/);
});

test('re-planning does not depend on layout: a bar hidden by the skin (zero rects) and our own hidden branches keep their plan',()=>{
 const p=page('/direct/new/',withBar(()=>[backButton(),h('h1',{},[],{text:'New message'})]));
 assert.equal(mark(p.bar),'header');
 // The skin now hides the bar: every rect inside it is zero. A late action still switches the plan.
 for(const node of [p.bar,...p.bar.descendants()])node.rect={top:0,left:0,width:0,height:0};
 p.bar.appendChild(h('div',{role:'button'},[],{text:'Edit'}));p.scan();
 assert.equal(p.bar.getAttribute('data-native-top-bar'),'partial');
 // The skin's visibility:hidden on our hidden branch is inherited by the back control: it is still the back control.
 p.bar.children[0].css.visibility='hidden';p.bar.children[0].children[0].css.visibility='hidden';p.scan();
 assert.equal(p.bar.getAttribute('data-native-top-bar'),'partial');assert.equal(hiddenOf(p).length,2);
 // Instagram's own hidden controls (display:none) are not actions.
 const q=page('/direct/new/',withBar(()=>[backButton(),h('h1',{},[],{text:'New message'}),h('div',{role:'button'},[],{text:'Chat',css:{display:'none'}})]));
 assert.equal(mark(q.bar),'header');
});

// --- A6: stale web title ---
test('the previous page\'s heading is not reused as the title after an in-page route change',()=>{
 const p=page('/bob/',withBar(()=>[backButton(),h('h2',{},[],{text:'Bob Page',...rect(10,140,110,24)})]));
 assert.equal(p.of('route').at(-1).title,'Bob Page');
 p.bar.children[1].text='';p.document.title='Tagged • Instagram';
 p.history.pushState({},'','/bob/?x=1');assert.equal(p.of('route').at(-1).title,'Bob Page','same path keeps the heading');
 p.history.pushState({},'','/bob/tagged/');
 assert.equal(p.location.pathname,'/bob/tagged/');
 assert.equal(p.of('route').at(-1).title,'Tagged');
});

// --- A3: readiness ---
test('a loader below the first viewport does not hold readiness; [role=main] counts as main',()=>{
 const profile=(loaderTop)=>page('/bob/',(body)=>{
  const header=h('header',{},[h('img',{alt:'x'},[],rect(60,0,90,90))],rect(44,0,390,160));
  body.appendChild(h('main',{},[header,h('div',{role:'progressbar'},[],rect(loaderTop,180,30,30))],rect(0,0,390,3000)));
 });
 const far=profile(2400);far.flush(8);assert.deepEqual(far.of('ready').map(m=>m.kind),['profile']);
 const near=profile(400);near.flush(8);assert.equal(near.of('ready').length,0,'a loader on screen still holds');
 const inbox=page('/direct/inbox/',(body)=>body.appendChild(h('div',{role:'main'},[h('span',{},[],{text:'Chats'})],rect(0,0,390,700))));
 inbox.flush(8);assert.deepEqual(inbox.of('ready').map(m=>m.kind),['inbox']);
});

// --- A5: login detection ---
test('a password field or login link inside a dialog on a signed-in page is not login content',()=>{
 const signedIn=(body)=>body.appendChild(h('nav',{},[h('a',{href:'/'}),h('a',{href:'/direct/inbox/'})],rect(790,0,390,54)));
 const dialog=()=>h('div',{role:'dialog'},[h('input',{type:'password'},[],rect(300,20,300,36)),h('a',{href:'/accounts/login/?next=/'},[],{text:'Log in'}),h('button',{},[],{text:'Log in'})]);
 const p=page('/me/',(body)=>{signedIn(body);body.appendChild(h('main',{},[h('header',{},[h('h2',{},[],{text:'me'})])],rect(0,0,390,700)));body.appendChild(dialog());});
 p.flush(8);assert.deepEqual(p.of('ready').map(m=>m.kind),['profile']);
 // Outside a dialog on a signed-in page (a settings form with a password), still not login.
 const q=page('/me/',(body)=>{signedIn(body);body.appendChild(h('main',{},[h('header',{},[h('h2',{},[],{text:'me'})]),h('input',{type:'password'})],rect(0,0,390,700)));});
 q.flush(8);assert.deepEqual(q.of('ready').map(m=>m.kind),['profile']);
 // No signed-in chrome: a password field is login content on any route; on a login route always.
 const r=page('/?variant=following',(body)=>body.appendChild(h('input',{type:'password'})));r.flush(8);assert.deepEqual(r.of('ready').map(m=>m.kind),['login']);
 const s=page('/accounts/login/',(body)=>{signedIn(body);body.appendChild(h('input',{type:'password'}));});s.flush(8);assert.deepEqual(s.of('ready').map(m=>m.kind),['login']);
 // A login link outside dialogs without signed-in chrome is still the logged-out landing.
 const t=page('/bob/',(body)=>body.appendChild(h('a',{href:'/accounts/login/'},[],{text:'Log in'})));t.flush(8);assert.deepEqual(t.of('ready').map(m=>m.kind),['login']);
});

// --- A6: banners and the Following-bar search are throttled ---
test('the app-banner scan runs at most once a second with one trailing scan, and skips controls already read',()=>{
 const p=page('/bob/',(body)=>body.appendChild(h('main',{},[],rect(0,0,390,700))),{manual:true});
 const banner=h('div',{},[h('a',{href:'/x/'},[],{text:'Open app'})],{...rect(780,0,390,60),css:{position:'fixed'}});
 p.clock.t=100;p.body.appendChild(banner);p.scan();p.scan();
 assert.equal(mark(banner),null,'throttled');
 p.runTimers(1000);assert.equal(mark(banner),'banner','the trailing scan picks it up');
 const late=h('div',{},[h('button',{},[],{text:'Get the app'})],{...rect(780,0,390,60),css:{position:'fixed'}});
 p.clock.t+=2000;p.body.appendChild(late);p.scan();assert.equal(mark(late),'banner','after a quiet second it scans at once');
});

test('the Following-bar label search backs off after repeated misses and resets on a route change',()=>{
 const p=page('/',(body)=>body.appendChild(h('main',{},[h('article')],rect(89,0,390,900))),{search:'?variant=following',headerHeight:44,manual:true});
 let searches=0;const original=p.document.querySelectorAll;
 p.document.querySelectorAll=s=>{if(s==='nav,[role="navigation"]')searches++;return original(s);};
 // Searches every 300 ms at first, then less often.
 for(let i=0;i<40;i++){p.clock.t+=100;p.scan();p.runTimers();}
 const early=searches;assert.ok(early>=5&&early<=10,'about 6 searches in 4 s, not 13: '+early);
 searches=0;for(let i=0;i<40;i++){p.clock.t+=100;p.scan();p.runTimers();}
 assert.ok(searches<=3,'at most one search per 2 s once backed off: '+searches);
 p.history.pushState({},'','/?variant=following&x=1');searches=0;
 for(let i=0;i<10;i++){p.clock.t+=100;p.scan();p.runTimers();}
 assert.ok(searches>=3,'a route change resets the back-off: '+searches);
});

test('the scroll-time point probe never takes a sticky header inside a dialog for the Following bar',()=>{
 const p=page('/',(body,api)=>{
  body.appendChild(h('main',{},[h('article')],rect(89,0,390,900)));
  const sticky=h('div',{},[h('span',{},[],{text:'Comments'})],{...rect(0,0,390,48),css:{position:'sticky'}});
  const dialog=h('div',{role:'dialog'},[sticky],{...rect(0,0,390,844),css:{position:'fixed'}});
  body.appendChild(dialog);api.sticky=sticky;api.setStack(()=>[sticky.children[0],sticky,dialog,body]);
 },{search:'?variant=following',headerHeight:44});
 for(const f of p.listeners['win:scroll'])f();
 assert.equal(mark(p.sticky),null);assert.equal(p.html.querySelector('[data-native-hidden="following-bar"]'),null);
});

// --- C8: activity avatar zoom ---
test('an activity avatar link that wraps the whole row zooms the avatar block, not the row',()=>{
 const p=page('/accounts/activity/',(body)=>{
  const main=h('main');body.appendChild(main);
  const img=h('img',{alt:'x'},[],rect(0,0,40,40));
  const block=h('span',{},[img],rect(0,0,42,42));
  const link=h('a',{href:'/bob/'},[block,h('span',{},[],{text:'bob liked your photo.'})],rect(0,0,390,60));
  main.appendChild(h('div',{},[link],rect(0,0,390,60)));
 });
 const link=p.document.querySelector('[data-native-activity-avatar]');
 assert.equal(link.style.zoom,undefined,'the row-wide link is not scaled');
 assert.equal(link.children[0].style.zoom,(44/40).toFixed(4));
});
