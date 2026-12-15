# MTG Deck Tools

One Magic: The Gathering Commander app with three tabs, all in your browser:

- **Build** (Deckforge): build a deck by chatting with AI.
- **Analyze** (Deckscope): bracket, power, combos, price and upgrades.
- **Playtest** (Proving Grounds): play AI opponents and watch the games live.

A deck moves between tabs with one tap (for example: build it, analyze it, playtest it, then send the upgrades back to the builder).

Card images, prices and card data come from the [Scryfall API](https://scryfall.com/docs/api). AI runs on your own Anthropic API key, which is stored only in your browser.

## Hosting

This repository is served with GitHub Pages (Settings → Pages → Deploy from a branch → `main` / root). It needs no build step.

## Files

- `shared.js`: AI connection, Scryfall lookups and card images, settings menu, backup and restore
- `index.html`: the app (all three tabs)

Not affiliated with Wizards of the Coast or Scryfall.
