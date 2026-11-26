import { test, expect, nav, gotoTab } from "../support/fixtures";
import { ACCOUNTS } from "../support/env";
import { resetE2EData } from "../support/db";
import { sql } from "../support/db";

test.beforeAll(resetE2EData);

test.describe("Module: authentication", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("coach signs in and lands on the coach dashboard", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Email").fill(ACCOUNTS.coach.email);
    await page.getByLabel("Password").fill(ACCOUNTS.coach.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(nav(page)).toBeVisible();
    await expect(page.getByRole("heading", { name: "This week" })).toBeVisible();
    await expect(page.getByText("Utilization")).toBeVisible();
  });

  test("student signs in and sees who coaches them", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Email").fill(ACCOUNTS.student1.email);
    await page.getByLabel("Password").fill(ACCOUNTS.student1.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(nav(page)).toBeVisible();
    await expect(page.getByText("Coached by E2E Coach")).toBeVisible();
  });

  test("a wrong password is rejected with a message", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Email").fill(ACCOUNTS.student1.email);
    await page.getByLabel("Password").fill("definitely-wrong-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator(".error-banner")).toBeVisible();
    await expect(nav(page)).toHaveCount(0);
  });

  test("Sign in stays disabled until both fields are filled", async ({ page }) => {
    await page.goto("/");
    const signIn = page.getByRole("button", { name: "Sign in" });
    await expect(signIn).toBeDisabled();
    await page.getByLabel("Email").fill(ACCOUNTS.student1.email);
    await expect(signIn).toBeDisabled();
    await page.getByLabel("Password").fill("x");
    await expect(signIn).toBeEnabled();
  });

  test("sign-up checks the coach invite code before allowing an account", async ({ page }) => {
    const [{ invite_code }] = sql(
      `select invite_code from public.profiles p join auth.users u on u.id = p.id where u.email = '${ACCOUNTS.coach.email}'`
    ) as { invite_code: string }[];

    await page.goto("/");
    await page.getByText("Create an account").click();
    await page.getByLabel("Full name").fill("Would-be Student");
    await page.getByLabel("Email").fill("e2e-signup-never-submitted@e2e.bookmyclass.test");
    await page.getByLabel("Password").fill("password123");
    const create = page.getByRole("button", { name: "Create account" });

    await page.getByLabel("Invite code").fill("COACH-ZZZZ");
    await page.getByLabel("Full name").click(); // blur triggers the lookup
    await expect(page.getByText("That code isn't valid")).toBeVisible();
    await expect(create).toBeDisabled();

    await page.getByLabel("Invite code").fill(invite_code.toLowerCase());
    await page.getByLabel("Full name").click();
    await expect(page.getByText("You'll join E2E Coach.")).toBeVisible();
    await expect(create).toBeEnabled();
    // Not submitted: a real signup would send a confirmation email.
  });

  test("the Coach toggle explains coach accounts aren't self-serve", async ({ page }) => {
    await page.goto("/");
    await page.getByText("Create an account").click();
    await page.getByRole("button", { name: "Coach", exact: true }).click();
    await expect(page.getByText("Coach accounts aren't self-serve")).toBeVisible();
  });
});

test.describe("Module: navigation", () => {
  for (const role of ["coach", "student1"] as const) {
    test(`${role} can open every tab`, async ({ open }) => {
      const page = await open(role);
      for (const tab of ["Schedule", "Stringing", "Payments", "Profile", "Home"] as const) {
        await gotoTab(page, tab);
      }
      await expect(page.locator(".error-banner")).toHaveCount(0);
    });
  }

  test("signing out returns to the login screen", async ({ open }) => {
    const page = await open("student2");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  });
});
