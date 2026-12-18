# Modular source files (`src/`)

The root HTML pages (`index.html`, `calculator.html`, `ledger-book.html`,
`media.html`, `leaks.html`, `vault-tool.html`, `ledger-chess.html`, and
`build-a-reader/index.html`) are shipped as **self-contained standalone files**
so every page works offline, from a USB stick, or under any static host prefix
with zero runtime frameworks, CDNs, or `node_modules`.

To keep those pages clean and maintainable without adding a Node build chain,
shared styles and client-side runtime helpers live here and are assembled into
the standalone HTML pages by a stdlib-only Python script:

```sh
python3 scripts/build.py          # rebuild scripts/workspace.css and inline generated blocks
python3 scripts/build.py --check  # exit 1 if any generated block is out of date (CI)
```

## Layout

- `src/styles/` — Single semantic design-token system (warm archival Light &
  Dark modes) split by concern (`tokens.css`, `base.css`, `chrome.css`,
  `library.css`, `preserve.css`, `book.css`, `guide.css`, `subbrands.css`).
- `src/core/provider.js` — Pluggable Cardano read adapter: Koios CORS mirror
  (default + user override) and optional user-supplied Blockfrost project ID,
  with retry/backoff, `AbortSignal`, bounded concurrency, and connection testing.
- `src/core/cache.js` — IndexedDB cache for immutable, hash-verified scroll
  payloads (re-hashed locally via Web Crypto before returning).
- `src/core/theme.js` — Theme switcher (`system` / `light` / `dark`), `Escape`
  and outside-click handling for the `All pages` menu, and cross-tab sync.
- `archive/catalog.json` — Single source of truth for the bundled 22-scroll
  display index and offline fallback generated into `index.html` (SHA-256
  commitments are stripped from display hints and always read from chain data).
