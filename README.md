# Callbreak

Play four-player Callbreak online or keep a live scoreboard and series ledger for in-person play. React/Vite serves the interface. Cloudflare Workers serves the UI and API from one origin. One SQLite-backed Durable Object holds each group's ledger and its online table.

## Start from a fresh clone

Install Node.js 24.22.3 LTS. With `nvm`, run the following from the repository root.

```sh
nvm install
nvm use
npm ci
npm run dev
```

On macOS with the pinned version installed via Homebrew, use `export PATH="$(brew --prefix node@24)/bin:$PATH"` in place of the two `nvm` commands.

Open `http://127.0.0.1:8787`. The dev command builds the frontend and starts the actual Worker locally. Re-run it after frontend changes to rebuild the static assets. No Cloudflare credentials are needed locally.

| Command | Purpose |
| --- | --- |
| `npm ci` | Install exactly the packages in the root lockfile |
| `npm run dev` | Start Wrangler with persistent local data in `.wrangler/ledger-dev` |
| `npm run lint` | Check the React source with ESLint and the Worker with TypeScript |
| `npm run test:quick` | Build and check the domain, game log export and local Worker without long timer and game scenarios |
| `npm test` | Build the app, run scoring tests, and exercise the local Worker with fresh SQLite storage |
| `npm exec playwright -- install chromium webkit` | Install the browsers for end-to-end tests. Add `--with-deps` on Linux when OS libraries are needed |
| `npm run test:browser` | Test online play, reconnects, rotation, and the ledger in Android Chromium and iPhone WebKit profiles |
| `npm run build` | Build static assets into `client/dist` |

The browser and API test suites each start Wrangler with a temporary directory. Local data, the named Cloudflare preview environment, and the production namespace are isolated. The old Express server kept games in memory and was replaced by the Worker. Scoring remains in JavaScript under `server/src`.

## Verification and release

