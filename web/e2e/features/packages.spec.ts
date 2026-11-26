import { test, expect, gotoTab, dayChip, hourSlot, card, refresh } from "../support/fixtures";
import { resetE2EData } from "../support/db";
import { arrange, rpc } from "../support/api";
import { sgDate } from "../support/dates";

test.beforeAll(resetE2EData);

test.describe("Feature: prepaid lesson packages", () => {
  test("coach creates a plan -> student buys and reports paying -> coach confirms", async ({ open }) => {
    const coach = await open("coach");
    await gotoTab(coach, "Payments");
    await coach.getByLabel("Name").fill("E2E 5-Session Pack");
    await coach.getByLabel("Hours").fill("5");
    await coach.getByLabel("Price ($)").fill("350");
    await coach.getByRole("button", { name: "Add package plan" }).click();
    await expect(card(coach, "E2E 5-Session Pack")).toBeVisible();

    const student = await open("student1");
    await gotoTab(student, "Payments");
    await card(student, "E2E 5-Session Pack").getByRole("button", { name: "Purchase" }).click();
    const mine = student.locator("h3", { hasText: "Your packages" }).locator("xpath=following-sibling::*[1]");
    const pkg = card(mine, "E2E 5-Session Pack");
    await expect(pkg).toContainText("$350");
    await pkg.getByRole("button", { name: "Already paid" }).click();
    await expect(pkg.getByRole("button", { name: "Already paid" })).toHaveCount(0);

    await refresh(coach, "Payments");
    const payments = coach.locator("h3", { hasText: "Package payments" }).locator("xpath=following-sibling::*[1]");
    const confirm = card(payments, "E2E 5-Session Pack").getByRole("button", { name: "Confirm payment received" });
    await confirm.click();
    await expect(confirm).toHaveCount(0);

    await refresh(student, "Home");
    await expect(student.locator(".card").filter({ hasText: "Package hours left" })).toContainText("5");
  });

  test("booking with the package is free and uses an hour", async ({ open }) => {
    await arrange.paidPackage("student2", 4);
    const student = await open("student2");
    await gotoTab(student, "Schedule");
    await dayChip(student, 3).click();
    await hourSlot(student, 9).click();
    await student.getByLabel("Location").fill("Package court");
    await student.getByRole("button", { name: /E2E 4-Pack \(4 hrs left\)/ }).click();
    await student.getByRole("button", { name: "Request 1 session — free (package)" }).click();
    await expect(card(student, "Package court")).toContainText("Package");
    await gotoTab(student, "Home");
    await expect(student.locator(".card").filter({ hasText: "Package hours left" })).toContainText("3");
  });

  test("cancelling a confirmed package lesson asks the coach; approving refunds the hour", async ({ open }) => {
    const pkg = await arrange.paidPackage("student1", 2);
    await arrange.confirmedLesson("student1", sgDate(4), 10, 1, "Refund court", pkg);
    const student = await open("student1");
    await gotoTab(student, "Schedule");
    await card(student, "Refund court").getByRole("button", { name: "Cancel (coach confirms refund)" }).click();
    await gotoTab(student, "Payments");
    const refunds = student.locator("h3", { hasText: "Package refund requests" }).locator("xpath=following-sibling::*[1]");
    await expect(refunds.locator(".card").first()).toContainText("Awaiting coach decision");

    const coach = await open("coach");
    await gotoTab(coach, "Payments");
    await coach.getByRole("button", { name: "Approve — refund the hour" }).click();
    await expect(coach.getByRole("button", { name: "Approve — refund the hour" })).toHaveCount(0);
    await refresh(student, "Payments");
    await expect(refunds.locator(".card").first()).toContainText("Refunded");
  });

  test("rejecting a refund keeps the hour spent", async ({ open }) => {
    const pkg = await arrange.paidPackage("student2", 2);
    const b = await arrange.confirmedLesson("student2", sgDate(4), 12, 1, "No-refund court", pkg);
    await rpc("student2", "cancel_booking", { p_booking_id: b.id });
    const coach = await open("coach");
    await gotoTab(coach, "Payments");
    await coach.getByRole("button", { name: "Reject — keep it spent" }).click();
    const student = await open("student2");
    await gotoTab(student, "Payments");
    const refunds = student.locator("h3", { hasText: "Package refund requests" }).locator("xpath=following-sibling::*[1]");
    await expect(refunds.locator(".card").filter({ hasText: "Kept as spent" })).toHaveCount(1);
  });

  test("an unpaid package can't fund a booking and can be cancelled", async ({ open }) => {
    const planId = await arrange.plan("E2E Unpaid Pack", 3, 200);
    const pkg = await rpc<{ id: string }>("student1", "purchase_package", { p_plan_id: planId });
    await expect(
      rpc("student1", "book_lesson_hours", { p_date: sgDate(5), p_start_hour: 9, p_num_hours: 1, p_location_text: "x", p_package_id: pkg.id })
    ).rejects.toThrow(/hasn't been paid/);

    const student = await open("student1");
    await gotoTab(student, "Payments");
    const mine = student.locator("h3", { hasText: "Your packages" }).locator("xpath=following-sibling::*[1]");
    await card(mine, "E2E Unpaid Pack").getByRole("button", { name: "Cancel purchase" }).click();
    await expect(card(mine, "E2E Unpaid Pack").getByRole("button", { name: "Cancel purchase" })).toHaveCount(0);
  });
});
