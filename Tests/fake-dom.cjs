// Minimal fake DOM (elements, text, rects, selector matcher) for tests that run Resources/Bridge.js; copied from home-chrome.test.cjs.
// --- Minimal DOM: elements, text, rects, computed position/background, and a selector matcher. ---
function splitTop(text,separator){const out=[];let depth=0,quote=null,current='';
 for(const ch of text){if(quote){if(ch===quote)quote=null;current+=ch;continue;}
  if(ch==='"'||ch==="'"){quote=ch;current+=ch;continue;}
  if(ch==='['||ch==='(')depth++;if(ch===']'||ch===')')depth--;
  if(depth===0&&separator.test(ch)){if(current.trim())out.push(current.trim());current='';continue;}current+=ch;}
 if(current.trim())out.push(current.trim());return out;}
function compound(text){const tag=(text.match(/^[a-z][\w-]*|^\*/i)||[''])[0].toLowerCase();const attrs=[];
 const re=/\[([\w-]+)(?:([\^*$]?=)"([^"]*)")?(\s+i)?\]/g;let m;while((m=re.exec(text)))attrs.push({name:m[1],op:m[2],value:m[3],i:!!m[4]});
 return {tag:tag==='*'?'':tag,attrs};}
function matchCompound(el,c){
 if(!el||!el.tagName)return false;if(c.tag&&el.tagName.toLowerCase()!==c.tag)return false;
 for(const a of c.attrs){let v=el.getAttribute(a.name);if(v==null)return false;if(!a.op)continue;let want=a.value;if(a.i){v=v.toLowerCase();want=want.toLowerCase();}
  if(a.op==='='&&v!==want)return false;if(a.op==='^='&&!v.startsWith(want))return false;if(a.op==='*='&&!v.includes(want))return false;if(a.op==='$='&&!v.endsWith(want))return false;}
 return true;}
function matches(el,selector){return splitTop(selector,/,/).some(complex=>{const parts=splitTop(complex,/\s/).map(compound);
 if(!matchCompound(el,parts.at(-1)))return false;let node=el.parentElement;
 for(let i=parts.length-2;i>=0;i--){while(node&&!matchCompound(node,parts[i]))node=node.parentElement;if(!node)return false;node=node.parentElement;}
 return true;});}
class El{
 constructor(tag,attrs={},children=[],opts={}){this.tagName=tag.toUpperCase();this.attrs=new Map(Object.entries(attrs));this.children=[];this.parentElement=null;
  this.rect=opts.rect||{top:0,left:0,width:0,height:0};this.text=opts.text||'';this.css=opts.css||{};this.style={setProperty(k,v,priority){this[k]=v;if(priority)(this.priorities=this.priorities||{})[k]=priority;},removeProperty(k){delete this[k];if(this.priorities)delete this.priorities[k];},getPropertyValue(k){return this[k]??'';}};this.listeners={};this.value=opts.value||'';this.clicked=0;this.events=[];
  for(const child of children)this.appendChild(child);}
 appendChild(child){child.parentElement=this;this.children.push(child);return child;}
 insertBefore(child,ref){child.parentElement=this;const i=ref?this.children.indexOf(ref):-1;if(i<0)this.children.push(child);else this.children.splice(i,0,child);return child;}
 get nextSibling(){const siblings=this.parentElement?this.parentElement.children:[];return siblings[siblings.indexOf(this)+1]||null;}
 get nextElementSibling(){return this.nextSibling;}
 get firstElementChild(){return this.children[0]||null;}
 get previousElementSibling(){const s=this.parentElement?this.parentElement.children:[];return s[s.indexOf(this)-1]||null;}
 get textContent(){return [this.text,...this.children.map(c=>c.textContent)].filter(Boolean).join(' ');}
 set textContent(v){this.text=String(v);}
 getAttributeNames(){return Array.from(this.attrs.keys());}
 getAttribute(k){return this.attrs.has(k)?this.attrs.get(k):null;}
 setAttribute(k,v){this.attrs.set(k,String(v));}
 hasAttribute(k){return this.attrs.has(k);}
 removeAttribute(k){this.attrs.delete(k);}
 getBoundingClientRect(){const r=this.rect;return {top:r.top||0,left:r.left||0,width:r.width||0,height:r.height||0,bottom:(r.top||0)+(r.height||0)};}
 descendants(){const out=[];const walk=n=>{for(const c of n.children){out.push(c);walk(c);}};walk(this);return out;}
 querySelectorAll(selector){return this.descendants().filter(e=>matches(e,selector));}
 querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
 matches(selector){return matches(this,selector);}
 closest(selector){let n=this;while(n&&n.tagName){if(matches(n,selector))return n;n=n.parentElement;}return null;}
 contains(other){while(other){if(other===this)return true;other=other.parentElement;}return false;}
 addEventListener(type,f){(this.listeners[type]=this.listeners[type]||[]).push(f);}
 click(){this.clicked++;for(const f of this.listeners.click||[])f({preventDefault(){},stopPropagation(){}});}
 dispatchEvent(event){this.events.push(event.type);return true;}
 get isConnected(){return this.connected!==false;}
}
const h=(tag,attrs,children,opts)=>new El(tag,attrs||{},children||[],opts||{});

