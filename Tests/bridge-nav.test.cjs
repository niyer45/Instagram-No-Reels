// Navigation interception of Resources/Bridge.js: dialogs closed after a native push, the restore-after-cancel trick
// with overlay dialogs and Home, repeated pushes and SVG links. Runs against the fake DOM in fake-dom.cjs.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {h,bridgePage}=require('./fake-dom.cjs');
const source=fs.readFileSync(path.join(__dirname,'../Resources/Bridge.js'),'utf8');
const page=(pathname,build,opts)=>bridgePage(source,pathname,build,opts);
const urls=p=>p.of('navigate').map(m=>m.url);
const withMain=(extra=()=>{})=>(body,api)=>{const main=h('main',{},[h('div',{},[h('article')])]);body.appendChild(main);api.main=main;extra(body,api);};

// --- B1 ---
test('a link in a dialog that pushes natively closes the dialog with its Close control',()=>{
 const p=page('/p/ABC/',withMain((body,api)=>{
  api.close=h('button',{},[h('svg',{'aria-label':'Close'})]);api.link=h('a',{href:'/bob/'},[],{text:'Go to profile'});
  api.dialog=h('div',{role:'dialog'},[api.close,api.link]);body.appendChild(api.dialog);
 }));
 assert.equal(p.click(p.link),1);
 assert.deepEqual(urls(p),['https://www.instagram.com/bob/']);
 assert.equal(p.close.clicked,1);
});
test('a menu without a Close icon is closed with its Cancel control, else with Escape',()=>{
 const cancel=page('/p/ABC/',withMain((body,api)=>{
  api.cancel=h('button',{},[],{text:'Cancel'});api.link=h('a',{href:'/p/XYZ/'},[],{text:'Go to post'});
  body.appendChild(h('div',{role:'dialog'},[h('div',{role:'menu'},[api.link,api.cancel])]));
 }));
 cancel.click(cancel.link);assert.equal(cancel.cancel.clicked,1);
 const escape=page('/p/ABC/',withMain((body,api)=>{
  api.link=h('a',{href:'/p/XYZ/'},[],{text:'Go to post'});api.menu=h('div',{role:'menu'},[api.link]);
  api.dialog=h('div',{'aria-modal':'true'},[api.menu]);body.appendChild(api.dialog);
 }));
 escape.click(escape.link);
 assert.deepEqual(escape.dialog.events,['keydown'],'Escape goes to the outermost dialog');
 assert.deepEqual(urls(escape),['https://www.instagram.com/p/XYZ/']);
});
test('links outside dialogs, blocked links and in-page links close nothing',()=>{
 const p=page('/p/ABC/',withMain((body,api)=>{
  api.close=h('button',{'aria-label':'Close'});api.reel=h('a',{href:'/reel/XYZ/'});api.same=h('a',{href:'/p/ABC/'});
  api.dialog=h('div',{role:'dialog'},[api.close,api.reel,api.same]);body.appendChild(api.dialog);
  api.outside=h('a',{href:'/bob/'});body.appendChild(api.outside);
 }));
 assert.equal(p.click(p.reel),1,'blocked');p.click(p.same);p.click(p.outside);
 assert.equal(p.close.clicked,0);assert.deepEqual(p.dialog.events,[]);
 assert.deepEqual(urls(p),['https://www.instagram.com/bob/']);
});
test('a dialog control that routes in script (pushState) also closes its dialog',()=>{
 const p=page('/p/ABC/',withMain((body,api)=>{
  api.close=h('div',{role:'button','aria-label':'Close'});api.button=h('button',{},[],{text:'Go to post'});
  body.appendChild(h('div',{role:'dialog'},[api.close,api.button]));
 }));
 p.touch(p.button);p.history.pushState({},'','/p/XYZ/');
 assert.deepEqual(urls(p),['https://www.instagram.com/p/XYZ/']);assert.equal(p.close.clicked,1);
 // A touch outside dialogs closes nothing.
 const q=page('/p/ABC/',withMain((body,api)=>{api.close=h('div',{role:'button','aria-label':'Close'});body.appendChild(h('div',{role:'dialog'},[api.close]));}));
 q.touch(q.main);q.history.pushState({},'','/p/XYZ/');assert.equal(q.close.clicked,0);
});

