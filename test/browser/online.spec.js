import { mutedContext, mutedPage } from "./muted.js";
import { randomBytes, randomUUID } from "node:crypto";
import { devices, expect, test } from "@playwright/test";
import { localWorker } from "../local-worker.js";

test("four mobile browsers see the same table, reconnect, tap or drag cards, and see scores", async ({ browser }) => {
  test.setTimeout(120_000);
  const worker = await localWorker();
  const phone = devices[browser.browserType().name() === "webkit" ? "iPhone SE" : "Pixel 7"];
  const contexts = [];
  try {
    await worker.start();
    for (let seat = 0; seat < 4; seat++) contexts.push(await mutedContext(browser, phone));
    if (browser.browserType().name() === "webkit") {
      for (const context of contexts) await context.addInitScript(() => {
        Object.defineProperty(document, "fullscreenEnabled", { get: () => false });
      });
    }
    const pages = await Promise.all(contexts.map((context) => context.newPage()));
    const [host, first, second, third] = pages;
    await second.addInitScript(() => {
      const actualTime = Date.now;
      Date.now = () => actualTime() + 90_000;
      window.WebSocket = class extends window.WebSocket {
        set onmessage(handler) {
          super.onmessage = (event) => {
            if (event.data.startsWith('{"ack":') && !this.droppedAck) {
              this.droppedAck = true;
              return;
            }
            handler(event);
          };
        }
      };
    });
    let retries = 0;
    second.on("response", (response) => {
      if (response.url().endsWith("/command") && response.request().postDataJSON()?.action === "bid" && response.ok()) retries++;
    });
    await host.goto(worker.origin);
    await host.getByLabel("Appearance", { exact: true }).selectOption("dark");
    await host.reload();
    await expect(host.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(host.getByRole("link", { name: /Callbreak Ledger/ })).toBeVisible();
    await host.getByRole("link", { name: /Callbreak Online/ }).tap();
    await host.getByLabel("Your name").fill("Host");
    await host.getByText("Timers & payouts", { exact: true }).tap();
    const cardCounter = host.getByLabel("Card counter");
    await expect(cardCounter).not.toBeChecked();
    await cardCounter.check();
    await host.getByRole("button", { name: "Fast" }).tap();
    await expect(host.getByLabel("Seconds to bid")).toHaveValue("8");
    await expect(host.getByLabel("Seconds to play")).toHaveValue("5");
    await host.getByRole("button", { name: "Untimed" }).tap();
    await host.getByLabel("Seconds to bid").fill("90");
    await host.getByLabel("Seconds to play").fill("90");
    await host.getByRole("button", { name: "Create online table" }).tap();
    await expect(host).toHaveURL(/\/play\/\d{6}$/);
    const invite = host.url().replace("/play/", "/ledger/");
    expect(invite).toMatch(/\/ledger\/\d{6}$/);
    await expect(host.getByRole("code")).toHaveText(/^\d{6}$/);
    await expect(host.getByLabel(/Minimum total bid/)).toHaveCount(0);
    await expect(host.getByText("$5 / $10 / $15")).toBeVisible();
    await expect(host.getByRole("button", { name: "Start game" })).toBeDisabled();
    for (const [index, guest] of [first, second, third].entries()) {
      await guest.goto(index === 0 ? invite.replace("/ledger/", "/group/") : invite);
      await expect(guest).toHaveURL(invite.replace("/ledger/", "/play/"));
      await guest.getByLabel("Your name").fill(`Guest ${index + 1}`);
      await guest.getByRole("button", { name: "Join table" }).tap();
      await expect(guest.getByText("You · Online")).toBeVisible();
    }
    for (const page of pages) {
      await expect(page.getByText("My settings", { exact: true })).toHaveCount(0);
      await expect(page.getByLabel("Double-tap to play")).toHaveCount(0);
    }
    // Force the first shuffle to change both the host and a guest's provisional IDs.
    await host.getByText("Manage table", { exact: true }).tap();
    await host.getByRole("button", { name: "Manage Host", exact: true }).tap();
    await host.getByRole("button", { name: "Swap with Guest 1", exact: true }).tap();
    await expect(host.getByRole("list", { name: "Seating order" }).getByRole("listitem").nth(1)).toContainText("Host");
    const startedAt = performance.now();
    await host.getByRole("button", { name: "Start game" }).tap();
    const table = (page) => page.getByRole("region", { name: "Table", exact: true });
    const hand = (page) => page.getByRole("region", { name: "Your hand" });
    const cards = (page) => hand(page).getByRole("button", { name: / of (Spades|Clubs|Hearts|Diamonds)$/ });
    const labels = async (page) => Promise.all((await cards(page).all()).map((card) => card.getAttribute("aria-label")));
    for (const page of pages) {
      await expect(hand(page).getByText("13 cards")).toBeVisible();
      await expect(table(page).locator("[data-seat]")).toHaveCount(4);
      await expect(table(page).locator('[data-seat="south"]')).toContainText("You");
      await expect(table(page).locator('[aria-label="Dealer"]')).toHaveCount(1);
      await expect(table(page).locator('[aria-current="true"]')).toHaveCount(1);
    }
    const sourceId = await table(host).locator('[data-seat="south"]').getAttribute("data-player-id");
    const targetId = await table(first).locator('[data-seat="south"]').getAttribute("data-player-id");
    await host.getByRole("button", { name: "React to Guest 1" }).tap();
    await host.getByRole("button", { name: "💋" }).tap();
    await Promise.all(pages.map(page => expect(table(page).locator(
      `.reaction-bubble[data-from="${sourceId}"][data-to="${targetId}"]`)).toHaveText("💋")));
    await host.getByRole("button", { name: "Pause game" }).tap();
    await expect(first.getByText("Paused by Host")).toBeVisible();
    for (const page of pages) {
      await page.getByRole("button", { name: "Table controls" }).tap();
      await expect(page.getByRole("dialog", { name: "Table controls" })).toBeVisible();
      await expect(page.getByLabel("Double-tap to play")).not.toBeChecked();
      await page.getByLabel("Double-tap to play").check();
      await expect(page.getByLabel("Double-tap to play")).toBeChecked();
      await page.getByRole("button", { name: "Back to game" }).tap();
    }
    await expect(table(first).locator(".turn-clock")).toHaveAttribute("aria-label", /paused$/);
    const clockValues = await Promise.all(pages.map(async (page) => Number(await table(page).locator(".turn-clock").textContent())));
    expect(Math.min(...clockValues)).toBeGreaterThanOrEqual(90 - Math.ceil((performance.now() - startedAt) / 1000));
    expect(Math.max(...clockValues)).toBeLessThanOrEqual(90);
    expect(Math.max(...clockValues) - Math.min(...clockValues)).toBeLessThanOrEqual(1);
    await host.getByRole("button", { name: "Resume game" }).tap();
    await expect(table(first).locator(".turn-clock")).toHaveAttribute("aria-label", /left$/);
    await first.getByRole("button", { name: "Scores", exact: true }).tap();
    const standings = first.getByRole("dialog", { name: "Live scores" });
    await expect(standings.getByRole("table", { name: "Scorecard" }).locator("tbody tr")).toHaveCount(5);
    await expect(standings.getByRole("table", { name: "Scorecard" }).locator("tfoot [data-player-id]")).toHaveCount(4);
    await first.getByRole("button", { name: "Close scores" }).tap();
    const original = await Promise.all(pages.map(labels));
    expect(new Set(original.flat()).size).toBe(52);
    const displayOrder = ["Spades", "Hearts", "Clubs", "Diamonds"].flatMap((suit) =>
      ["2", "3", "4", "5", "6", "7", "8", "9", "10", "Jack", "Queen", "King", "Ace"].reverse().map((rank) => `${rank} of ${suit}`));
    for (const hand of original) expect(hand).toEqual(displayOrder.filter((card) => hand.includes(card)));
    for (const page of pages) {
      const dealer = await table(page).locator("[data-seat]").filter({ has: page.locator('[aria-label="Dealer"]') })
        .getAttribute("data-seat");
      const active = await table(page).locator('[aria-current="true"]').getAttribute("data-seat");
      expect(active).toBe({ south: "east", east: "north", north: "west", west: "south" }[dealer]);
    }

    async function actingPlayer(prompt) {
      let found;
      await expect.poll(async () => {
        const turns = await Promise.all(pages.map((page) => table(page).getByText(prompt, { exact: true }).isVisible()));
        found = turns.indexOf(true);
        return turns.filter(Boolean).length;
      }).toBe(1);
      return pages[found];
    }
    async function bid(value) {
      const page = await actingPlayer("Your turn to bid");
      await table(page).getByRole("button", { name: `Bid ${value}`, exact: true }).tap();
      await expect(table(page).getByText("Your turn to bid")).toHaveCount(0);
    }
    for (let index = 0; index < 3; index++) await bid(2);
    const lastBidder = table(await actingPlayer("Your turn to bid"));
    for (const value of [1, 2]) await expect(lastBidder.getByRole("button", { name: `Bid ${value}`, exact: true })).toBeDisabled();
    await expect(lastBidder.getByRole("button", { name: "Bid 3", exact: true })).toBeEnabled();
    expect(await Promise.all(pages.map(labels))).toEqual(original);

    await third.close();
    await expect(table(first).locator('.match-seat[data-online="false"]')).toBeVisible();
    await expect(table(first).locator(".turn-clock")).toHaveAttribute("aria-label", /left$/);
    const reconnected = await contexts[3].newPage();
    pages[3] = reconnected;
    await reconnected.goto(invite);
    await reconnected.getByRole("link", { name: "Return to game" }).tap();
    await expect(hand(reconnected).getByText("13 cards")).toBeVisible();
    expect(await labels(reconnected)).toEqual(original[3]);
    await expect(table(reconnected).locator('[data-seat="south"]')).toContainText("You");
    await contexts[3].setOffline(true);
    await expect(table(first).locator('.match-seat[data-online="false"]')).toBeVisible();
    await contexts[3].setOffline(false);
    await expect(table(first).locator('.match-seat[data-online="false"]')).toHaveCount(0, { timeout: 10_000 });

    await bid(4);
    await expect.poll(() => retries).toBe(1);
    const lead = await actingPlayer("Your turn to play");
    const toggle = lead.getByRole("button", { name: "Card counter", exact: true });
    const counter = lead.getByRole("region", { name: "Card counter", exact: true });
    const marked = counter.locator(".counter-card[data-played]");
    const geometry = () => lead.locator(".card-felt, .match-hand").evaluateAll(nodes =>
      nodes.map(node => node.getBoundingClientRect().toJSON()));
    const portrait = await geometry();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(await geometry()).toEqual(portrait);
    await expect(counter).toHaveCSS("position", "absolute");
    await lead.keyboard.press("Escape");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.tap();
    await expect(lead.locator(".match-layout .card-counter")).toHaveCount(0);
    await expect(counter.locator(".counter-suit")).toHaveCount(4);
    await expect(counter.locator(".counter-card")).toHaveCount(52);
    await expect(marked).toHaveCount(0);
    await expect(counter.getByRole("status")).toHaveText("0 played, 52 left");
    await expect(lead.getByRole("dialog")).toHaveCount(0);
    await expect(counter).toBeInViewport({ ratio: 1 });
    if (process.env.TABLE_SCREENSHOTS) await lead.screenshot({
      path: ".tooling/counter/portrait-" + browser.browserType().name() + ".png", scale: "css", animations: "disabled",
    });
    const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(await overflow(lead)).toBe(false);
    await lead.getByRole("button", { name: "Full screen", exact: true }).tap();
    await expect(lead.locator(".online-in-game")).toHaveAttribute("data-expanded", "true");
    await lead.getByRole("button", { name: "Exit full screen" }).tap();
    await expect(lead.locator(".online-in-game")).not.toHaveAttribute("data-expanded", "true");
    await expect.poll(() => lead.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
    await lead.setViewportSize({ width: phone.viewport.height, height: phone.viewport.width });
    await lead.getByRole("button", { name: "Full screen", exact: true }).tap();
    expect(await overflow(lead)).toBe(false);
    const tableRect = await lead.locator(".match-layout").boundingBox();
    const landscapeHand = await hand(lead).boundingBox();
    expect(landscapeHand.x).toBeGreaterThanOrEqual(tableRect.x - 1);
    expect(landscapeHand.x + landscapeHand.width).toBeLessThanOrEqual(tableRect.x + tableRect.width + 1);
    expect(landscapeHand.y).toBeGreaterThan(tableRect.y + tableRect.height * .55);
    expect(landscapeHand.y + landscapeHand.height).toBeLessThanOrEqual(tableRect.y + tableRect.height + 1);
    const landscapeCards = await hand(lead).locator("button.playing-card").evaluateAll(elements =>
      elements.map(element => element.getBoundingClientRect()));
    expect(Math.max(...landscapeCards.map(rect => rect.top)) -
      Math.min(...landscapeCards.map(rect => rect.top))).toBeLessThanOrEqual(10);
    const playable = (page) => hand(page).locator("button.playing-card:enabled").first();
    await expect(hand(lead).locator(".playing-card-legal")).toHaveCount(13);
    const cardSize = await playable(lead).boundingBox();
    expect(cardSize.height).toBeGreaterThanOrEqual(44);
    expect(cardSize.width).toBeGreaterThanOrEqual(phone.viewport.height >= 667 ? 44 : 40);
    await playable(lead).tap();
    await expect(playable(lead)).toHaveAttribute("aria-pressed", "true");
    await expect(cards(lead)).toHaveCount(13);
    const secondCard = hand(lead).locator("button.playing-card:enabled").nth(1);
    await secondCard.tap();
    await expect(secondCard).toHaveAttribute("aria-pressed", "true");
    await expect(playable(lead)).toHaveAttribute("aria-pressed", "false");
    await playable(lead).tap();
    await playable(lead).tap();
    await expect(hand(lead).getByText("12 cards")).toBeVisible();
    await expect(marked).toHaveCount(1);
    await expect(counter.getByRole("status")).toHaveText("1 played, 51 left");
    await expect(counter).toBeInViewport({ ratio: 1 });
    const counterRect = await counter.boundingBox();
    expect(counterRect.y + counterRect.height).toBeLessThanOrEqual(landscapeHand.y + 1);
    expect(counterRect.x + counterRect.width).toBeLessThan((await table(lead).locator(".felt-current-trick").boundingBox()).x);
    const landscape = await geometry();
    await counter.getByRole("button", { name: "Close counter" }).tap();
    await expect(counter).toHaveCount(0);
    expect(await geometry()).toEqual(landscape);
    await expect(toggle).toHaveAttribute("aria-description", "1 played, 51 left");
    await toggle.tap();
    await expect(marked).toHaveCount(1);

    await lead.getByRole("button", { name: "Exit full screen" }).tap();
    await expect(lead.locator(".online-in-game")).not.toHaveAttribute("data-expanded", "true");
    const dragging = await actingPlayer("Your turn to play");
    expect(await hand(dragging).locator("button.playing-card:enabled").count()).toBe(
      await hand(dragging).locator(".playing-card-legal").count());
    let sawRestrictedHand = await hand(dragging).locator("button.playing-card:disabled").count() > 0;
    await playable(dragging).scrollIntoViewIfNeeded();
    const card = await playable(dragging).boundingBox();
    const felt = await table(dragging).locator(".card-felt").boundingBox();
    await dragging.mouse.move(card.x + card.width / 2, card.y + card.height / 2);
    await dragging.mouse.down();
    await dragging.mouse.move(felt.x + felt.width / 2, felt.y + felt.height / 2, { steps: 6 });
    await dragging.mouse.up();
    await expect(hand(dragging).getByText("12 cards")).toBeVisible();

    for (let index = 2; index < 48; index++) {
      const player = await actingPlayer("Your turn to play");
      sawRestrictedHand ||= await hand(player).locator("button.playing-card:disabled").count() > 0;
      const before = await cards(player).count();
      await playable(player).tap();
      await playable(player).tap();
      await expect(cards(player)).toHaveCount(index === 47 ? 0 : before - 1);
      if (index === 3) {
        const sweep = table(host).locator(".trick-sweep");
        await expect(sweep.getByRole("img")).toHaveCount(4);
        const winner = await sweep.getAttribute("data-collect-seat");
        const pile = table(host).locator(`[data-seat="${winner}"] .won-pile`);
        await expect(pile).toHaveClass(/won-pile-latest/);
        await expect(pile).toHaveAttribute("role", "img");
        await expect(sweep).toHaveCount(0);
        await expect(table(host).locator(".felt-current-trick .trick-card")).toHaveCount(0);
        await expect(table(host).locator("button.won-pile, .won-pile[tabindex]")).toHaveCount(0);
        await expect(host.getByRole("dialog")).toHaveCount(0);
        await expect(marked).toHaveCount(4);
      }
      if (index === 4) await expect(marked).toHaveCount(5);
      if (index === 21 && process.env.TABLE_SCREENSHOTS) await lead.screenshot({
        path: ".tooling/counter/landscape-" + browser.browserType().name() + ".png", scale: "css",
      });
    }
    expect(sawRestrictedHand).toBe(true);
    const finalTrick = table(host).locator(".final-sweep");
    await expect(table(host).getByText("Final trick", { exact: true })).toBeVisible();
    await expect(finalTrick.locator(".sweep-face")).toHaveCount(4);
    const delays = await finalTrick.locator(".sweep-face").evaluateAll((faces) =>
      faces.map((face) => parseFloat(getComputedStyle(face).animationDelay) * 1000));
    expect(Math.round(delays[3] - delays[0])).toBe(1350);
    await expect(marked).toHaveCount(52);
    await expect(counter.getByRole("status")).toHaveText("52 played, 0 left");
    await expect(host.getByRole("region", { name: "Deal results" })).toBeVisible({ timeout: 15_000 });
    await expect(finalTrick).toHaveCount(0);
    await expect(host.getByRole("region", { name: "Deal results" }).getByRole("table", { name: "Scorecard" }).locator("tbody tr")).toHaveCount(5);
    await expect(host.getByRole("region", { name: "Deal results" }).getByRole("table", { name: "Scorecard" }).locator("tfoot [data-player-id]")).toHaveCount(4);

    const pageCount = contexts[0].pages().length;
    const totals = await host.getByRole("region", { name: "Deal results" }).locator("tfoot td").allTextContents();
    await host.getByRole("link", { name: "Open ledger" }).tap();
    const ledger = host.getByRole("dialog", { name: "Table ledger" });
    await expect(ledger).toBeVisible();
    await expect(ledger.getByRole("button", { name: "Back to game" })).toBeVisible();
    await expect(ledger.getByRole("button", { name: "History", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(ledger.getByRole("button", { name: "Game Log", exact: true })).toBeVisible();
    await expect(ledger.getByRole("table", { name: "Scorecard" }).locator("tfoot td")).toHaveText(totals);
    await expect(ledger.getByText(/Deal 1 scores|Net payout/)).toHaveCount(0);
    expect(contexts[0].pages()).toHaveLength(pageCount);
    await ledger.getByRole("button", { name: "Back to game" }).tap();
    await expect(ledger).toHaveCount(0);

    await host.getByRole("button", { name: "Deal next round" }).tap();
    const sideLeader = await actingPlayer("Your turn to bid");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toHaveAttribute("aria-description", "0 played, 52 left");
    await toggle.tap();
    await expect(counter.getByRole("status")).toHaveText("0 played, 52 left");
    await expect(marked).toHaveCount(0);
    await toggle.tap();
    await expect(counter).toHaveCount(0);
    await table(sideLeader).getByRole("button", { name: "More bids" }).tap();
    await table(sideLeader).getByRole("button", { name: "Bid 8", exact: true }).tap();
    await expect(table(sideLeader).getByText("Your turn to bid")).toHaveCount(0);
    for (let index = 0; index < 3; index++) await bid(1);
    await expect(table(sideLeader).getByText("Your turn to play")).toBeVisible();
    await expect(table(sideLeader).locator('[data-seat="south"] [aria-label="Dealer"]')).toBeVisible();
    const callerName = await table(sideLeader).locator('[data-seat="south"] .seat-name strong').textContent();
    const callerId = await table(sideLeader).locator('[data-seat="south"]').getAttribute("data-player-id");
    await expect(table(host).locator(".match-status")).toContainText("8 bid · " + callerName);

    await expect(table(host).locator(".seat-points")).toHaveCount(0);
    await host.getByRole("button", { name: "Scores", exact: true }).tap();
    const side = host.getByRole("dialog", { name: "Live scores" });
    await expect(side.getByRole("table", { name: "Scorecard" }).locator("thead th")).toHaveCount(4);
    await expect(side.getByRole("table", { name: "Scorecard" }).locator("thead th").first())
      .toHaveAttribute("data-player-id", callerId);
    await expect(side.getByRole("table", { name: "Scorecard" }).locator("tbody tr")).toHaveCount(1);
    await expect(side.getByRole("table", { name: "Scorecard" }).locator("tbody tr td")).toHaveCount(4);
    await host.getByRole("button", { name: "Close scores" }).tap();

    await host.getByText("Table controls", { exact: true }).tap();
    await host.getByText("Manage table", { exact: true }).tap();
    host.once("dialog", (dialog) => dialog.accept());
    await host.getByRole("button", { name: "End table" }).tap();
    await expect(first.getByText("This table has ended.", { exact: false })).toBeVisible();
    await host.getByRole("link", { name: "Open ledger" }).tap();
    await expect(host.getByText("Start a new game", { exact: true })).toBeVisible();
  } finally {
    await Promise.all([worker.dispose(), ...contexts.map((context) => context.close())]);
  }
});

test("an online ledger backup displays archived scores and the carried balance", async ({ browser }) => {
  const worker = await localWorker();
  const phone = devices[browser.browserType().name() === "webkit" ? "iPhone SE" : "Pixel 7"];
  const page = await mutedPage(browser, phone);
  try {
    await worker.start();
    const hex = (bytes) => randomBytes(bytes).toString("hex");
    const names = ["Maya", "Kiran", "Ravi", "Nina"];
    const players = names.map((name, index) => ({ name, id: String(index + 1) }));
    const events = [];
    const at = Date.now();
    const record = (action, payload) => events.push({ action, payload, at, revision: events.length + 1 });
    record("create", { name: "Friday", players: names, weights: [5, 10, 15], mode: "online", autoAwardEnabled: false });
    for (let round = 1; round <= 5; round++) {
      record("record-online-round", { round, players, bids: { 1: 3, 2: 2, 3: 2, 4: 2 },
        actuals: { 1: 4, 2: 4, 3: 3, 4: 2 } });
    }
    record("next-online-game", { players: [...players].reverse(), startDealerIndex: 1 });
    record("award-online-round", { round: 1, players: [...players].reverse(), bids: { 1: 3, 2: 2, 3: 2, 4: 2 } });
    const response = await fetch(`${worker.origin}/api/ledger/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${hex(32)}`, "Idempotency-Key": randomUUID() },
      body: JSON.stringify({ expectedRevision: 0, action: "restore", recoveryKey: hex(32),
        payload: { format: "callbreak-ledger", version: 1, events } }),
    });
    expect(response.status).toBe(201);
    const { id } = await response.json();
    expect(id).toMatch(/^[1-9]\d{5}$/);
    await page.goto(`${worker.origin}/ledger/${id}`);
    await expect(page.getByRole("heading", { name: "Game 2 · Friday" })).toBeVisible();
    await page.getByRole("button", { name: "History", exact: true }).tap();
    await page.getByRole("button", { name: "Game Log", exact: true }).tap();
    const award = page.getByRole("table", { name: "Round 1 auto-award" });
    await expect(award.getByRole("rowheader")).toHaveText([...names].reverse());
    await expect(award.getByRole("row", { name: /Maya/ }).getByRole("cell")).toHaveText(["3", "3.1"]);
    await expect(page.getByRole("dialog").locator(".record-card")).toHaveCount(0);
    await page.getByRole("button", { name: "Close game log" }).tap();
    await page.getByRole("button", { name: "Balances", exact: true }).click();
    await expect(page.getByRole("row", { name: /Maya.*\$30.0/ }).first()).toBeVisible();
    await page.getByRole("button", { name: "History", exact: true }).tap();
    await page.getByLabel("Past game").selectOption("1");
    await expect(page.getByRole("heading", { name: "Game 1 · Friday" })).toBeVisible();
    const gameRecord = page.locator(".game-record").filter({ has: page.getByRole("heading", { name: "Game 1 · Friday" }) });
    await expect(gameRecord.getByRole("table", { name: "Scorecard" }).locator("tbody tr")).toHaveCount(5);
    await expect(gameRecord.locator("tbody [data-player-id='1']")).toHaveText(Array(5).fill("3.1"));
    await expect(gameRecord.locator("tfoot [data-player-id='1']")).toHaveText("15.5");
  } finally {
    await page.close();
    await worker.dispose();
  }
});

test("a fresh phone can take over by exact name only after the active player leaves", async ({ browser }) => {
  const worker = await localWorker();
  const phone = devices[browser.browserType().name() === "webkit" ? "iPhone SE" : "Pixel 7"];
  const first = await mutedPage(browser, phone);
  const second = await mutedPage(browser, phone);
  try {
    await worker.start();
    await first.goto(worker.origin + "/play");
    await first.getByLabel("Your name").fill("Name1");
    await first.getByText("Timers & payouts", { exact: true }).tap();
    await expect(first.getByLabel("Currency")).toHaveValue("USD");
    await expect(first.getByRole("button", { name: "5 / 10 / 15" })).toHaveAttribute("aria-pressed", "true");
    await expect(first.getByText(/multiplier|show cards/i)).toHaveCount(0);
    await first.getByLabel("Currency").selectOption("NPR");
    await first.getByRole("button", { name: "Untimed" }).tap();
    await first.getByRole("button", { name: "Create online table" }).tap();
    await expect(first.getByText("रु5 / रु10 / रु15")).toBeVisible();
    const link = first.url().replace("/play/", "/ledger/");
    await first.getByRole("button", { name: "Fill with bots" }).tap();
    await first.getByRole("button", { name: "Start game" }).tap();
    const hand = page => page.locator(".match-hand .playing-card");
    const labels = page => hand(page).evaluateAll(cards => cards.map(card => card.ariaLabel));
    await expect(hand(first)).toHaveCount(13);
    const original = await labels(first);
    await second.goto(link);
    await second.getByLabel("Your registered name").fill("name1");
    await second.getByRole("button", { name: "Join as player" }).tap();
    await expect(second.getByRole("alert")).toContainText("exact registered player name");
    await second.getByLabel("Your registered name").fill("Name1");
    await second.getByRole("button", { name: "Join as player" }).tap();
    await expect(second.getByRole("alert")).toContainText("already at the table");
    await expect(hand(second)).toHaveCount(0);
    expect(await labels(first)).toEqual(original);
    await first.getByRole("button", { name: "Table controls" }).tap();
    await first.getByText("Manage table", { exact: true }).tap();
    first.once("dialog", dialog => dialog.accept());
    await first.getByRole("button", { name: "Leave game" }).tap();
    await expect(first.getByRole("button", { name: "Return to game" })).toBeVisible();
    await second.getByRole("button", { name: "Join as player" }).tap();
    await expect(hand(second)).toHaveCount(13);
    await expect(hand(first)).toHaveCount(0);
    await expect(first.getByRole("button", { name: "Pause game" })).toHaveCount(0);
    await expect(second.getByRole("button", { name: "Pause game" })).toBeEnabled();
    expect(await labels(second)).toEqual(original);
    await second.reload();
    await expect(hand(second)).toHaveCount(13);
    expect(await labels(second)).toEqual(original);
    await second.goto(link);
    await expect(second.getByRole("link", { name: "Return to game" })).toBeVisible();
    await expect(second.getByRole("button", { name: "Join as player" })).toHaveCount(0);
    await expect(second.getByText(/recovery code|private seat code|editor access/i)).toHaveCount(0);
  } finally {
    await Promise.all([first.close(), second.close()]);
    await worker.dispose();
  }
});
