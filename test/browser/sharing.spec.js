import { mute } from "./muted.js";
import { expect, test } from "@playwright/test";
import { localWorker } from "../local-worker.js";

test("copy buttons confirm in place and provide a manual fallback", async ({ page }) => {
  const worker = await localWorker();
  try {
    await worker.start();
    await mute(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: {
        async writeText(value) {
          if (window.blockCopy) throw new Error("Clipboard unavailable");
          window.copiedLink = value;
        },
      } });
    });
    for (const online of [true, false]) {
      await page.goto(worker.origin + (online ? "/play" : "/ledger"));
      if (online) await page.getByLabel("Your name").fill("Host");
      await page.getByRole("button", { name: online ? "Create online table" : "Create Ledger" }).click();
      await expect(page).toHaveURL(/\/(?:ledger|play)\/\d{6}$/);
      if (!online) await page.getByRole("button", { name: "More", exact: true }).click();
      const code = page.getByRole("code");
      await expect(code).toHaveText(/^\d{6}$/);
      const roomCode = await code.textContent();
      await page.getByRole("button", { name: "Copy code" }).click();
      expect(await page.evaluate(() => window.copiedLink)).toBe(roomCode);
      await expect(page.getByRole("button", { name: "Copy code" })).toBeVisible();
      await expect(page.getByLabel(online ? "Invite link" : "Link to copy", { exact: true })).toHaveCount(0);
      const button = page.getByRole("button", { name: online ? "Copy invite link" : "Copy ledger link" });
      await button.click();
      await expect(page.getByRole("button", { name: "Copied!", exact: true })).toBeVisible();
      expect(page.url().split("/").at(-1)).toBe(roomCode);
      const inviteLink = page.url();
      const ledgerLink = page.url().replace("/play/", "/ledger/");
      expect(await page.evaluate(() => window.copiedLink)).toBe(inviteLink);
      await expect(button).toBeVisible();
      await page.evaluate(() => { window.blockCopy = true; });
      await button.click();
      await expect(page.getByRole("button", { name: "Copy manually" })).toBeVisible();
      await expect(page.getByLabel("Link to copy", { exact: true })).toHaveValue(inviteLink);

      await page.goto(worker.origin);
      await page.getByRole("textbox", { name: "Room code" }).fill(roomCode);
      await page.getByRole("button", { name: "Join", exact: true }).click();
      await expect(page).toHaveURL(online ? ledgerLink.replace("/ledger/", "/play/") : ledgerLink);

      await page.goto(worker.origin + (online ? "/play" : "/ledger"));
      await page.getByRole("button", { name: online ? "Join" : "Open", exact: true }).click();
      await expect(page.locator(".setup form:visible")).toHaveCount(1);
      await expect(page.getByRole("button", { name: online ? "Create online table" : "Create Ledger" })).toHaveCount(0);
      await page.getByLabel(online ? "Room code or invite link" : "Room code or ledger link").fill(ledgerLink);
      await page.getByRole("button", { name: online ? "Open table" : "Open Ledger" }).click();
      await expect(page).toHaveURL(online ? ledgerLink.replace("/ledger/", "/play/") : ledgerLink);
      if (online) {
        await expect(page.getByRole("button", { name: "Start game" })).toBeVisible();
        await page.evaluate(() => localStorage.clear());
        await page.goto(worker.origin + "/play");
        await page.getByRole("button", { name: "Join", exact: true }).click();
        await page.getByLabel("Room code or invite link").fill(roomCode);
        await page.getByRole("button", { name: "Open table" }).click();
        await expect(page).toHaveURL(worker.origin + "/play/" + roomCode);
        await page.getByLabel("Your name").fill("Guest");
        await page.getByRole("button", { name: "Join table" }).click();
        await expect(page.getByRole("region", { name: "Players" })).toContainText("Guest");
      } else {
        await page.goto(worker.origin + "/ledger?open");
        await page.getByLabel("Room code or ledger link").fill(roomCode);
        await page.getByRole("button", { name: "Open Ledger" }).click();
        await expect(page).toHaveURL(ledgerLink);
        await expect(page.getByRole("region", { name: "Round 1" })).toBeVisible();
      }
    }
  } finally {
    await worker.dispose();
  }
});