/** Runs Resources/Bridge.js (page role, web chrome hidden) against the fake DOM. `build(body, api)` fills the page before
    the script runs. Options: search, headerHeight, scrollY, manual (timers wait for api.runTimers), hideChrome.
    api: html, body, document, window, location, history, posted, of(type), listeners, clock, timers, scan(), flush(),
    setStack(f) (elementsFromPoint), click(link) (a capturing click on an element), touch(target). */
function bridgePage(source,pathname,build,{search='',headerHeight=0,scrollY=0,manual=false,hideChrome=true,innerHeight=844}={}){
 const vm=require('node:vm');
 const html=h('html'),body=h('body');html.appendChild(body);
 const listeners={},frames=[],posted=[],timers=[],clock={t:0},dispatched=[];
 let stack=()=>[];
 const document={documentElement:html,body,readyState:'complete',title:'Instagram',activeElement:body,
  querySelector:s=>html.querySelector(s),querySelectorAll:s=>html.querySelectorAll(s),createElement:t=>h(t),
  elementsFromPoint:(x,y)=>stack(x,y),
  addEventListener:(k,f)=>{(listeners['doc:'+k]=listeners['doc:'+k]||[]).push(f);}};
 const location={pathname,search,get href(){return 'https://www.instagram.com'+this.pathname+this.search;}};
 const history={state:{entry:1},pushState(a,b,u){const x=new URL(u,location.href);location.pathname=x.pathname;location.search=x.search;this.state=a;},replaceState(a,b,u){const x=new URL(u,location.href);location.pathname=x.pathname;location.search=x.search;this.state=a;}};
 const window={innerWidth:390,innerHeight,scrollY,__instagramBoot:{role:'page',headerHeight,hideChrome},webkit:{messageHandlers:{instagram:{postMessage:m=>posted.push(m)}}},
  addEventListener(k,f){(listeners['win:'+k]=listeners['win:'+k]||[]).push(f);},
  dispatchEvent(e){dispatched.push(e);for(const f of listeners['win:'+e.type]||[])f(e);return true;}};
 window.top=window;
 class Event{constructor(type,init){this.type=type;Object.assign(this,init||{});}}
 class KeyboardEvent extends Event{}
 class PopStateEvent extends Event{}
 const context={window,document,location,history,URL,WeakSet,Event,KeyboardEvent,PopStateEvent,
  clearTimeout:()=>{},
  setTimeout:(f,ms)=>{if(manual){timers.push({at:clock.t+(ms||0),f});return timers.length;}f();return 0;},requestAnimationFrame:f=>frames.push(f),performance:{now:()=>clock.t},
  getComputedStyle:n=>({display:n.css.display||'block',visibility:n.css.visibility||'visible',opacity:'1',position:n.css.position||'static',backgroundColor:n.css.backgroundColor||'rgba(0, 0, 0, 0)',pointerEvents:'auto',paddingBottom:'0px',paddingTop:n.css.paddingTop||'0px',height:'auto',fontWeight:'400',getPropertyValue:k=>(n.css.vars||{})[k]||''}),
  MutationObserver:class{constructor(f){(listeners.mutations=listeners.mutations||[]).push(f);}observe(){}}};
 listeners.mutation=()=>{for(const f of listeners.mutations||[])f([]);};
 const api={clock,timers,html,body,document,window,location,history,listeners,posted,dispatched,setStack:f=>{stack=f;},
  of:type=>posted.filter(m=>m.type===type)};
 build(body,api);
 vm.runInNewContext(source,context);
 api.flush=(n=3)=>{for(let i=0;i<n;i++){const run=frames.splice(0);for(const f of run)f();}};
 api.scan=()=>{listeners.mutation();api.flush();};
 api.runTimers=(ms=0)=>{clock.t+=ms;for(const t of timers.filter(t=>t.at<=clock.t).sort((a,b)=>a.at-b.at)){timers.splice(timers.indexOf(t),1);t.f();}};
 api.touch=target=>{for(const f of listeners['win:pointerdown']||[])f({target});};
 api.click=target=>{let prevented=0;const event={defaultPrevented:false,target,preventDefault(){prevented++;},stopImmediatePropagation(){}};for(const f of listeners['win:click']||[])f(event);return prevented;};
 api.scan();
 return api;
}
module.exports={El,h,matches,bridgePage};
