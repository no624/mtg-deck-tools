/* Smoke test for the online connector against a built card list.
   node test.mjs <carddata dir> [--real-images]   (run by the daily GitHub job) */
import fs from 'fs';
const dir = process.argv[2], realImages = process.argv.includes('--real-images');
const SECRET = 'test-secret-1234567890';
const realFetch = globalThis.fetch;
let outside = 0;
globalThis.fetch = async (url, init) => {
  url = String(url);
  const m = url.match(/\/carddata\/([0-9a-f]{3}\.txt)$/);
  if (m) { const p = dir + '/' + m[1]; return fs.existsSync(p) ? new Response(fs.readFileSync(p)) : new Response('', { status: 404 }) }
  if (url.startsWith('https://cards.scryfall.io/')) {
    outside++;
    if (realImages && outside <= 3) return realFetch(url, { headers: init && init.headers });
    return new Response(new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } });
  }
  throw new Error('unexpected fetch ' + url);
};
const w = (await import('./worker.js')).default;
const call = async (body, path = '/mcp/' + SECRET) => {
  const r = await w.fetch(new Request('https://x.workers.dev' + path, { method: 'POST', body: JSON.stringify(body) }), { SECRET });
  return r.status === 200 ? r.json() : r.status;
};
const tool = async (name, args) => { const r = await call({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }); return r.result };
let fail = 0;
const check = (label, ok, info) => { console.log((ok ? 'OK   ' : 'FAIL ') + label + (info ? '  ' + info : '')); if (!ok) fail++ };

check('wrong address is hidden', (await call({ jsonrpc: '2.0', id: 1, method: 'ping' }, '/mcp/nope')) === 404);
const init = await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
check('initialize', init.result && init.result.serverInfo.name === 'mtg-scryfall-online');
const list = await call({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
check('tools/list', list.result.tools.length === 5);
const want = JSON.parse(process.env.TEST_NAMES || '["Sol Ring","Lightning Bolt","Delver of Secrets // Insectile Aberration","Insectile Aberration","Lim-Dûl’s Vault","Lim-Dul\'s Vault","Arcane Signet","Not A Real Card Name"]');
const deck = JSON.parse((await tool('deck_lookup', { names: want })).content[0].text);
check('deck_lookup finds real cards', deck.cards.length >= want.length - 1, deck.cards.map(c => c.name + ' $' + c.usd).join('; '));
check('deck_lookup reports misses', deck.not_found.includes('Not A Real Card Name'), JSON.stringify(deck.not_found));
const bolt = deck.cards.find(c => c.requested === 'Lightning Bolt');
check('exact names win over back faces', bolt && bolt.name === 'Lightning Bolt', bolt && bolt.name);
const sol = deck.cards.find(c => c.name === 'Sol Ring');
check('card details', sol && sol.cmc === 1 && /Artifact/.test(sol.type_line) && sol.commander_legality && /\{T\}/.test(sol.oracle_text));
check('picture links', sol && /^https:\/\/cards\.scryfall\.io\/small\/front\/.+\.jpg/.test(sol.images.small), sol && sol.images.small);
const imgs = await tool('card_images', { names: ['Sol Ring', 'Delver of Secrets', 'Nope Nope'] });
const types = imgs.content.map(c => c.type);
check('card_images', types.join(',') === 'text,image,text,image,text', types.join(','));
check('image data', imgs.content[1].data.length > (realImages ? 1000 : 4), imgs.content[1].mimeType + ' ' + imgs.content[1].data.length + ' chars');
const back = await tool('card_image', { name: 'Delver of Secrets', size: 'normal', back: true });
check('back face picture', back.content[0].type === 'image');
const big = Array.from({ length: 100 }, (_, i) => ['Sol Ring', 'Lightning Bolt', 'Counterspell', 'Llanowar Elves', 'Swords to Plowshares'][i % 5] + (i < 5 ? '' : ' x' + i));
const bigR = JSON.parse((await tool('deck_lookup', { names: big })).content[0].text);
check('per-call limit leaves extra names for later', bigR.later.length >= 0 && bigR.cards.length + bigR.not_found.length + bigR.later.length === new Set(big).size, `cards ${bigR.cards.length}, missing ${bigR.not_found.length}, later ${bigR.later.length}`);
console.log(fail ? fail + ' check(s) failed' : 'all checks passed');
process.exit(fail ? 1 : 0);
