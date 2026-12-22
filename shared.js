/* MTG Deck Tools — shared layer: AI (free Gemini or OpenRouter, or a paid Anthropic key), Scryfall card data and images, settings, backup. */
(function(){
'use strict';
const SK='mtgtools.settings',CK='mtgtools.cards.v1';
const APPS=[['forge','Build','Build a deck by chatting with AI'],['scope','Analyze','Bracket, power, price, combos and upgrades'],['proving','Playtest','Play games against AI opponents']];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm=n=>String(n).toLowerCase().replace(/[’‘`]/g,"'").split(' // ')[0].trim();

/* ---------- AI providers ---------- */
const PROV={
  gemini:{name:'Google Gemini',tag:'Free',blurb:'Free every day, with a limit on how many requests per minute and per day.',def:'gemini-3.8-flash',alts:['gemini-3.5-flash-lite','gemini-3.6-flash'],
    keyUrl:'https://aistudio.google.com/apikey',ph:'AIza…',
    steps:['Press <b>Get a free key</b> below. It opens Google AI Studio in a new tab. Sign in with a <b>personal</b> Google account (school and work accounts often have it switched off).',
      'The first time, Google asks you to accept its terms. Tick the boxes and press <b>Continue</b>.',
      'On the <b>API keys</b> page: if a key is already listed, press its <b>copy</b> button. If not, press <b>Create API key</b>; if it asks for a project, choose the one it offers or create a new one. No card is needed.',
      'Come back to this tab, paste the key in the box below, press <b>Check key</b>, then <b>Save</b>.'],
    help:['Can’t see <b>API keys</b>? Go straight to <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a>, or look for <b>Get API key</b> in the menu on the left (☰ on small screens).',
      'Says it’s <b>not available</b> or access is denied? Try a personal Gmail account. Google requires you to be 18 or older, and AI Studio isn’t offered in every country.',
      'On a phone and the buttons are hidden? Turn on <b>Desktop site</b> in your browser’s menu.',
      'The key is one long line of letters and numbers (older keys start with <b>AIza</b>). Copy all of it, with nothing before or after.']},
  openrouter:{name:'OpenRouter',tag:'Free',blurb:'Free models, about 50 requests a day. Quality varies by model.',def:'openrouter/free',alts:[],
    keyUrl:'https://openrouter.ai/keys',ph:'sk-or-…',
    steps:['Sign up free at <a href="https://openrouter.ai" target="_blank" rel="noopener">openrouter.ai</a>.','Open <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">Keys</a> and press <b>Create key</b>.','Copy the key and paste it below.']},
  anthropic:{name:'Anthropic Claude',tag:'Paid',blurb:'Best quality and no daily limit. You pay Anthropic per use (a few cents per deck).',def:'claude-sonnet-5-5',alts:[],
    keyUrl:'https://console.anthropic.com/settings/keys',ph:'sk-ant-…',
    steps:['Sign up at <a href="https://console.anthropic.com" target="_blank" rel="noopener">console.anthropic.com</a> (you may be asked to verify your ID).','Add credit under <b>Billing</b>. $5 goes a long way; leave auto-reload off.','Open <b>API Keys</b>, create a key, and paste it below.']}
};
const ORDER=['gemini','openrouter','anthropic'];
const settings={
  get(){let s={};try{s=JSON.parse(localStorage.getItem(SK)||'{}')||{}}catch(e){}
    if(!s.keys){s.keys={};s.models={};if(s.key){s.keys.anthropic=s.key;if(s.model)s.models.anthropic=s.model;s.provider='anthropic'}}
    s.models=s.models||{};if(!PROV[s.provider])s.provider=ORDER.find(p=>s.keys[p])||'gemini';return s},
  set(v){try{const o={...v};delete o.key;delete o.model;localStorage.setItem(SK,JSON.stringify(o))}catch(e){}}
};
const hasAI=()=>{const s=settings.get();return!!s.keys[s.provider]};
window.mtHasAI=hasAI;
window.mtProvider=()=>{const s=settings.get();return{id:s.provider,...PROV[s.provider],ready:!!s.keys[s.provider]}};

class AIError{constructor(code,message,extra){this.code=code;this.message=message||'';Object.assign(this,extra||{})}}
async function readSSE(res,onEvent){
  const rd=res.body.getReader(),dec=new TextDecoder();let buf='';
  while(true){const{value,done}=await rd.read();if(done)break;buf+=dec.decode(value,{stream:true});let i;
    while((i=buf.indexOf('\n'))>=0){const line=buf.slice(0,i).trim();buf=buf.slice(i+1);if(!line.startsWith('data:'))continue;const d=line.slice(5).trim();if(!d||d==='[DONE]')continue;let ev;try{ev=JSON.parse(d)}catch(e){continue}onEvent(ev)}}
}
function waitFrom(res,body,fallback){
  const ra=res.headers.get('retry-after');if(ra&&isFinite(+ra))return+ra*1000;
  const rs=res.headers.get('x-ratelimit-reset');if(rs&&isFinite(+rs)){const ms=+rs>1e12?+rs-Date.now():+rs*1000;if(ms>0)return ms}
  const d=JSON.stringify(body||{}).match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);if(d)return+d[1]*1000;
  return fallback;
}
async function failFrom(res,prov){
  let body={};try{body=await res.json()}catch(e){}
  const msg=String(body?.error?.message||body?.message||('status '+res.status));
  const whole=JSON.stringify(body);
  if(prov==='gemini'&&/FREE_TIER_VERIFICATION|verif(y|ication)/i.test(whole))return new AIError('verify',msg);
  if(prov==='gemini'&&res.status===403&&/PERMISSION_DENIED/.test(whole)&&!/api key|api_key/i.test(msg))return new AIError('no_free',msg);
  if(res.status===401||res.status===403||(res.status===400&&/api key|api_key|invalid.*key|key.*invalid/i.test(msg)))return new AIError('bad_key',msg);
  if(prov==='gemini'&&res.status===429&&/limit:\s*0\b|"quotaValue"\s*:\s*"0"/i.test(whole))return new AIError('no_free',msg);
  if(res.status===429||res.status===529||res.status===503){
    const all=whole;
    const daily=/per.?day|perday|daily|free-models-per-day|RequestsPerDay/i.test(all)||(prov==='openrouter'&&+(res.headers.get('x-ratelimit-limit')||0)>=50);
    const credit=/credit|balance|billing/i.test(msg);
    if(credit)return new AIError('no_credit',msg);
    return new AIError('rate_limited',msg,{daily,wait:waitFrom(res,body,daily?0:20000)});
  }
  if(res.status===404&&prov==='gemini')return new AIError('no_model',msg);
  if(res.status===402||/credit|balance|billing/i.test(msg))return new AIError('no_credit',msg);
  return new AIError('api_error',msg);
}
async function callAnthropic(key,model,messages,opts){
  const res=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',signal:opts.signal,headers:{'content-type':'application/json','x-api-key':key,'anthropic-version':'2023-06-01','anthropic-dangerous-direct-browser-access':'true'},body:JSON.stringify({model,max_tokens:16000,stream:true,messages})});
  if(!res.ok)throw await failFrom(res,'anthropic');
  let text='',stop=null;
  await readSSE(res,ev=>{
    if(ev.type==='content_block_delta'&&ev.delta?.type==='text_delta'){text+=ev.delta.text;opts.onText&&opts.onText({text,delta:ev.delta.text})}
    else if(ev.type==='message_delta'&&ev.delta?.stop_reason)stop=ev.delta.stop_reason;
    else if(ev.type==='error')throw new AIError(ev.error?.type==='overloaded_error'?'rate_limited':'api_error',ev.error?.message,{wait:20000});
  });
  return{text,truncated:stop==='max_tokens'};
}
let geminiNoThoughts={},geminiNoLevel={};
async function callGemini(key,model,messages,opts){
  const body={contents:messages.map(m=>({role:m.role==='assistant'?'model':'user',parts:[{text:String(m.content)}]})),generationConfig:{maxOutputTokens:16000}};
  /* Ask for thought summaries as they happen: they keep data flowing while the model thinks, so phones don't drop a silent connection. Hidden from the answer. */
  if(!geminiNoThoughts[model])body.generationConfig.thinkingConfig={includeThoughts:true};
  /* quick and everyday jobs (game simulations, short checks) think less, so they finish much sooner; the deep jobs keep full thinking */
  if(body.generationConfig.thinkingConfig&&!geminiNoLevel[model]&&(opts.modelTier==='quick'||opts.modelTier==='default'))body.generationConfig.thinkingConfig.thinkingLevel='low';
  const res=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':streamGenerateContent?alt=sse',{method:'POST',signal:opts.signal,headers:{'content-type':'application/json','x-goog-api-key':key},body:JSON.stringify(body)});
  if(!res.ok){
    if((res.status===400||res.status===429)&&body.generationConfig.thinkingConfig){let m='';try{m=JSON.stringify(await res.clone().json())}catch(e){}
      if(res.status===400&&body.generationConfig.thinkingConfig.thinkingLevel&&/think|level/i.test(m)){geminiNoLevel[model]=true;return callGemini(key,model,messages,opts)}
      if(/think/i.test(m)||(res.status===429&&/limit:\s*0\b|"quotaValue"\s*:\s*"0"/i.test(m))){geminiNoThoughts[model]=true;return callGemini(key,model,messages,opts)}}
    throw await failFrom(res,'gemini')}
  let text='',stop=null;
  await readSSE(res,ev=>{
    if(ev.error)throw new AIError(ev.error.code===429?'rate_limited':'api_error',ev.error.message,{wait:20000});
    const c=ev.candidates?.[0];if(!c)return;
    const parts=(c.content?.parts||[]).filter(p=>p.text&&!p.thought).map(p=>p.text).join('');
    if(parts){text+=parts;opts.onText&&opts.onText({text,delta:parts})}
    if(c.finishReason)stop=c.finishReason;
  });
  if(!text&&stop&&stop!=='STOP')throw new AIError('api_error','The free AI declined to answer ('+stop.toLowerCase().replace(/_/g,' ')+'). Try rewording, or use another AI in Menu.');
  return{text,truncated:stop==='MAX_TOKENS'};
}
async function callOpenRouter(key,model,messages,opts){
  const res=await fetch('https://openrouter.ai/api/v1/chat/completions',{method:'POST',signal:opts.signal,headers:{'content-type':'application/json','authorization':'Bearer '+key,'HTTP-Referer':location.origin,'X-Title':'MTG Deck Tools'},body:JSON.stringify({model,messages:messages.map(m=>({role:m.role,content:String(m.content)})),stream:true,max_tokens:16000})});
  if(!res.ok)throw await failFrom(res,'openrouter');
  let text='',stop=null;
  await readSSE(res,ev=>{
    if(ev.error){const m=String(ev.error.message||'');throw new AIError(ev.error.code===429||/rate/i.test(m)?'rate_limited':'api_error',m,{daily:/per.?day/i.test(m),wait:20000})}
    const ch=ev.choices?.[0];if(!ch)return;
    const d=ch.delta?.content;if(d){text+=d;opts.onText&&opts.onText({text,delta:d})}
    if(ch.finish_reason)stop=ch.finish_reason;
  });
  return{text,truncated:stop==='length'};
}
const CALL={anthropic:callAnthropic,gemini:callGemini,openrouter:callOpenRouter};
function netMessage(name,partway){
  if(navigator.onLine===false)return 'You’re offline. Connect to the internet and try again.';
  if(partway)return 'The connection to '+name+' dropped partway through. On a phone, keep MTG Deck Tools open on screen while the AI works, then try again.';
  return 'Couldn’t reach '+name+'. Check your internet connection. If it’s working, something may be blocking '+name+': an ad blocker or privacy setting, a school or work network, or a VPN. Turn it off for this site or try another network, then try again.';
}

/* Same interface the apps used on claude.ai: sample(input, {onText, signal}) -> {text, truncated} */
async function sample(input,opts={}){
  const s=settings.get(),pid=s.provider,P=PROV[pid],key=s.keys[pid];
  if(!key){openSettings('Pick an AI and add its key to use the AI features. The free options take about two minutes to set up.');throw new AIError('not_granted','No AI key yet')}
  const messages=typeof input==='string'?[{role:'user',content:input}]:input;
  let models=[s.models[pid]||P.def,...P.alts.filter(m=>m!==(s.models[pid]||P.def))];
  let netTries=0;
  for(let attempt=0;;attempt++){
    let got=false;
    const o={...opts,onText:x=>{got=true;if(opts.onText){try{opts.onText(x)}catch(err){try{console.error('[MTG Deck Tools] display error while streaming',err)}catch(e2){}}}}};
    try{
      return await CALL[pid](key,models[0],messages,o);
    }catch(e){
      if(e&&e.name==='AbortError')throw e;
      if(!(e instanceof AIError)){
        /* connection problem: try again by itself (only if nothing was shown yet), then explain */
        if(!got&&netTries<2&&!(opts.signal&&opts.signal.aborted)&&navigator.onLine!==false&&e instanceof TypeError){netTries++;await new Promise(r=>setTimeout(r,netTries*2500));continue}
        const netLike=e instanceof TypeError&&/load failed|failed to fetch|network|fetch|connection|internet|offline|aborted/i.test(String(e.message||''));
        notify(netLike||navigator.onLine===false?netMessage(P.name,got):'Something went wrong while talking to '+P.name+' ('+String(e&&e.message||e).slice(0,120)+'). Try again; if it keeps happening, tell the person who shared this app.');
        throw new AIError('network',String(e))}
      if(e.code==='bad_key'){openSettings(P.name+' rejected the key. Check it, or pick another AI.');throw new AIError('not_granted',e.message)}
      if((e.code==='no_model'||e.code==='no_free')&&models.length>1){models.shift();const ss=settings.get();ss.models[pid]=models[0];settings.set(ss);continue}
      if(e.code==='verify'){openSettings('Google needs a quick one-time check before your free Gemini key works. Open aistudio.google.com, follow the verification prompt (usually scanning a QR code with your phone), then try again.');throw new AIError('not_granted',e.message)}
      if(e.code==='no_free'){const ss=settings.get();if(s.models[pid])ss.models[pid]=s.models[pid];else delete ss.models[pid];settings.set(ss);openSettings('Google says this key’s project has no free Gemini allowance. In Google AI Studio, open the API keys page and create a new key in a new project, then paste it here. If Google asks you to verify your account, do that first.');throw new AIError('not_granted',e.message)}
      if(e.code==='no_credit'){if(pid==='anthropic')notify('Your Anthropic account is out of credit. Add some at console.anthropic.com → Billing.');else showLimit(pid,true);throw new AIError('rate_limited',e.message)}
      if(e.code==='rate_limited'){
        const wait=Math.min(Math.max(e.wait||20000,3000),65000);
        if(!e.daily&&attempt<2){
          notify(P.name+' is busy'+(P.tag==='Free'?' (free tier limit per minute)':'')+'. Trying again in '+Math.round(wait/1000)+' seconds…');
          const t0=Date.now();while(Date.now()-t0<wait){if(opts.signal?.aborted)throw Object.assign(new Error('aborted'),{name:'AbortError'});await sleep(250)}
          continue;
        }
        if(P.tag==='Free')showLimit(pid,e.daily);else notify(P.name+' is busy. Wait a minute and try again.');
        throw new AIError('rate_limited',e.message);
      }
      notify(P.name+' error: '+e.message);
      throw e;
    }
  }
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
.mt-pv{display:grid;gap:8px;margin-top:8px}
.mt-po{display:flex!important;gap:10px;align-items:flex-start;border:1px solid #e4e1ea;border-radius:12px;padding:10px 12px;cursor:pointer;font-weight:400!important}
.mt-po:has(input:checked){border-color:#2a1d4e;box-shadow:inset 0 0 0 1px #2a1d4e;background:#f6f3fc}
.mt-po input{min-height:0!important;width:20px;height:20px;margin-top:2px;flex:none;accent-color:#2a1d4e}
.mt-po b{display:block;font-size:16px}.mt-po small{display:block;font-size:14px;color:#5d566b}
.mt-po i{font-style:normal;font-size:12px;font-weight:700;border-radius:6px;padding:1px 7px;margin-left:4px;vertical-align:2px}
.mt-po i.f{background:#d6f2df;color:#14532d}.mt-po i.p{background:#e8e2f6;color:#2a1d4e}
.mt-ok{display:block;font-style:normal;font-size:13px;font-weight:700;color:#14532d}.mt-ok:empty{display:none}
.mt-steps{margin:0;padding-left:22px;font-size:15px;background:#faf9fc;border-radius:12px;padding:10px 12px 10px 32px}
.mt-steps li{margin:2px 0}.mt-list{margin:0;padding-left:20px}.mt-list li{margin:4px 0}
.mt-in details summary{cursor:pointer;font-weight:600}
.cimg img{display:block;width:100%;height:auto;border-radius:4.75%/3.5%}
`;
const st=document.createElement('style');st.textContent=css;document.head.appendChild(st);

let dlg,cdlg,note,noteT;
function notify(t){if(!note){note=document.createElement('div');note.className='mt-note';note.setAttribute('role','status');document.body.appendChild(note)}note.textContent=t;note.classList.add('on');clearTimeout(noteT);noteT=setTimeout(()=>note.classList.remove('on'),6000)}
window.mtNotify=notify;
function backupData(){const o={};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&k!==SK&&k!==CK&&/^(deckforge|deckscope|proving|mtgtools)\./.test(k))o[k]=localStorage.getItem(k)}return o}
/* Paste clean-up and a free key check (lists models; uses no AI credits) */
function cleanKey(v){return String(v||'').trim().replace(/^["'`\s]+|["'`\s]+$/g,'').replace(/^(key|api[_ ]?key)\s*[:=]\s*/i,'').replace(/\s+/g,'')}
async function checkKey(p,k){
  const ask={gemini:()=>fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',{headers:{'x-goog-api-key':k}}),
    openrouter:()=>fetch('https://openrouter.ai/api/v1/key',{headers:{authorization:'Bearer '+k}}),
    anthropic:()=>fetch('https://api.anthropic.com/v1/models?limit=1',{headers:{'x-api-key':k,'anthropic-version':'2023-06-01','anthropic-dangerous-direct-browser-access':'true'}})}[p];
  const who=PROV[p].name.replace(/^(Google|Anthropic) /,'');
  if(p==='gemini'&&k.length<30)return{ok:false,msg:'That looks too short to be a key. Copy the whole key, with nothing before or after it.'};
  let res;try{res=await ask()}catch(e){try{await new Promise(r=>setTimeout(r,1500));res=await ask()}catch(e2){return{ok:false,msg:netMessage(who,false)}}}
  if(res.ok&&p==='gemini'){
    /* also try one tiny request, so a key without free allowance or needing verification is caught now */
    const m=(settings.get().models||{}).gemini||PROV.gemini.def;let g,body={};
    try{g=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(m)+':generateContent',{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':k},body:JSON.stringify({contents:[{role:'user',parts:[{text:'Reply with OK'}]}],generationConfig:{maxOutputTokens:5}})});try{body=await g.json()}catch(e){}}catch(e){g=null}
    const w=JSON.stringify(body);
    if(g&&/FREE_TIER_VERIFICATION|verif(y|ication)/i.test(w))return{ok:false,msg:'The key is real, but Google needs a quick one-time check first. Open aistudio.google.com, follow the verification prompt (usually a QR code to scan with your phone), then press Check key again.'};
    if(g&&g.status===429&&/limit:\s*0\b|"quotaValue"\s*:\s*"0"/i.test(w))return{ok:false,msg:'The key is real, but its Google project has no free allowance. In Google AI Studio, create a new key in a new project and paste that one.'};
    if(g&&g.status===429)return{ok:true,msg:'✓ This key works, but it’s at its free limit for the moment. Save it; it will work again shortly.'};
  }
  if(res.ok)return{ok:true,msg:'✓ This key works. Press Save to use it.'};
  if(res.status===429)return{ok:true,msg:'✓ This key is valid, but it’s at its limit for now. Save it; it will work again shortly.'};
  if(res.status===400||res.status===401||res.status===403)return{ok:false,msg:who+' didn’t accept this key. Make sure you copied all of it, or create a new key and try again.'};
  return{ok:false,msg:who+' answered with an error ('+res.status+'). Try again in a minute.'}
}
function buildMenu(){
  dlg=document.createElement('dialog');dlg.className='mt';
  dlg.innerHTML=`<form method="dialog" class="mt-in" id="mtForm">
   <h2>MTG Deck Tools</h2>
   <div class="mt-msg" id="mtMsg"></div>
   <div><b style="font-size:15px">Choose your AI</b>
   <div class="mt-pv" id="mtPv" role="radiogroup" aria-label="AI service">${ORDER.map(p=>`<label class="mt-po"><input type="radio" name="mtP" value="${p}"><span><b>${PROV[p].name} <i class="${PROV[p].tag==='Free'?'f':'p'}">${PROV[p].tag}</i></b><small>${PROV[p].blurb}</small><em class="mt-ok" data-ok="${p}"></em></span></label>`).join('')}</div></div>
   <ol class="mt-steps" id="mtSteps"></ol>
   <div class="mt-row" id="mtGetRow"><a class="mt-b p" id="mtGet" target="_blank" rel="noopener" href="#">Get a free key</a></div>
   <details class="s" id="mtHelpBox"><summary>Can’t find your key?</summary><ul class="mt-list" id="mtHelp"></ul></details>
   <label><span id="mtKeyLab">API key</span><input id="mtKey" type="password" autocomplete="off" spellcheck="false"></label>
   <p class="s" id="mtCheckMsg" role="status" aria-live="polite" style="margin:-4px 0 0"></p>
   <details class="s"><summary>Advanced: model</summary><label style="margin-top:8px">Model name<input id="mtModel" autocomplete="off" spellcheck="false"></label><p class="s" style="margin-top:6px">Leave blank for the recommended model.</p></details>
   <div class="mt-row"><button class="mt-b p" value="save" id="mtSave">Save</button><button class="mt-b" type="button" id="mtCheck">Check key</button><button class="mt-b" type="button" id="mtShow">Show key</button><button class="mt-b" value="cancel" formnovalidate>Close</button></div>
   <div><b style="font-size:15px">Go to</b><div class="mt-apps" style="margin-top:8px">${APPS.map(([k,n,d])=>`<a href="#" data-tab="${k}"><b>${n}</b><span>${d}</span></a>`).join('')}</div></div>
   <p class="s">Keys are stored only in this browser on this device and sent only to the AI service you picked. Each person makes their own key; never share yours. These AI services require you to be 18 or older under their terms.</p>
   <p class="s">Card pictures, prices and card data come from Scryfall and are free for everyone, even without an AI key. Not affiliated with Wizards of the Coast or Scryfall.</p>
   <p class="s"><b>Backup:</b> your decks, analyses and playtests are saved in this browser. Download a backup to move them to another device.</p>
   <div class="mt-row"><button class="mt-b" type="button" id="mtDown">Download backup</button><label class="mt-b" style="display:inline-flex;font-weight:700">Restore backup<input type="file" id="mtUp" accept=".json,application/json" style="display:none"></label></div>
  </form>`;
  document.body.appendChild(dlg);
  const pick=p=>{const s=draft;s.provider=p;dlg.querySelectorAll('input[name=mtP]').forEach(r=>r.checked=r.value===p);
    dlg.querySelector('#mtSteps').innerHTML=PROV[p].steps.map(x=>`<li>${x}</li>`).join('');
    dlg.querySelector('#mtKeyLab').textContent=PROV[p].name+' API key';
    const g=dlg.querySelector('#mtGet');g.href=PROV[p].keyUrl||'#';g.textContent=PROV[p].tag==='Free'?'Get a free key':'Get a key';
    const hb=dlg.querySelector('#mtHelpBox');hb.hidden=!PROV[p].help;hb.open=false;dlg.querySelector('#mtHelp').innerHTML=(PROV[p].help||[]).map(x=>`<li>${x}</li>`).join('');
    dlg.querySelector('#mtCheckMsg').textContent='';
    const k=dlg.querySelector('#mtKey');k.value=s.keys[p]||'';k.placeholder=PROV[p].ph;
    const m=dlg.querySelector('#mtModel');m.value=s.models[p]||'';m.placeholder=PROV[p].def;
    dlg.querySelectorAll('[data-ok]').forEach(e=>e.textContent=s.keys[e.dataset.ok]?'Key saved':'')};
  dlg._pick=pick;
  dlg.querySelector('#mtPv').addEventListener('change',e=>{if(e.target.name==='mtP'){stash();pick(e.target.value)}});
  const stash=()=>{const p=draft.provider;draft.keys[p]=cleanKey(dlg.querySelector('#mtKey').value);const m=dlg.querySelector('#mtModel').value.trim();if(m)draft.models[p]=m;else delete draft.models[p]};
  dlg._stash=stash;
  dlg.querySelector('.mt-apps').onclick=e=>{const a=e.target.closest('a[data-tab]');if(!a)return;e.preventDefault();dlg.close();window.MTG&&MTG.show(a.dataset.tab)};
  dlg.querySelector('#mtCheck').onclick=async()=>{const p=draft.provider,k=cleanKey(dlg.querySelector('#mtKey').value),out=dlg.querySelector('#mtCheckMsg'),b=dlg.querySelector('#mtCheck');
    if(!k){out.textContent='Paste your key in the box first.';return}
    b.disabled=true;out.textContent='Checking…';out.style.color='';
    const r=await checkKey(p,k);b.disabled=false;out.textContent=r.msg;out.style.color=r.ok?'#1f7a3d':'#b3261e';
    if(r.ok){dlg.querySelector('#mtKey').value=k}};
  dlg.querySelector('#mtShow').onclick=()=>{const k=dlg.querySelector('#mtKey');k.type=k.type==='password'?'text':'password'};
  dlg.querySelector('#mtForm').addEventListener('submit',e=>{if(e.submitter&&e.submitter.value==='save'){stash();settings.set(draft);const P=PROV[draft.provider];notify(draft.keys[draft.provider]?`Saved. ${P.name} is ready${P.tag==='Free'?' (free)':''}.`:'Saved.');window.dispatchEvent(new CustomEvent('mt-ai-change'))}});
  dlg.querySelector('#mtDown').onclick=()=>{const b=new Blob([JSON.stringify({app:'mtg-deck-tools',when:new Date().toISOString(),data:backupData()},null,1)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='mtg-deck-tools-backup.json';document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},500)};
  dlg.querySelector('#mtUp').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{const j=JSON.parse(await f.text());const d=j.data||{};let n=0;for(const[k,v]of Object.entries(d)){if(!/^(deckforge|deckscope|proving|mtgtools)\./.test(k))continue;
      if(/\.(decks|v1)$/.test(k)){let cur={};try{cur=JSON.parse(localStorage.getItem(k)||'{}')}catch(x){}let inc={};try{inc=JSON.parse(v)}catch(x){}if(cur&&typeof cur==='object'&&inc&&typeof inc==='object'&&!Array.isArray(inc)){localStorage.setItem(k,JSON.stringify({...cur,...inc}))}else localStorage.setItem(k,v)}else localStorage.setItem(k,v);n++}
    notify(n?'Backup restored. Reloading…':'Nothing to restore in that file.');if(n)setTimeout(()=>location.reload(),900)}catch(x){notify('That file isn’t a backup from these apps.')}e.target.value=''};
}
let draft=null;
function openSettings(msg,provider){
  if(!dlg)buildMenu();
  draft=settings.get();draft.keys={...draft.keys};draft.models={...draft.models};
  dlg._pick(provider&&PROV[provider]?provider:draft.provider);
  dlg.querySelector('#mtKey').type='password';
  dlg.querySelector('#mtMsg').textContent=msg||'';
  if(ldlg?.open)ldlg.close();
  if(!dlg.open)dlg.showModal();
}
window.mtOpenSettings=openSettings;

/* Shown when a free AI runs out for today (or for the minute, after retries) */
let ldlg=null;
function showLimit(pid,daily){
  if(!ldlg){ldlg=document.createElement('dialog');ldlg.className='mt';document.body.appendChild(ldlg);ldlg.addEventListener('click',e=>{if(e.target===ldlg)ldlg.close()})}
  const s=settings.get(),P=PROV[pid],other=ORDER.find(p=>p!==pid&&PROV[p].tag==='Free');
  ldlg.innerHTML=`<div class="mt-in"><h2>${daily?'You’ve used today’s free AI':'The free AI is busy right now'}</h2>
   <p>${daily?`${P.name}’s free daily allowance has run out. It resets tomorrow.`:`${P.name}’s free tier only allows a few requests per minute, and it’s still busy after a couple of tries.`} You can:</p>
   <ul class="mt-list"><li><b>${daily?'Wait until tomorrow':'Wait a minute'}</b> and try again. Your work is saved.</li>
   <li><b>Switch to ${PROV[other].name}</b>, the other free option${s.keys[other]?' (your key is already saved)':''}.</li>
   <li><b>Use a paid Anthropic key</b> for the best quality and no daily limit. You buy it directly from Anthropic (not from this site) and pay a few cents per deck.</li></ul>
   <p class="s">Card pictures, prices and the quick checks keep working without AI.</p>
   <div class="mt-row"><button class="mt-b p" type="button" data-go="${other}">${s.keys[other]?'Switch to '+PROV[other].name:'Set up '+PROV[other].name+' (free)'}</button><button class="mt-b" type="button" data-go="anthropic">Get a paid Anthropic key</button><button class="mt-b" type="button" data-close>Close</button></div></div>`;
  ldlg.querySelector('[data-close]').onclick=()=>ldlg.close();
  ldlg.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>{const p=b.dataset.go;const ss=settings.get();
    if(ss.keys[p]){ss.provider=p;settings.set(ss);ldlg.close();notify('Switched to '+PROV[p].name+'. Press the button again to retry.');window.dispatchEvent(new CustomEvent('mt-ai-change'))}
    else openSettings(p==='anthropic'?'Paid keys come from Anthropic. Follow the steps below, then paste your key.':'Follow the steps below to get a free key, then paste it.',p)});
  if(!ldlg.open)ldlg.showModal();
}
window.mtShowLimit=showLimit;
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
document.addEventListener('DOMContentLoaded',()=>{mountMenu();let seen=false;try{seen=localStorage.getItem('mtgtools.welcomed')==='1';localStorage.setItem('mtgtools.welcomed','1')}catch(e){}if(!hasAI()&&!seen)setTimeout(()=>openSettings('Welcome! Card pictures, prices and quick checks work right away. To switch on the AI, pick a free option below (about two minutes).'),400)});
})();
