import { test as base, expect, type Locator, type Page } from "@playwright/test";
import { authStatePath, type Role } from "./env";
import { hourLabel } from "./dates";

type Fixtures = {
  /// Opens the app signed in as `role`, in its own browser context, so one
  /// test can drive the coach and a student side by side.
  open: (role: Role) => Promise<Page>;
};

export const test = base.extend<Fixtures>({
  open: async ({ browser }, use) => {
    const contexts: Awaited<ReturnType<typeof browser.newContext>>[] = [];
    await use(async (role) => {
      const context = await browser.newContext({ storageState: authStatePath(role), timezoneId: "Asia/Singapore", locale: "en-SG" });
      contexts.push(context);
      const page = await context.newPage();
      await page.goto("/");
      await expect(nav(page)).toBeVisible();
      return page;
    });
    for (const c of contexts) await c.close();
  },
});

export { expect };

export const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });

export async function gotoTab(page: Page, tab: "Home" | "Schedule" | "Stringing" | "Payments" | "Profile") {
  await nav(page).getByRole("button", { name: tab }).click();
  await expect(nav(page).getByRole("button", { name: tab })).toHaveAttribute("aria-current", "page");
}

/// Reloads the page (fresh fetch of everything) and returns to a tab.
export async function refresh(page: Page, tab: Parameters<typeof gotoTab>[1]) {
  await page.reload();
  await expect(nav(page)).toBeVisible();
  await gotoTab(page, tab);
}

/// Day chip `offset` days from today on a Schedule tab / reschedule sheet.
export function dayChip(scope: Page | Locator, offset: number): Locator {
  return scope.locator(".daychip").nth(offset);
}

/// The hour button for `hour` in a slot grid.
export function hourSlot(scope: Page | Locator, hour: number): Locator {
  return scope.locator(".slot-grid .slotbtn").filter({ hasText: new RegExp(`^${hourLabel(hour)}`) });
}

/// A card (booking/clinic/job) containing `text`.
export function card(scope: Page | Locator, text: string | RegExp): Locator {
  return scope.locator(".card").filter({ hasText: text });
}
