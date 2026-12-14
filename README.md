# MTG Deck Tools

Three Magic: The Gathering Commander tools that run entirely in your browser:

- **Deckforge** (`deckforge.html`): build a deck by chatting with AI.
- **Deckscope** (`deckscope.html`): analyze a deck's bracket, power, combos, price and upgrades.
- **Proving Grounds** (`proving.html`): playtest a deck against AI opponents and watch the games live.

Card images, prices and card data come from the [Scryfall API](https://scryfall.com/docs/api). AI runs on your own Anthropic API key, which is stored only in your browser.

## Hosting

This repository is served with GitHub Pages (Settings → Pages → Deploy from a branch → `main` / root). It needs no build step.

## Files

- `shared.js`: AI connection, Scryfall lookups and card images, settings menu, backup and restore
- `index.html`: home page
- `deckforge.html`, `deckscope.html`, `proving.html`: the three apps

Not affiliated with Wizards of the Coast or Scryfall.
