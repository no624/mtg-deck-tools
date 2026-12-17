#!/usr/bin/env python3
"""
Build the card list used by the online MTG Scryfall connector.

Downloads Scryfall's daily "Oracle Cards" bulk file (one entry per card, published
for exactly this kind of use, with no rate limits on data.scryfall.io) and splits it
into small text files, so the connector can look up cards without calling the
Scryfall API.

Output: <out>/carddata/<shard>.txt, one line per card name:  <key>\t<compact json>
  key   = normalized name (see norm() below, which must match the connector's)
  shard = fnv1a32(key) % SHARDS, written as 3 hex digits
Also <out>/carddata/meta.json with the date and counts.

Usage: build_carddata.py OUT_DIR [--file oracle-cards.json]
"""
import json, os, re, sys, time, unicodedata, urllib.request

SHARDS = 256
UA = {'User-Agent': 'MTGDeckTools-CardData/1.0 (github.com/no624/mtg-deck-tools)', 'Accept': 'application/json'}
SKIP_LAYOUTS = {'art_series', 'token', 'double_faced_token', 'emblem', 'vanguard', 'scheme', 'planar'}
IMG_RE = re.compile(r'^https://cards\.scryfall\.io/[a-z_]+/(front|back)/(.+)\.(jpg|png)(?:\?(\d+))?$')


def norm(name, split=True):
    """Must match norm() in connector-online/worker.js."""
    s = str(name or '').replace('\u2019', "'").replace('\u2018', "'").replace('`', "'")
    s = s.replace('\u00c6', 'Ae').replace('\u00e6', 'ae')
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()
    if split:
        s = s.split(' // ')[0]
    s = s.replace("'", '')
    s = re.sub(r"[^a-z0-9]+", ' ', s)
    return ' '.join(s.split())


def fnv1a(s):
    h = 0x811C9DC5
    for b in s.encode('utf-8'):
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def get(url, tries=5):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=300) as r:
                return r.read()
        except Exception as e:
            if i == tries - 1:
                raise
            wait = 5 * (i + 1)
            print(f'  retrying {url} in {wait}s ({e})', flush=True)
            time.sleep(wait)


def download_url(meta):
    """The JSON file's link: 'download_uri', or any download field that points at a .json file."""
    if isinstance(meta.get('download_uri'), str):
        return meta['download_uri']
    for k, v in meta.items():
        if 'download' not in k:
            continue
        vals = v.values() if isinstance(v, dict) else (v if isinstance(v, list) else [v])
        for x in vals:
            if isinstance(x, dict):
                x = x.get('uri') or x.get('url') or x.get('download_uri')
            if isinstance(x, str) and re.search(r'\.jsonl?(\.gz)?(\?|$)', x):
                return x
    return None


def parse_cards(body):
    """A JSON array, or JSON Lines (one card per line), optionally gzip-compressed."""
    if body[:2] == b'\x1f\x8b':
        import gzip
        body = gzip.decompress(body)
    text = body.decode('utf-8').lstrip()
    if text.startswith('['):
        return json.loads(text)
    return [json.loads(line) for line in text.splitlines() if line.strip()]


def img_path(uris):
    """'normal' URL -> 'a/b/<id>:<timestamp>' (enough to rebuild every size)."""
    u = (uris or {}).get('normal') or (uris or {}).get('large') or (uris or {}).get('small') or ''
    m = IMG_RE.match(u)
    return (m.group(2) + (':' + m.group(4) if m.group(4) else '')) if m else ''


