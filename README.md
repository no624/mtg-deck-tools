# MTG Deck Tools

One Magic: The Gathering Commander app with three tabs, all in your browser:

- **Build** (Deckforge): build a deck by chatting with AI.
- **Analyze** (Deckscope): bracket, power, combos, price and upgrades.
- **Playtest** (Proving Grounds): play AI opponents and watch the games live.

A deck moves between tabs with one tap (for example: build it, analyze it, playtest it, then send the upgrades back to the builder).

Card images, prices and card data come from the [Scryfall API](https://scryfall.com/docs/api) and are free for everyone.

## AI options (pick one in Menu)

- **Google Gemini** (free tier, daily and per-minute limits): key from aistudio.google.com/apikey
- **OpenRouter** (free models, about 50 requests a day): key from openrouter.ai/keys
- **Anthropic Claude** (paid, best quality, no daily limit): key from console.anthropic.com

Each person uses their own key; it is stored only in their browser. When a free AI runs out for the day, the app offers the other free option or a paid Anthropic key.

Without any key, Analyze gives a quick check (price, Game Changers, legality, rules-based bracket, curve) and Playtest runs 2,000 solo test hands.

## Hosting

This repository is served with GitHub Pages (Settings → Pages → Deploy from a branch → `main` / root). It needs no build step.

## Files

- `shared.js`: AI connection, Scryfall lookups and card images, settings menu, backup and restore
- `index.html`: the app (all three tabs)

Not affiliated with Wizards of the Coast or Scryfall.
