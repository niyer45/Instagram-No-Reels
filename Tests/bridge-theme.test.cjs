const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../Resources/Bridge.js'),'utf8');
const {h}=require('./fake-dom.cjs');

// A profile page whose readiness probe passes, with a controllable clock and timers and a
// counter on elementsFromPoint (the expensive part of theme sampling).
function page({pathname='/alice/',stack=()=>[]}={}){
 let clock=0,samples=0,background='rgb(12, 16, 20)';const timers=[],frames=[],posted=[],listeners={};
 const main={querySelectorAll:()=>[],querySelector:()=>null,textContent:'x'};
 const root={getAttribute:()=>null,setAttribute(){},style:{setProperty(){}},appendChild(){}};
 const document={documentElement:root,readyState:'complete',title:'Instagram',body:null,
  querySelector:s=>s==='main'?main:s.startsWith('main header')?{}:null,querySelectorAll:()=>[],createElement:()=>({}),
  addEventListener:(k,f)=>{listeners['doc:'+k]=f;},elementsFromPoint:()=>{samples++;return stack();}};
 const location={pathname,search:'',get href(){return 'https://www.instagram.com'+this.pathname+this.search;}};
 const history={pushState(a,b,u){const x=new URL(u,location.href);location.pathname=x.pathname;location.search=x.search;},replaceState(){}};
 const window={innerWidth:400,innerHeight:800,__instagramBoot:{role:'page'},webkit:{messageHandlers:{instagram:{postMessage:m=>posted.push(m)}}},addEventListener(){}};
 window.top=window;
 const context={window,document,location,history,URL,WeakSet,setTimeout:(f,ms)=>{timers.push({at:clock+(ms||0),f});return timers.length;},
  requestAnimationFrame:f=>frames.push(f),performance:{now:()=>clock},
  getComputedStyle:n=>({display:'block',visibility:'visible',opacity:'1',position:'static',pointerEvents:'auto',backgroundColor:n&&n.css&&n.css.backgroundColor||background}),
  MutationObserver:class{constructor(f){listeners.mutation=f;}observe(){}}};
 vm.runInNewContext(source,context);
 const flush=(n=1)=>{for(let i=0;i<n;i++){const run=frames.splice(0);for(const f of run)f();}};
 return {
  get samples(){return samples;},history,posted,
  set background(v){background=v;},
  flush,
  // One DOM change and the animation frame that handles it.
  mutate(){listeners.mutation();flush();},
  advance(ms){clock+=ms;for(const t of timers.filter(t=>t.at<=clock).sort((a,b)=>a.at-b.at)){timers.splice(timers.indexOf(t),1);t.f();}},
  themes:()=>posted.filter(m=>m.type==='theme').map(m=>m.backgroundRGB.join(','))};
}

test('theme is not sampled on DOM changes before the page is ready',()=>{
 const p=page();
 // The initial mutation run queues readiness frames; readiness needs six stable frames.
 for(let i=0;i<4;i++)p.mutate();
 assert.equal(p.samples,0);
 p.flush(6);assert.equal(p.samples,1,'sampled once when ready');
});

test('ready samples at once and 300, 1000 and 2500 ms later; DOM changes never sample',()=>{
 const p=page();p.flush(8);assert.equal(p.samples,1);
 p.advance(2500);assert.equal(p.samples,4);
 // Scrolling content (infinite scroll, media placeholders) changes the DOM all the time: no sampling.
 for(let i=0;i<30;i++){p.advance(50);p.mutate();}
 p.advance(5000);assert.equal(p.samples,4);
});

test('a route change samples on its first DOM change and re-samples after 300, 1000 and 2500 ms',()=>{
 const p=page();p.flush(8);p.advance(3000);p.mutate();const before=p.samples;
 p.history.pushState({},'','/alice/tagged/');
 p.mutate();assert.equal(p.samples,before+1);
 p.mutate();assert.equal(p.samples,before+1,'later changes on the same route do not sample');
 p.advance(2500);assert.equal(p.samples,before+4);
 p.mutate();p.advance(3000);assert.equal(p.samples,before+4);
});

test('a background change after ready reaches native through the delayed re-samples',()=>{
 const p=page();p.flush(8);assert.deepEqual(p.themes(),['12,16,20']);
 p.background='rgb(31, 31, 32)';p.mutate();
 assert.deepEqual(p.themes(),['12,16,20'],'not on the DOM change');
 p.advance(300);assert.deepEqual(p.themes(),['12,16,20','31,31,32']);
});

test('theme sampling skips content (inside main, posts, approved cards) and samples page surfaces only',()=>{
 const full={top:0,left:0,width:400,height:300};
 const build=()=>{
  const media=h('div',{},[],{rect:full,css:{backgroundColor:'rgb(255, 255, 255)'}});
  const article=h('article',{},[media],{rect:full});
  const card=h('div',{'data-following-approved':'yes'},[h('div',{},[],{rect:full,css:{backgroundColor:'rgb(200, 0, 0)'}})],{rect:full});
  const inMain=h('section',{},[],{rect:full,css:{backgroundColor:'rgb(0, 200, 0)'}});
  const main=h('main',{},[article,card,inMain],{rect:{...full,height:2000},css:{backgroundColor:'rgb(0, 0, 0)'}});
  return {media,article,card,inMain,main};
 };
 const n=build();
 const p=page({stack:()=>[n.media,n.article,n.card.children[0],n.card,n.inMain,n.main]});p.flush(8);
 assert.deepEqual(p.themes(),['0,0,0'],'main itself is a page surface; nothing inside it is');
 const q=build();
 const r=page({stack:()=>[q.media,q.article,q.inMain]});r.flush(8);
 assert.deepEqual(r.themes(),['12,16,20'],'falls back to body/html');
 // Login content: the grey surface layer may sit inside main and is still sampled.
 const l=build();
 const login=page({pathname:'/accounts/login/',stack:()=>[l.inMain,l.main]});login.flush(8);
 assert.deepEqual(login.themes(),['0,200,0']);
});
