# MTG Scryfall connector (online)

The online version of the MTG Scryfall connector: a remote MCP server for Cloudflare Workers.
It gives the Claude version of MTG Deck Tools real card pictures on any device, including the
Claude iPhone and Android apps, without needing the desktop connector or a computer that's switched on.

Tools: `card_image`, `card_images`, `card_info`, `deck_lookup`.

## How it gets card data

Scryfall limits how often shared servers (like Cloudflare's) may call its API, so this connector
never calls it. Instead, a GitHub job (`.github/workflows/pages.yml`) runs once a day: it downloads
Scryfall's daily "Oracle Cards" file, splits it into 256 small files with `tools/build_carddata.py`,
tests this connector against them, and publishes them with the website under `/carddata/`.
The connector reads those files, and gets card pictures from Scryfall's image server.
Prices are therefore updated once a day.

## Setup

1. Cloudflare: Workers & Pages -> the `mtg-scryfall` Worker -> Settings -> Variables and Secrets ->
   add a **Secret** named `SECRET` (a long random string). The connector only answers at `/mcp/<SECRET>`.
2. Deploy `worker.js` (Settings -> Build -> connect this repository with root directory `connector-online`,
   or paste the file into the Worker's code editor).
3. In Claude: Settings -> Connectors -> Add custom connector, name it `MTG Scryfall Online`,
   address `https://mtg-scryfall.<you>.workers.dev/mcp/<SECRET>`.

`test.mjs` checks the connector against a built card list: `node test.mjs <site>/carddata`.
