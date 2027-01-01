# Callbreak delivery checkpoint

Work directly on `master`. The repository contains six native Codex roles. Use the checks in the README before pushing. Cloudflare Workers Builds automatically publishes pushes to `master`. GitHub verification runs independently. The optional GitHub Actions publishing job requires manual dispatch and environment credentials.

## Integrated milestones

- The optional card counter opens beside Scores as a small floating notebook. Bids, the felt and the hand stay in place. It counts face-up cards through the final reveal and resets each deal. Players and spectators use the same count. The Worker rejects obsolete hand requests.
- The v22 production switch to `DealRoom` changed both old invitations, the lobby, host and ledger editor sessions, snapshot and history from 200 to 404. The v23 migration deletes `TableRoom`. The local upgrade kept only issued numbers from the old directory state. Muted Android Chromium and iPhone WebKit checks covered the floating counter, unchanged table geometry, live updates, spectators, the final reveal and the next deal.

- The v20 production switch changed both invitation lookups, the host seat, lobby, ledger editor, snapshot and history from 200 to 404. The v21 migration retires only `GameRoom`. The local dependency audit is clean after patching the Miniflare and ESLint dependencies.

- Live controls share the felt with the top player and landscape uses a shorter single row of cards. Hosts can shuffle the four reserved seats, select a dealer or restore Automatic draw.
- Finished games retain the scorecard and roster after reconnect. Play online and Play again use the same lobby. Opening it keeps game logs readable. Starting in person disbands the idle table. Muted Chromium and WebKit phone checks covered table rotation, game logs, setup and mode changes.
- The v20 reset switches rooms to `TableRoom`. A local upgrade from v19 rejected both old codes, the host and editor sessions, ledger and history. Issued numbers survived and a retried creation received a fresh number.

- The v18 production switch returned 404 for both old invitations, the host and editor sessions, the ledger, history and direct numeric reads. The v19 migration deletes only `RoomLedger`. Keep `RoomDirectory` and its `room-codes` object intact on future resets. The new flow passed the focused Worker checks and muted Chromium and WebKit phone profiles.

- The six-digit number is the room ID for setup, restores, URLs, sockets, Analyzer and browser sessions. The Worker assigns numbers atomically. The v18 switch creates fresh `GameRoom` storage while the existing `RoomDirectory` retains issued numbers as integers. Local migration verified both active and expired codes remain reserved and the old mappings are gone.

- The same six digits appear in table and ledger URLs. Existing player permissions still use private session tokens. Expiry retires the code without retaining the room ID. Production switched to `RoomLedger` and `RoomDirectory` in v16. Both code lookups, the lobby, ledger and history went from 200 to 404 before v17 retires both old namespaces.
- **Manage table** combines dealer selection, swaps, spectator assignment, host transfer, moderation and locking. Drag or tap to move. A swap keeps its position across substitutions and cannot change live hands.
- Browser checks use one headless worker with bundled Chromium and WebKit. Audio is muted and no installed browsers launch. Both profiles passed the short-link, ledger return, drag and tap, spectator privacy, host transfer and lock checks. Worker checks also covered expiry and substitution after a swap.

- Six-digit public codes resolve to a live table or ledger. Code lookup is rate limited and never issues a seat credential. Production switched to `ClubLedger` and `RoomCodes` in v14. The old test lobby, ledger and history each returned 200 before release and 404 afterward. Migration v15 deletes the retired `SessionLedger` namespace.
- Play again returns everyone to the lobby with the next dealer, seats and settings. The host can rearrange players and change settings before Start.
- Both phone orientations keep the hand along the bottom. Home-screen installation, compact joining, sticky player names, four-color suits, lead and winner marks, and direct replay are available on phones. Phone profiles passed targeted checks for home, joining, four-seat reconnect and touch play, the bottom hand, ledger editing, log navigation and replay. Installation is simulated. Physical phones remain unverified.

- **Play**, **History** and **Balances** share one ledger. During online play, the ledger opens over the connected table. A returning seat can resume and visitors can watch without taking a seat. History groups each scorecard with its payouts. **Replay game** reconstructs hands from completed online logs, including direct jumps from a card and playback across rounds.
- Bots account for opponents who can catch up by making their calls. They protect a guaranteed call in early endgames and give projected payments 20% more weight. See [the strategy guide](BOT_STRATEGY.md).
- The production reset switched to `SessionLedger` in `v12-session-ledger`. The original test lobby, ledger and history each changed from HTTP 200 to 404. The `v13-retire-match-ledger` migration deletes the old `MatchLedger` namespace.
- The Analyzer links each reviewed card to its play in replay. Closing replay preserves the selected decision, including in an imported JSON game.

- The standalone Callbreak Analyzer at `/analyzer` reads a game log locally or a ledger's public history. It compares legal choices, downside and impact on other seats, with recorded bot notes, card counts and a separate hindsight replay. No storage migration or change to live bot strategy. A five-round fixture covered 280 decisions. Both mobile browser profiles passed.

