/*
 * MTG Scryfall (online): a remote MCP server on Cloudflare Workers.
 * Same tools as the desktop connector (card_image, card_images, card_info, deck_lookup, search_cards),
 * so MTG Deck Tools can show real card pictures on any device, including the Claude iPhone app.
 * Only answers at /mcp/<SECRET>; every other address gets "Not found".
 * Uses only public Scryfall data. No accounts, no storage beyond Cloudflare's own cache.
 */
const SECRET = '__SECRET__';
const VERSION = '1.0.0';
const API = 'https://api.scryfall.com';
const UA = { 'User-Agent': 'MTGDeckTools-ScryfallOnline/' + VERSION, 'Accept': 'application/json' };
const SIZES = ['small', 'normal', 'large', 'art_crop', 'png'];
const DAY = 86400;

const norm = n => String(n || '').toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').split(' // ')[0].trim();
const text = v => ({ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) });

/* ---------- Scryfall, with Cloudflare's cache in front ---------- */
async function cachedGet(url, ttl) {
  const cache = caches.default, key = new Request(url);
  const hit = await cache.match(key);
  if (hit) return hit;
  let res = await fetch(url, { headers: UA });
  if (res.status === 429) { await new Promise(r => setTimeout(r, 1000)); res = await fetch(url, { headers: UA }) }
  if (res.ok || res.status === 404) {
    const copy = new Response(res.clone().body, res);
    copy.headers.set('Cache-Control', 'public, max-age=' + (res.ok ? ttl : 6 * 3600));
    await cache.put(key, copy);
  }
  return res;
}

function faceImages(f) {
  const u = (f && f.image_uris) || {};
  return { small: u.small || '', normal: u.normal || '', large: u.large || '', art_crop: u.art_crop || '', png: u.png || '' };
}
function slim(c) {
  const faces = Array.isArray(c.card_faces) ? c.card_faces : [];
  const front = c.image_uris ? c : (faces[0] || {});
  const back = !c.image_uris && faces[1] && faces[1].image_uris ? faces[1] : null;
  const pick = k => c[k] != null ? c[k] : (faces[0] || {})[k];
  return {
    name: c.name, mana_cost: pick('mana_cost') || '', cmc: c.cmc != null ? c.cmc : 0,
    type_line: pick('type_line') || '',
    oracle_text: c.oracle_text != null ? c.oracle_text : faces.map(f => (f.name ? f.name + ': ' : '') + (f.oracle_text || '')).join('\n//\n'),
    power: pick('power'), toughness: pick('toughness'), loyalty: pick('loyalty'),
    colors: c.colors || (faces[0] && faces[0].colors) || [], color_identity: c.color_identity || [],
    rarity: c.rarity, set: c.set, set_name: c.set_name, collector_number: c.collector_number,
    prices: { usd: c.prices && c.prices.usd, usd_foil: c.prices && c.prices.usd_foil, eur: c.prices && c.prices.eur },
    commander_legality: c.legalities && c.legalities.commander, game_changer: !!c.game_changer,
    edhrec_rank: c.edhrec_rank, scryfall_uri: c.scryfall_uri,
    images: faceImages(front), back_images: back ? faceImages(back) : null
  };
}

async function getCard(name) {
  name = String(name || '').trim();
  if (!name) throw new Error('Give a card name.');
  let res = await cachedGet(API + '/cards/named?exact=' + encodeURIComponent(name), DAY);
  if (res.status === 404) res = await cachedGet(API + '/cards/named?fuzzy=' + encodeURIComponent(name), DAY);
  if (res.status === 404) throw new Error('No card named "' + name + '" was found on Scryfall.');
  if (!res.ok) throw new Error('Scryfall answered with status ' + res.status + '.');
  return slim(await res.json());
}