// --- B3 ---
test('an overlay dialog Instagram opened around a cancelled push is undone with one popstate, and a repeated push is not pushed twice',()=>{
 const p=page('/bob/',withMain());
 p.touch(p.main);p.history.pushState({entry:2},'','/p/XYZ/');
 p.body.appendChild(h('div',{role:'dialog'},[h('article')]));
 p.flush(2);
 assert.equal(p.dispatched.filter(e=>e.type==='popstate').length,1);assert.equal(p.location.pathname,'/bob/');
 // Instagram's router repeats the push after the popstate: no second native push.
 p.history.pushState({entry:2},'','/p/XYZ/');p.flush(2);
 assert.deepEqual(urls(p),['https://www.instagram.com/p/XYZ/']);
 // The same page tapped again a second later is a new push.
 p.clock.t+=1000;p.history.pushState({entry:2},'','/p/XYZ/');assert.equal(urls(p).length,2);
});
test('the same page tapped again within a second (back swipe, then the same link) is pushed again',()=>{
 const p=page('/p/ABC/',withMain((body,api)=>{api.link=h('a',{href:'/bob/'});body.appendChild(api.link);}));
 p.touch(p.link);p.click(p.link);
 p.clock.t+=600;p.touch(p.link);p.click(p.link);
 assert.deepEqual(urls(p),['https://www.instagram.com/bob/','https://www.instagram.com/bob/']);
 // Without a new touch (a script repeating the push) it is still dropped.
 p.history.pushState({},'','/bob/');assert.equal(urls(p).length,2);
});
test('Home is not re-rendered for our own inserted nodes or feed scrolling between the touch and the cancel',()=>{
 const p=page('/',(body,api)=>{const first=h('div',{},[h('header'),h('article')]);api.first=first;api.main=h('main',{},[first]);body.appendChild(api.main);},{search:'?variant=following'});
 p.touch(p.main);
 // FeedFilter inserts the stories slot and the caught-up card; the feed recycles its first post.
 p.main.insertBefore(h('div',{'data-instagram-stories-slot':''}),p.first);p.main.appendChild(h('div',{'data-instagram-caught-up':''}));
 p.first.children.splice(0,2);p.first.appendChild(h('article'));
 p.history.pushState({},'','/bob/');p.flush(3);
 assert.deepEqual(urls(p),['https://www.instagram.com/bob/']);
 assert.equal(p.dispatched.length,0,'no popstate, so the feed keeps its scroll position');
 // An in-place render that replaces main's first child is still undone.
 p.touch(p.main);const thread=h('div',{},[h('span',{},[],{text:'thread'})]);thread.parentElement=p.main;p.main.children.splice(1,1,thread);
 p.history.pushState({},'','/direct/t/1/');p.flush(3);assert.equal(p.dispatched.length,1);
});

// --- B4 ---
test('an SVG link (href is an SVGAnimatedString) navigates to its href attribute',()=>{
 const p=page('/p/ABC/',withMain((body,api)=>{api.link=h('a',{href:'/bob/'});api.link.href={baseVal:'/bob/',animVal:'/bob/'};body.appendChild(api.link);}));
 assert.equal(p.click(p.link),1);assert.deepEqual(urls(p),['https://www.instagram.com/bob/']);
});

// --- Script pushes taken back (2026-12-15 simulator round) ---
/** Gives the fake history a real entry stack and a back() that restores the previous entry and fires popstate. */
function withBack(p){
 const entries=[{path:p.location.pathname,search:p.location.search,state:p.history.state}];
 const push=p.history.pushState,replace=p.history.replaceState;p.backs=0;
 // Bridge.js captured the original functions at load; record entries by watching location after each call instead.
 p.record=()=>{const top={path:p.location.pathname,search:p.location.search,state:p.history.state};const last=entries[entries.length-1];if(last.path!==top.path||last.search!==top.search)entries.push(top);};
 p.history.back=()=>{p.backs++;if(entries.length<2)return;entries.pop();const e=entries[entries.length-1];p.location.pathname=e.path;p.location.search=e.search;p.history.state=e.state;p.window.dispatchEvent({type:'popstate',isTrusted:true,state:e.state});};
 return {entries,push,replace};
}
test('a script push that native performs is pushed for real and taken back, so the router renders this page again',()=>{
 const p=page('/',withMain(),{search:'?variant=following',manual:true});withBack(p);
 const routes=()=>p.of('route').map(m=>m.path);const before=routes().length;
 p.touch(p.main);p.history.pushState({key:'b'},'','/p/XYZ/comments/');p.record();
 assert.deepEqual(urls(p),['https://www.instagram.com/p/XYZ/comments/']);
 assert.equal(p.location.pathname,'/p/XYZ/comments/','the router sees its own push');
 p.scan();assert.equal(routes().length,before,'no route report for the target while it is taken back');
 p.runTimers(0);
 assert.equal(p.backs,1);assert.equal(p.location.pathname,'/');assert.equal(p.location.search,'?variant=following');
 assert.equal(p.dispatched.filter(e=>e.type==='popstate'&&!e.isTrusted).length,0,'no synthetic popstate');
 p.scan();assert.ok(routes().every(path=>path==='/'),'native only ever hears this page');
});
test('a second script push before the take-back replaces the pending entry; one back returns here',()=>{
 const p=page('/direct/inbox/',withMain(),{manual:true});const h2=withBack(p);
 p.history.pushState({},'','/direct/t/1/');p.record();
 p.history.pushState({},'','/direct/t/2/');
 assert.equal(h2.entries.length,2,'replaced, not pushed');h2.entries[1].path=p.location.pathname;
 p.runTimers(0);assert.equal(p.backs,1);assert.equal(p.location.pathname,'/direct/inbox/');
 assert.deepEqual(urls(p),['https://www.instagram.com/direct/t/1/','https://www.instagram.com/direct/t/2/']);
});
test('replaceState to another page is still cancelled, and a push loop falls back to cancelling',()=>{
 const p=page('/alice/',withMain(),{manual:true});withBack(p);
 p.history.replaceState({},'','/p/ABC/');assert.equal(p.location.pathname,'/alice/');assert.equal(p.backs,0);
 for(let i=0;i<4;i++){p.touch(p.main);p.history.pushState({},'','/p/X'+i+'/');p.record();p.runTimers(0);}
 assert.equal(p.backs,3,'three take-backs in two seconds, then cancel');assert.equal(p.location.pathname,'/alice/');
});