Treat every push to `master` as a production release. Cloudflare Workers Builds is connected to this repository and automatically publishes [the live app](https://callbreak-app.ac-abhinab.workers.dev/). GitHub Actions runs verification independently. Cloudflare can finish before those checks, so run the checks locally before pushing.

The **Ledger** workflow also supports manual publishing from `master` to preview or production. That path requires Cloudflare credentials in the selected GitHub environment, waits for verification and smoke-tests the published URL. A normal production release through Workers Builds needs no manual dispatch.

Pushes and pull requests run a clean install, dependency audit, lint, `npm run test:quick` and both Cloudflare dry runs. Run **Ledger → Run workflow → verify** for the full suite, including the extended Worker scenarios and Chromium and WebKit, without deploying. The preview and production workflow options also run the full suite before publishing. Keep gameplay rules in the shared JavaScript scoring code so another mode can reuse them.

To check the two bundles locally, run `npm run deploy:check -- --env ""` and `npm run deploy:check -- --env preview`. Set `TABLE_SCREENSHOTS=1` for the browser suite to save ignored mobile screenshots under `.tooling/screens/`.

Phone tests use bundled headless Chromium and WebKit with one worker. The harness mutes audio without changing player preferences. Tests use isolated profiles and never launch your installed browsers.

### One-time production reset

Production uses the fresh `DealRoom` namespace from `v22-deal-rooms`. After the verified switch, `v23-retire-table-room` deletes `TableRoom` with its old games, ledgers and sessions. Keep `RoomDirectory` and its `room-codes` object across resets. The directory keeps all issued numbers, including those of expired rooms. Change `SETUP_SCOPE` with the room namespace to clear transient rate limits and setup receipts. Keep historical migration tags in place. The separate `--env preview` Worker continues using its isolated `Ledger` and `RoomCodes` namespaces.

## One link for the group

Enter the six-digit **Room code** on Home and tap **Join** to open the active online table or its ledger. The code stays with the group across games. **Copy invite link** shares `/play/123456` and **Copy ledger link** shares `/ledger/123456` for the same group. The ledger’s Play section offers return, join or spectate options according to your session and the table lock. Opening a ledger does not sign you in or take a seat. The six digits identify the room directly throughout the app. The browser keeps private session keys separately under that number.

A six-digit code is a public invitation and can be guessed. Lookups and new room requests are rate limited. The server reserves a random integer from 100000 through 999999 in a permanent list. Expiring or resetting the game never returns its number to the pool. When all 900,000 numbers have been issued, new rooms will need a larger range. Temporary retry and rate-limit records expire after five minutes.

1. Choose **Callbreak Ledger**, enter four distinct names and create the ledger. The first player owns it. Save the link from **More → Copy ledger link**. The group keeps this same `/ledger/<code>` address across games, including those started from **Callbreak Online**.
2. Choose **Play in person** or **Play online**. Entering bids also starts in-person play. The ledger allows one game at a time. Finish or end an active game before switching modes. Preparing a rematch leaves the finished game in place until the host starts. After settlement the owner can choose either mode, set payout amounts, and set the seating and dealer. The first bidder on the final regular deal becomes the default next dealer, moving the opening bid one seat forward.
3. To change devices, leave the table first or wait one minute after the server sees you disconnect. On an unlocked table, enter the exact registered name, including capitalization. The new session takes over that identity and revokes the old seat. With a reserved seat on this device, use **Play → Return to game**. Other visitors can choose **Spectate game** on an unlocked table without taking an open seat. The table is also reachable at `/play/<code>`.
4. **History** brings together online and in-person games. Choose a game to see its scorecard, posted payouts and receipts. Each high call has its own record. **Balances** shows totals across games. **Game Log** shows completed online rounds by player and trick. **Won / Bid** beside the name shows tricks taken against the original bid. A green dot marks the lead and gold marks the winner. Suits use the table colors. Swipe horizontally or use the arrows on a narrow screen. Player names stay visible. Tap any card to replay that moment. Tap **JSON** to export all recorded rounds of that game for analysis. Physical games and older games without recorded cards have scores only.

### Replay a deal

Choose **History → Replay game** to start at the first recorded round. Inside the **Game Log**, choose **Replay** for the selected round or tap a specific card to jump straight to its play. Pick a round and trick, move the slider, step by card, or play across rounds at 0.5× to 4× speed. Left and right arrow keys step through plays.

Replay reconstructs all four hands from completed public tricks. It shows the actual player for each card, counts tricks against the original bid, and marks the winner when the fourth card lands. Automatically awarded rounds show the points and have no cards. A deal in progress never supplies cards to replay.

**Share links and room codes only with trusted people.** Anyone with either can read the roster, balances and history. On an unlocked table they can also claim an unprotected registered name, including the ledger owner. Claiming a name does not prove identity. The server checks the current session and filters private hands. The browser saves the session automatically. The room code does not carry a private player session.

## Play online locally

1. After starting the Worker with `npm run dev`, open `http://127.0.0.1:8787` and choose **Callbreak Online**. On **Host**, type your name, optionally open **Timers & payouts**, create a table and copy the invite link. The button confirms with **Copied!**. Guests can paste the invite or enter the displayed table code under **Join**. The host can still edit these settings from the lobby.
2. Open the invite in three other browser profiles. For example, use Chrome normal, Chrome Incognito, Safari, and Brave. Tabs in the same profile share a seat. Multiple incognito windows from the same browser can share an incognito profile.
3. Join from each profile and start once all four seats are reserved. Use **Fill with bots** for any open seats. Bots have their own balances and play at a fixed pace. New standalone tables draw a dealer and shuffle seats at the first start. In **Manage table**, choose **Shuffle seats** to preview another order once four seats are reserved. Start uses the displayed order after a shuffle or manual swap. A chosen dealer follows the player through the shuffle. Select **Automatic draw** for a random dealer again. Drag a player’s dots to another seat to swap, or tap the player and then the destination. The host can also choose the first dealer there. Between deals, a new order takes effect on the next deal. Bidding and play go to the right around the table. To try the nine rule, bid 2 in the first three seats. The last player can bid 3 to take the automatic award in rounds 1–4 or 4 to play the hand. All thirteen ranks and suit symbols share a row at the bottom in both orientations. Spades are black, hearts red, clubs green and diamonds blue. Legal cards rise on your turn and the rest dim. Tap once to play by default. For confirmation, tap the gear and enable **Double-tap to play** under **My settings**. Either way, swipe a card up toward the table or drag it onto the felt. The table plays the last card from each hand in turn and settles the final trick automatically.
4. Close a guest tab and resume in the same browser profile. Other devices cannot take the same name during play or for one minute after the disconnect is detected. A fifth player can enter another name and spectate.
5. **Scores** opens a notebook with one column per player. Use **Go to ledger** to open the ledger over your table, then **Back to game** to return. The table stays connected and the turn clock keeps running. Columns stay in the opening bidding order. A missed call shows a signed negative score. Regular games have five score rows and a total. A live deal contributes when the call succeeds or becomes impossible. Until then the current row shows tricks won against the bid. An 8+ or 10+ game shows only its own trick counts and the caller’s target.
6. Between deals, the scorecard stays up for 12 seconds. The host can tap **Deal now**. The Worker advances even with untimed turns, but waits for occupied seats and at least one connected player. The high caller plays first in the side game and appears first on its scorecard. The interrupted regular deal resumes with its original first bidder. After the fifth regular deal, final scores stay on screen with no countdown. **Open ledger** opens History for the completed game. **Back to results** returns to that scorecard. The host can use **Play again** or **Play → Play online** in the ledger to open the same lobby, edit settings and seating, then tap **Start game**. Other players can keep reading their log or viewing the old scores. The ledger offers **Back to game** when the new game starts. Until then, the ledger owner can use **Play in person** and confirm the four players. This closes the online table and keeps the history and balances. With unchanged seats the first bidder rotates one place per game. If A opens rounds 1 and 5, B opens rounds 1 and 5 of the next game.
7. Tap the smile on your avatar or another player’s avatar to send an emoji. Everyone at the table sees it.
8. Hosts can enable **Card counter** under **Timers & payouts** before starting. It defaults to off. Tap the numbered cards beside **Scores** to open a floating table without moving your hand. Each play crosses off a rank and updates the number left in that suit. The button shows the total left. Tap it again, tap **×** or press Escape to close. Each deal starts with 52 cards and the counter collapsed.

Use the appearance selector for Green felt, Light, or Dark. The browser remembers the choice for the table and ledger. During bidding and play the table fits the visible screen in either orientation. During play the gear and trophy sit in the corner of the felt. Landscape uses shorter cards at the bottom and leaves the center clear for tricks. **Full screen** requests native fullscreen. If the browser declines or lacks native fullscreen, browser controls may remain visible. **Exit full screen** restores the normal layout.

Choose **Install** on the home page for the installation prompt or instructions. On Android, use Brave’s **Install app** or **Add to Home screen** menu. On iPhone, open the site in Safari and choose **Share → Add to Home Screen**. Enable **Open as Web App** if shown. Launch from the installed icon for a standalone window without the browser address bar. System bars may remain. The game needs a connection. An installed web app may have a separate session, so open the app before joining or leave your browser seat before switching.

Once the game starts, seated hosts and guests can tap the gear to open **Table controls → My settings**. Double-tap confirmation, sound effects and music are saved per table and registered player on that device. Effects use short synthesized paper slides and impacts. Music starts off and browser audio may need an initial touch. **Open ledger** and the host’s **Manage table** panel are in the same menu. The appearance selector is also in the in-game menu.

**Fast** allows 8 seconds to bid and 5 to play. **Standard** allows 20 and 15 seconds, **Relaxed** allows 35 and 25, and **Untimed** leaves both open. The host can set each timer independently. When a human times out, the Worker chooses a bid from 1 to 4, raised if needed to meet the table minimum, or a random legal card. Turn deadlines continue while a player is away. In an untimed game, only the active seat needs to act.

New online games require a combined bid of at least 9 in rounds 1–4. Existing tables keep their saved minimum when the host changes timers or payouts. The last bidder must cover any shortfall. A rejected bid leaves the earlier bids and current turn intact. In rounds 1–4, an accepted total of exactly 9 gives each player their bid plus 0.1 immediately. Round 5 has no combined minimum. Every player may bid 1–13, and even a total of 9 plays normally. A bid of 8 or more turns the current hand into a side game led by the highest bidder. Tied bids go to the first of those bidders in the original bidding order. The side payout uses the sum of the three configured amounts, doubled for a call of 10 or more, and is split equally across the three opponents. The ledger posts it as soon as the call is made or becomes impossible. After all 13 tricks, the game resumes the same regular deal with fresh cards and the original dealer and bidding order. The last trick plays automatically one card at a time. Collected piles show trick counts.

**Open ledger** opens **History** during a game. Use **Balances** for settlement and series amounts.

New games default to $5, $10 and $15. Other presets are 1/2/3 and 10/20/30, or enter three custom amounts. Choose USD, NPR, INR, EUR or GBP when creating a ledger. Later games keep that currency so balances never mix denominations. Both modes use the same scoring, side-game transfers, and final settlement. For a first-place tie under the house ranking, the host or editor can choose a winner or split the lower places' payments among the tied winners. Tied winners do not pay each other. Games with substitutions retain individual scores and skip final settlement because the house payout calculation assumes a fixed roster of four.

Switching apps or losing a connection keeps the seat reserved. The table shows reconnection status on that seat’s turn. The host can use **Pause game** during bidding or play. **Resume game** continues the same turn with the time remaining. Explicitly leaving mid-deal stops play when that seat is due. The player can return or the host can assign a substitute. The person who made the accepted bid keeps the points. The game log records who actually played each card.

After the host has been offline for a minute, a connected seated player can choose **Take over hosting**. If all seated players disconnect, the turn clock freezes. After a minute away, the first seated player back hosts and can resume or explicitly start fresh. An abandoned table with no seated players present also lets an invite holder start fresh. Returning to a finished game keeps its scores and roster until the host chooses to play again. Starting fresh retains posted payouts and history. Game hosting does not grant ledger payment or export permissions.

The one-minute reservation starts when the server detects a disconnect. A silent connection loss can take another 45 seconds or so to register. The seat stays assigned after the minute ends, but a different device can then reclaim the name on an unlocked table. An explicit **Leave game** allows an immediate return from another device.

### Playing with bots

**Fill with bots** uses the same strategy for every bot. The [strategy guide](BOT_STRATEGY.md) explains how to count cards, judge a bid, and decide whose call matters most. A bid takes about 1.6 seconds, an ordinary play about 1.35 seconds and a late play about 1.1 seconds. The table handles the last card automatically.

- The Worker passes the bot its own cards, public bids, scores and played cards. A failure to follow suit or overtake rules out some locations for unseen cards. The bot gives plausible layouts more weight using bids and how players performed against their calls earlier in this game. It keeps no player profile across games and calls no external AI service.
- For bids, the bot compares possible targets on 36 unseen layouts. It models cautious, balanced, aggressive and unpredictable opponents, including surprise bids and plays. It compares legal moves against the same possible hands and player styles, using up to 44 layouts for ordinary plays. In the last two tricks, and sometimes the last three, it can check every feasible layout and legal reply. It favors a proven outright win in the final round. Earlier projections can be wrong.
- A made call makes further tricks worth only tenths. Denying a nearby rival their call can matter more. The strategy increasingly favors first place and lower payouts as round 5 approaches. It considers special rankings, the doubles above 20 and below zero, and assumes a split if first place is tied. Side games focus on making or breaking the high call.
- After a deal, open **Game Log → Bot decisions** and choose a bot. The notes explain its accepted bid and moves, including forced cards, scenario counts and alternatives where applicable. The JSON download includes the notes. Auto-awards have no card history. Human-only games have no bot notes.

New bot games post regular and side-game results. In **Balances → Settle up**, the ledger owner can choose **Settle without bots**. It removes amounts owed to or by bots before netting payments among people. Review the remaining payments and confirm to zero the balances. Receipts record what was waived. No funds move in the app. Earlier practice games stay score-only.

For a production rollback, set the top-level `BOT_ROLLOUT` variable in `wrangler.jsonc` to `practice` and redeploy. That turns off simulations immediately and makes new bot games score-only. A game already started keeps its original payout mode. Keep the current event reader so backups with nine-bid awards, explanations and settlement receipts still load. Switch back to `strategy` to resume. No database reset or schema migration is needed.

## Review a game

Open **Callbreak Analyzer** from the home page or visit `/analyzer`. The review runs in a browser worker on your device. It has no live table connection, cannot submit moves and never changes a ledger.

Use **Replay this move** to jump from a decision to the moment the selected card landed. **Replay round** opens the starting hands when reviewing a bid. Closing replay returns to the same decision. This works with downloaded logs as well as ledger history.

- **Game log** reads a single **Game Log → JSON** download locally. Version 1 leaves out payouts and the minimum combined bid. Under **Table rules**, adjust the assumed 5 / 10 / 15 payouts and the minimum of 9 if needed. A side-game file also omits the regular game's earlier scores. Missing rounds start at zero in projections.
- **Ledger** accepts a six-digit room code or a ledger, group or table link containing that code. It takes only the code from a link and reads paginated public history from this app. You can open the first report while later games are processed. Side games use the preceding regular scores. The selector lists individual games, and **Across games** summarizes players' choices and flags.
- Choose a player, round or decision type. **To review** ranks the strongest alternatives first. In a played round the timeline includes four bids and all 52 plays, including forced cards. **Compare with** lets you try each other legal bid or card. **Effect on other players** shows the change in success and expected net for every other seat. Bot notes appear beside their recorded choices.
- **Card count** shows unseen ranks and possible holders from what was public at that turn. **Hindsight** checks every legal reply to the current trick using the actual remaining hands, then replays both lines 32 times with varied follow-up choices. Later cards can change, so these replays are examples of possible outcomes.

The recommendation only receives the player's own hand and earlier public information. It compares bids over up to 256 possible deals and cards over up to 160, weighted by the known bids. Small endings search all legal replies with perfect information in each feasible layout. Earlier rounds use 32 paths for the remaining regular game. First-place ties are split in projections. Expected net includes receipts and payments. The model adds a 20% penalty for average amounts paid and smaller adjustments for winning, points and close rivals. The side-game objective is to make the call or, for a defender, to break it.

Treat flags as estimates. Several moves can affect the same payout, so avoid summing the differences. In-person records and automatic awards show their scores without invented hands. Unsupported historical bidding rules or missing bid order leave bids ungraded. **New analysis** stops the review and discards its in-memory data.

## Spectators and table access

- When seats are full, join with a different name to spectate. **Played cards** lists each face-up card with the player who dropped it. Spectators can open the same live counter as players when the host enables it. They never receive another player’s hand during the game.
- A player moved to spectators can only return to their original seat for the rest of that deal.
- In **Manage table**, drag a spectator onto a guest seat or tap the spectator and then **Seat here**. Confirm any replacement. To move a guest out of a seat, drag them into **Spectators** or tap their name and choose **Move to spectators**. A connected occupant moves to spectators. Hosts can also move a player to spectators, kick them, ban them or lift a ban. A kick allows rejoining. A ban blocks that browser session and exact name at the table. Someone using both a different profile and another name can still join an unlocked table.
- Use **Make host** on another connected player before choosing **Spectate** or **Leave game**. The original ledger owner keeps control of balances and backup exports.
- **Lock table** requires four reserved seats, including bots. It removes spectators and stops new joins and name claims, including through the ledger. The four seated sessions can reconnect. Opening a vacancy unlocks the table. The ledger always stays readable by link.

Reuse the regular table invite or ledger link for future games. In the ledger, **Balances** shows running amounts, **Settle up** previews transfers, and **Confirm paid** saves a payment receipt. After the game ends, **Start a new game** in the ledger lets the ledger owner choose the mode, players, rules, and payouts. Previous receipts remain in game history.

## In-person ledger

- **Play** shows the notebook. Visitors can use **Spectate game** to follow the live scorecard. The editor can select a deal to enter or revise scores until settlement. Switching to **Balances**, **History** or **More** keeps in-progress score entries on the page.
- Pending regular calls appear in muted text. The in-person total includes them as projections until their actual scores are saved. The leading total is highlighted, and player columns stay in the opening bidding order.
- With auto-award enabled, saved calls totaling under 10 in rounds 1–4 score bid + 0.1. An 8+ bid opens a side game. Resolve or cancel it, then submit regular bids for that same round.
- Change the seating and next dealer for upcoming rounds from **More → Seating & Dealer**. Pregame substitutions preserve a benched player's balance. For example, when the first bidders are 1, 2, 3, 4, 1, the next game starts with 2 and the columns read 2, 3, 4, 1. Side games do not advance this rotation.
- The settlement ranks the exact scores 1 through 5 in any order first, five identical scores second, then other totals. Second-, third-, and fourth-place payments double for a winner over 20 and double again for any loser below zero. Custom payout amounts accept up to three decimal places and a maximum of 10,000. Balances are stored as integer millionths.
- The original owner can edit scores after signing in by exact name. Viewers can follow the scorecard without signing in.

## Try the in-person ledger locally

1. Choose **Callbreak Ledger**, enable auto-award under **Scoring & dealer**, then select **Create Ledger**. Copy the ledger link under **More** and open it in a private browser window to follow the live scores without claiming a name.
2. For these examples, assign the numbers to **Player 1** through **Player 4** by name. Enter bids of `4, 2, 2, 2` and actuals of `5, 2, 3, 3` in round 1. Enter bids of `4, 1, 1, 1` in round 2 to try an auto-award.
3. Enter bids of `4, 2, 2, 2` in round 3. Player 1 should show **12.2** in both windows, including the pending bid of 4. Save actuals of `3, 4, 3, 3` in round 3. The total should become **4.2** in both windows.
4. Enter a bid of 8 or more in round 4 to try the side game. Resolve or cancel it, then enter regular bids for the same round. To check history, finish all five rounds, resolve the game, and start the next game. The ledger link stays the same.

## Backups and API

Saved ledgers have no inactivity deadline by default. An unused online lobby without a ledger expires after seven days. The optional `LEDGER_IDLE_SECONDS` override enables timed retention for tests. Within the current namespace, new games keep the same ledger link and unique game IDs. The Worker assigns display numbers and indexes previous high calls on first load. It never reconstructs missing card plays from scores.

**Game Log → JSON** downloads one online game as `callbreak-game-log` version 1. The file includes every completed recorded round, even when viewing an earlier round. Each player's `bid` and `wins` match the log. Plays identify the actual player if a substitute took over. The file includes the ordered cards, trick winners, regular points and totals, and bot decisions when applicable. Exact-nine awards include bids and points, with `autoAward: true`, `wins: null` and an empty trick list. Each high call has its own file with the caller, target and outcome. The download omits balances, invite links, session credentials and live hands. This analytics file cannot restore a ledger.

Use **More → Export Ledger** to save a private JSON backup. **Callbreak Ledger → Restore → Restore Backup** replays the events into a new ledger with a fresh link and credentials. Restore accepts up to 10,000 events and 8 MiB. Larger ledgers can continue playing and exporting, but cannot be imported through this endpoint. Completed online logs are included. Live private hands and seat credentials are excluded. Close an unfinished restored online game from the ledger before starting a new one.

The public API exposes `GET /api/ledger/<code>/snapshot`, `/socket` (a read-only, hibernating WebSocket), and `/history` or `/history/<gameId>`. HTTP and WebSocket snapshots share a version and a monotonically increasing series revision. The browser refreshes over HTTP when reconnecting.

The browser creates private session credentials. `POST /api/ledger/setup` and `POST /api/table/setup` return the assigned six digits as `id`. The server uses this number directly to address the room. A setup retry with the same credential, endpoint and request key within five minutes returns the original number. SQLite stores credential verifiers. Commands use the editor bearer credential, an `Idempotency-Key` and the `expectedRevision` from the last snapshot the edit used. Retrying the same request bytes and key returns the original committed revision with the current snapshot. A conflicting edit returns HTTP 409 with `STALE_REVISION`. Creating or restoring a series uses revision 0. New browser sessions claim membership by exact name. Only old clients that supplied a backup credential can use the compatibility recovery route. SQLite updates the active game, archived games, balances, audit entries, and retry receipts in the same transaction. Keep backup files private if they contain player names or balances.
