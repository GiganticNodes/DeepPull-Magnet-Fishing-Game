# Judge links

A judge link opens the game as a pre-progressed judge wallet in one click (PRD 18.3). This runbook covers how a link is formed, where it may appear, and what the client does with it.

## How a link is formed

```
https://<client host>/?season=live#judge=<private key>
```

- `<private key>` is the 32 byte private key of the judge wallet in hex: 64 hex digits, with or without `0x`. Anything else is ignored and the page says "Judge link not valid."
- The key goes in the URL fragment (after `#`), never in the query string. Browsers do not send the fragment to the server, so the host never sees the key.
- `?season=live` picks the season instance. Leave it out to open the default season of the build. The client reads the fragment on any path that serves it, so the `/play#judge=<key>` form of PRD 18.3 works once the host serves the client at `/play`.
- Other fragment entries may follow, separated by `&`. The client keeps them.

## Where the key may appear

- Only in the submission form. Never in the repository, an issue, a pull request, a chat, a log, or a screenshot.
- The judge wallets hold Sepolia ETH only and are separate from the deployer, the demo wallets, and every personal wallet (`CLAUDE.md` section 14).
- A key that leaked is replaced: progress a new judge wallet with `tools/demo-bot` and send a new link through the submission form.

## What the client does

1. Before any other module of the client runs, `apps/web/src/app/judge-capture.ts` reads the fragment and removes the judge entry from the address bar with `history.replaceState`. The current history entry is rewritten, so going back does not bring the key back either. If the address cannot be rewritten, the key is not used.
2. The key becomes a viem local account held in memory only. It is never logged, written to `localStorage`, `sessionStorage`, IndexedDB, or a cookie, and never sent anywhere.
3. A wagmi connector over that account (`apps/web/src/app/judge-connector.ts`) is the only wallet of the tab. It connects without a popup and signs locally: the decryption permit, `register` or `setSession`, and gas top ups. Signed transactions are broadcast through the RPC of the season. wagmi keeps nothing about this connection in browser storage, so the wallet a person normally uses on this browser stays remembered as it was.
4. From there the normal flow runs: the judge wallet registers or renews its session key with `setSession`, signs the permit, and plays with the session key. The session key lives in IndexedDB like any other, under the judge wallet's address, so opening the link again in the same browser reuses it.
5. A "Judge wallet" line with a Leave button shows while the judge wallet is active. Leave, or Disconnect in the HUD, forgets the key and reloads the page, which then starts without it. A reload forgets the key too: open the link again to come back.

## Checking a link before sending it

Against a local season (`pnpm dev:local`, then `pnpm dev`), with a Hardhat test key such as account 2 (never a Sepolia judge key):

1. Open `http://localhost:5173/?season=dev#judge=<Hardhat account 2 key>`.
2. The address bar shows `http://localhost:5173/?season=dev` at once, and the "Judge wallet" line appears.
3. Registration (or renewal), the permit, and play work without any wallet popup.
4. In the browser developer tools, no storage, cookie, console message, or network request holds the key. The browser itself still remembers the address the page was opened with (`performance.getEntriesByType('navigation')[0].name` holds the fragment): no analytics or monitoring script may ever be added to the client that reads or sends it.
5. Leave returns to the normal landing screen.

The browser may still list the visited link in its own history and address bar suggestions, which the page cannot change. A judge who shares a computer can open the link in a private window.
