# Callbreak delivery checkpoint

Work directly on `master`. The repository contains six native Codex roles. Use the checks in the README before pushing. Cloudflare Workers Builds automatically publishes pushes to `master`. GitHub verification runs independently. The optional GitHub Actions publishing job requires manual dispatch and environment credentials.

## Integrated milestones

- Production moved to `CallbreakLedger` with `v2-clean-start`. Live assets matched the tested build, the smoke test passed and an old test lobby changed from HTTP 200 to 404. Cloudflare then deployed `v3-retire-ledger` to delete only the unbound `Ledger` class. Both migrations are complete. The named preview Worker retains its original binding.
- All new games in either mode share the same group link, identities, history, balances and receipts. Use an exact registered name to move a seat, including the owner, to a different device. Anyone with the link can do this. Keep the link private. Hosts and editors can copy the invite or export a ledger without managing codes.
- Scores, results and history use one notebook with player columns, score rows and totals. A high call has its own row and game log. The Worker advances 12 seconds after the final trick or the host can deal immediately. It waits for vacant seats or an empty table.
- New ledgers use direct payout amounts (default USD 5/10/15) and retain the selected currency across modes. Practice leaves balances alone. Payouts are in Balances. Legacy backups preserve their effective rates.
- The mobile table supports dark, light and green themes, individual sound and tap preferences, bounded swipes and animated seat changes. Direct reactions animate between players. The host can enable the optional played-card counter, which starts off.

## Verification and limits

Use Node 24.22.3. The Worker tests include real one-minute disconnect intervals. The continuity browser test starts with a settled manual game, opens the original link on four fresh profiles, finishes an eight-bid game and five online deals, then checks balances and rotation in the next manual game. Use `TABLE_SCREENSHOTS=1 npm run test:browser` to reproduce local screenshots in `.tooling/screens/`.

Browser coverage uses Chromium and WebKit emulation. Physical iOS and Android devices remain unverified. Restore requests are limited to 8 MiB and 10,000 events. Backups exclude unfinished private hands. Keep exported ledgers, temporary data and test artifacts out of Git.

The checks include live leaderboard totals, 8 and 10 bid payout isolation, exact-name migration to a fresh device, an automatic deal, short landscape screens, canceled gestures, private hand filtering, counter resets and personal settings. Browser cases run serially to keep the four-seat sessions isolated.

For the clean-start release, lint and type checks, 38 domain and Worker tests, 18 mobile browser tests, the dependency audit and both Wrangler dry runs passed locally. Card audio and muting worked in both browser profiles. Ten viewport sizes per engine were checked for clipped controls and bidding overlap. The touch regression covers fullscreen and Scores after swipes and rotation, including taps with no follow-up click. Chromium opened both controls at normal speed and under 3× and 6× CPU throttling.