def compact(c):
    faces = c.get('card_faces') or []
    f0 = faces[0] if faces else {}
    pick = lambda k: c.get(k) if c.get(k) is not None else f0.get(k)
    front = c.get('image_uris') or f0.get('image_uris')
    back = (faces[1].get('image_uris') if len(faces) > 1 and not c.get('image_uris') else None)
    oracle = c.get('oracle_text')
    if oracle is None:
        oracle = '\n//\n'.join(((f.get('name') + ': ') if f.get('name') else '') + (f.get('oracle_text') or '') for f in faces)
    p = c.get('prices') or {}
    d = {
        'n': c['name'], 'm': pick('mana_cost') or '', 'v': c.get('cmc') or 0, 't': pick('type_line') or '',
        'o': oracle, 'p': pick('power'), 'h': pick('toughness'), 'l': pick('loyalty'),
        'c': c.get('colors') if c.get('colors') is not None else (f0.get('colors') or []),
        'ci': c.get('color_identity') or [], 'r': c.get('rarity'), 's': c.get('set'), 'sn': c.get('set_name'),
        'cn': c.get('collector_number'), 'u': p.get('usd'), 'uf': p.get('usd_foil'), 'e': p.get('eur'),
        'lg': (c.get('legalities') or {}).get('commander'), 'gc': bool(c.get('game_changer')),
        'er': c.get('edhrec_rank'), 'su': (c.get('scryfall_uri') or '').split('?')[0],
        'i': img_path(front), 'b': img_path(back) if back else ''
    }
    return {k: v for k, v in d.items() if v not in (None, '', [])} | {'n': c['name']}


def rank(c):
    """Lower is better when two cards share a name key."""
    return (c.get('set_type') == 'funny', (c.get('legalities') or {}).get('commander') != 'legal', c.get('released_at') or '')


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else 'site'
    src = sys.argv[sys.argv.index('--file') + 1] if '--file' in sys.argv else None
    if src:
        cards = parse_cards(open(src, 'rb').read())
    else:
        meta = None
        for attempt in range(4):
            for url in ('https://api.scryfall.com/bulk-data/oracle-cards', 'https://api.scryfall.com/bulk-data'):
                raw = json.loads(get(url))
                items = raw.get('data') if isinstance(raw.get('data'), list) else [raw]
                meta = next((x for x in items if x.get('type') == 'oracle_cards' and download_url(x)), None)
                if meta:
                    break
                ora = next((x for x in items if x.get('type') == 'oracle_cards'), {})
                print('  no download link in the answer from', url, '- fields:', {k: (v if not isinstance(v, str) or len(v) < 120 else v[:120]) for k, v in ora.items() if k != 'description'}, flush=True)
                time.sleep(2)
            if meta:
                break
            time.sleep(20)
        if not meta:
            sys.exit('Could not find the Oracle Cards file on Scryfall.')
        link = download_url(meta)
        print('Downloading', link, f"({(meta.get('size') or 0) // 1_000_000} MB)", flush=True)
        body = get(link)
        cards = parse_cards(body)
    best = {}
    for c in cards:
        if c.get('layout') in SKIP_LAYOUTS or not c.get('name'):
            continue
        keys = {norm(c['name']), norm(c['name'], split=False)}
        for f in c.get('card_faces') or []:
            if f.get('name'):
                keys.add(norm(f['name']))
        own = norm(c['name'])
        for k in keys:
            # a card's own (front) name beats another card's back-face name, then the usual ranking
            score = (k != own,) + rank(c)
            if k and (k not in best or score < best[k][0]):
                best[k] = (score, c)
    shards = [[] for _ in range(SHARDS)]
    done = {}
    for k, (_, c) in best.items():
        cid = id(c)
        if cid not in done:
            done[cid] = json.dumps(compact(c), ensure_ascii=False, separators=(',', ':'))
        shards[fnv1a(k) % SHARDS].append(k + '\t' + done[cid])
    d = os.path.join(out, 'carddata')
    os.makedirs(d, exist_ok=True)
    total = 0
    for i, lines in enumerate(shards):
        body = '\n'.join(sorted(lines)) + '\n'
        total += len(body.encode())
        with open(os.path.join(d, f'{i:03x}.txt'), 'w', encoding='utf-8') as fh:
            fh.write(body)
    with open(os.path.join(d, 'meta.json'), 'w') as fh:
        json.dump({'built': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'cards': len(done), 'keys': len(best),
                   'shards': SHARDS, 'bytes': total}, fh)
    print(f'{len(done)} cards, {len(best)} names, {total // 1000} KB in {SHARDS} files', flush=True)


if __name__ == '__main__':
    main()
