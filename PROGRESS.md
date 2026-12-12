# Callbreak delivery checkpoint

Work directly on `master`. The repository contains six native Codex roles. Use the checks in the README before pushing. Cloudflare Workers Builds automatically published commit `d99f9f5` to production on push. GitHub verification runs independently. The optional GitHub Actions publishing job requires manual dispatch and environment credentials.

## Integrated milestones

- One Durable Object owns the roster, active game, receipts, balances and history. Both modes share the ledger URL. Existing regular IDs and old bookmarks remain valid. Open an old ledger to migrate its history in place.
- Exact registered names move seats between devices. The first player owns a new in-person ledger. The online creator owns a new online ledger. Keep the URL private because anyone who knows it can read and claim names.
- Regular and high-call games have independent display numbers and payouts. Completed online deals record each play and winner. Legacy games without card records remain score-only. Practice games leave financial balances untouched.
- The responsive table supports touch play, effects, music, reactions, optional fullscreen and bots. The ledger shows settlement previews, payments, history and round logs.

## Verification and limits

Use Node 24.22.3. The Worker tests include real one-minute disconnect intervals. The continuity browser test starts with a settled manual game, opens the original link on four fresh profiles, finishes an eight-bid game and five online deals, then checks balances and rotation in the next manual game. Use `TABLE_SCREENSHOTS=1 npm run test:browser` to reproduce local screenshots in `.tooling/screens/`.

Browser coverage uses Chromium and WebKit emulation. Physical iOS and Android devices remain unverified. Restore requests are limited to 8 MiB and 10,000 events. Backups exclude unfinished private hands. Keep exported ledgers, temporary data and test artifacts out of Git.

Local acceptance passed with 28 domain and Worker tests, 16 mobile browser tests, lint, npm audit and both Wrangler dry runs. Browser cases run serially to keep the four-seat sessions isolated.
