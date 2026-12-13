# Callbreak delivery checkpoint

Work directly on `master`. The repository contains six native Codex roles. Use the checks in the README before pushing. Cloudflare Workers Builds automatically publishes pushes to `master`. GitHub verification runs independently. The optional GitHub Actions publishing job requires manual dispatch and environment credentials.

## Integrated milestones

- Production switched to fresh `GroupLedger` storage in `v8-group-ledger`. Live assets matched the local build and the old test lobby went from HTTP 200 to 404. The subsequent `v9-retire-table-ledger` migration deletes only the unbound `TableLedger` namespace. The separate preview Worker keeps its original binding.
- Extra players spectate. The Worker shares only public plays plus one hand by consent, with one choice per game. Hosts can seat a viewer, move a player, transfer hosting, kick or ban. The four-seat lock removes spectators and blocks other sessions without restricting ledger reads.
- Table and ledger joins reject active duplicate names and protect the original browser for one minute after disconnect detection. A ledger supports one in-person or online game at a time.
- The live scorecard includes **Go to ledger**. Ledger links keep an active game in its tab. Players can send a reaction to their own seat or another player.
- Regular scorecards use the opening bidding order and signed scores. The next game advances by one seat. High calls have separate caller-first scorecards and leave the regular rotation intact. Each recorded online game has an analytics JSON download.
- Portrait play uses a single row of suit-colored ranks with raised playable cards. The table includes new practice portraits, card art and a separate landscape hand.
- All new games in either mode share the same group link, identities, history, balances and receipts. On unlocked tables anyone with the link can claim a released or unprotected name, including the owner. Keep the link private. Hosts and editors can copy the invite or export a ledger without managing codes.
- Scores, results and history use one notebook with player columns, score rows and totals. A high call has its own row and game log. The Worker advances 12 seconds after the final trick or the host can deal immediately. It waits for vacant seats or an empty table.
- New ledgers use direct payout amounts (default USD 5/10/15) and retain the selected currency across modes. Practice leaves balances alone. Payouts are in Balances. Legacy backups preserve their effective rates.
- The mobile table supports dark, light and green themes, individual sound and tap preferences, bounded swipes and animated seat changes. Direct reactions animate between players. The host can enable the optional played-card counter, which starts off.

## Verification and limits

Android Chromium and iPhone WebKit profiles covered watching, consent, seat changes, host handoff, locking and active duplicate rejection. Worker checks cover reconnect grace, shared-hand privacy, substitutions and mode exclusivity.

Use Node 24.22.3. Pushes run `npm run test:quick`. Run the Ledger workflow with target `verify` for all phone profiles and extended Worker scenarios including real one-minute disconnect intervals. The continuity browser test starts with a settled manual game, opens the original link on four fresh profiles, finishes an eight-bid game and five online deals, then checks balances and rotation in the next manual game. Use `TABLE_SCREENSHOTS=1 npm run test:browser` to reproduce local screenshots in `.tooling/screens/`.

Browser coverage uses Chromium and WebKit emulation. Physical iOS and Android devices remain unverified. Restore requests are limited to 8 MiB and 10,000 events. Backups exclude unfinished private hands. Keep exported ledgers, temporary data and test artifacts out of Git.

The checks include live leaderboard totals, 8 and 10 bid payout isolation, exact-name migration to a fresh device, an automatic deal, short landscape screens, canceled gestures, private hand filtering, counter resets and personal settings. Browser cases run serially to keep the four-seat sessions isolated.

The rotation release passed lint, TypeScript, 34 quick tests and both Wrangler dry runs. Targeted Android Chromium and iPhone WebKit checks covered the one-row hand, taps, swipes, viewport changes and mobile ledger. Android Chromium also covered the multi-game flow and downloads.