- Game logs and JSON share each seat's tricks won and bid. Exact-nine awards include the bids and points even with four humans. Side games retain their original bidding order. Online starts, replays and rematches reject deal options from the client.
- Production switched to fresh SQLite storage in `v10-match-ledger`. The previous test lobby, ledger and history each changed from HTTP 200 to 404. The subsequent `v11-retire-group-ledger` migration deletes the unbound `GroupLedger` class. The separate preview Worker retains its `Ledger` binding.
- The in-game gear holds personal tap, sound, music and appearance settings. New tables use the nine rule without a setup field. Changing timers or payouts preserves an existing table's minimum.
- Bots compare calls and cards against varied opponent styles, account for the regular deal replay after high calls, and protect guaranteed first place in small endgames. [The strategy guide](BOT_STRATEGY.md) includes worked hands and the results of 1,160 mixed games and 200 all-bot games.
- Smart bots infer unseen cards from public play, compare bids and legal moves against projected standings and payouts, and search the last two tricks. The game log and JSON export show explanations after completed deals. Accepted online totals of exactly nine auto-award bid + 0.1 in rounds 1–4.
- New bot games post balances. **Settle without bots** removes unpaid bot obligations before netting human payments and records the waiver. Existing practice games stay score-only. Set the production Worker variable `BOT_ROLLOUT` to `practice` to suspend search and start future bot games in practice mode without dropping newer ledger events.

- Production switched to fresh `GroupLedger` storage in `v8-group-ledger`. Live assets matched the local build and the old test lobby went from HTTP 200 to 404. The subsequent `v9-retire-table-ledger` migration deletes only the unbound `TableLedger` namespace. The separate preview Worker keeps its original binding.
- Extra players spectate. Spectators see only public plays. A former player can return only to their original seat until the next deal. Hosts can seat a viewer, move a player, transfer hosting, kick or ban. The four-seat lock removes spectators and blocks other sessions without restricting ledger reads.
- Table and ledger joins reject active duplicate names and protect the original browser for one minute after disconnect detection. A ledger supports one in-person or online game at a time.
- The live scorecard includes **Go to ledger**. Ledger links keep an active game in its tab. Players can send a reaction to their own seat or another player.
- Regular scorecards use the opening bidding order and signed scores. The next game advances by one seat. High calls have separate caller-first scorecards and leave the regular rotation intact. Each recorded online game has an analytics JSON download.
- Play uses a single row of suit-colored ranks with raised playable cards. The table includes practice portraits and card art.
- All new games in either mode share the same group link, identities, history, balances and receipts. On unlocked tables anyone with the link can claim a released or unprotected name, including the owner. Keep the link private. Hosts and editors can copy the invite or export a ledger without managing codes.
- Scores, results and history use one notebook with player columns, score rows and totals. A high call has its own row and game log. The Worker advances 12 seconds after the final trick or the host can deal immediately. It waits for vacant seats or an empty table.
- New ledgers use direct payout amounts (default USD 5/10/15) and retain the selected currency across modes. Payouts are in Balances. Legacy backups preserve their effective rates.
- The mobile table supports dark, light and green themes, individual sound and tap preferences, bounded swipes and animated seat changes. Direct reactions animate between players. The host can enable the optional played-card counter, which starts off.

## Verification and limits

The game log release passed 63 quick tests, lint, TypeScript, both Wrangler dry runs and six targeted Android Chromium and iPhone WebKit cases. Tests compare the displayed counts to public trick winners and exported bids, cover human-only automatic awards, and reject client-supplied deal options and online results. Production bundle inspection found no test imports.

The opponent and settings update passed 61 quick tests, the extended bot Worker scenario, lint, TypeScript and both Wrangler dry runs. All 22 mobile browser cases passed across Android Chromium and iPhone WebKit profiles. The comparison used scripted opponents and simulated balances. No production games were read.

The bot release passed lint, TypeScript, the quick suite, all eight extended scenarios across parallel runs, both Wrangler dry runs and 22 browser cases across Android Chromium and iPhone WebKit profiles. Tests cover exact-nine awards, card tracking, standings-sensitive decisions, human-only settlement, backup replay and the practice rollback. In a local comparison over 40 fixed deals played twice with seats swapped, the bots made 115 of 160 three-trick calls versus 98 for the previous policy. This isolates card play with fixed bids.

Android Chromium and iPhone WebKit profiles covered watching, live card counts, seat changes, host handoff, locking and active duplicate rejection. Worker checks cover reconnect grace, hand privacy, substitutions and mode exclusivity.

Use Node 24.22.3. Pushes run `npm run test:quick`. Run the Ledger workflow with target `verify` for all phone profiles and extended Worker scenarios including real one-minute disconnect intervals. The continuity browser test starts with a settled manual game, opens the original link on four fresh profiles, finishes an eight-bid game and five online deals, then checks balances and rotation in the next manual game. Use `TABLE_SCREENSHOTS=1 npm run test:browser` to reproduce local screenshots in `.tooling/screens/`.

Browser coverage uses Chromium and WebKit emulation. Physical iOS and Android devices remain unverified. Restore requests are limited to 8 MiB and 10,000 events. Backups exclude unfinished private hands. Keep exported ledgers, temporary data and test artifacts out of Git.

The checks include live leaderboard totals, 8 and 10 bid payout isolation, exact-name migration to a fresh device, an automatic deal, short landscape screens, canceled gestures, private hand filtering, counter resets and personal settings. Browser cases run serially to keep the four-seat sessions isolated.

The rotation release passed lint, TypeScript, 34 quick tests and both Wrangler dry runs. Targeted Android Chromium and iPhone WebKit checks covered the one-row hand, taps, swipes, viewport changes and mobile ledger. Android Chromium also covered the multi-game flow and downloads.