async function lookupMany(names) {
  const want = [...new Set(names.map(n => String(n || '').trim()).filter(Boolean))];
  const out = {};
  for (let i = 0; i < want.length; i += 75) {
    const chunk = want.slice(i, i + 75);
    const res = await fetch(API + '/cards/collection', { method: 'POST', headers: { ...UA, 'Content-Type': 'application/json' }, body: JSON.stringify({ identifiers: chunk.map(name => ({ name })) }) });
    if (!res.ok) throw new Error('Scryfall answered with status ' + res.status + '.');
    const j = await res.json();
    for (const c of j.data || []) {
      const req = chunk.find(n => norm(n) === norm(c.name) || (c.card_faces && c.card_faces[0] && norm(n) === norm(c.card_faces[0].name))) || c.name;
      out[req] = slim(c);
    }
  }
  const missing = want.filter(n => !(n in out));
  for (const n of missing.slice(0, 10)) { try { out[n] = await getCard(n) } catch (e) { out[n] = null } }
  for (const n of missing.slice(10)) out[n] = null;
  return out;
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf); let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
async function picture(card, size, back) {
  const set = back ? card.back_images : card.images;
  if (!set) throw new Error(card.name + ' has no back face picture.');
  const url = set[size] || set.normal || set.large || set.small;
  if (!url) throw new Error('Scryfall has no picture for ' + card.name + '.');
  const res = await cachedGet(url, 30 * DAY);
  if (!res.ok) throw new Error('Picture download failed with status ' + res.status + '.');
  const type = res.headers.get('content-type') || '';
  return { data: toBase64(await res.arrayBuffer()), mimeType: /png/.test(type) || /\.png(\?|$)/i.test(url) ? 'image/png' : 'image/jpeg' };
}

/* ---------- tools (same as the desktop connector) ---------- */
const RO = { readOnlyHint: true, openWorldHint: true };
const TOOLS = [
  { name: 'card_image', title: 'Card picture',
    description: 'Get the real picture of a Magic: The Gathering card from Scryfall, as image data. Sizes: small (146x204), normal (488x680), large (672x936), art_crop (just the art), png (745x1040). Set back to true for the back face of a double-faced card.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Exact or close card name' }, size: { type: 'string', enum: SIZES, default: 'normal' }, back: { type: 'boolean', default: false } }, required: ['name'] },
    annotations: RO },
  { name: 'card_images', title: 'Several card pictures',
    description: 'Get pictures for up to 12 cards at once (default size small). For each card the result has a text block {"name","found","card"} followed by its image block when found.',
    inputSchema: { type: 'object', properties: { names: { type: 'array', items: { type: 'string' }, maxItems: 12 }, size: { type: 'string', enum: SIZES, default: 'small' } }, required: ['names'] },
    annotations: RO },
  { name: 'card_info', title: 'Card details',
    description: 'Get full details for one card from Scryfall: mana cost, type, rules text, power/toughness, colors and color identity, current USD prices, Commander legality, Game Changer status, set, rarity and picture links.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    annotations: RO },
  { name: 'deck_lookup', title: 'Look up a decklist',
    description: 'Look up many cards at once (up to 250 names, e.g. a whole decklist). Returns details for each card plus a list of names Scryfall could not find (likely misspellings).',
    inputSchema: { type: 'object', properties: { names: { type: 'array', items: { type: 'string' }, maxItems: 250 } }, required: ['names'] },
    annotations: RO },
  { name: 'search_cards', title: 'Search cards',
    description: 'Search Scryfall with its full search syntax (for example: "t:elf c:g cmc<=2", "o:\\"draw a card\\" id:ub f:commander", "is:gamechanger"). Returns up to 50 matching cards with cost, type, price and link.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 }, order: { type: 'string', enum: ['name', 'cmc', 'usd', 'edhrec', 'released', 'rarity'], default: 'edhrec' } }, required: ['query'] },
    annotations: RO }
];
const brief = c => ({ name: c.name, mana_cost: c.mana_cost, type_line: c.type_line, cmc: c.cmc, usd: c.prices.usd, commander_legality: c.commander_legality, game_changer: c.game_changer, oracle_text: c.oracle_text, color_identity: c.color_identity, scryfall_uri: c.scryfall_uri });

