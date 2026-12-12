# Callbreak delivery checkpoint

Work directly on `master`. The repository contains six native Codex roles. Use the checks in the README before pushing. Cloudflare Workers Builds automatically publishes pushes to `master`. GitHub verification runs independently. The optional GitHub Actions publishing job requires manual dispatch and environment credentials.

## Integrated milestones

- One Durable Object owns the roster, active game, receipts, balances and history. Both modes share the ledger URL. Existing regular IDs and old bookmarks remain valid. Open an old ledger to migrate its history in place.
- Exact registered names move seats between devices. The first player owns a new in-person ledger. The online creator owns a new online ledger. Keep the URL private because anyone who knows it can read and claim names.
- Regular and high-call games have independent display numbers and payouts. Completed online deals record each play and winner. Legacy games without card records remain score-only. Practice games leave financial balances untouched.
- The table fits the visible mobile viewport. Scores follow the active regular or side game through the results screen. Each seat can choose single tap (default), double tap, card sounds and music on this device. A swipe toward the table works in either mode.
- Hosting, joining, creating and restoring have separate forms. The ledger opens a single selected deal and keeps drafts across Game, Balances, History and More. Existing ledger links and financial rules are unchanged.

## Verification and limits

Use Node 24.22.3. The Worker tests include real one-minute disconnect intervals. The continuity browser test starts with a settled manual game, opens the original link on four fresh profiles, finishes an eight-bid game and five online deals, then checks balances and rotation in the next manual game. Use `TABLE_SCREENSHOTS=1 npm run test:browser` to reproduce local screenshots in `.tooling/screens/`.

Browser coverage uses Chromium and WebKit emulation. Physical iOS and Android devices remain unverified. Restore requests are limited to 8 MiB and 10,000 events. Backups exclude unfinished private hands. Keep exported ledgers, temporary data and test artifacts out of Git.

The checks include live leaderboard totals, 8 and 10 bid payout isolation, forced seat reassignment, short landscape screens, canceled gestures and personal settings. Browser cases run serially to keep the four-seat sessions isolated.
