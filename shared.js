/* MTG Deck Tools — shared layer: AI (your Anthropic API key), Scryfall card data and images, settings, backup. */
(function(){
'use strict';
const SK='mtgtools.settings',CK='mtgtools.cards.v1';
const MODELS=[['claude-sonnet-5-5','Sonnet 5.5 (recommended)'],['claude-opus-5-5','Opus 5.5 (smartest, costs more)'],['claude-haiku-5-5','Haiku 5.5 (fastest, cheapest)']];
const APPS=[['forge','Build','Build a deck by chatting with AI'],['scope','Analyze','Bracket, power, price, combos and upgrades'],['proving','Playtest','Play games against AI opponents']];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm=n=>String(n).toLowerCase().replace(/[’‘`]/g,"'").split(' // ')[0].trim();
const settings={get(){try{return JSON.parse(localStorage.getItem(SK)||'{}')||{}}catch(e){return{}}},set(v){try{localStorage.setItem(SK,JSON.stringify(v))}catch(e){}}};

/* ---------- AI: same interface the apps used on claude.ai ---------- */
async function sample(input,opts={}){
  const st=settings.get();
  if(!st.key){openSettings('Add your Anthropic API key to use the AI features.');throw{code:'not_granted',message:'No API key yet'}}
  const messages=typeof input==='string'?[{role:'user',content:input}]:input;
  let res;
  try{
    res=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',signal:opts.signal,headers:{'content-type':'application/json','x-api-key':st.key,'anthropic-version':'2023-06-01','anthropic-dangerous-direct-browser-access':'true'},body:JSON.stringify({model:st.model||MODELS[0][0],max_tokens:16000,stream:true,messages})});
  }catch(e){if(e&&e.name==='AbortError')throw e;notify('Couldn’t reach the AI. Check your internet connection.');throw{code:'network',message:String(e)}}
  if(!res.ok){
    let m='';try{m=(await res.json()).error?.message||''}catch(e){}
    if(res.status===401||res.status===403){openSettings('Your API key was rejected. Check it, then try again.');throw{code:'not_granted',message:m}}
    if(res.status===429||res.status===529){throw{code:'rate_limited',message:m}}
    notify('AI error: '+(m||('status '+res.status))+(/credit/i.test(m)?' Add credit at console.anthropic.com → Billing.':''));
    throw{code:'api_error',message:m};
  }
  const rd=res.body.getReader(),dec=new TextDecoder();let buf='',text='',stop=null;
  while(true){
    const{value,done}=await rd.read();if(done)break;
    buf+=dec.decode(value,{stream:true});let i;
    while((i=buf.indexOf('\n'))>=0){
      const line=buf.slice(0,i).trim();buf=buf.slice(i+1);
      if(!line.startsWith('data:'))continue;let ev;try{ev=JSON.parse(line.slice(5))}catch(e){continue}
      if(ev.type==='content_block_delta'&&ev.delta?.type==='text_delta'){text+=ev.delta.text;if(opts.onText)try{opts.onText({text,delta:ev.delta.text})}catch(e){}}
      else if(ev.type==='message_delta'&&ev.delta?.stop_reason)stop=ev.delta.stop_reason;
      else if(ev.type==='error')throw{code:ev.error?.type==='overloaded_error'?'rate_limited':'api_error',message:ev.error?.message||''};
    }
  }
  return{text,truncated:stop==='max_tokens'};
}
window.claude={use:async n=>n==='sample'?sample:null};

/* ---------- Scryfall ---------- */
let cache={};try{cache=JSON.parse(localStorage.getItem(CK)||'{}')||{}}catch(e){cache={}}
let saveT=null;
function saveCache(){clearTimeout(saveT);saveT=setTimeout(()=>{try{const k=Object.keys(cache);if(k.length>4000)k.slice(0,k.length-3500).forEach(x=>delete cache[x]);localStorage.setItem(CK,JSON.stringify(cache))}catch(e){}},400)}
const DAY=864e5;
function slim(c){
  const f=c.card_faces?.[0]||{};const iu=c.image_uris||f.image_uris||{};
  const usd=parseFloat(c.prices?.usd??c.prices?.usd_foil??c.prices?.usd_etched);
  return{name:c.name,s:iu.small||'',n:iu.normal||'',a:iu.art_crop||'',usd:isFinite(usd)?usd:null,mv:c.cmc??0,type:c.type_line||f.type_line||'',cost:c.mana_cost||f.mana_cost||'',ci:(c.color_identity||[]).join(''),leg:c.legalities?.commander||'',gc:!!c.game_changer,text:(c.oracle_text||(c.card_faces||[]).map(x=>x.oracle_text).join(' // ')||'').slice(0,600),uri:c.scryfall_uri||'',t:Date.now()};
}
function put(req,c){const s=slim(c);cache[norm(req)]=s;cache[norm(c.name)]=s;if(c.card_faces?.[0]?.name)cache[norm(c.card_faces[0].name)]=s}
const looksCard=n=>n&&n.length<=60&&!/^\d/.test(n)&&!/\btokens?\b|\blands?\b$|^(no|none|nothing|—|-)$/i.test(n);
let queue=new Set(),waiters=[],timer=null,busy=false;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function flush(){
  if(busy)return;busy=true;
  while(queue.size){
    const names=[...queue].slice(0,75);names.forEach(n=>queue.delete(n));
    try{
      const r=await fetch('https://api.scryfall.com/cards/collection',{method:'POST',headers:{'content-type':'application/json','accept':'application/json'},body:JSON.stringify({identifiers:names.map(name=>({name}))})});
      const j=await r.json();
      const got=new Set();
      (j.data||[]).forEach(c=>{const req=names.find(n=>norm(n)===norm(c.name)||norm(n)===norm(c.card_faces?.[0]?.name||''))||c.name;put(req,c);got.add(norm(req))});
      const miss=names.filter(n=>!got.has(norm(n))&&!cache[norm(n)]);
      for(const n of miss.slice(0,12)){
        if(!looksCard(n)){cache[norm(n)]={miss:1,t:Date.now()};continue}
        await sleep(110);
        try{const f=await fetch('https://api.scryfall.com/cards/named?fuzzy='+encodeURIComponent(n),{headers:{accept:'application/json'}});if(f.ok){const c=await f.json();put(n,c);cache[norm(n)].fuzzy=c.name}else cache[norm(n)]={miss:1,t:Date.now()}}catch(e){}
      }
      miss.slice(12).forEach(n=>{cache[norm(n)]={miss:1,t:Date.now()}});
    }catch(e){names.forEach(n=>{if(!cache[norm(n)])cache[norm(n)]={miss:1,t:Date.now()-DAY*6.9}})}
    await sleep(110);
  }
  busy=false;saveCache();
  const w=waiters;waiters=[];w.forEach(f=>f());
}
function fresh(c){return c&&(Date.now()-(c.t||0))<(c.miss?DAY/4:DAY*7)}
const Scry={
  info:n=>{const c=cache[norm(n)];return c&&!c.miss?c:null},
  missing:n=>{const c=cache[norm(n)];return!!(c&&c.miss)},
  get(names){
    const need=[...new Set(names.filter(Boolean).map(String))].filter(n=>!fresh(cache[norm(n)]));
    if(!need.length)return Promise.resolve(Scry);
    need.forEach(n=>queue.add(n));
    return new Promise(res=>{waiters.push(()=>res(Scry));clearTimeout(timer);timer=setTimeout(flush,60)});
  },
  hydrate,
  mainType:t=>{t=String(t||'');for(const k of['Land','Creature','Planeswalker','Battle','Instant','Sorcery','Artifact','Enchantment'])if(t.includes(k))return k;return'Other'}
};
window.Scry=Scry;

/* <span class="cimg" data-card="Name" data-size="small|normal|art">fallback</span> becomes the real card picture */
function hydrate(root){
  root=root||document;
  const els=[...root.querySelectorAll('.cimg[data-card]:not([data-h])')];if(!els.length)return;
  const fill=()=>els.forEach(el=>{
    if(el.dataset.h)return;const i=Scry.info(el.dataset.card);if(!i){if(Scry.missing(el.dataset.card))el.dataset.h='miss';return}
    const src=el.dataset.size==='normal'?i.n:el.dataset.size==='art'?i.a:i.s||i.n;if(!src){el.dataset.h='miss';return}
    el.dataset.h='1';el.classList.add('has');
    const img=new Image();img.alt=i.name;img.loading='lazy';img.decoding='async';img.src=src;img.onerror=()=>{el.classList.remove('has');el.dataset.h='miss';img.remove()};
    el.replaceChildren(img);
  });
  fill();Scry.get(els.map(e=>e.dataset.card)).then(fill);
}
let hT=null;new MutationObserver(()=>{clearTimeout(hT);hT=setTimeout(()=>hydrate(document),40)}).observe(document.documentElement,{childList:true,subtree:true});

/* ---------- UI: menu, settings, card preview, notices ---------- */
const css=`
.mt-menu{min-height:44px;border-radius:10px;border:1px solid rgba(255,255,255,.3);background:rgba(255,255,255,.12);color:inherit;padding:0 14px;font:inherit;font-weight:600;cursor:pointer}
dialog.mt{border:0;border-radius:18px;padding:0;max-width:min(560px,94vw);width:100%;background:#fff;color:#1b1726;box-shadow:0 20px 60px rgba(0,0,0,.4);font:16px/1.5 "Source Sans 3",system-ui,sans-serif}
dialog.mt::backdrop{background:rgba(10,6,14,.6)}
.mt-in{padding:20px 22px 22px;display:grid;gap:14px}
.mt-in h2{font:700 24px/1.1 Cinzel,Georgia,serif;margin:0}
.mt-in p{margin:0}.mt-in .s{font-size:14px;color:#5d566b}
.mt-in label{font-weight:700;font-size:15px;display:grid;gap:6px}
.mt-in input,.mt-in select{min-height:48px;border-radius:12px;border:1px solid #d8d3e0;padding:0 12px;font:inherit;font-size:16px;background:#faf9fc;color:#1b1726}
.mt-row{display:flex;flex-wrap:wrap;gap:8px}
.mt-b{min-height:44px;border-radius:12px;border:1px solid #d8d3e0;background:#fff;color:#1b1726;padding:0 16px;font:inherit;font-weight:700;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}
.mt-b.p{background:#2a1d4e;color:#fff;border-color:#2a1d4e}
.mt-apps{display:grid;gap:8px}
.mt-apps a{display:block;padding:10px 14px;border-radius:12px;border:1px solid #e4e1ea;text-decoration:none;color:#1b1726}
.mt-apps a b{display:block}.mt-apps a span{font-size:14px;color:#5d566b}
.mt-apps a.cur{border-color:#2a1d4e;box-shadow:inset 0 0 0 1px #2a1d4e}
.mt-msg{background:#fdf0d5;color:#5a3d00;border-radius:10px;padding:8px 12px;font-weight:600}
.mt-msg:empty{display:none}
.mt-card{display:grid;grid-template-columns:minmax(0,240px) minmax(0,1fr);gap:16px;align-items:start}
.mt-card img{width:100%;border-radius:4.75%/3.5%;display:block;background:#ddd;aspect-ratio:488/680}
.mt-card h3{font:700 20px/1.15 Cinzel,Georgia,serif;margin:0 0 4px}
.mt-card .t{font-weight:600;margin-bottom:6px}.mt-card .o{white-space:pre-line;font-size:15px;margin-bottom:8px}
@media(max-width:520px){.mt-card{grid-template-columns:minmax(0,1fr)}.mt-card img{max-width:300px;margin:0 auto}}
.mt-note{position:fixed;left:50%;top:16px;transform:translateX(-50%);z-index:9999;background:#1b1726;color:#fff;border-radius:12px;padding:10px 16px;max-width:92vw;box-shadow:0 8px 24px rgba(0,0,0,.3);font:15px/1.4 "Source Sans 3",system-ui,sans-serif;display:none}
.mt-note.on{display:block}
.cimg img{display:block;width:100%;height:auto;border-radius:4.75%/3.5%}
`;
const st=document.createElement('style');st.textContent=css;document.head.appendChild(st);

let dlg,cdlg,note,noteT;
function notify(t){if(!note){note=document.createElement('div');note.className='mt-note';note.setAttribute('role','status');document.body.appendChild(note)}note.textContent=t;note.classList.add('on');clearTimeout(noteT);noteT=setTimeout(()=>note.classList.remove('on'),6000)}
window.mtNotify=notify;
function backupData(){const o={};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&k!==SK&&k!==CK&&/^(deckforge|deckscope|proving|mtgtools)\./.test(k))o[k]=localStorage.getItem(k)}return o}
function buildMenu(){
  dlg=document.createElement('dialog');dlg.className='mt';
  dlg.innerHTML=`<form method="dialog" class="mt-in" id="mtForm">
   <h2>MTG Deck Tools</h2>
   <div class="mt-apps">${APPS.map(([k,n,d])=>`<a href="#" data-tab="${k}"><b>${n}</b><span>${d}</span></a>`).join('')}</div>
   <div class="mt-msg" id="mtMsg"></div>
   <label>Anthropic API key<input id="mtKey" type="password" autocomplete="off" spellcheck="false" placeholder="sk-ant-…"></label>
   <p class="s">Stored only in this browser on this device, and sent only to Anthropic. Get one at <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a>. Setting a monthly spend limit there is a good idea.</p>
   <label>AI model<select id="mtModel">${MODELS.map(([v,t])=>`<option value="${v}">${t}</option>`).join('')}</select></label>
   <div class="mt-row"><button class="mt-b p" value="save" id="mtSave">Save</button><button class="mt-b" type="button" id="mtShow">Show key</button><button class="mt-b" value="cancel" formnovalidate>Close</button></div>
   <p class="s">AI use is billed to your Anthropic account. Card pictures, prices and card data come from Scryfall. Not affiliated with Wizards of the Coast or Scryfall.</p>
   <p class="s"><b>Backup:</b> your decks, analyses and playtests are saved in this browser. Download a backup to move them to another device.</p>
   <div class="mt-row"><button class="mt-b" type="button" id="mtDown">Download backup</button><label class="mt-b" style="display:inline-flex;font-weight:700">Restore backup<input type="file" id="mtUp" accept=".json,application/json" style="display:none"></label></div>
  </form>`;
  document.body.appendChild(dlg);
  dlg.querySelector('.mt-apps').onclick=e=>{const a=e.target.closest('a[data-tab]');if(!a)return;e.preventDefault();dlg.close();window.MTG&&MTG.show(a.dataset.tab)};
  dlg.querySelector('#mtShow').onclick=()=>{const k=dlg.querySelector('#mtKey');k.type=k.type==='password'?'text':'password'};
  dlg.querySelector('#mtForm').addEventListener('submit',e=>{if(e.submitter&&e.submitter.value==='save'){const s=settings.get();s.key=dlg.querySelector('#mtKey').value.trim();s.model=dlg.querySelector('#mtModel').value;settings.set(s);notify(s.key?'Saved. The AI is ready.':'Saved.')}});
  dlg.querySelector('#mtDown').onclick=()=>{const b=new Blob([JSON.stringify({app:'mtg-deck-tools',when:new Date().toISOString(),data:backupData()},null,1)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='mtg-deck-tools-backup.json';document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},500)};
  dlg.querySelector('#mtUp').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{const j=JSON.parse(await f.text());const d=j.data||{};let n=0;for(const[k,v]of Object.entries(d)){if(!/^(deckforge|deckscope|proving|mtgtools)\./.test(k))continue;
      if(/\.(decks|v1)$/.test(k)){let cur={};try{cur=JSON.parse(localStorage.getItem(k)||'{}')}catch(x){}let inc={};try{inc=JSON.parse(v)}catch(x){}if(cur&&typeof cur==='object'&&inc&&typeof inc==='object'&&!Array.isArray(inc)){localStorage.setItem(k,JSON.stringify({...cur,...inc}))}else localStorage.setItem(k,v)}else localStorage.setItem(k,v);n++}
    notify(n?'Backup restored. Reloading…':'Nothing to restore in that file.');if(n)setTimeout(()=>location.reload(),900)}catch(x){notify('That file isn’t a backup from these apps.')}e.target.value=''};
}
function openSettings(msg){
  if(!dlg)buildMenu();const s=settings.get();
  dlg.querySelector('#mtKey').value=s.key||'';dlg.querySelector('#mtModel').value=s.model||MODELS[0][0];
  dlg.querySelector('#mtMsg').textContent=msg||'';
  if(!dlg.open)dlg.showModal();
}
window.mtOpenSettings=openSettings;
function preview(name){
  if(!cdlg){cdlg=document.createElement('dialog');cdlg.className='mt';cdlg.style.maxWidth='min(720px,94vw)';document.body.appendChild(cdlg);cdlg.addEventListener('click',e=>{if(e.target===cdlg)cdlg.close()})}
  const draw=()=>{const i=Scry.info(name);const link=i?.uri||('https://scryfall.com/search?q='+encodeURIComponent('!"'+name+'"'));
    cdlg.innerHTML=`<div class="mt-in"><div class="mt-card">${i&&i.n?`<img src="${esc(i.n)}" alt="${esc(i.name)}">`:`<div style="aspect-ratio:488/680;border-radius:12px;background:#eee;display:grid;place-items:center;color:#666;padding:12px;text-align:center">${Scry.missing(name)?'Card not found on Scryfall. The name may be misspelled.':'Loading…'}</div>`}
      <div><h3>${esc(i?.name||name)}</h3>${i?`<div class="t">${esc(i.type)} ${i.cost?'· '+esc(i.cost):''}</div><div class="o">${esc(i.text)}</div><p><b>${i.usd!=null?'$'+i.usd.toFixed(2):'No price listed'}</b> · Commander: ${esc(i.leg==='legal'?'legal':i.leg?i.leg.replace('_',' '):'unknown')}${i.gc?' · <b>Game Changer</b>':''}</p>`:''}
      <div class="mt-row" style="margin-top:12px"><a class="mt-b p" href="${esc(link)}" target="_blank" rel="noopener">Open on Scryfall</a><button class="mt-b" type="button" onclick="this.closest('dialog').close()">Close</button></div></div></div></div>`};
  draw();if(!cdlg.open)cdlg.showModal();if(!Scry.info(name))Scry.get([name]).then(draw);
}
window.mtPreview=preview;
/* Card-name links (to a single card on Scryfall) open a quick preview instead of leaving the app */
document.addEventListener('click',e=>{
  const a=e.target.closest('a[href^="https://scryfall.com/search?q="]');if(!a||e.metaKey||e.ctrlKey)return;
  let q;try{q=new URL(a.href).searchParams.get('q')||''}catch(x){return}
  const m=q.match(/^!"(.+)"$/);if(!m)return;e.preventDefault();preview(m[1]);
});
document.addEventListener('click',e=>{const c=e.target.closest('.cimg[data-card]');if(!c||c.closest('a,button'))return;preview(c.dataset.card)});
function mountMenu(){
  const host=document.querySelector('header .wrap')||document.querySelector('header');if(!host)return;
  const b=document.createElement('button');b.type='button';b.className='mt-menu';b.textContent='Menu';b.onclick=()=>openSettings('');host.appendChild(b);
}
document.addEventListener('DOMContentLoaded',()=>{mountMenu();if(!settings.get().key)setTimeout(()=>openSettings('Welcome! Add your Anthropic API key once to switch on the AI.'),400)});
})();