async function runTool(name, args) {
  args = args || {};
  if (name === 'card_image') {
    const size = SIZES.includes(args.size) ? args.size : 'normal';
    const c = await getCard(args.name);
    const img = await picture(c, size, !!args.back);
    return { content: [{ type: 'image', data: img.data, mimeType: img.mimeType }, text({ name: c.name, size, back: !!args.back, scryfall_uri: c.scryfall_uri })] };
  }
  if (name === 'card_images') {
    const names = (Array.isArray(args.names) ? args.names : []).slice(0, 12);
    if (!names.length) throw new Error('Give at least one card name.');
    const size = SIZES.includes(args.size) ? args.size : 'small';
    const found = await lookupMany(names);
    const pics = await Promise.all(names.map(n => found[n] ? picture(found[n], size, false).catch(e => ({ error: e.message })) : null));
    const content = [];
    names.forEach((n, i) => {
      const c = found[n], img = pics[i];
      if (!c) content.push(text({ name: n, found: false }));
      else if (img.error) content.push(text({ name: n, found: false, error: img.error }));
      else content.push(text({ name: n, found: true, card: c.name }), { type: 'image', data: img.data, mimeType: img.mimeType });
    });
    return { content };
  }
  if (name === 'card_info') return { content: [text(await getCard(args.name))] };
  if (name === 'deck_lookup') {
    const names = (Array.isArray(args.names) ? args.names : []).slice(0, 250);
    const found = await lookupMany(names);
    const cards = [], notFound = [];
    for (const n of names) { const c = found[n]; if (c) cards.push({ requested: n, ...brief(c), images: c.images }); else notFound.push(n) }
    return { content: [text({ cards, not_found: notFound })] };
  }
  if (name === 'search_cards') {
    const q = String(args.query || '').trim(); if (!q) throw new Error('Give a search query.');
    const limit = Math.min(50, Math.max(1, parseInt(args.limit) || 20));
    const order = ['name', 'cmc', 'usd', 'edhrec', 'released', 'rarity'].includes(args.order) ? args.order : 'edhrec';
    const res = await cachedGet(API + '/cards/search?q=' + encodeURIComponent(q) + '&order=' + order, 3600);
    if (res.status === 404) return { content: [text({ total: 0, cards: [] })] };
    if (!res.ok) { let m = ''; try { m = (await res.json()).details || '' } catch (e) {} throw new Error(m || ('Scryfall answered with status ' + res.status + '.')) }
    const j = await res.json();
    const list = (j.data || []).slice(0, limit).map(c => { const s = slim(c); return { name: s.name, mana_cost: s.mana_cost, type_line: s.type_line, usd: s.prices.usd, commander_legality: s.commander_legality, game_changer: s.game_changer, scryfall_uri: s.scryfall_uri } });
    return { content: [text({ total: j.total_cards || list.length, shown: list.length, cards: list })] };
  }
  throw new Error('Unknown tool: ' + name);
}

/* ---------- MCP over Streamable HTTP (JSON responses) ---------- */
async function handle(msg) {
  const { id, method, params } = msg || {};
  const isReq = id !== undefined && id !== null;
  try {
    let result;
    if (method === 'initialize') {
      result = { protocolVersion: (params && params.protocolVersion) || '2025-06-18', capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'mtg-scryfall-online', title: 'MTG Scryfall', version: VERSION },
        instructions: 'Magic: The Gathering card data and real card pictures from Scryfall. Use card_info or deck_lookup for card details and prices, search_cards for Scryfall searches, and card_image / card_images for pictures.' };
    } else if (method === 'tools/list') result = { tools: TOOLS };
    else if (method === 'tools/call') {
      try { result = await runTool(params && params.name, params && params.arguments) }
      catch (e) { result = { content: [text(e.message || String(e))], isError: true } }
    } else if (method === 'ping') result = {};
    else if (method === 'resources/list') result = { resources: [] };
    else if (method === 'prompts/list') result = { prompts: [] };
    else if (!isReq) return null;
    else return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + method } };
    return isReq ? { jsonrpc: '2.0', id, result } : null;
  } catch (e) {
    return isReq ? { jsonrpc: '2.0', id, error: { code: -32603, message: e.message || String(e) } } : null;
  }
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.replace(/\/+$/, '') !== '/mcp/' + SECRET) return new Response('Not found', { status: 404 });
    if (request.method === 'GET') return new Response('MTG Scryfall connector is running. Add this address to Claude as a custom connector.', { status: 405, headers: { Allow: 'POST' } });
    if (request.method === 'DELETE') return new Response(null, { status: 204 });
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
    let body;
    try { body = await request.json() } catch (e) { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400) }
    if (Array.isArray(body)) {
      const out = (await Promise.all(body.map(handle))).filter(Boolean);
      return out.length ? json(out) : new Response(null, { status: 202 });
    }
    const out = await handle(body);
    return out ? json(out) : new Response(null, { status: 202 });
  }
};
