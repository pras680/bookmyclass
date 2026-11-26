import { chromium, expect, type FullConfig } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { ACCOUNTS, authStatePath, type Role } from "./support/env";
import { resetE2EData } from "./support/db";

/// Wipes the e2e accounts' data, then signs each role in through the real
/// login form once and saves the session for the specs to reuse.
export default async function globalSetup(config: FullConfig) {
  resetE2EData();

  const baseURL = config.projects[0].use.baseURL!;
  const browser = await chromium.launch();
  for (const role of Object.keys(ACCOUNTS) as Role[]) {
    const context = await browser.newContext({ timezoneId: "Asia/Singapore" });
    const page = await context.newPage();
    await page.goto(baseURL);
    await page.getByLabel("Email").fill(ACCOUNTS[role].email);
    await page.getByLabel("Password").fill(ACCOUNTS[role].password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible({ timeout: 20_000 });
    const path = authStatePath(role);
    mkdirSync(dirname(path), { recursive: true });
    await context.storageState({ path });
    await context.close();
  }
  await browser.close();
}
