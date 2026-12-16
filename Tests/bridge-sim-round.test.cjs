// Fixes from the 2026-12-15 signed-in simulator round: the own-profile web bar, Reel grids, the profile username row,
// carousel arrows, covering vs popover dialogs, and the skin rules that go with them. Runs Resources/Bridge.js against
// the fake DOM in fake-dom.cjs (structures follow the sanitized simulator outlines, without any account content).
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {h,bridgePage}=require('./fake-dom.cjs');
const source=fs.readFileSync(path.join(__dirname,'../Resources/Bridge.js'),'utf8');
const skin=fs.readFileSync(path.join(__dirname,'../Resources/NativeSkin.css'),'utf8');
const page=(pathname,build,opts)=>bridgePage(source,pathname,build,opts);
const rect=(top,left,width,height)=>({rect:{top,left,width,height}});

// --- Item 4: own-profile web bar ---
test('the own-profile bar found through a hidden Back glyph is hidden whole, and its switcher is remembered',()=>{
 const p=page('/me/',(body,api)=>{
  api.chevron=h('div',{role:'button'},[h('span',{},[],{text:'me'}),h('svg',{'aria-label':'Down chevron icon'})],rect(12,159,85,20));
  api.bar=h('nav',{},[h('div',{},[
   h('span',{},[h('svg',{'aria-label':'Back'})],{css:{display:'none'}}),
   h('a',{href:'/accounts/edit/',role:'link'},[h('svg',{'aria-label':'Options'})],rect(10,16,24,24)),
   h('h1',{},[api.chevron],rect(12,80,242,20)),
   h('a',{href:'https://www.threads.com/'},[h('svg',{'aria-label':''})],rect(10,362,24,24)),
  ],rect(0,0,402,44))],{...rect(0,0,402,45),css:{position:'fixed'}});
  body.appendChild(api.bar);body.appendChild(h('main',{},[],{text:'profile',...rect(45,0,402,800)}));
 });
 assert.equal(p.bar.getAttribute('data-native-hidden'),'header');
 assert.equal(p.bar.getAttribute('data-native-top-bar'),null,'not kept');
 assert.equal(p.window.__instagramTabs.switchAccount(),true);assert.equal(p.chevron.clicked,1);
});
test('another profile\'s bar with a back control is not taken for the own-profile bar',()=>{
 const p=page('/bob/',(body,api)=>{
  api.bar=h('div',{},[h('div',{role:'button'},[h('svg',{'aria-label':'Back'})],rect(4,6,32,32)),h('h1',{},[],{text:'bob',...rect(10,150,60,24)}),
   h('div',{role:'button'},[h('svg',{'aria-label':'Options'})],rect(8,350,28,28))],{...rect(0,0,390,44),css:{position:'fixed'}});
  body.appendChild(api.bar);body.appendChild(h('main',{},[],{text:'x',...rect(44,0,390,700)}));
 });
 assert.equal(p.bar.getAttribute('data-native-top-bar'),'partial');
});

// --- Items 2 and 9: profile header and grid ---
function profile({own=false,reels=true}={}){
 return (body,api)=>{
  const img=h('img',{alt:own?'Change profile photo':"bob's profile picture"},[],rect(34,16,77,77));
  api.options=h('div',{role:'button'},[h('svg',{'aria-label':'Options'})],rect(32,230,32,32));
  api.nameBlock=h('div',{},[h('a',{href:'/bob/'},[h('h2',{},[h('span',{},[],{text:own?'me':'bob'})],rect(38,134,76,20))]),h('div',{},[h('svg',{'aria-label':'Verified'})])],rect(32,134,96,32));
  const row=h('div',{},own?[api.nameBlock]:[api.nameBlock,api.options],rect(32,134,128,32));
  api.counts=h('div',{},[h('span',{},[h('span',{},[],{text:'7'})],{text:'posts'}),h('a',{href:'/bob/followers/'},[h('span',{},[h('span',{},[],{text:'746'})],{text:'followers'})])],rect(76,134,227,50));
  api.header=h('header',{},[h('section',{},[h('span',{},[img],rect(34,16,77,77))]),h('section',{},[h('div',{},[row,api.counts],rect(32,134,268,94))])],rect(16,0,402,126));
  const cell=href=>h('div',{},[h('a',{href},[h('div',{style:'padding-bottom: 133.333%'}),h('img',{alt:''})])]);
  api.rows=[0,1].map(i=>h('div',{},[cell('/bob/p/A'+i+'/'),cell(reels&&i===0?'/bob/reel/R'+i+'/':'/bob/p/B'+i+'/'),cell('/bob/p/C'+i+'/')]));
  api.grid=h('div',{style:'display: flex; flex-direction: column;'},api.rows);
  body.appendChild(h('main',{},[api.header,h('div',{},[api.grid])],rect(0,0,402,1200)));
 };
}
test('a grid holding a Reel tile is marked for the 3-column reflow and its Reel cell is marked; a grid without one is not',()=>{
 const p=page('/bob/',profile());
 assert.equal(p.grid.getAttribute('data-native-grid'),'reels');
 assert.equal(p.rows[0].children[1].getAttribute('data-native-grid-cell'),'reel');
 assert.equal(p.rows[0].children[0].getAttribute('data-native-grid-cell'),'');
 const q=page('/bob/',profile({reels:false}));
 assert.equal(q.grid.getAttribute('data-native-grid'),'');
 assert.equal(q.html.querySelectorAll('[data-native-grid-cell="reel"]').length,0);
});
test('the username row above the counts is hidden; the "…" beside it and the counts stay',()=>{
 const p=page('/bob/',profile());
 assert.equal(p.nameBlock.getAttribute('data-native-profile-title'),'');
 assert.equal(p.options.getAttribute('data-native-profile-title'),null);
 assert.equal(p.counts.getAttribute('data-native-profile-title'),null);
 assert.equal(p.html.querySelectorAll('[data-native-profile-title]').length,1);
 // The own profile ("Change profile photo") is a profile header too: avatar zoomed, title hidden, counts kept.
 const own=page('/me/',profile({own:true}));
 assert.equal(own.header.getAttribute('data-native-profile-header'),'');
 assert.equal(own.html.querySelectorAll('[data-native-profile-title]').length,1);
 assert.equal(own.counts.closest('[data-native-profile-title]'),null,'the climb stops below the counts');
});

