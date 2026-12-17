/*
 * MTG Scryfall (online): a remote MCP server on Cloudflare Workers.
 * Same card tools as the desktop connector (card_image, card_images, card_info, deck_lookup),
 * so the Claude version of MTG Deck Tools can show real card pictures on any device,
 * including the Claude iPhone and Android apps.
 *
 * Card data comes from a card list built once a day from Scryfall's "Oracle Cards" bulk file
 * (tools/build_carddata.py, published with the website), so this never calls the Scryfall API,
 * which limits shared servers like Cloudflare's. Pictures come from Scryfall's image server.
 *
 * It only answers at /mcp/<SECRET>. SECRET is a Worker secret (Settings -> Variables and Secrets);
 * every other address gets "Not found".
 */
const VERSION = '2.0.0';
const DATA = 'https://no624.github.io/mtg-deck-tools/carddata/';
const IMG = 'https://cards.scryfall.io/';
const SHARDS = 256;
const MAX_SHARDS_PER_CALL = 40; // Cloudflare's free plan allows 50 outside requests per call
const SIZES = ['small', 'normal', 'large', 'art_crop', 'png'];
const UA = { 'User-Agent': 'MTGDeckTools-ScryfallOnline/' + VERSION };

/* Must match norm() in tools/build_carddata.py */
function norm(name, split = true) {
  let s = String(name || '').replace(/[\u2019\u2018`]/g, "'").replace(/\u00c6/g, 'Ae').replace(/\u00e6/g, 'ae')
    .normalize('NFKD').replace(/[^\x00-\x7f]/g, '').toLowerCase();
  if (split) s = s.split(' // ')[0];
  return s.replace(/'/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
function fnv1a(s) {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(s)) { h ^= b; h = Math.imul(h, 0x01000193) >>>0 }
  return h >>> 0;
}
const shardOf = key => (fnv1a(key) % SHARDS).toString(16).padStart(3, '0');
const text = v => ({ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) });

/* ---------- card list ---------- */
async function loadShard(id) {
  const res = await fetch(DATA + id + '.txt', { cf: { cacheTtl: 3600, cacheEverything: true }, headers: UA });
  if (!res.ok) throw new Error('The card list isn’t available right now (status ' + res.status + '). Try again in a few minutes.');
  return '\n' + await res.text();
}
function findIn(body, key) {
  const at = body.indexOf('\n' + key + '\t');
  if (at < 0) return null;
  const start = at + key.length + 2, end = body.indexOf('\n', start);
  try { return JSON.parse(body.slice(start, end < 0 ? undefined : end)) } catch (e) { return null }
}
function imageSet(path) {
  if (!path) return null;
  const [p, ts] = path.split(':');
  const url = (size, face) => IMG + size + '/' + face + '/' + p + (size === 'png' ? '.png' : '.jpg') + (ts ? '?' + ts : '');
  return face => Object.fromEntries(SIZES.map(s => [s, url(s, face)]));
}
function expand(d) {
  const front = imageSet(d.i), back = imageSet(d.b);
  return {
    name: d.n, mana_cost: d.m || '', cmc: d.v || 0, type_line: d.t || '', oracle_text: d.o || '',
    power: d.p, toughness: d.h, loyalty: d.l, colors: d.c || [], color_identity: d.ci || [],
    rarity: d.r, set: d.s, set_name: d.sn, collector_number: d.cn,
    prices: { usd: d.u || null, usd_foil: d.uf || null, eur: d.e || null },
    commander_legality: d.lg, game_changer: !!d.gc, edhrec_rank: d.er, scryfall_uri: d.su,
    images: front ? front('front') : { small: '', normal: '', large: '', art_crop: '', png: '' },
    back_images: back ? imageSet(d.b)('back') : null
  };
}
/* Looks names up; returns { found: {name: card|null}, later: [names not checked because of the per-call limit] } */
async function lookup(names) {
  const want = [...new Set(names.map(n => String(n || '').trim()).filter(Boolean))];
  const keyOf = {}, byShard = {};
  for (const n of want) {
    const k = norm(n); keyOf[n] = k;
    if (!k) continue;
    (byShard[shardOf(k)] = byShard[shardOf(k)] || []).push(n);
  }
  const ids = Object.keys(byShard), now = ids.slice(0, MAX_SHARDS_PER_CALL), later = ids.slice(MAX_SHARDS_PER_CALL).flatMap(id => byShard[id]);
  const bodies = await Promise.all(now.map(loadShard));
  const found = {};
  now.forEach((id, i) => byShard[id].forEach(n => { const d = findIn(bodies[i], keyOf[n]); found[n] = d ? expand(d) : null }));
  for (const n of want) if (!keyOf[n]) found[n] = null;
  return { found, later };
}
async function getCard(name) {
  if (!String(name || '').trim()) throw new Error('Give a card name.');
  const { found } = await lookup([name]);
  const c = found[String(name).trim()];
  if (!c) throw new Error('No card named "' + name + '" was found. Check the spelling.');
  return c;
}

/* ---------- pictures ---------- */
function toBase64(buf) {
  const bytes = new Uint8Array(buf); let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
async function picture(card, size, back) {
  const set = back ? card.back_images : card.images;
  if (!set) throw new Error(card.name + ' has no back face picture.');
  const url = set[size] || set.normal;
  if (!url) throw new Error('There is no picture for ' + card.name + '.');
  const res = await fetch(url, { cf: { cacheTtl: 30 * 86400, cacheEverything: true }, headers: UA });
  if (!res.ok) throw new Error('Picture download failed with status ' + res.status + '.');
  return { data: toBase64(await res.arrayBuffer()), mimeType: /png/.test(res.headers.get('content-type') || '') || /\.png(\?|$)/.test(url) ? 'image/png' : 'image/jpeg' };
}

/* ---------- deck links (Playgroup, Archidekt, Moxfield) ---------- */
const BROWSER = { 'User-Agent': 'Mozilla/5.0 (compatible; MTGDeckTools/' + VERSION + '; +https://github.com/no624/mtg-deck-tools)', 'Accept': 'application/json, text/html;q=0.9' };
function deckSource(link) {
  let u; try { u = new URL(String(link || '').trim()) } catch (e) { return null }
  const inner = u.searchParams.get('url'); if (inner && /playgroup\.gg$/i.test(u.hostname)) { const s = deckSource(inner); if (s) return s }
  const h = u.hostname.replace(/^www\./i, '').toLowerCase();
  let m;
  if (h === 'archidekt.com' && (m = u.pathname.match(/\/decks\/(\d+)/))) return { site: 'archidekt', id: m[1] };
  if (h === 'moxfield.com' && (m = u.pathname.match(/\/decks\/([A-Za-z0-9_-]+)/))) return { site: 'moxfield', id: m[1] };
  if (h === 'playgroup.gg' && /\/decks\/\d+/.test(u.pathname)) return { site: 'playgroup', url: u.origin + u.pathname.replace(/\/cards\/?$/, '') };
  return null;
}
async function getJSON(url, who) {
  const res = await fetch(url, { headers: BROWSER });
  if (res.status === 404) throw new Error('That ' + who + ' deck wasn’t found. Check the link, and that the deck is public.');
  if (res.status === 401 || res.status === 403) throw new Error(who + ' didn’t allow the deck to be read (it may be private, or ' + who + ' blocked the request). Use ' + who + '’s Export → Copy as text and paste the list instead.');
  if (!res.ok) throw new Error(who + ' answered with status ' + res.status + '. Try again in a minute, or paste the list instead.');
  return res.json();
}
async function fromArchidekt(id) {
  const d = await getJSON('https://archidekt.com/api/decks/' + id + '/', 'Archidekt');
  const out = new Set((d.categories || []).filter(c => c.includedInDeck === false).map(c => c.name));
  const cards = [], commanders = [];
  for (const c of d.cards || []) {
    const name = c.card && c.card.oracleCard && c.card.oracleCard.name || c.card && c.card.name; if (!name) continue;
    const cats = c.categories || [];
    if (cats.length && cats.every(x => out.has(x))) continue;
    if (cats.includes('Commander')) commanders.push(name);
    cards.push({ name, qty: c.quantity || 1 });
  }
  return { name: d.name || 'Archidekt deck', source: 'https://archidekt.com/decks/' + id, commanders, cards };
}
async function fromMoxfield(id) {
  const d = await getJSON('https://api2.moxfield.com/v3/decks/all/' + id, 'Moxfield');
  const B = d.boards || {}, cards = [], commanders = [];
  const take = (board, isCmd) => { for (const c of Object.values((B[board] || {}).cards || {})) { const n = c.card && c.card.name; if (!n) continue; cards.push({ name: n, qty: c.quantity || 1 }); if (isCmd) commanders.push(n) } };
  take('commanders', true); take('companions', false); take('mainboard', false);
  return { name: d.name || 'Moxfield deck', source: 'https://moxfield.com/decks/' + id, commanders, cards };
}
async function fromPlaygroup(url) {
  const res = await fetch(url, { headers: { ...BROWSER, Accept: 'text/html' } });
  if (res.status === 404 || res.status === 403) throw new Error('This Playgroup deck is private, so only signed-in Playgroup members can see it. Either make it public on Playgroup (in the deck’s settings) and try the link again, or open it on Playgroup, copy the card list and paste it here.');
  if (res.status === 404) throw new Error('Playgroup only shows this deck to people signed in (it isn’t public), so it can’t be read from the link. Open it on Playgroup while signed in, copy the card list and paste it here instead.');
  if (!res.ok) throw new Error('Playgroup answered with status ' + res.status + '. Check the link, or paste the list instead.');
  const html = await res.text();
  if (/\/users\/sign_in/.test(res.url) || /<title>\s*Sign in \| Playgroup/i.test(html) || (res.url && new URL(res.url).pathname === '/'))
    throw new Error('This Playgroup link only opens for people signed in to Playgroup (it’s a private or member-only deck), so it can’t be read from the link. Open it on Playgroup while signed in, copy the card list and paste it here instead, or use the deck’s public Playgroup, Archidekt or Moxfield link.');
  const m = html.match(/https?:(?:\/\/|%2F%2F)(?:www\.)?(archidekt\.com(?:\/|%2F)decks(?:\/|%2F)\d+|moxfield\.com(?:\/|%2F)decks(?:\/|%2F)[A-Za-z0-9_-]+)/i);
  if (!m) throw new Error('This Playgroup deck isn’t linked to Archidekt or Moxfield, so its full list can’t be read from the link. On Playgroup, open the deck’s card list, or paste the list instead.');
  const src = deckSource(decodeURIComponent(m[0]));
  const deck = src.site === 'archidekt' ? await fromArchidekt(src.id) : await fromMoxfield(src.id);
  const t = html.match(/<title>([^<]*)<\/title>/i);
  return { ...deck, via: 'Playgroup', playgroup: url, name: deck.name || (t && t[1].trim()) };
}
async function deckFromLink(link) {
  const src = deckSource(link);
  if (!src) throw new Error('That doesn’t look like a Playgroup, Archidekt or Moxfield deck link.');
  const d = src.site === 'archidekt' ? await fromArchidekt(src.id) : src.site === 'moxfield' ? await fromMoxfield(src.id) : await fromPlaygroup(src.url);
  if (!d.cards.length) throw new Error('That deck has no cards, or it couldn’t be read.');
  const cmd = new Set(d.commanders);
  d.text = (d.commanders.length ? 'Commander\n' + d.commanders.map(n => '1 ' + n).join('\n') + '\n\nDeck\n' : '') + d.cards.filter(c => !cmd.has(c.name)).map(c => c.qty + ' ' + c.name).join('\n');
  d.count = d.cards.reduce((a, c) => a + c.qty, 0);
  return d;
}

/* ---------- tools ---------- */
const RO = { readOnlyHint: true, openWorldHint: true };
const TOOLS = [
  { name: 'card_image', title: 'Card picture',
    description: 'Get the real picture of a Magic: The Gathering card, as image data. Sizes: small (146x204), normal (488x680), large (672x936), art_crop (just the art), png (745x1040). Set back to true for the back face of a double-faced card.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Card name' }, size: { type: 'string', enum: SIZES, default: 'normal' }, back: { type: 'boolean', default: false } }, required: ['name'] },
    annotations: RO },
  { name: 'card_images', title: 'Several card pictures',
    description: 'Get pictures for up to 12 cards at once (default size small). For each card the result has a text block {"name","found","card"} followed by its image block when found.',
    inputSchema: { type: 'object', properties: { names: { type: 'array', items: { type: 'string' }, maxItems: 12 }, size: { type: 'string', enum: SIZES, default: 'small' } }, required: ['names'] },
    annotations: RO },
  { name: 'card_info', title: 'Card details',
    description: 'Get full details for one Magic: The Gathering card: mana cost, type, rules text, power/toughness, colors and color identity, USD price (updated daily), Commander legality, Game Changer status, set, rarity and picture links.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    annotations: RO },
  { name: 'deck_lookup', title: 'Look up a decklist',
    description: 'Look up many cards at once (up to 250 names, e.g. a whole decklist). Returns details for each card, a list of names that were not found (likely misspellings), and "later": names to send again in another call.',
    inputSchema: { type: 'object', properties: { names: { type: 'array', items: { type: 'string' }, maxItems: 250 } }, required: ['names'] },
    annotations: RO },
  { name: 'deck_from_link', title: 'Import a deck from a link',
    description: 'Read a public decklist from a Playgroup, Archidekt or Moxfield deck link (Playgroup decks are followed to the Archidekt or Moxfield list they come from). Returns the deck name, commanders, cards with quantities, and the list as plain text.',
    inputSchema: { type: 'object', properties: { url: { type: 'string', description: 'The deck link' } }, required: ['url'] },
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
    const { found } = await lookup(names);
    const pics = await Promise.all(names.map(n => found[String(n).trim()] ? picture(found[String(n).trim()], size, false).catch(e => ({ error: e.message })) : null));
    const content = [];
    names.forEach((n, i) => {
      const c = found[String(n).trim()], img = pics[i];
      if (!c) content.push(text({ name: n, found: false }));
      else if (img.error) content.push(text({ name: n, found: false, error: img.error }));
      else content.push(text({ name: n, found: true, card: c.name }), { type: 'image', data: img.data, mimeType: img.mimeType });
    });
    return { content };
  }
  if (name === 'card_info') return { content: [text(await getCard(args.name))] };
  if (name === 'deck_lookup') {
    const names = (Array.isArray(args.names) ? args.names : []).slice(0, 250);
    const { found, later } = await lookup(names);
    const cards = [], notFound = [], wait = new Set(later);
    for (const n of names) {
      const k = String(n || '').trim();
      if (wait.has(k)) continue;
      const c = found[k];
      if (c) cards.push({ requested: n, ...brief(c), images: c.images }); else if (k) notFound.push(n);
    }
    return { content: [text({ cards, not_found: notFound, later })] };
  }
  if (name === 'deck_from_link') return { content: [text(await deckFromLink(args.url))] };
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
        instructions: 'Magic: The Gathering card data (updated daily from Scryfall) and real card pictures. Use card_info or deck_lookup for card details and prices, and card_image / card_images for pictures.' };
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
  async fetch(request, env) {
    const secret = env && env.SECRET;
    const url = new URL(request.url);
    if (!secret || secret.length < 16 || url.pathname.replace(/\/+$/, '') !== '/mcp/' + secret) return new Response('Not found', { status: 404 });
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

