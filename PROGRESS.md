# Callbreak delivery checkpoint

Work directly on `master`. The repository contains six native Codex roles. Use the checks in the README before pushing. Cloudflare Workers Builds automatically publishes pushes to `master`. GitHub verification runs independently. The optional GitHub Actions publishing job requires manual dispatch and environment credentials.

## Integrated milestones

- The `v6-table-ledger` migration switched production to fresh `TableLedger` storage. The live assets matched the local build, and a pre-release test lobby went from HTTP 200 to 404. The following `v7-retire-game-ledger` migration deletes only the unbound `GameLedger` namespace. The separate preview Worker retains its original binding.
- The live scorecard includes **Go to ledger**. Ledger links keep an active game in its tab. Players can send a reaction to their own seat or another player.
- Regular scorecards use the opening bidding order and signed scores. The next game advances by one seat. High calls have separate caller-first scorecards and leave the regular rotation intact. Each recorded online game has an analytics JSON download.
- Portrait play uses a single row of suit-colored ranks with raised playable cards. The table includes new practice portraits, card art and a separate landscape hand.
- All new games in either mode share the same group link, identities, history, balances and receipts. Use an exact registered name to move a seat, including the owner, to a different device. Anyone with the link can do this. Keep the link private. Hosts and editors can copy the invite or export a ledger without managing codes.
- Scores, results and history use one notebook with player columns, score rows and totals. A high call has its own row and game log. The Worker advances 12 seconds after the final trick or the host can deal immediately. It waits for vacant seats or an empty table.
- New ledgers use direct payout amounts (default USD 5/10/15) and retain the selected currency across modes. Practice leaves balances alone. Payouts are in Balances. Legacy backups preserve their effective rates.
- The mobile table supports dark, light and green themes, individual sound and tap preferences, bounded swipes and animated seat changes. Direct reactions animate between players. The host can enable the optional played-card counter, which starts off.

## Verification and limits

The new-tab and self-reaction checks passed on Android Chromium and iPhone WebKit. A four-seat Worker check verified that all four clients receive the reaction. Android Chromium also verified the ledger opens separately between deals.

Use Node 24.22.3. Pushes run `npm run test:quick`. Run the Ledger workflow with target `verify` for all phone profiles and extended Worker scenarios including real one-minute disconnect intervals. The continuity browser test starts with a settled manual game, opens the original link on four fresh profiles, finishes an eight-bid game and five online deals, then checks balances and rotation in the next manual game. Use `TABLE_SCREENSHOTS=1 npm run test:browser` to reproduce local screenshots in `.tooling/screens/`.

Browser coverage uses Chromium and WebKit emulation. Physical iOS and Android devices remain unverified. Restore requests are limited to 8 MiB and 10,000 events. Backups exclude unfinished private hands. Keep exported ledgers, temporary data and test artifacts out of Git.

The checks include live leaderboard totals, 8 and 10 bid payout isolation, exact-name migration to a fresh device, an automatic deal, short landscape screens, canceled gestures, private hand filtering, counter resets and personal settings. Browser cases run serially to keep the four-seat sessions isolated.

The rotation release passed lint, TypeScript, 34 quick tests and both Wrangler dry runs. Targeted Android Chromium and iPhone WebKit checks covered the one-row hand, taps, swipes, viewport changes and mobile ledger. Android Chromium also covered the multi-game flow and downloads.