// --- Item 5: carousel arrows ---
test('absolute icon-only Next / Go back buttons are hidden; a labelled text button and top-bar controls are not',()=>{
 const p=page('/',(body,api)=>{
  api.next=h('button',{'aria-label':'Next'},[h('div')],{...rect(400,356,46,62),css:{position:'absolute'}});
  api.prev=h('button',{'aria-label':'Go back'},[h('div')],{...rect(400,0,46,62),css:{position:'absolute'}});
  api.text=h('button',{'aria-label':'Next'},[],{text:'Next',css:{position:'absolute'}});
  api.inline=h('button',{'aria-label':'Next'},[h('div')],{css:{position:'static'}});
  body.appendChild(h('main',{},[h('article',{},[api.next,api.prev,api.text,api.inline])],rect(0,0,390,800)));
 },{search:'?variant=following'});
 assert.equal(p.next.getAttribute('data-native-hidden'),'carousel-arrow');
 assert.equal(p.prev.getAttribute('data-native-hidden'),'carousel-arrow');
 assert.equal(p.text.getAttribute('data-native-hidden'),null);
 assert.equal(p.inline.getAttribute('data-native-hidden'),null);
});

// --- Item 6: covering dialogs vs popovers ---
test('dialogState: a popover below the header is open but not covering; a sheet reaching the top covers',()=>{
 const p=page('/',(body,api)=>{
  body.appendChild(h('main',{},[],rect(0,0,390,800)));
  api.menu=h('div',{role:'dialog'},[],rect(210,128,266,416));body.appendChild(api.menu);
 },{search:'?variant=following',headerHeight:44});
 assert.equal(p.window.__instagram.dialogState(),1);
 assert.equal(p.menu.getAttribute('data-native-dialog'),'popover');
 p.body.appendChild(h('div',{role:'dialog'},[],rect(0,0,390,800)));
 assert.equal(p.window.__instagram.dialogState(),2);
 const none=page('/',()=>{},{search:'?variant=following'});assert.equal(none.window.__instagram.dialogState(),0);
});

// --- Skin rules ---
test('NativeSkin.css: grid reflow, title, focus ring, link colour and full-height variables use the new marks',()=>{
 assert.ok(!/\[data-native-grid\]:has\(/.test(skin),'no :has() on the grid container (WebKit did not restyle it)');
 assert.match(skin,/\[data-native-grid="reels"\] \{[^}]*display: grid !important;[^}]*repeat\(3, minmax\(0, 1fr\)\)/);
 assert.match(skin,/\[data-native-grid-cell="reel"\] \{ display: none !important; \}/);
 assert.match(skin,/\[data-native-profile-title\] \{ display: none !important; \}/);
 assert.match(skin,/\[data-native-search-username\] \{[^}]*color: var\(--native-text\) !important;/);
 assert.match(skin,/\[role="menuitem"\]\) \{ outline: none !important; \}/);
 assert.match(skin,/--mobile-nav-height: 0px !important;\s*--revamp-nav-bottom-toolbar-height: 0px !important;/);
 assert.match(skin,/:has\(\[data-native-hidden="header"\]\):not\(:has\(\[data-native-top-bar\]\)\)/,'zeroed only once the bar is hidden whole');
 assert.match(skin,/\[role="dialog"\]\[data-native-dialog="cover"\] \{/,'Home moves only covering dialogs below its header');
});
