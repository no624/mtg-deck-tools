# MTG Scryfall connector (online)

The online version of the MTG Scryfall connector: a remote MCP server for Cloudflare Workers.
It gives the Claude version of MTG Deck Tools real card pictures on any device, including the
Claude iPhone and Android apps, without needing the desktop connector or a computer that's switched on.

Tools: `card_image`, `card_images`, `card_info`, `deck_lookup`, `search_cards` (the same as the desktop connector).

## Setup

1. Create a Worker in Cloudflare (Workers & Pages → Create → Start with Hello World) and replace its code with `worker.js`.
2. Replace `__SECRET__` with a long random string. The connector only answers at `/mcp/<that string>`,
   so keep the full address private.
3. Deploy, then add `https://<worker>.<you>.workers.dev/mcp/<secret>` in Claude: Settings → Connectors → Add custom connector.

It uses only public card data from [Scryfall](https://scryfall.com/docs/api) and stores nothing except Cloudflare's own cache.
