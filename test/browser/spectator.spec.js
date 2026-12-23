import { mutedContext } from "./muted.js";
import { devices, expect, test } from "@playwright/test";
import { localWorker } from "../local-worker.js";

test("spectators see played cards only, request one shared hand, and hosts assign a player to watch", async ({ browser }) => {
  test.setTimeout(45_000);
  const worker = await localWorker();
  const profile = devices[browser.browserType().name() === "webkit" ? "iPhone SE" : "Pixel 7"];
  const contexts = [];
  try {
    await worker.start();
    for (let index = 0; index < 4; index++) contexts.push(await mutedContext(browser, profile));
    const [host, guest, watcher, blocked] = await Promise.all(contexts.map(context => context.newPage()));

    await host.goto(worker.origin + "/play");
    await host.getByLabel("Your name").fill("Host");
    await host.getByText("Timers & payouts", { exact: true }).tap();
    await host.getByRole("button", { name: "Untimed" }).tap();
    await host.getByRole("button", { name: "Create online table" }).tap();
    await expect(host).toHaveURL(/\/play\/\d{6}$/);
    const invite = host.url();
    await expect(host.getByRole("button", { name: "Start game" })).toBeDisabled();

    await guest.goto(invite);
    await guest.getByLabel("Your name").fill("Guest");
    await guest.getByRole("button", { name: "Join table" }).tap();
    await expect(guest.getByText("You · Online")).toBeVisible();
    await host.getByRole("button", { name: "Fill with bots" }).tap();
    await host.getByText("Manage table", { exact: true }).tap();
    const seats = host.getByRole("list", { name: "Seating order" }).getByRole("listitem");
    await expect(seats).toHaveCount(4);
    await expect(seats.nth(1)).toContainText("Guest");
    await host.getByRole("button", { name: "Drag Guest to move" }).dragTo(seats.first());
    await expect(seats.first()).toContainText("Guest");
    await expect(seats.nth(1)).toContainText("Host");
    if (process.env.TABLE_SCREENSHOTS) await host.screenshot({
      path: ".tooling/dec23/people-" + browser.browserType().name() + ".png", scale: "css", fullPage: true, animations: "disabled",
    });
    const portrait = host.viewportSize();
    await host.setViewportSize({ width: 667, height: 375 });
    const watchZone = host.locator(".watch-zone");
    await host.locator(".seat-board").scrollIntoViewIfNeeded();
    await expect(watchZone).toBeInViewport();
    host.once("dialog", dialog => dialog.accept());
    await host.getByRole("button", { name: "Drag Guest to move" }).dragTo(watchZone);
    await expect(seats.first()).toContainText("Open seat");
    await expect(seats.first()).not.toContainText("Dealer");
    await expect(watchZone).toContainText("Guest");
    if (process.env.TABLE_SCREENSHOTS) await host.screenshot({
      path: ".tooling/dec23/landscape-" + browser.browserType().name() + ".png", scale: "css", animations: "disabled",
    });
    await watchZone.getByRole("button", { name: "Drag Guest to move" }).dragTo(seats.first());
    await expect(seats.first()).toContainText("Guest");
    await expect(watchZone).not.toContainText("Guest");
    await host.getByRole("button", { name: "Manage Host", exact: true }).tap();
    await host.getByRole("button", { name: "Swap with Guest" }).tap();
    await expect(seats.first()).toContainText("Host");
    await host.setViewportSize(portrait);
    await host.getByRole("button", { name: "Start game" }).tap();
    await expect(host.getByRole("region", { name: "Your hand" }).getByText("13 cards")).toBeVisible();
    await expect(guest.getByRole("region", { name: "Your hand" }).getByText("13 cards")).toBeVisible();
    const handSize = await guest.locator(".match-hand .playing-card").count();

    // Each human acts once in this bidding round and once in the first trick.
    // A tap may resolve before the updated turn arrives over the socket.
    async function takeTurns(prompt, act) {
      const waiting = new Set([host, guest]);
      while (waiting.size) {
        let acting;
        await expect.poll(async () => {
          for (const page of waiting) {
            if (await page.getByText(prompt, { exact: true }).isVisible()) acting = page;
          }
          return Boolean(acting);
        }, { timeout: 10_000 }).toBe(true);
        await act(acting);
        waiting.delete(acting);
      }
    }
    await takeTurns("Your turn to bid", page => page.getByRole("button", { name: "Bid 4", exact: true }).tap());
    await takeTurns("Your turn to play", page => page.locator(".match-hand button.playing-card-legal").first().tap());

    const tableControls = page => page.getByRole("button", { name: "Table controls" });
    await watcher.goto(invite);
    await watcher.getByLabel("Your name").fill("Watcher");
    await watcher.getByRole("button", { name: "Join table" }).tap();
    await expect(watcher.getByText("Spectating", { exact: true })).toBeVisible();
    await expect(watcher.getByRole("region", { name: "Your hand" })).toHaveCount(0);
    await expect(watcher.locator(".match-cards .playing-card")).toHaveCount(0);
    await expect(watcher.locator(".match-seat .seat-card-backs")).toHaveCount(0);
    await expect(watcher.getByRole("button", { name: "Played cards" })).toBeVisible();
    await watcher.getByRole("button", { name: "Played cards" }).tap();
    const played = watcher.getByRole("dialog", { name: "Played cards" });
    const firstTrick = played.locator("ol > li").last();
    await expect(firstTrick.locator(":scope > div")).toHaveCount(4);
    await expect(firstTrick.getByText("Host", { exact: true })).toHaveCount(1);
    await expect(firstTrick.getByText("Guest", { exact: true })).toHaveCount(1);
    await played.getByRole("button", { name: "Close played cards" }).tap();

    await watcher.getByRole("button", { name: "Request hand" }).tap();
    const request = watcher.getByRole("dialog", { name: "Table controls" });
    await request.getByLabel("Player to watch").selectOption({ label: "Guest" });
    await request.getByRole("button", { name: "Request hand", exact: true }).tap();
    await expect(watcher.getByText("Waiting for Guest")).toBeVisible();
    await tableControls(guest).tap();
    const guestSettings = guest.getByRole("dialog", { name: "Table controls" });
    await expect(guestSettings.getByText(/Watcher wants to see your hand/)).toBeVisible();
    await guestSettings.getByRole("button", { name: "Allow" }).tap();
    await guest.getByRole("button", { name: "Back to game" }).tap();
    const shared = watcher.getByRole("region", { name: "Shared hand" });
    await expect(shared.locator(".playing-card")).toHaveCount(handSize - 1);
    await expect(shared.locator("button.playing-card")).toHaveCount(0);
    await expect(watcher.getByRole("region", { name: "Your hand" })).toHaveCount(0);

    await tableControls(host).tap();
    const controls = host.getByRole("dialog", { name: "Table controls" });
    const people = controls.locator("details.table-manager");
    if (!await people.evaluate(element => element.open)) await people.getByText("Manage table", { exact: true }).tap();
    await people.getByRole("button", { name: "Manage Watcher" }).tap();
    const eligible = people.getByRole("button", { name: "Seat Watcher here" });
    await expect(eligible).toHaveCount(1);
    await expect(eligible).toContainText("Guest");
    if (process.env.TABLE_SCREENSHOTS) await host.screenshot({
      path: ".tooling/dec23/assign-" + browser.browserType().name() + ".png", scale: "css",
    });
    host.once("dialog", dialog => dialog.accept());
    await eligible.tap();
    await expect(watcher.getByRole("region", { name: "Your hand" }).locator(".playing-card")).toHaveCount(handSize - 1);
    await expect(guest.getByText("Spectating", { exact: true })).toBeVisible();
    await controls.getByRole("button", { name: "Back to game" }).tap();

    await tableControls(host).tap();
    const hostControls = host.getByRole("dialog", { name: "Table controls" });
    const hostPeople = hostControls.locator("details.table-manager");
    if (!await hostPeople.evaluate(element => element.open)) await hostPeople.getByText("Manage table", { exact: true }).tap();
    await hostPeople.getByRole("button", { name: "Manage Watcher" }).tap();
    host.once("dialog", dialog => dialog.accept());
    await hostPeople.getByRole("button", { name: "Make host" }).tap();
    await expect(watcher.getByRole("button", { name: "Pause game" })).toBeVisible();
    await hostControls.getByRole("button", { name: "Back to game" }).tap();
    await tableControls(host).tap();
    const hostGame = host.getByRole("dialog", { name: "Table controls" });
    host.once("dialog", dialog => dialog.accept());
    if (!await hostGame.locator("details.table-manager").evaluate(node => node.open)) await hostGame.getByText("Manage game", { exact: true }).tap();
    await hostGame.getByRole("button", { name: "Spectate" }).tap();
    await expect(host.getByText("Spectating", { exact: true })).toBeVisible();
    await expect(host.getByRole("region", { name: "Your hand" })).toHaveCount(0);

    await tableControls(watcher).tap();
    const manage = watcher.getByRole("dialog", { name: "Table controls" });
    const spectatorPeople = manage.locator("details.table-manager");
    if (!await spectatorPeople.evaluate(element => element.open)) await spectatorPeople.getByText("Manage table", { exact: true }).tap();
    await spectatorPeople.getByRole("button", { name: "Manage Host", exact: true }).tap();
    const emptySeat = spectatorPeople.getByRole("button", { name: "Seat Host here" });
    await expect(emptySeat).toHaveCount(1);
    await expect(emptySeat).toContainText("Open seat");
    await emptySeat.tap();
    await expect(host.getByRole("region", { name: "Your hand" }).locator(".playing-card")).toHaveCount(handSize - 1);
    const lock = manage.getByRole("button", { name: "Lock table" });
    watcher.once("dialog", dialog => dialog.accept());
    await lock.tap();
    await expect(manage.getByRole("button", { name: "Unlock table" })).toBeVisible();
    await blocked.goto(invite);
    await expect(blocked.getByRole("status")).toContainText(/locked/i);
    await expect(blocked.getByRole("region", { name: "Your hand" })).toHaveCount(0);
    await blocked.getByRole("link", { name: "Open ledger" }).tap();
    await expect(blocked.getByText(/Table locked/)).toBeVisible();
    await expect(blocked.getByRole("link", { name: "Spectate game" })).toHaveCount(0);
    await expect(blocked.getByRole("button", { name: "Join as player" })).toHaveCount(0);
    await manage.getByRole("button", { name: "Unlock table" }).tap();
    await expect(blocked.getByRole("link", { name: "Spectate game" })).toBeVisible();
  } finally {
    await Promise.all(contexts.map(context => context.close()));
    await worker.dispose();
  }
});
